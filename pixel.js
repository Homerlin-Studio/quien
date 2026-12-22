// Píxel de Meta (Facebook) con aviso de cookies.
// El píxel NO se carga hasta que la persona pulsa «Aceptar». Si rechaza, no se carga nunca.
// La elección se guarda en localStorage ('tvs-cookies' = 'si' | 'no') y se puede cambiar desde
// cualquier enlace con el atributo data-cookies (p. ej. «Configurar cookies» del pie).
// Uso desde otras páginas: TVSPixel.track('Purchase', { value: 19.95, currency: 'EUR' }, 'id-del-pedido')
(function () {
  var PIXEL_ID = '1177895444776769', KEY = 'tvs-cookies';
  var queue = [], loaded = false, box = null;

  function choice() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function save(v) { try { localStorage.setItem(KEY, v); } catch (e) {} }

  function send(ev) { window.fbq('track', ev[0], ev[1] || {}, ev[2] ? { eventID: ev[2] } : undefined); }

  function load() {
    if (loaded) return;
    loaded = true;
    /* Código oficial del píxel de Meta */
    !function(f,b,e,v,n,t,s)
    {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
    n.callMethod.apply(n,arguments):n.queue.push(arguments)};
    if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
    n.queue=[];t=b.createElement(e);t.async=!0;
    t.src=v;s=b.getElementsByTagName(e)[0];
    s.parentNode.insertBefore(t,s)}(window, document,'script',
    'https://connect.facebook.net/en_US/fbevents.js');
    window.fbq('init', PIXEL_ID);
    window.fbq('track', 'PageView');
    queue.forEach(send); queue = [];
  }

  // Al retirar el consentimiento, borra las cookies propias del píxel (_fbp, _fbc).
  function clearCookies() {
    var host = location.hostname, doms = ['', host, '.' + host, '.' + host.replace(/^www\./, '')];
    ['_fbp', '_fbc'].forEach(function (n) {
      doms.forEach(function (d) { document.cookie = n + '=; Max-Age=0; path=/' + (d ? '; domain=' + d : ''); });
    });
  }

  function css() {
    if (document.getElementById('tvs-ck-css')) return;
    var s = document.createElement('style'); s.id = 'tvs-ck-css';
    s.textContent =
      '.tvs-ck{position:fixed;left:8px;right:8px;bottom:8px;z-index:99999;max-width:640px;margin:0 auto;background:rgba(15,22,64,.97);color:#f7f5ff;' +
      'border:1px solid rgba(255,210,63,.45);border-radius:14px;padding:9px 10px 9px 14px;box-shadow:0 8px 28px rgba(0,0,0,.5);font:600 13px/1.35 Nunito,system-ui,sans-serif;' +
      'display:flex;align-items:center;gap:10px}' +
      '.tvs-ck a{color:#22e0d0}.tvs-ck p{margin:0;flex:1 1 auto}' +
      '.tvs-ck .r{display:flex;gap:6px;flex:0 0 auto}.tvs-ck button{border:0;border-radius:999px;padding:8px 12px;font:900 13px Nunito,system-ui,sans-serif;cursor:pointer}' +
      '.tvs-ck .ok{background:#ffd23f;color:#3a1c00}.tvs-ck .no{background:transparent;color:#c9cdf0;padding:8px 6px}';
    document.head.appendChild(s);
  }

  function hide() { if (box) { box.remove(); box = null; } }

  function show() {
    if (box) return;
    css();
    box = document.createElement('div');
    box.className = 'tvs-ck'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Aviso de cookies');
    box.innerHTML = '<p>🍪 Cookies de Meta para medir los anuncios. <a href="legal.html#cookies">Info</a></p>' +
      '<div class="r"><button type="button" class="no">Rechazar</button><button type="button" class="ok">Aceptar</button></div>';
    box.querySelector('.ok').onclick = function () { save('si'); hide(); load(); };
    box.querySelector('.no').onclick = function () {
      var was = choice() === 'si';
      save('no'); hide(); queue = [];
      if (was) { clearCookies(); location.reload(); } // descarga el píxel que ya estaba en marcha
    };
    (document.body || document.documentElement).appendChild(box);
  }

  window.TVSPixel = {
    // Envía un evento estándar. Sin consentimiento todavía, espera a que se acepte en esta página.
    track: function (name, params, eventId) {
      var ev = [name, params, eventId];
      if (loaded) send(ev); else if (choice() !== 'no') queue.push(ev);
    },
    active: function () { return loaded; },
    settings: show
  };

  if (choice() === 'si') load();
  function ready() {
    if (!choice()) show();
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('[data-cookies]');
      if (a) { e.preventDefault(); show(); }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready();
})();
