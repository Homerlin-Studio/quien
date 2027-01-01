// Conexión ligera con el servidor de tvshow.es (Supabase) para la portada y la tele.
// Usa fetch directamente, sin la librería de Supabase, para no cargar la tele.
window.TVS = (function () {
  var C = window.TVSHOW_CONFIG || {};
  var on = !!(C.supabaseUrl && C.supabaseKey);
  function rpc(name, args, jwt) {
    var h = { 'Content-Type': 'application/json', apikey: C.supabaseKey };
    if (jwt) h.Authorization = 'Bearer ' + jwt;
    return fetch(C.supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/' + name, { method: 'POST', headers: h, body: JSON.stringify(args || {}) })
      .then(function (r) { return r.json().then(function (d) { if (!r.ok) { var e = new Error((d && d.message) || r.status); e.status = r.status; throw e; } return d; }); });
  }
  // Ajustes públicos (precio y si la tienda está abierta). Rellena TVSHOW_CONFIG con lo del servidor.
  function settings() {
    if (!on) return Promise.resolve(C);
    return rpc('public_settings').then(function (s) {
      if (s && s.price) C.price = s.price;
      if (s && s.shop) C.shop = s.shop;
      return C;
    }).catch(function () { return C; });
  }
  // Carpeta base de la web (sirve igual en tvshow.es/ que en usuario.github.io/quien/).
  function base() { return location.origin + location.pathname.replace(/[^/]*$/, ''); }
  // Identificador aleatorio de este navegador: distingue aparatos al activar pantallas, para que repetir en
  // la misma tele no cuente como otra. Si no se puede guardar, no se envía ninguno.
  function deviceId() {
    try {
      var k = 'tvs-aparato', id = localStorage.getItem(k);
      if (!id) {
        id = Array.prototype.map.call(crypto.getRandomValues(new Uint8Array(16)), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
        localStorage.setItem(k, id);
        id = localStorage.getItem(k);
      }
      return id;
    } catch (e) { return null; }
  }
  // Último día de la oferta («6 de enero»), o '' si no tiene o ya ha pasado en España (offerUntil = AAAA-MM-DD, inclusive).
  function offerDay(P) {
    var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec((P && P.offerUntil) || '');
    if (!m) return '';
    var today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    if (today > P.offerUntil) return '';
    return +m[3] + ' de ' + ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][m[2] - 1];
  }
  return { on: on, C: C, offerDay: offerDay, rpc: rpc, settings: settings, base: base, deviceId: deviceId };
})();
