// Control de acceso de la tele (licencia). Solo actúa en la pantalla del plató, nunca en los móviles
// de los concursantes. La tele enseña un QR; el dueño de la licencia lo escanea con su móvil (con su
// cuenta iniciada) y pulsa «Autorizar». Solo puede haber una pantalla activa por licencia: si se abre
// otra, esta se bloquea y vuelve a pedir el QR.
window.QLSGate = (function () {
  var KEY = 'tvs-tv-token';
  var CHECK_EVERY = 4 * 60 * 1000;
  var box = null, pollT = null, beatT = null, pair = null, started = false;

  function token() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function setToken(t) { try { if (t) localStorage.setItem(KEY, t); else localStorage.removeItem(KEY); } catch (e) {} }

  function device() {
    var u = navigator.userAgent;
    var m = /Tizen|SMART-TV.*Samsung|SamsungBrowser.*TV/i.test(u) ? 'Tele Samsung' : /Web0S|webOS|NetCast/i.test(u) ? 'Tele LG' :
      /CrKey/i.test(u) ? 'Chromecast' : /Android TV|GoogleTV|BRAVIA|AFT[A-Z]|SmartTV|HbbTV/i.test(u) ? 'Tele Android/Google' :
      /iPad/i.test(u) ? 'iPad' : /Macintosh/i.test(u) ? 'Mac' : /Windows/i.test(u) ? 'Ordenador Windows' : /Android/i.test(u) ? 'Android' :
      /Linux/i.test(u) ? 'Ordenador Linux' : 'Navegador';
    var b = /Edg\//.test(u) ? 'Edge' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : '';
    return m + (b ? ' · ' + b : '');
  }

  function css() {
    if (document.getElementById('gate-css')) return;
    var s = document.createElement('style'); s.id = 'gate-css';
    s.textContent =
      '#gate{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:radial-gradient(ellipse at 50% 0%,#2a1f7a 0%,#0f1640 45%,#070b1e 100%);color:#f7f5ff;font-family:Nunito,Arial,sans-serif;text-align:center}' +
      '#gate .g-in{display:grid;grid-template-columns:auto auto;gap:5vw;align-items:center;max-width:92vw}' +
      '#gate *{box-sizing:border-box}#gate .g-code:before,#gate .g-code:after,#gate .g-qr:before,#gate .g-qr:after{content:none}' +
      '#gate h1{font-family:"Lilita One",Arial,sans-serif;font-weight:400;font-size:5.2vw;line-height:1;margin:0 0 1.2vw;color:#ffd23f;text-shadow:0 .4vw 0 #c81d47}' +
      '#gate h2{font-family:"Lilita One",Arial,sans-serif;font-weight:400;font-size:2.6vw;margin:0 0 1.6vw}' +
      '#gate .g-l{text-align:left;max-width:44vw}' +
      '#gate ol{margin:0;padding:0;list-style:none;counter-reset:g}' +
      '#gate li{counter-increment:g;font-size:1.65vw;font-weight:800;margin:0 0 1.1vw;display:flex;gap:1vw;align-items:center}' +
      '#gate li:before{content:counter(g);flex:none;width:2.8vw;height:2.8vw;border-radius:50%;background:#22e0d0;color:#070b1e;display:grid;place-items:center;font-weight:900}' +
      '#gate .g-qr{background:#fff;border-radius:1.6vw;padding:1.2vw;width:24vw;height:24vw;box-shadow:0 0 0 .5vw rgba(255,210,63,.6),0 2vw 5vw rgba(0,0,0,.5)}' +
      '#gate .g-qr svg{width:100%;height:100%;display:block}' +
      '#gate .g-code{margin-top:1.4vw;font-size:1.4vw;color:#b3b9e0;font-weight:800}' +
      '#gate .g-code b{display:block;font-family:"Lilita One",Arial,sans-serif;font-weight:400;font-size:3.4vw;letter-spacing:.5vw;color:#fff}' +
      '#gate .g-note{margin-top:1.6vw;font-size:1.25vw;color:#b3b9e0;font-weight:700}' +
      '#gate .g-note b{color:#ffd23f}' +
      '#gate .g-warn{background:rgba(255,77,94,.16);border:2px solid #ff4d5e;border-radius:1vw;padding:1vw 1.4vw;margin:0 0 1.6vw;font-size:1.4vw;font-weight:800}' +
      '#gate .g-ok{font-size:6vw}' +
      '#gate button{margin-top:1.6vw;border:0;border-radius:999px;padding:1.1vw 2.4vw;font:inherit;font-weight:900;font-size:1.6vw;background:#ff4d5e;color:#fff;cursor:pointer}' +
      '#gate button:focus{outline:.3vw solid #22e0d0;outline-offset:.3vw}' +
      '@media (max-aspect-ratio:1/1){#gate .g-in{grid-template-columns:1fr}#gate .g-l{max-width:none;text-align:center}#gate h1{font-size:10vw}#gate h2{font-size:6vw}#gate li{font-size:4vw;text-align:left}#gate li:before{width:7vw;height:7vw}#gate .g-qr{width:60vw;height:60vw;margin:0 auto}#gate .g-code{font-size:4vw}#gate .g-code b{font-size:8vw}#gate .g-note,#gate .g-warn{font-size:3.4vw}#gate button{font-size:4vw;padding:3vw 6vw}}';
    document.head.appendChild(s);
  }

  function show(html) {
    css();
    if (!box) { box = document.createElement('div'); box.id = 'gate'; document.body.appendChild(box); }
    box.innerHTML = html;
    var b = box.querySelector('button'); if (b) b.focus();
  }
  function hide() { if (box) { box.remove(); box = null; } }

  function qrSvg(text) { var q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 8, margin: 2, scalable: true }); }
  function shortHost() { return location.host.replace(/^www\./, ''); }

  var WHY = {
    otra_pantalla: 'Esta licencia se ha abierto en otra pantalla. Solo puede haber una a la vez.',
    sin_licencia: 'La cuenta que autorizó esta pantalla ya no tiene una licencia activa.',
    bloqueado: 'Esta cuenta está bloqueada. Escríbenos si crees que es un error.',
    cerrada_por_dueno: 'El dueño de la licencia cerró el acceso de esta pantalla.',
    admin: 'El acceso de esta pantalla se ha cerrado.'
  };

  function startPairing(why) {
    clearTimeout(pollT);
    var load = window.qrcode ? Promise.resolve() : new Promise(function (ok) { var s = document.createElement('script'); s.src = 'vendor/qrcode.js'; s.onload = ok; document.body.appendChild(s); });
    load.then(function () { return TVS.rpc('tv_pair_start', { p_device: device(), p_device_id: TVS.deviceId() }); }).then(function (p) {
      pair = p;
      var url = TVS.base() + 'cuenta.html?vincular=' + p.code;
      show('<div class="g-in"><div class="g-l">' + (why ? '<div class="g-warn">' + why + '</div>' : '') +
        '<h1>¿Quién lo sabe?</h1><h2>Activa esta pantalla</h2><ol>' +
        '<li>Escanea el código con el móvil con el que compraste el juego.</li>' +
        '<li>Si te lo pide, entra con tu email y el código que te llega.</li>' +
        '<li>Pulsa «Autorizar» y el plató se abre solo.</li></ol>' +
        '<div class="g-note">¿Aún no tienes el juego? Consíguelo en <b>' + shortHost() + '</b></div></div>' +
        '<div><div class="g-qr">' + qrSvg(url) + '</div><div class="g-code">o entra en <b style="font-size:1.6vw;letter-spacing:0">' + shortHost() + '/v</b> y escribe<b>' + p.code + '</b></div></div></div>');
      poll();
    }).catch(function () {
      show('<div><h1>¿Quién lo sabe?</h1><div class="g-warn">No hay conexión con el servidor. Revisa la conexión a Internet de la tele.</div><button onclick="location.reload()">Reintentar</button></div>');
    });
  }

  function poll() {
    pollT = setTimeout(function () {
      TVS.rpc('tv_pair_poll', { p_id: pair.id, p_secret: pair.secret }).then(function (r) {
        if (r.status === 'ok') { setToken(r.token); show('<div><div class="g-ok">✅</div><h2>¡Pantalla activada!</h2></div>'); setTimeout(open, 900); }
        else if (r.status === 'esperando') poll();
        else if (r.status === 'sin_licencia') startPairing('Esa cuenta aún no tiene licencia. Cómprala o canjea un código en tu cuenta.');
        else startPairing();
      }).catch(poll);
    }, 2500);
  }

  function open() {
    hide();
    if (!started) { started = true; onOpen(); }
    clearInterval(beatT);
    beatT = setInterval(check, CHECK_EVERY);
  }

  // Comprueba la llave. Si no hay conexión, deja jugar (la tele no se queda bloqueada por un corte de red).
  function check(first) {
    var t = token();
    if (!t) { if (first) startPairing(); return; }
    TVS.rpc('tv_session_check', { p_token: t }).then(function (r) {
      if (r.ok) { if (first) open(); return; }
      setToken(null);
      clearInterval(beatT);
      startPairing(WHY[r.reason] || '');
    }).catch(function () { if (first) open(); });
  }

  var onOpen = function () {};
  return {
    // Llama a «go» cuando la pantalla puede jugar. Sin Supabase configurado, entra directamente.
    run: function (go) {
      onOpen = go;
      if (!window.TVS || !TVS.on) { started = true; go(); return; }
      check(true);
      document.addEventListener('visibilitychange', function () { if (!document.hidden && started && token()) check(false); });
    },
    token: token,
    logout: function () { var t = token(); setToken(null); if (t && window.TVS && TVS.on) TVS.rpc('tv_session_end', { p_token: t }).catch(function () {}); location.reload(); }
  };
})();
