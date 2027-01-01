// «Mi cuenta» de tvshow.es: entrar con email + código, comprar la licencia, canjear códigos,
// autorizar la tele (QR) y ver pantallas y facturas.
(function () {
  var C = window.TVSHOW_CONFIG || {};
  var main = document.getElementById('main');
  var who = document.getElementById('who');
  var logoutBtn = document.getElementById('logout');
  if (C.contactEmail) document.getElementById('mail').href = 'mailto:' + C.contactEmail;

  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var money = function (v, cur) { return new Intl.NumberFormat('es-ES', { style: 'currency', currency: cur || 'EUR' }).format(v); };
  var date = function (d) { return d ? new Date(d).toLocaleString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''; };
  var $ = function (s) { return main.querySelector(s); };

  if (!C.supabaseUrl || !C.supabaseKey) {
    main.innerHTML = '<div class="card center"><div class="big-ico">🎬</div><h2>¡Ya casi está!</h2><p class="muted">La tienda abre en unos días.</p><a class="btn gold" href="inicio.html">Volver</a></div>';
    return;
  }
  var sb = supabase.createClient(C.supabaseUrl, C.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'tvs-auth' } });

  // Parámetros: ?vincular=CODIGO (QR de la tele), ?v=1 (pedir el código a mano), vuelta de los pagos.
  var q = new URLSearchParams(location.search);
  var pairCode = (q.get('vincular') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  try { if (pairCode) sessionStorage.setItem('tvs-pair', pairCode); else pairCode = sessionStorage.getItem('tvs-pair') || ''; } catch (e) {}
  var askPair = q.has('v');
  var payRet = q.get('pago'), paypalTok = q.get('paypal') === 'ok' ? q.get('token') : null, orderId = q.get('pedido');
  if (payRet || paypalTok) history.replaceState(null, '', location.pathname + (pairCode ? '?vincular=' + pairCode : ''));

  var acc = null, flash = '';

  function errText(e) {
    var m = (e && (e.message || e.error_description)) || String(e);
    var map = {
      sin_sesion: 'Tu sesión ha caducado. Vuelve a entrar.', tienda_cerrada: 'La tienda aún no está abierta.',
      faltan_datos: 'Faltan datos de facturación.', condiciones: 'Tienes que aceptar las condiciones.',
      compra_rapida_no_disponible: 'La compra rápida no está disponible ahora: marca «Quiero factura completa» y rellena tus datos.',
      ya_tiene_licencia: 'Ya tienes la licencia activa.', metodo_no_disponible: 'Ese método de pago no está disponible ahora.',
      bloqueado: 'Tu cuenta está bloqueada. Escríbenos.',
      espera_un_minuto: 'Ya te hemos enviado un código hace nada. Espera un minuto antes de pedir otro.',
      demasiados_codigos: 'Has pedido demasiados códigos. Prueba dentro de un rato.',
      email_no_valido: 'Revisa el email.', correo_no_enviado: 'No hemos podido enviarte el correo. Prueba en unos minutos.'
    };
    if (map[m]) return map[m];
    if (/rate limit|too many|security purposes/i.test(m)) return 'Has pedido varios códigos seguidos. Espera un minuto y vuelve a intentarlo.';
    if (/expired|invalid/i.test(m)) return 'El código no es correcto o ha caducado. Pide uno nuevo.';
    return 'Algo ha fallado (' + m + '). Inténtalo de nuevo.';
  }
  async function fn(name, body) {
    var r = await sb.functions.invoke(name, { body: body });
    if (r.error) {
      var d = null; try { d = await r.error.context.json(); } catch (e) {}
      var err = new Error((d && d.error) || r.error.message); err.data = d; throw err;
    }
    return r.data;
  }
  async function rpc(name, args) { var r = await sb.rpc(name, args || {}); if (r.error) throw r.error; return r.data; }
  function busy(btn, on) { if (!btn) return; btn.disabled = on; if (on) { btn.dataset.t = btn.innerHTML; btn.innerHTML = '<span class="spin"></span>'; } else if (btn.dataset.t) btn.innerHTML = btn.dataset.t; }
  function msg(el, text, kind) { el.innerHTML = text ? '<div class="msg ' + (kind || 'err') + '">' + text + '</div>' : ''; }

  // Pide el código de acceso a nuestra función (lo envía con Resend). Devuelve { error } como supabase-js.
  async function sendCode(email) {
    var r = await sb.functions.invoke('codigo', { body: { email: email, crear: true } });
    if (!r.error) return {};
    var d = null; try { d = await r.error.context.json(); } catch (e) {}
    return { error: { message: (d && d.error) || r.error.message } };
  }

  // ------------------------------------------------------------ entrar
  function loginView(email) {
    who.textContent = ''; logoutBtn.classList.add('hidden');
    var fl = flash; flash = '';
    main.innerHTML = fl +
      (pairCode ? '<div class="msg info">📺 Entra con tu cuenta para activar la tele.</div>' : '') +
      '<div class="card"><h1>Entra o crea tu cuenta</h1><p class="muted">Sin contraseñas: te enviamos un código a tu email cada vez que entras en un aparato nuevo.</p>' +
      '<form id="f1"><div class="f"><label for="em">Tu email</label><input id="em" type="email" autocomplete="email" inputmode="email" required placeholder="tu@email.com" value="' + esc(email || '') + '"></div>' +
      '<label class="check"><input type="checkbox" id="mk1"> <span class="muted">Quiero recibir novedades, retos nuevos y ofertas de tvshow.es por email (opcional; puedes darte de baja cuando quieras).</span></label>' +
      '<div id="m1"></div><button class="btn full">Enviarme el código</button></form></div>';
    $('#f1').onsubmit = async function (e) {
      e.preventDefault();
      var em = $('#em').value.trim().toLowerCase(), b = e.submitter || this.querySelector('button');
      try { if ($('#mk1').checked) localStorage.setItem('tvs-mkt', '1'); else localStorage.removeItem('tvs-mkt'); } catch (x) {}
      busy(b, true); msg($('#m1'), '');
      var r = await sendCode(em);
      busy(b, false);
      if (r.error) return msg($('#m1'), errText(r.error));
      codeView(em);
    };
  }
  function codeView(email, banner) {
    main.innerHTML = (banner || '') + '<div class="card center"><div class="big-ico">📬</div><h2>Mira tu correo</h2><p class="muted">Te hemos enviado un código a <b>' + esc(email) + '</b>.</p>' +
      '<form id="f2"><div class="f"><input id="cd" class="code-in" inputmode="numeric" autocomplete="one-time-code" maxlength="10" required placeholder="······"></div>' +
      '<div id="m2"></div><button class="btn full">Entrar</button></form>' +
      '<div class="msg info" style="text-align:left;margin-top:16px">📭 <b>¿No te llega?</b> Puede tardar un par de minutos. Mira en <b>Spam</b>, <b>Correo no deseado</b> o <b>Promociones</b>, y busca un correo de <b>info@tvshow.es</b>.</div>' +
      '<p class="small"><button class="btn ghost sm" id="again" disabled>Reenviar código</button></p><p class="small"><button class="link" id="back">Cambiar de email</button></p></div>';
    $('#cd').focus();
    // En cuanto están los 6 dígitos (escritos, pegados o sugeridos por el teclado), entra solo.
    $('#cd').oninput = function () { var v = this.value.replace(/\D/g, ''); if (v.length === 6 && !this.dataset.sent) { this.dataset.sent = '1'; $('#f2').requestSubmit(); } else if (v.length < 6) delete this.dataset.sent; };
    $('#back').onclick = function () { clearInterval(tick); loginView(email); };
    var left = 60, tick;
    function countdown() {
      var b = $('#again'); if (!b) return clearInterval(tick);
      left--; b.disabled = left > 0; b.textContent = left > 0 ? 'Reenviar código (' + left + ' s)' : 'Reenviar código';
      if (left <= 0) clearInterval(tick);
    }
    tick = setInterval(countdown, 1000); countdown();
    $('#again').onclick = async function () {
      var b = this; busy(b, true);
      var r = await sendCode(email);
      busy(b, false);
      msg($('#m2'), r.error ? errText(r.error) : 'Te hemos enviado un código nuevo. Usa el último que te llegue.', r.error ? 'err' : 'info');
      left = 61; clearInterval(tick); tick = setInterval(countdown, 1000); countdown();
    };
    $('#f2').onsubmit = async function (e) {
      e.preventDefault();
      var b = this.querySelector('button'); busy(b, true); msg($('#m2'), '');
      var r = await sb.auth.verifyOtp({ email: email, token: $('#cd').value.replace(/\D/g, ''), type: 'email' });
      busy(b, false);
      if (r.error) return msg($('#m2'), errText(r.error));
      load();
    };
  }

  // ------------------------------------------------------------ compra sin registrarse
  function guestView(ps) {
    who.textContent = ''; logoutBtn.classList.add('hidden');
    acc = { guest: true, profile: {}, shop: ps.shop || {}, price: ps.price || null };
    main.innerHTML = buyView(); bind();
  }
  async function afterGuestPay(email) {
    if (paypalTok) {
      var tok = paypalTok; paypalTok = null;
      main.innerHTML = '<div class="card center"><span class="spin"></span><h2 style="margin-top:14px">Confirmando el pago con PayPal…</h2></div>';
      try { await fn('paypal-capture', { token: tok, pedido: orderId }); payRet = 'ok'; }
      catch (e) { try { sessionStorage.removeItem('tvs-guest'); } catch (x) {} flash = '<div class="msg err">No se ha podido completar el pago con PayPal. No se te ha cobrado nada; puedes intentarlo de nuevo.</div>'; return load(); }
    }
    try { sessionStorage.removeItem('tvs-guest'); } catch (x) {}
    var r = await sendCode(email);
    codeView(email, '<div class="msg okm" style="text-align:left">🎉 <b>¡Pago recibido!</b> Para jugar, entra con el código que te acabamos de enviar a tu email.</div>');
    if (r.error && !/espera_un_minuto/.test(r.error.message)) msg($('#m2'), errText(r.error) + ' Pulsa «Reenviar código».');
  }

  // ------------------------------------------------------------ cuenta
  async function load() {
    var s = await sb.auth.getSession();
    if (!s.data.session) {
      // Vuelta del pago de una compra sin registrarse: se manda el código de acceso para entrar y ver la licencia.
      var ge = ''; try { ge = sessionStorage.getItem('tvs-guest') || ''; } catch (x) {}
      if (ge && (payRet === 'ok' || paypalTok)) return afterGuestPay(ge);
      // Compra sin registrarse (Ajustes › Tienda). ?invitado=1 la enseña aunque esté apagada, para probarla.
      if (!pairCode && !askPair) {
        var ps = null; try { ps = await rpc('public_settings'); } catch (x) {}
        var sh = (ps && ps.shop) || {};
        if (sh.open && sh.quickBuy && (sh.guestBuy || q.has('invitado'))) return guestView(ps);
      }
      return loginView();
    }
    try { acc = await rpc('my_account'); acc.invoices = await rpc('my_invoices').catch(function () { return []; }); } catch (e) { if (/sin_sesion|JWT/i.test(e.message)) { await sb.auth.signOut(); return loginView(); } main.innerHTML = '<div class="msg err">' + errText(e) + '</div>'; return; }
    who.textContent = acc.profile.email; logoutBtn.classList.remove('hidden');
    // Si al registrarse marcó «Quiero recibir novedades», se guarda ahora que ya tiene sesión.
    try { if (localStorage.getItem('tvs-mkt') === '1') { localStorage.removeItem('tvs-mkt'); if (!acc.profile.marketing_ok) { await rpc('set_marketing', { p_ok: true }); acc.profile.marketing_ok = true; } } } catch (x) {}
    if (payRet === 'ok' && !(acc.license && acc.license.active)) return waitPayment();
    if (payRet === 'ok') { payRet = null; trackPurchase(); } // el webhook llegó antes que la persona
    if (paypalTok) return capturePaypal();
    if (payRet === 'cancelado') { flash = '<div class="msg info">Has cancelado el pago. Puedes intentarlo de nuevo cuando quieras.</div>'; payRet = null; }
    render();
  }

  function render() {
    var lic = acc.license && acc.license.active;
    var h = flash; flash = '';
    if (pairCode || askPair) h += pairCard(lic);
    h += lic ? ownerView() : buyView();
    main.innerHTML = h;
    bind();
  }

  function pairCard(lic) {
    if (!lic) return '<div class="card hl"><h3>📺 Activar la tele</h3><p class="muted">Para activar la tele necesitas la licencia. Cómprala o canjea tu código aquí abajo y después podrás autorizarla.</p></div>';
    return '<div class="card hl" id="pairCard"><h2>📺 ¿Activar esta tele?</h2>' +
      (pairCode ? '<p>Vas a abrir el plató en la pantalla con el código <b class="mono" style="font-size:22px;letter-spacing:3px">' + esc(pairCode) + '</b>. Si había otra pantalla abierta con tu licencia, se cerrará.</p>' +
        '<div id="mp"></div><button class="btn full gold" id="approve">✅ Autorizar</button>'
        : '<p class="muted">Escribe el código de 6 letras que se ve en la tele.</p><form id="fp"><div class="f"><input id="pc" class="code-in" maxlength="6" autocapitalize="characters" required placeholder="ABC123"></div><div id="mp"></div><button class="btn full gold">✅ Autorizar</button></form>') +
      '</div>';
  }

  function ownerView() {
    var L = acc.license, src = { stripe: 'compra con tarjeta', paypal: 'compra con PayPal', code: 'código de activación', admin: 'licencia concedida' }[L.source] || '';
    var screens = acc.screens || [], orders = acc.orders || [];
    var host = location.host.replace(/^www\./, '');
    return '<div class="card ok center"><div class="big-ico">🎉</div><h2>Tu licencia de por vida está activa</h2><p class="muted small">Desde el ' + esc(date(L.created_at)) + (src ? ' · ' + src : '') + '</p></div>' +
      '<div class="card"><h3>📺 Jugar en la tele</h3><ol class="steps"><li>En el navegador de la tele (o del ordenador conectado a ella) abre <b>' + esc(host) + '/tv</b></li><li>Escanea con este móvil el QR que aparece.</li><li>Pulsa «Autorizar» y ¡a jugar! Los concursantes se unen con su móvil, sin cuenta.</li></ol>' +
      '<div class="row" style="margin-top:14px"><a class="btn turq" href="#" id="playHere">▶ Jugar en este aparato</a><button class="btn ghost sm" id="typeCode">Tengo el código de la tele</button></div>' +
      '<p class="small muted">Solo puede haber una pantalla abierta a la vez con tu licencia: al abrir otra, la anterior se cierra.</p></div>' +
      '<div class="card"><h3>Pantallas recientes</h3>' + (screens.length ? '<ul class="list">' + screens.map(function (s) {
        return '<li><span><span class="dot' + (s.active ? '' : ' off') + '"></span><b>' + esc(s.device || 'Pantalla') + '</b><br><span class="small muted">Activada ' + esc(date(s.created_at)) + ' · último uso ' + esc(date(s.last_seen)) + '</span></span>' +
          (s.active ? '<button class="btn ghost sm" data-close="' + s.id + '">Cerrar</button>' : '<span class="small muted">cerrada</span>') + '</li>';
      }).join('') + '</ul>' : '<p class="muted">Aún no has abierto el plató en ninguna pantalla.</p>') + '</div>' +
      (orders.length ? '<div class="card"><h3>Mis pedidos y facturas</h3><ul class="list">' + orders.map(function (o) {
        var inv = (acc.invoices || []).filter(function (i) { return i.order_number === o.number; });
        return '<li style="flex-wrap:wrap"><span><b>Pedido nº ' + o.number + '</b> · ' + money(o.amount_cents / 100) + '<br><span class="small muted">' + esc(date(o.created_at)) + (o.status === 'refunded' ? ' · reembolsado' : '') + '</span></span><span>' +
          (inv.length ? inv.map(function (i) {
            return i.status === 'emitida' ? '<button class="btn ghost sm" data-pdf="' + i.id + '">' + (i.kind === 'rectificativa' ? 'Rectificativa ' : 'Factura ') + esc(i.number || '') + ' ⬇</button>' : '<span class="small muted">' + (i.kind === 'rectificativa' ? 'rectificativa' : 'factura') + ' en preparación</span>';
          }).join(' ') : '<span class="small muted">factura en preparación</span>') + '</span></li>';
      }).join('') + '</ul></div>' : '') +
      newsCard() + billingCard(true) + testCard();
  }
  // Compra de prueba (solo administradores): cobra el precio de prueba con factura simplificada real y no toca la licencia.
  function testCard() {
    if (!acc.profile.is_admin) return '';
    var shop = acc.shop || {}, P = priceInfo().P, tp = Number(shop.testPrice) || 1;
    return '<div class="card"><h3>🧪 Compra de prueba (solo administradores)</h3><p class="small muted">Nadie más ve esto. Cobra ' + money(tp, P.currency) + ' y emite una factura simplificada real en Facturantia, aunque la compra rápida esté apagada para los clientes. Tu licencia no cambia. Después puedes reembolsarla en Stripe o PayPal y hacer la rectificativa desde el panel.</p>' +
      '<div id="mt"></div><div class="row">' + (shop.stripe !== false ? '<button class="btn sm" data-test="stripe">Probar con tarjeta</button>' : '') + (shop.paypal !== false ? '<button class="btn ghost sm" data-test="paypal">Probar con PayPal</button>' : '') + '</div></div>';
  }
  // Los compradores reciben novedades salvo que se hayan opuesto; el resto, solo si lo han pedido.
  function newsOn() { var p = acc.profile, L = acc.license; return !!(p.marketing_ok || (L && L.active && (L.source === 'stripe' || L.source === 'paypal') && !p.marketing_no)); }
  function newsCard() {
    return '<div class="card"><h3>📬 Novedades por email</h3><label class="check"><input type="checkbox" id="mkt2"' + (newsOn() ? ' checked' : '') + '> <span>Quiero recibir novedades, retos nuevos y ofertas de tvshow.es.</span></label><div id="mn" class="small muted"></div></div>';
  }

  function priceInfo() {
    var P = acc.price || C.price || {};
    var offer = P.offerActive !== false && P.offer > 0 && P.offer < P.regular;
    return { P: P, offer: offer, cur: offer ? P.offer : P.regular };
  }

  function buyView() {
    var pi = priceInfo(), P = pi.P, shop = acc.shop || {};
    var open = shop.open !== false && (shop.stripe !== false || shop.paypal !== false);
    var q = quick(), g = !!acc.guest, day = pi.offer && TVS.offerDay ? TVS.offerDay(P) : '';
    var head = '<span class="tag">' + esc(pi.offer ? (P.offerLabel || 'Oferta') : 'Licencia de por vida') + '</span>' +
      '<h1 style="margin-top:10px">Tu concurso en la tele, para siempre</h1>' +
      '<div class="price">' + (pi.offer ? '<s>' + money(P.regular, P.currency) + '</s>' : '') + '<b>' + money(pi.cur, P.currency) + '</b><span class="muted small">' + (P.vatIncluded === false ? 'IVA no incluido' : 'IVA incluido') + ' · pago único</span></div>' +
      (day ? '<p style="margin:10px 0 0;font-family:\'Lilita One\',Arial,sans-serif;font-size:26px;line-height:1.1;color:#ffd23f">Oferta solo hasta el ' + day + '</p>' : '') +
      '<ul class="steps" style="margin-top:12px"><li>Hasta 10 concursantes con su móvil, sin descargas.</li><li>Miles de preguntas en tres niveles a la vez y retos de voz, movimiento y cámara.</li><li>Sin suscripción: pagas una vez y es tuyo.</li></ul>';
    var terms = '<label class="check" id="termsBox"><input type="checkbox" id="terms"> <span>Acepto las <a href="legal.html#condiciones" target="_blank">condiciones</a> y la <a href="legal.html#privacidad" target="_blank">privacidad</a>, y quiero la licencia al instante (al activarse se pierde el derecho de desistimiento).</span></label>';
    var buttons = open ? '<div id="mb"></div><div style="display:grid;gap:12px">' +
        (shop.stripe !== false ? '<button class="btn full gold" data-pay="stripe">💳 Pagar ' + money(pi.cur, P.currency) + ' con tarjeta, Apple Pay o Google Pay</button>' : '') +
        (shop.paypal !== false ? '<button class="btn full paypal" data-pay="paypal">Pagar con <b>PayPal</b></button>' : '') + '</div>' +
        '<p class="small muted center">🔒 Pago seguro con Stripe o PayPal. Tu licencia se activa al momento.</p>'
      : '<div class="msg info">🎬 La tienda abre en unos días. Si tienes un código de activación de licencia, ya puedes usarlo.</div>';
    var nomkt = acc.profile.marketing_ok ? '' : '<label class="check small"><input type="checkbox" id="nomkt"' + (acc.profile.marketing_no ? ' checked' : '') + '> <span class="muted">No quiero recibir novedades ni ofertas por email.</span></label>';
    // Recordatorio de compra sin terminar (Ajustes › Compras sin terminar): casilla para pedirlo, o aviso si va a todos.
    var rec = shop.recover || {};
    var remind = !open || !rec.enabled ? '' : rec.audience === 'todos' ? '<p class="small muted">Si no terminas la compra, te enviaremos un único recordatorio por email.</p>'
      : '<label class="check small"><input type="checkbox" id="remind"> <span class="muted">Si no termino la compra, enviadme un recordatorio por email (solo uno).</span></label>';
    var redeem = '<form id="fr"><div class="f"><input id="rc" class="mono" style="font-size:20px;letter-spacing:2px;text-transform:uppercase" placeholder="TVS-XXXX-XXXX-XXXX" required autocapitalize="characters"></div><div id="mr"></div><button class="btn full turq">Activar mi licencia</button></form>';
    if (!q) return '<div class="card hl">' + head + '</div>' +
      '<div class="card"><h3>Datos para la factura</h3><p class="small muted">Los necesitamos para emitir tu factura.</p>' + billingForm() + terms + remind + nomkt + buttons + '</div>' +
      '<div class="card"><h3>🔑 ¿Tienes un código de activación de licencia?</h3><p class="small muted">Escríbelo aquí y tu licencia se activa al momento.</p>' + redeem + '</div>' + testCard();
    if (g) return '<div class="card hl">' + head +
      '<div class="f" style="margin-top:14px"><label for="gem">Tu email (ahí te llega la licencia)</label><input id="gem" type="email" autocomplete="email" inputmode="email" required placeholder="tu@email.com"></div>' +
      terms + remind + buttons + nomkt +
      '<p class="small muted">Te enviamos una factura simplificada. ¿Necesitas factura completa con tus datos? <button class="link" data-login>Entra con tu email</button> antes de pagar.</p></div>' +
      '<div class="card center"><h3 style="margin-top:0">🔑 ¿Ya tienes cuenta o un código de activación de licencia?</h3><p class="small muted">Entra con tu email para jugar o para activar tu código.</p><button class="btn full turq" data-login>Entrar con mi email</button></div>';
    // Compra rápida: todo en una tarjeta, con los botones de pago justo debajo del precio. La factura completa y el código de regalo, plegados.
    return '<div class="card hl">' + head +
      '<label class="check small"><input type="checkbox" id="fullInv"' + (hasBilling() ? ' checked' : '') + '> <span class="muted">Necesito factura completa con mis datos (empresa, autónomo o fuera de España). Si no, te enviamos una factura simplificada.</span></label>' +
      '<div id="fullBox"' + (hasBilling() ? '' : ' class="hidden"') + '>' + billingForm() + '</div>' + terms + remind + buttons + nomkt + '</div>' +
      '<details class="card"><summary style="cursor:pointer;font-weight:900">🔑 ¿Tienes un código de activación de licencia?</summary><div style="margin-top:14px">' + redeem + '</div></details>' + testCard();
  }

  // Compra rápida (ajuste de la tienda): sin datos fiscales, con factura simplificada. Solo España y hasta 400 €.
  function quick() { var shop = acc.shop || {}; return shop.quickBuy === true && priceInfo().cur <= 400; }
  function hasBilling() { var p = acc.profile || {}; return !!(p.bill_name && p.bill_doc && p.bill_address); }
  function fullInvoice() { if (acc.guest) return false; var c = $('#fullInv'); return !quick() || !c || c.checked; }

  // ------------------------------------------------------------ datos de facturación
  // Todos los países, con el nombre en español y ordenados (se guarda el código ISO-3 que pide Facturantia).
  var COUNTRIES = (function () {
    var dn = null; try { dn = new Intl.DisplayNames(['es'], { type: 'region' }); } catch (e) {}
    return (window.TVS_PAISES || [['ESP', 'ES']]).map(function (p) { var n = p[1]; try { n = dn ? dn.of(p[1]) : p[1]; } catch (e) {} return [p[0], n]; })
      .sort(function (a, b) { return a[0] === 'ESP' ? -1 : b[0] === 'ESP' ? 1 : a[1].localeCompare(b[1], 'es'); });
  })();
  var EU = ['AUT', 'BEL', 'BGR', 'HRV', 'CYP', 'CZE', 'DNK', 'EST', 'FIN', 'FRA', 'DEU', 'GRC', 'HUN', 'IRL', 'ITA', 'LVA', 'LTU', 'LUX', 'MLT', 'NLD', 'POL', 'PRT', 'ROU', 'SVK', 'SVN', 'SWE'];
  var PROV = ['', 'Araba/Álava', 'Albacete', 'Alicante', 'Almería', 'Ávila', 'Badajoz', 'Illes Balears', 'Barcelona', 'Burgos', 'Cáceres', 'Cádiz', 'Castellón', 'Ciudad Real', 'Córdoba', 'A Coruña', 'Cuenca', 'Girona', 'Granada', 'Guadalajara', 'Gipuzkoa', 'Huelva', 'Huesca', 'Jaén', 'León', 'Lleida', 'La Rioja', 'Lugo', 'Madrid', 'Málaga', 'Murcia', 'Navarra', 'Ourense', 'Asturias', 'Palencia', 'Las Palmas', 'Pontevedra', 'Salamanca', 'Santa Cruz de Tenerife', 'Cantabria', 'Segovia', 'Sevilla', 'Soria', 'Tarragona', 'Teruel', 'Toledo', 'Valencia', 'Valladolid', 'Bizkaia', 'Zamora', 'Zaragoza', 'Ceuta', 'Melilla'];

  function billingForm() {
    var p = acc.profile;
    var v = function (k) { return esc(p[k] || ''); };
    return '<form id="fb" autocomplete="on"><div class="grid2"><div class="f"><label>Factura a nombre de</label><select id="b_type"><option value="F"' + (p.bill_type !== 'J' ? ' selected' : '') + '>Particular / autónomo</option><option value="J"' + (p.bill_type === 'J' ? ' selected' : '') + '>Empresa</option></select></div>' +
      '<div class="f"><label for="b_doc" id="b_docl">NIF / NIE</label><input id="b_doc" value="' + v('bill_doc') + '" autocapitalize="characters" required></div></div>' +
      '<div class="f"><label for="b_name" id="b_namel">Nombre y apellidos</label><input id="b_name" maxlength="50" autocomplete="name" value="' + v('bill_name') + '" required></div>' +
      '<div class="f"><label for="b_addr">Dirección</label><input id="b_addr" maxlength="50" autocomplete="street-address" value="' + v('bill_address') + '" required></div>' +
      '<div class="grid2"><div class="f"><label for="b_zip">Código postal</label><input id="b_zip" maxlength="10" autocomplete="postal-code" inputmode="numeric" value="' + v('bill_zip') + '" required></div>' +
      '<div class="f"><label for="b_city">Población</label><input id="b_city" maxlength="50" autocomplete="address-level2" value="' + v('bill_city') + '" required></div></div>' +
      '<div class="grid2"><div class="f"><label for="b_prov">Provincia</label><input id="b_prov" maxlength="50" autocomplete="address-level1" list="provs" value="' + v('bill_province') + '" required><datalist id="provs">' + PROV.slice(1).map(function (x) { return '<option value="' + x + '">'; }).join('') + '</datalist></div>' +
      '<div class="f"><label for="b_country">País</label><select id="b_country" autocomplete="country">' + COUNTRIES.map(function (c) { return '<option value="' + c[0] + '"' + ((p.bill_country || 'ESP') === c[0] ? ' selected' : '') + '>' + c[1] + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="f" id="vatBox"><label for="b_vat">NIF-IVA intracomunitario (VAT), si la empresa lo tiene</label><input id="b_vat" value="' + v('bill_vat_eu') + '" autocapitalize="characters" placeholder="FR12345678901"><span class="small muted">Lo comprobamos en el sistema europeo VIES.</span></div>' +
      '<div class="f"><label for="b_phone">Teléfono (opcional, por si hay algún problema con el pedido)</label><input id="b_phone" type="tel" autocomplete="tel" value="' + v('phone') + '"></div></form>';
  }
  function billingCard() {
    return '<details class="card"><summary style="cursor:pointer;font-weight:900">Mis datos de facturación</summary><div style="margin-top:14px">' + billingForm() +
      '<div id="mb"></div><button class="btn sm" id="saveB">Guardar</button></div></details>';
  }
  function validDoc(doc, country, type) {
    doc = doc.toUpperCase().replace(/[\s.-]/g, '');
    if (country !== 'ESP') return doc.length >= 3;
    var L = 'TRWAGMYFPDXBNJZSQVHLCKE';
    if (/^\d{8}[A-Z]$/.test(doc)) return L[+doc.slice(0, 8) % 23] === doc[8];
    if (/^[XYZ]\d{7}[A-Z]$/.test(doc)) return L[+('XYZ'.indexOf(doc[0]) + doc.slice(1, 8)) % 23] === doc[8];
    if (/^[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]$/.test(doc)) return true; // CIF de empresa
    if (/^[KLM]\d{7}[A-Z]$/.test(doc)) return type === 'F';
    return false;
  }
  function readBilling() {
    var g = function (id) { var el = $('#' + id); return el ? el.value.trim() : ''; };
    var doc = g('b_doc').toUpperCase().replace(/[\s.-]/g, ''), country = g('b_country') || 'ESP';
    return {
      bill_type: g('b_type'), bill_name: g('b_name'), bill_doc: doc, bill_doc_type: country === 'ESP' ? (/^[XYZ]/.test(doc) ? 'nie' : 'nif') : '04',
      bill_vat_eu: g('b_type') === 'J' && EU.indexOf(country) >= 0 ? g('b_vat').toUpperCase().replace(/[^A-Z0-9]/g, '') : '',
      bill_address: g('b_addr'), bill_zip: g('b_zip'), bill_city: g('b_city'), bill_province: g('b_prov'), bill_country: country, phone: g('b_phone')
    };
  }
  function checkBilling(b) {
    var bad = [];
    if (!b.bill_name) bad.push('b_name');
    if (!validDoc(b.bill_doc, b.bill_country, b.bill_type)) bad.push('b_doc');
    if (!b.bill_address) bad.push('b_addr');
    if (!b.bill_zip || (b.bill_country === 'ESP' && !/^(0[1-9]|[1-4]\d|5[0-2])\d{3}$/.test(b.bill_zip))) bad.push('b_zip');
    if (!b.bill_city) bad.push('b_city');
    if (!b.bill_province) bad.push('b_prov');
    main.querySelectorAll('#fb input').forEach(function (i) { i.classList.toggle('bad', bad.indexOf(i.id) >= 0); });
    return bad;
  }
  function bindBilling() {
    var t = $('#b_type'), zip = $('#b_zip');
    if (!t) return;
    var lab = function () {
      var j = t.value === 'J', es = $('#b_country').value === 'ESP';
      $('#b_namel').textContent = j ? 'Razón social' : 'Nombre y apellidos';
      $('#b_docl').textContent = es ? (j ? 'CIF / NIF' : 'NIF / NIE') : (j ? 'Número de identificación fiscal' : 'Documento de identidad o pasaporte');
      $('#vatBox').classList.toggle('hidden', !(j && EU.indexOf($('#b_country').value) >= 0));
    };
    t.onchange = lab; $('#b_country').onchange = lab; lab();
    var fi = $('#fullInv'); if (fi) fi.onchange = function () { $('#fullBox').classList.toggle('hidden', !fi.checked); if (fi.checked) { var n = $('#b_name'); if (n) n.focus(); } };
    zip.oninput = function () { if ($('#b_country').value === 'ESP' && /^\d{5}$/.test(zip.value)) { var p = PROV[+zip.value.slice(0, 2)]; if (p) $('#b_prov').value = p; } };
  }

  // ------------------------------------------------------------ acciones
  function bind() {
    bindBilling();
    ['mkt2'].forEach(function (id) {
      var c = $('#' + id); if (!c) return;
      c.onchange = async function () {
        var n = $('#mn');
        try { await rpc('set_marketing', { p_ok: c.checked }); acc.profile.marketing_ok = c.checked; acc.profile.marketing_no = !c.checked; if (n) n.textContent = c.checked ? '¡Hecho! Te avisaremos de las novedades.' : 'Hecho: ya no te enviaremos novedades.'; }
        catch (e) { c.checked = !c.checked; if (n) n.textContent = errText(e); }
      };
    });
    var ap = $('#approve'); if (ap) ap.onclick = function () { approve(pairCode, ap); };
    var fp = $('#fp'); if (fp) fp.onsubmit = function (e) { e.preventDefault(); approve($('#pc').value, fp.querySelector('button')); };
    var tc = $('#typeCode'); if (tc) tc.onclick = function () { askPair = true; pairCode = ''; render(); window.scrollTo(0, 0); var i = $('#pc'); if (i) i.focus(); };
    var ph = $('#playHere'); if (ph) ph.onclick = async function (e) {
      e.preventDefault(); busy(ph, true);
      try {
        var r = await rpc('tv_session_self', { p_device: deviceName(), p_device_id: TVS.deviceId() });
        if (!r.ok) throw new Error(r.reason);
        localStorage.setItem('tvs-tv-token', r.token);
        location.href = './?tv=1';
      } catch (err) { busy(ph, false); alert(errText(err)); }
    };
    main.querySelectorAll('[data-pdf]').forEach(function (b) { b.onclick = function () { downloadPdf(b.dataset.pdf, b); }; });
    main.querySelectorAll('[data-close]').forEach(function (b) {
      b.onclick = async function () { busy(b, true); await rpc('my_screen_close', { p_id: b.dataset.close }); acc = await rpc('my_account'); render(); };
    });
    var sbtn = $('#saveB'); if (sbtn) sbtn.onclick = async function () {
      var b = readBilling(); if (checkBilling(b).length) return msg($('#mb'), 'Revisa los campos marcados en rojo.');
      busy(sbtn, true); await rpc('save_billing', { p: b }); busy(sbtn, false); msg($('#mb'), 'Datos guardados.', 'okm');
    };
    bindLogin();
    main.querySelectorAll('[data-pay]').forEach(function (b) { b.onclick = function () { pay(b.dataset.pay, b); }; });
    main.querySelectorAll('[data-test]').forEach(function (b) {
      b.onclick = async function () { // sin píxel de Meta: no es una venta
        busy(b, true);
        try { var r = await fn('checkout', { provider: b.dataset.test, test: true, simplified: true, terms: true }); location.href = r.url; }
        catch (e) { busy(b, false); msg($('#mt'), errText(e)); }
      };
    });
    var fr = $('#fr'); if (fr) fr.onsubmit = async function (e) {
      e.preventDefault(); var b = fr.querySelector('button'); busy(b, true); msg($('#mr'), '');
      try {
        var r = await rpc('redeem_code', { p_code: $('#rc').value });
        if (!r.ok) { busy(b, false); return msg($('#mr'), { formato: 'El código tiene este aspecto: TVS-XXXX-XXXX-XXXX.', no_existe: 'Ese código no existe o está anulado.', usado: 'Ese código ya se ha usado.' }[r.reason] || 'No se ha podido canjear.'); }
        acc = await rpc('my_account'); flash = '<div class="msg okm">🎁 ¡Código canjeado! Tu licencia ya está activa.</div>'; render(); window.scrollTo(0, 0);
      } catch (err) { busy(b, false); msg($('#mr'), errText(err)); }
    };
  }

  function bindLogin() { main.querySelectorAll('[data-login]').forEach(function (b) { b.onclick = function () { var e = $('#gem'); loginView(e ? e.value.trim() : ''); }; }); }

  // El PDF lo descarga el servidor (sin enlaces con datos de acceso) y llega aquí como archivo.
  async function downloadPdf(id, btn) {
    busy(btn, true);
    try {
      var s = await sb.auth.getSession();
      var r = await fetch(C.supabaseUrl.replace(/\/$/, '') + '/functions/v1/factura', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: C.supabaseKey, Authorization: 'Bearer ' + s.data.session.access_token }, body: JSON.stringify({ id: id }) });
      if (!r.ok) throw new Error('pdf');
      var a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = 'factura.pdf'; a.click();
    } catch (e) { alert('La factura aún no está disponible para descargar. Inténtalo en unos minutos o escríbenos.'); }
    busy(btn, false);
  }

  async function approve(code, btn) {
    code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) return msg($('#mp'), 'El código de la tele tiene 6 caracteres.');
    busy(btn, true); msg($('#mp'), '');
    try {
      var r = await rpc('tv_pair_approve', { p_code: code });
      if (!r.ok) { busy(btn, false); return msg($('#mp'), { no_existe: 'No encontramos ese código. Revisa lo que pone en la tele.', caducado: 'El código ha caducado. La tele mostrará uno nuevo: vuelve a escanearlo.', ya_usado: 'Ese código ya se ha usado.', sin_licencia: 'Tu cuenta aún no tiene licencia.' }[r.reason] || 'No se ha podido autorizar.'); }
      pairCode = ''; askPair = false; try { sessionStorage.removeItem('tvs-pair'); } catch (e) {}
      history.replaceState(null, '', location.pathname);
      acc = await rpc('my_account');
      flash = '<div class="msg okm">✅ ¡Hecho! Mira la tele: el plató se abre en unos segundos.</div>';
      render(); window.scrollTo(0, 0);
    } catch (e) { busy(btn, false); msg($('#mp'), errText(e)); }
  }

  function wantsReminder() { var c = $('#remind'); return !!(c && c.checked); }
  async function pay(provider, btn) {
    var full = fullInvoice(), b = full ? readBilling() : null, m = $('#mb');
    if (full && checkBilling(b).length) return msg(m, 'Revisa los datos de facturación marcados en rojo.');
    if (!$('#terms').checked) { var tb = $('#termsBox'); tb.classList.add('need'); tb.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(function () { tb.classList.remove('need'); }, 1600); return msg(m, 'Marca la casilla de las condiciones para pagar.'); }
    if (b) b.terms = true;
    if (acc.guest) {
      var ge = ($('#gem').value || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(ge)) { $('#gem').classList.add('bad'); $('#gem').focus(); return msg(m, 'Escribe tu email: ahí te llega la licencia.'); }
      busy(btn, true); msg(m, '');
      try {
        var nm0 = $('#nomkt');
        var rg = await fn('checkout', { provider: provider, email: ge, simplified: true, terms: true, nomkt: !!(nm0 && nm0.checked), remind: wantsReminder() });
        try { sessionStorage.setItem('tvs-guest', ge); } catch (x) {}
        if (window.TVSPixel) { TVSPixel.track('InitiateCheckout', Object.assign(pixelData(), { payment_method: provider })); if (TVSPixel.active()) await new Promise(function (ok) { setTimeout(ok, 400); }); }
        location.href = rg.url;
      } catch (e) {
        busy(btn, false);
        if (e.message === 'email_con_licencia') { msg(m, 'Ese email ya tiene la licencia. <button class="link" data-login>Entra con tu email</button> para jugar.', 'info'); return bindLogin(); }
        msg(m, errText(e));
      }
      return;
    }
    // Comprador: recibirá novedades salvo que marque «No quiero» (null = sin oponerse, sin pedirlo expresamente).
    var nm = $('#nomkt'); if (nm && nm.checked !== !!acc.profile.marketing_no) { try { await rpc('set_marketing', { p_ok: nm.checked ? false : null }); acc.profile.marketing_no = nm.checked; } catch (x) {} }
    busy(btn, true); msg(m, '');
    try {
      // Factura completa: se guardan los datos fiscales. Compra rápida: no se toca el perfil (factura simplificada).
      if (full) await rpc('save_billing', { p: b });
      var r = await fn('checkout', full ? { provider: provider, remind: wantsReminder() } : { provider: provider, simplified: true, terms: true, remind: wantsReminder() });
      if (window.TVSPixel) {
        TVSPixel.track('InitiateCheckout', Object.assign(pixelData(), { payment_method: provider }));
        if (TVSPixel.active()) await new Promise(function (ok) { setTimeout(ok, 400); }); // que salga antes de ir a la pasarela
      }
      location.href = r.url;
    } catch (e) { busy(btn, false); msg(m, errText(e)); }
  }

  // Píxel de Meta (pixel.js; solo envía si se aceptaron las cookies). Producto único: la licencia.
  function pixelData() {
    var pi = priceInfo();
    return { value: pi.cur, currency: pi.P.currency || 'EUR', content_ids: ['quien-lo-sabe'], content_type: 'product', num_items: 1 };
  }
  // Compra confirmada: una sola vez por pedido, aunque se recargue la página (eventID = nº de pedido).
  function trackPurchase() {
    if (!window.TVSPixel || !(acc.license && acc.license.active) || acc.profile.is_admin) return; // las pruebas de administración no cuentan como venta
    var id = 'compra-' + (orderId || 'sin-pedido'), k = 'tvs-px-' + id;
    try { if (localStorage.getItem(k)) return; localStorage.setItem(k, '1'); } catch (e) {}
    TVSPixel.track('Purchase', pixelData(), id);
  }

  // Vuelta de Stripe: el pago se confirma por webhook; esperamos a que la licencia aparezca.
  async function waitPayment() {
    main.innerHTML = '<div class="card center"><span class="spin"></span><h2 style="margin-top:14px">Confirmando tu pago…</h2><p class="muted">Solo tarda unos segundos.</p></div>';
    for (var i = 0; i < 30; i++) {
      await new Promise(function (r) { setTimeout(r, 2000); });
      acc = await rpc('my_account');
      // Compra de prueba de un administrador: no activa licencia, así que se reconoce por el pedido pagado.
      if (acc.profile.is_admin && (acc.orders || []).some(function (o) { return o.status === 'paid' && Date.now() - new Date(o.created_at) < 30 * 60000; })) {
        payRet = null; var o = acc.orders[0];
        flash = '<div class="msg okm">🧪 Compra de prueba recibida: pedido nº ' + o.number + (o.invoice_number ? ' · factura ' + esc(o.invoice_number) : ' · la factura se está emitiendo') + '. Puedes verla en el panel de administración.</div>';
        return render();
      }
      if (acc.license && acc.license.active) { payRet = null; trackPurchase(); flash = '<div class="msg okm">🎉 ¡Pago recibido! Te hemos enviado la confirmación por email.</div>'; return render(); }
    }
    payRet = null;
    flash = '<div class="msg info">Tu pago se está procesando. En cuanto se confirme, la licencia se activará sola y te llegará un email. Puedes recargar esta página en un minuto.</div>';
    render();
  }
  async function capturePaypal() {
    var tok = paypalTok; paypalTok = null;
    main.innerHTML = '<div class="card center"><span class="spin"></span><h2 style="margin-top:14px">Confirmando el pago con PayPal…</h2></div>';
    try {
      await fn('paypal-capture', { token: tok, pedido: orderId });
      acc = await rpc('my_account');
      trackPurchase();
      flash = '<div class="msg okm">🎉 ¡Pago recibido! Te hemos enviado la confirmación por email.</div>';
    } catch (e) {
      flash = '<div class="msg err">No se ha podido completar el pago con PayPal. No se te ha cobrado nada; puedes intentarlo de nuevo.</div>';
    }
    render();
  }

  function deviceName() {
    var u = navigator.userAgent;
    return (/iPad/.test(u) ? 'iPad' : /iPhone/.test(u) ? 'iPhone' : /Android/.test(u) ? 'Android' : /Macintosh/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Ordenador Windows' : 'Navegador') + ' (directo)';
  }

  logoutBtn.onclick = async function () { await sb.auth.signOut(); acc = null; loginView(); };
  load();
})();
