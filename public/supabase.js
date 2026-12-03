/* Primeset: connects the site to Supabase. Fill in the two values below. */
(function () {
  var URL_ = 'https://skgiyhugkerbbcdhfbyq.supabase.co';
  var KEY = 'sb_publishable_4sbRjpnaVM4BN5OZ6XXFCA_khHa4Snp'; // never the secret / service_role key

  var ready = new Promise(function (ok, no) {
    var s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';
    s.onload = function () { ok(window.supabase.createClient(URL_, KEY)); };
    s.onerror = no;
    document.head.appendChild(s);
  });
  function must(r) { if (r.error) throw r.error; return r.data; }
  function snap(id, d) { return { id: id, exists: d != null, data: function () { return d; } }; }

  function collection(c) {
    return {
      doc: function (id) { return doc(c + '/' + id); },
      get: async function () {
        var sb = await ready, all = [], from = 0, rows;
        do {
          rows = must(await sb.from('docs').select('id,data').eq('collection', c).order('id').range(from, from + 999));
          all = all.concat(rows); from += 1000;
        } while (rows.length === 1000);
        return { docs: all.map(function (r) { return snap(r.id, r.data); }) };
      }
    };
  }
  function doc(path) {
    var i = path.lastIndexOf('/'), c = path.slice(0, i), id = path.slice(i + 1);
    async function get() {
      var sb = await ready;
      if (c === 'certs') return snap(id, must(await sb.rpc('get_cert', { cert_id: id })));
      var r = must(await sb.from('docs').select('data').eq('collection', c).eq('id', id).maybeSingle());
      return snap(id, r ? r.data : null);
    }
    async function set(v) {
      var sb = await ready;
      if (c === 'inbox' || c === 'chatlog' || c === 'enquiries') must(await sb.rpc('submit_doc', { coll: c, doc_id: id, body: v }));
      else must(await sb.from('docs').upsert({ collection: c, id: id, data: v }));
    }
    return {
      get: get, set: set,
      update: async function (v) {
        var s = await get();
        if (!s.exists) throw new Error('Not found');
        await set(Object.assign({}, s.data(), v));
      },
      delete: async function () {
        var sb = await ready;
        must(await sb.from('docs').delete().eq('collection', c).eq('id', id));
      }
    };
  }

  async function session() { return (await (await ready).auth.getSession()).data.session; }
  function visitorId() {
    var v = null;
    try { v = localStorage.getItem('ps-visitor'); } catch (e) {}
    if (!v) {
      v = Array.from(crypto.getRandomValues(new Uint8Array(16)), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
      try { localStorage.setItem('ps-visitor', v); } catch (e) {}
    }
    return v;
  }

  var pending = null;
  function signInForm() {
    if (pending) return pending;
    pending = new Promise(function (done) {
      var w = document.createElement('div');
      w.id = 'ps-login';
      w.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#fff;color:#000;display:flex;align-items:center;justify-content:center;padding:16px';
      w.innerHTML = '<form style="width:100%;max-width:320px;display:grid;gap:10px;font-family:sans-serif">' +
        '<h2 style="margin:0;color:#000">Admin sign in</h2>' +
        '<input name="e" type="email" placeholder="Email" required style="padding:10px;border:1px solid #000">' +
        '<input name="p" type="password" placeholder="Password" required style="padding:10px;border:1px solid #000">' +
        '<button style="padding:10px;background:#000;color:#fff;border:0">Sign in</button>' +
        '<button type="button" style="padding:10px;background:#fff;color:#000;border:1px solid #000">Cancel</button>' +
        '<p role="alert" style="margin:0"></p></form>';
      document.body.appendChild(w);
      var f = w.firstChild;
      function close(ok) { removeEventListener('hashchange', away); w.remove(); pending = null; done(ok); }
      function away() { if (location.hash !== '#admin') close(false); }
      addEventListener('hashchange', away);
      f.querySelector('[type=button]').onclick = function () { close(false); };
      f.onsubmit = async function (ev) {
        ev.preventDefault();
        var m = f.querySelector('p'); m.textContent = 'Signing in...';
        try {
          var r = await (await ready).auth.signInWithPassword({ email: f.e.value, password: f.p.value });
          if (r.error) { m.textContent = r.error.message; return; }
          close(true);
        } catch (e) { m.textContent = 'Could not reach the server.'; }
      };
    });
    return pending;
  }

  var user = {
    id: async function () { var s = await session(); return s ? s.user.id : visitorId(); },
    isOwner: async function () {
      if (!(await session()) && !(await signInForm())) return false;
      var sb = await ready, ok = must(await sb.rpc('is_admin')) === true;
      if (!ok) { await sb.auth.signOut(); alert('This account is not an admin.'); }
      return ok;
    }
  };
  /* Chat logs and reviews always use the anonymous visitor ID */
  var visitor = { id: async function () { return visitorId(); }, isOwner: user.isOwner };
  var downloads = {
    save: async function (o) {
      var b = o.data instanceof Blob ? o.data : new Blob([o.data]);
      var a = document.createElement('a');
      a.href = URL.createObjectURL(b); a.download = o.filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    }
  };

  window.claude = {
    use: async function (name) {
      if (name === 'db') { await ready; return { doc: doc, collection: collection }; }
      if (name === 'user') return location.hash === '#admin' ? user : visitor;
      if (name === 'downloads') return downloads;
      return null; // no AI model outside Claude: the chat uses its built-in answers
    }
  };

  /* The site's "sign out" button also ends the Supabase session */
  document.addEventListener('click', async function (e) {
    if (e.target.closest && e.target.closest('#lo')) (await ready).auth.signOut();
  });

  /* Enquiries: save the contact form and list it in the admin dashboard */
  document.addEventListener('DOMContentLoaded', function () {
    var form = document.getElementById('f'), nav = document.getElementById('sbn'), main = document.querySelector('#adm .am');
    if (form) form.addEventListener('submit', function () {
      var g = function (i) { return document.getElementById(i).value.trim().slice(0, 4000); };
      var id = Array.from(crypto.getRandomValues(new Uint8Array(16)), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
      doc('enquiries/' + id).set({ name: g('nm'), org: g('og'), area: g('ar'), message: g('ms'), at: Date.now() })
        .catch(function (e) { console.error('Enquiry not saved', e); });
    });
    if (!nav || !main) return;
    var btn = document.createElement('button'), panel = document.createElement('section');
    btn.type = 'button'; btn.dataset.p = 'enq'; btn.textContent = 'Enquiries';
    nav.insertBefore(btn, nav.querySelector('[data-p=cert]'));
    panel.className = 'ap'; panel.id = 'p-enq'; main.appendChild(panel);
    function el(tag, text) { var e = document.createElement(tag); e.textContent = text; return e; }
    async function show() {
      panel.replaceChildren(el('h2', 'Enquiries'), el('p', 'Loading...'));
      try {
        var list = (await collection('enquiries').get()).docs.sort(function (a, b) { return b.data().at - a.data().at; });
        panel.replaceChildren(el('h2', 'Enquiries'));
        if (!list.length) panel.appendChild(el('p', 'No enquiries yet.'));
        list.forEach(function (s) {
          var r = s.data(), card = document.createElement('article'), del = el('button', 'Delete');
          card.style.cssText = 'border:1px solid #000;padding:12px;margin:0 0 12px;background:#fff;color:#000';
          card.append(el('strong', r.name + (r.org ? ' (' + r.org + ')' : '')), el('p', new Date(r.at).toLocaleString() + ' | ' + r.area), el('p', r.message), del);
          del.type = 'button';
          del.onclick = async function () { if (confirm('Delete this enquiry?')) { await doc('enquiries/' + s.id).delete(); show(); } };
          panel.appendChild(card);
        });
      } catch (e) { panel.replaceChildren(el('h2', 'Enquiries'), el('p', 'Could not load enquiries.')); }
    }
    btn.addEventListener('click', show);
    document.getElementById('lo').addEventListener('click', function () { panel.replaceChildren(); });
  });
})();
