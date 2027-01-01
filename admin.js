// Panel de administración de tvshow.es: resumen, usuarios, pedidos, códigos de licencia y ajustes.
// Todo pasa por funciones del servidor que comprueban que quien llama es administrador.
(function () {
  var C = window.TVSHOW_CONFIG || {};
  var main = document.getElementById('main'), modal = document.getElementById('modal');
  var who = document.getElementById('who'), logoutBtn = document.getElementById('logout'), pwBtn = document.getElementById('pwBtn');
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var money = function (cents) { return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format((cents || 0) / 100); };
  var date = function (d, short) { return d ? new Date(d).toLocaleString('es-ES', short ? { day: 'numeric', month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'; };
  var $ = function (s, root) { return (root || document).querySelector(s); };
  var $$ = function (s, root) { return Array.prototype.slice.call((root || document).querySelectorAll(s)); };

  if (!C.supabaseUrl || !C.supabaseKey) { main.innerHTML = '<div class="card"><h2>Falta conectar Supabase</h2><p class="muted">Rellena supabaseUrl y supabaseKey en config.js.</p></div>'; return; }
  var sb = supabase.createClient(C.supabaseUrl, C.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'tvs-admin-auth' } });

  async function rpc(name, args) { var r = await sb.rpc(name, args || {}); if (r.error) throw r.error; return r.data; }
  async function fn(name, body) {
    var r = await sb.functions.invoke(name, { body: body });
    if (r.error) { var d = null; try { d = await r.error.context.json(); } catch (e) {} throw new Error((d && (d.detail || d.error)) || r.error.message); }
    return r.data;
  }
  function busy(btn, on) { if (!btn) return; btn.disabled = on; if (on) { btn.dataset.t = btn.innerHTML; btn.innerHTML = '<span class="spin"></span>'; } else if (btn.dataset.t) btn.innerHTML = btn.dataset.t; }
  function note(el, text, kind) { if (el) el.innerHTML = text ? '<div class="msg ' + (kind || 'err') + '">' + esc(text) + '</div>' : ''; }
  function openModal(html, small) { modal.innerHTML = '<div class="modal"><div class="box' + (small ? ' sm' : '') + '"><button class="x" data-x>×</button>' + html + '</div></div>'; $('.modal', modal).onclick = function (e) { if (e.target.classList.contains('modal') || e.target.hasAttribute('data-x')) closeModal(); }; }
  function closeModal() { modal.innerHTML = ''; }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });
  function download(name, text) { var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' })); a.download = name; a.click(); }
  var csv = function (rows) { return rows.map(function (r) { return r.map(function (v) { v = v == null ? '' : String(v); return /[";\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(';'); }).join('\n'); };

  // ------------------------------------------------------------ acceso
  function loginView(err) {
    who.textContent = ''; logoutBtn.classList.add('hidden'); pwBtn.classList.add('hidden');
    main.innerHTML = '<div class="card" style="max-width:460px;margin:40px auto"><h2>Acceso de administración</h2>' + (err ? '<div class="msg err">' + esc(err) + '</div>' : '') +
      '<form id="fl"><div class="f"><label>Email</label><input id="em" type="email" autocomplete="username" required></div>' +
      '<div class="f"><label>Contraseña</label><input id="pw" type="password" autocomplete="current-password" required></div><div id="ml"></div>' +
      '<button class="btn full">Entrar</button></form><p class="small center"><button class="link" id="otp">Entrar con un código por email</button></p></div>';
    $('#fl').onsubmit = async function (e) {
      e.preventDefault(); var b = this.querySelector('button'); busy(b, true);
      var r = await sb.auth.signInWithPassword({ email: $('#em').value.trim(), password: $('#pw').value });
      busy(b, false);
      if (r.error) return note($('#ml'), 'Email o contraseña incorrectos.');
      start();
    };
    $('#otp').onclick = async function () {
      var em = $('#em').value.trim(); if (!em) return note($('#ml'), 'Escribe tu email.');
      var r = await sb.functions.invoke('codigo', { body: { email: em, crear: false } });
      if (r.error) { var d = null; try { d = await r.error.context.json(); } catch (e) {} return note($('#ml'), { espera_un_minuto: 'Espera un minuto antes de pedir otro código.', demasiados_codigos: 'Demasiados códigos. Prueba dentro de un rato.' }[d && d.error] || 'No se ha podido enviar el código.'); }
      main.innerHTML = '<div class="card" style="max-width:460px;margin:40px auto"><h2>Código enviado</h2><p class="muted">Escribe el código que te ha llegado a ' + esc(em) + '. Si no lo ves en un par de minutos, mira en Spam o Correo no deseado.</p><form id="fc"><div class="f"><input id="cd" class="code-in" inputmode="numeric" autocomplete="one-time-code" required></div><div id="mc"></div><button class="btn full">Entrar</button></form></div>';
      $('#fc').onsubmit = async function (e) {
        e.preventDefault();
        var v = await sb.auth.verifyOtp({ email: em, token: $('#cd').value.replace(/\D/g, ''), type: 'email' });
        if (v.error) return note($('#mc'), 'Código incorrecto o caducado.');
        start();
      };
    };
  }

  async function start() {
    var s = await sb.auth.getSession();
    if (!s.data.session) return loginView();
    var ok = false; try { ok = await rpc('is_admin'); } catch (e) {}
    if (!ok) { await sb.auth.signOut(); return loginView('Esta cuenta no tiene acceso de administración.'); }
    who.textContent = s.data.session.user.email;
    logoutBtn.classList.remove('hidden'); pwBtn.classList.remove('hidden');
    var me = await rpc('my_account');
    shell();
    if (me.profile.must_change_password) passwordModal(true);
  }
  logoutBtn.onclick = async function () { await sb.auth.signOut(); loginView(); };
  pwBtn.onclick = function () { passwordModal(false); };

  function passwordModal(forced) {
    openModal('<h2>' + (forced ? 'Elige tu contraseña' : 'Cambiar contraseña') + '</h2>' + (forced ? '<p class="muted">Estás usando la contraseña temporal. Pon una tuya antes de seguir.</p>' : '') +
      '<form id="fpw"><div class="f"><label>Nueva contraseña (mínimo 10 caracteres)</label><input id="p1" type="password" autocomplete="new-password" minlength="10" required></div>' +
      '<div class="f"><label>Repítela</label><input id="p2" type="password" autocomplete="new-password" required></div><div id="mpw"></div><button class="btn">Guardar</button></form>', true);
    if (forced) { var x = $('[data-x]', modal); if (x) x.remove(); $('.modal', modal).onclick = null; }
    $('#fpw').onsubmit = async function (e) {
      e.preventDefault();
      if ($('#p1').value.length < 10) return note($('#mpw'), 'Mínimo 10 caracteres.');
      if ($('#p1').value !== $('#p2').value) return note($('#mpw'), 'Las dos contraseñas no coinciden.');
      var b = this.querySelector('button'); busy(b, true);
      var r = await sb.auth.updateUser({ password: $('#p1').value });
      busy(b, false);
      if (r.error) return note($('#mpw'), r.error.message);
      await rpc('clear_must_change_password');
      closeModal();
    };
  }

  // ------------------------------------------------------------ estructura
  var TABS = [['resumen', '📊 Resumen'], ['usuarios', '👥 Usuarios'], ['pedidos', '🧾 Pedidos'], ['facturas', '📄 Facturas'], ['codigos', '🎁 Códigos de licencia'], ['ajustes', '⚙️ Ajustes']];
  var tab = (location.hash.slice(1) || 'resumen');
  function shell() {
    main.innerHTML = '<nav class="tabs">' + TABS.map(function (t) { return '<button data-tab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</nav><section id="view"></section>';
    $$('[data-tab]').forEach(function (b) { b.onclick = function () { go(b.dataset.tab); }; });
    go(TABS.some(function (t) { return t[0] === tab; }) ? tab : 'resumen');
  }
  function go(t) {
    tab = t; history.replaceState(null, '', '#' + t);
    $$('[data-tab]').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === t); });
    $('#view').innerHTML = '<div class="card center"><span class="spin"></span></div>';
    ({ resumen: viewSummary, usuarios: viewUsers, pedidos: viewOrders, facturas: viewInvoices, codigos: viewCodes, ajustes: viewSettings })[t]().catch(function (e) { $('#view').innerHTML = '<div class="msg err">' + esc(e.message) + '</div>'; });
  }

  // ------------------------------------------------------------ resumen
  async function viewSummary() {
    var s = await rpc('admin_stats'), u = s.usage;
    var kpi = function (v, l, alert) { return '<div class="kpi' + (alert ? ' alert' : '') + '"><b>' + v + '</b><span>' + l + '</span></div>'; };
    var bar = function (label, a, b, fmt) { var p = Math.min(100, Math.round(100 * a / b)); return '<div style="margin:0 0 14px"><div class="row" style="justify-content:space-between"><b>' + label + '</b><span class="muted small">' + (fmt ? fmt(a) : a) + ' de ' + (fmt ? fmt(b) : b) + ' (' + p + ' %)</span></div><div class="bar"><i class="' + (p >= 80 ? 'hi' : '') + '" style="width:' + Math.max(1, p) + '%"></i></div></div>'; };
    var mb = function (x) { return (x / 1048576).toFixed(0) + ' MB'; };
    $('#view').innerHTML = '<div class="kpis">' +
      kpi(s.users, 'usuarios registrados') + kpi(s.licenses, 'licencias activas') + kpi(s.licenses_paid, 'compradas') + kpi(s.licenses_code, 'por código') +
      kpi(money(s.revenue_cents), 'ingresos totales (' + s.orders_paid + ' pedidos)') + kpi(money(s.revenue_30d_cents), 'ingresos últimos 30 días') +
      kpi(s.codes_free, 'códigos libres') + kpi(s.codes_sent || 0, 'códigos enviados sin usar') + kpi(s.screens_24h, 'pantallas jugando (24 h)') +
      kpi(s.invoice_errors, 'pedidos sin factura', s.invoice_errors > 0) + kpi(s.suspicious, 'cuentas con muchos aparatos', s.suspicious > 0) + '</div>' +
      (s.invoice_errors ? '<div class="msg err">Hay ' + s.invoice_errors + ' pedido(s) pagados sin factura. <button class="link" id="goInv">Revisarlos</button></div>' : '') +
      (s.suspicious ? '<div class="msg info">Hay ' + s.suspicious + ' cuenta(s) que han usado muchos aparatos distintos en 30 días (posible cuenta compartida). <button class="link" id="goSus">Verlas</button></div>' : '') +
      '<div class="card"><h3>Uso del plan gratuito</h3><p class="small muted">Si algo pasa del 80 %, se envía un aviso a ' + esc(C.contactEmail || 'info@homerlin.com') + ' cada día que siga así (como mucho cada 3 días).</p>' +
      bar('Base de datos (Supabase)', u.db_bytes, u.db_limit_bytes, mb) + bar('Usuarios activos del mes (Supabase)', u.mau, u.mau_limit) +
      '<div style="margin:0 0 14px"><div class="row" style="justify-content:space-between"><b>Correos por Piensa Solutions (SMTP)</b><span class="muted small">' + (u.smtp_today || 0) + ' hoy · ' + (u.smtp_month || 0) + ' este mes</span></div><p class="small muted" style="margin:4px 0 0">Es el envío principal. No cuenta para el límite de Resend.</p></div>' +
      bar('Correos hoy por Resend (respaldo)', u.emails_today, u.emails_day_limit) + bar('Correos del mes por Resend (respaldo)', u.emails_month, u.emails_month_limit) +
      '<p class="small muted">El tráfico de Supabase (5 GB al mes) apenas se usa: el juego se sirve desde GitHub Pages y solo pasan por Supabase las comprobaciones de licencia.</p></div>';
    var gi = $('#goInv'); if (gi) gi.onclick = function () { ordersFilter = 'sin_factura'; go('pedidos'); };
    var gs = $('#goSus'); if (gs) gs.onclick = function () { usersFilter = 'sospechosos'; go('usuarios'); };
  }

  // ------------------------------------------------------------ usuarios
  var usersFilter = 'todos', usersSearch = '', usersPage = 0, PAGE = 50;
  async function viewUsers() {
    $('#view').innerHTML = '<div class="card"><div class="tools"><input id="us" type="search" placeholder="Buscar por email, nombre, NIF o teléfono" value="' + esc(usersSearch) + '">' +
      '<select id="uf">' + [['todos', 'Todos'], ['con_licencia', 'Con licencia'], ['sin_licencia', 'Sin licencia'], ['regalo', 'Con código de regalo'], ['sospechosos', 'Muchos aparatos'], ['bloqueados', 'Bloqueados']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === usersFilter ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>' +
      '<button class="btn sm turq" id="newU">+ Crear usuario</button><button class="btn ghost sm" id="expU">Exportar CSV</button></div><div id="ut"></div></div>';
    var t; $('#us').oninput = function () { clearTimeout(t); t = setTimeout(function () { usersSearch = $('#us').value; usersPage = 0; loadUsers(); }, 300); };
    $('#uf').onchange = function () { usersFilter = this.value; usersPage = 0; loadUsers(); };
    $('#newU').onclick = createUserModal;
    $('#expU').onclick = async function () {
      var r = await rpc('admin_users', { p_search: usersSearch, p_filter: usersFilter, p_limit: 200, p_offset: 0 });
      download('usuarios.csv', csv([['email', 'nombre', 'licencia', 'origen', 'aparatos_30d', 'activaciones_30d', 'ultimo_juego', 'alta']].concat(r.rows.map(function (u) { return [u.email, u.bill_name, u.license ? 'sí' : 'no', u.source, u.screens_30d, u.activations_30d, u.last_play, u.created_at]; }))));
    };
    await loadUsers();
  }
  async function loadUsers() {
    var r = await rpc('admin_users', { p_search: usersSearch, p_filter: usersFilter, p_limit: PAGE, p_offset: usersPage * PAGE });
    var src = { stripe: 'Stripe', paypal: 'PayPal', code: 'Código', admin: 'Admin' };
    $('#ut').innerHTML = '<div class="tbl"><table><thead><tr><th>Email</th><th>Nombre</th><th>Licencia</th><th>Aparatos (30 d)</th><th>Último juego</th><th>Alta</th></tr></thead><tbody>' +
      (r.rows.length ? r.rows.map(function (u) {
        return '<tr class="click" data-u="' + u.id + '"><td><b>' + esc(u.email) + '</b>' + (u.is_admin ? ' <span class="pill y">admin</span>' : '') + (u.blocked ? ' <span class="pill r">bloqueado</span>' : '') + '</td><td>' + esc(u.bill_name || '') + '</td>' +
          '<td>' + (u.license ? '<span class="pill g">activa · ' + (src[u.source] || '') + '</span>' : u.source ? '<span class="pill r">quitada</span>' : '<span class="pill">no</span>') + '</td>' +
          '<td title="' + u.activations_30d + ' activaciones en 30 días">' + u.screens_30d + (u.suspicious ? ' <span class="pill r">⚠ revisar</span>' : '') + '</td><td>' + date(u.last_play, true) + '</td><td>' + date(u.created_at, true) + '</td></tr>';
      }).join('') : '<tr><td colspan="6" class="muted center">Sin resultados</td></tr>') + '</tbody></table></div>' + pager(r.total, usersPage, function (p) { usersPage = p; loadUsers(); });
    $$('[data-u]').forEach(function (tr) { tr.onclick = function () { userModal(tr.dataset.u); }; });
    bindPager();
  }
  var pagerCb = null;
  function pager(total, page, cb) {
    pagerCb = cb; var pages = Math.ceil(total / PAGE);
    return '<div class="pager"><span class="muted small">' + total + ' en total</span>' + (pages > 1 ? '<button class="btn ghost sm" data-pg="' + (page - 1) + '"' + (page <= 0 ? ' disabled' : '') + '>‹</button><span class="small">' + (page + 1) + ' / ' + pages + '</span><button class="btn ghost sm" data-pg="' + (page + 1) + '"' + (page >= pages - 1 ? ' disabled' : '') + '>›</button>' : '') + '</div>';
  }
  function bindPager() { $$('[data-pg]').forEach(function (b) { b.onclick = function () { pagerCb(+b.dataset.pg); }; }); }

  function createUserModal() {
    openModal('<h2>Crear usuario</h2><p class="muted small">Para dar acceso a alguien sin que tenga que registrarse. Entrará con su email y el código que le llegue.</p><form id="fcu"><div class="f"><label>Email</label><input id="cu" type="email" required></div><label class="check"><input type="checkbox" id="cl" checked> Darle la licencia de por vida</label><div id="mcu"></div><button class="btn">Crear</button></form>', true);
    $('#fcu').onsubmit = async function (e) {
      e.preventDefault(); var b = this.querySelector('button'); busy(b, true);
      try { var r = await fn('admin', { action: 'create_user', email: $('#cu').value, license: $('#cl').checked }); closeModal(); userModal(r.id); loadUsers(); }
      catch (err) { busy(b, false); note($('#mcu'), err.message); }
    };
  }

  async function userModal(id) {
    openModal('<div class="center"><span class="spin"></span></div>');
    var d = await rpc('admin_user', { p_id: id }), p = d.profile, L = d.license;
    var f = function (k, label, type) { return '<div class="f"><label>' + label + '</label><input data-k="' + k + '" type="' + (type || 'text') + '" value="' + esc(p[k] || '') + '"></div>'; };
    var log = { compra: 'Compra', codigo: 'Canjeó código', codigo_fallido: 'Código incorrecto', pantalla_qr: 'Activó pantalla (QR)', pantalla_directo: 'Activó pantalla (directo)', admin_edito: 'Editado por admin', licencia_dada: 'Licencia concedida', licencia_quitada: 'Licencia retirada' };
    openModal('<h2 style="word-break:break-all">' + esc(p.email) + '</h2><p class="muted small">Alta ' + date(p.created_at) + ' · último acceso a la cuenta ' + date(d.auth && d.auth.last_sign_in_at) + '</p>' +
      '<div class="card" style="background:rgba(7,11,30,.4)"><div class="row" style="justify-content:space-between"><div><h3 style="margin:0">Licencia</h3>' +
      (L ? (L.active ? '<span class="pill g">Activa</span> <span class="small muted">desde ' + date(L.created_at) + ' · ' + esc(L.source) + (L.code ? ' · ' + esc(L.code) : '') + '</span>' : '<span class="pill r">Retirada</span> <span class="small muted">' + esc(L.revoked_reason || '') + '</span>') : '<span class="pill">Sin licencia</span>') + '</div>' +
      (L && L.active ? '<button class="btn sm danger" id="licOff">Quitar licencia</button>' : '<button class="btn sm turq" id="licOn">Dar licencia</button>') + '</div></div>' +
      '<h3>Datos</h3><form id="fu"><div class="grid2"><div class="f"><label>Tipo</label><select data-k="bill_type"><option value="F"' + (p.bill_type !== 'J' ? ' selected' : '') + '>Particular</option><option value="J"' + (p.bill_type === 'J' ? ' selected' : '') + '>Empresa</option></select></div>' + f('bill_doc', 'NIF / CIF') + '</div>' +
      f('bill_name', 'Nombre o razón social') + f('bill_address', 'Dirección') + '<div class="grid2">' + f('bill_zip', 'CP') + f('bill_city', 'Población') + f('bill_province', 'Provincia') + f('bill_country', 'País (código de 3 letras)') + '</div>' +
      f('phone', 'Teléfono', 'tel') + '<div class="f"><label>Notas internas</label><textarea data-k="notes" rows="2">' + esc(p.notes || '') + '</textarea></div>' +
      '<label class="check"><input type="checkbox" data-k="blocked"' + (p.blocked ? ' checked' : '') + '> Bloqueado (no puede jugar ni comprar)</label>' +
      '<label class="check"><input type="checkbox" data-k="is_admin"' + (p.is_admin ? ' checked' : '') + '> Administrador</label>' +
      '<div id="mu"></div><button class="btn">Guardar cambios</button></form>' +
      '<h3 style="margin-top:22px">Pantallas</h3>' + (d.screens.length ? '<ul class="list">' + d.screens.map(function (s) { return '<li><span><span class="dot' + (s.revoked_at ? ' off' : '') + '"></span>' + esc(s.device || '—') + ' <span class="small muted">· ' + esc(s.via) + ' · ' + date(s.created_at) + ' → ' + date(s.last_seen) + (s.revoked_reason ? ' · ' + esc(s.revoked_reason) : '') + '</span></span></li>'; }).join('') + '</ul><button class="btn ghost sm" id="closeS">Cerrar todas sus pantallas</button>' : '<p class="muted">Ninguna.</p>') +
      '<h3 style="margin-top:22px">Pedidos</h3>' + (d.orders.length ? '<ul class="list">' + d.orders.map(function (o) { return '<li><span>Nº ' + o.number + ' · ' + money(o.amount_cents) + ' · ' + esc(o.provider) + ' · <b>' + esc(o.status) + '</b> <span class="small muted">' + date(o.created_at) + '</span></span><span>' + (o.invoice_url ? '<a target="_blank" rel="noopener" href="' + esc(o.invoice_url) + '">' + esc(o.invoice_number) + '</a>' : esc(o.invoice_number || '')) + '</span></li>'; }).join('') + '</ul>' : '<p class="muted">Ninguno.</p>') +
      '<details style="margin-top:18px"><summary class="muted" style="cursor:pointer">Actividad (' + d.log.length + ')</summary><ul class="list small">' + d.log.map(function (a) { return '<li><span>' + esc(log[a.kind] || a.kind) + (a.detail ? ' · <span class="muted">' + esc(a.detail) + '</span>' : '') + '</span><span class="muted">' + date(a.created_at) + '</span></li>'; }).join('') + '</ul></details>' +
      '<div class="danger-zone"><h3 style="color:#ff8794">Eliminar usuario</h3><p class="small muted">Borra la cuenta, su licencia y sus pantallas. Los pedidos y facturas se conservan por obligación fiscal (sin enlace a la cuenta). No se puede deshacer.</p><button class="btn sm danger" id="del">Eliminar usuario…</button></div>');

    $('#fu').onsubmit = async function (e) {
      e.preventDefault(); var b = this.querySelector('button'), patch = {};
      $$('[data-k]', this).forEach(function (el) { patch[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value.trim(); });
      busy(b, true);
      try { await rpc('admin_update_user', { p_id: id, p: patch }); busy(b, false); note($('#mu'), 'Guardado.', 'okm'); loadUsers(); }
      catch (err) { busy(b, false); note($('#mu'), err.message); }
    };
    var on = $('#licOn'); if (on) on.onclick = async function () { busy(on, true); await rpc('admin_set_license', { p_id: id, p_active: true }); userModal(id); loadUsers(); };
    var off = $('#licOff'); if (off) off.onclick = async function () { var why = prompt('Motivo para quitar la licencia (se guarda en su historial):', 'reembolso'); if (why == null) return; busy(off, true); await rpc('admin_set_license', { p_id: id, p_active: false, p_reason: why }); userModal(id); loadUsers(); };
    var cs = $('#closeS'); if (cs) cs.onclick = async function () { busy(cs, true); await rpc('admin_close_screens', { p_id: id }); userModal(id); };
    $('#del').onclick = function () { deleteModal(id, p.email); };
  }

  function deleteModal(id, email) {
    openModal('<h2>⚠️ Eliminar usuario</h2><p>Vas a eliminar <b>' + esc(email) + '</b>. Perderá su cuenta y su licencia. <b>No se puede deshacer.</b></p>' +
      '<form id="fd"><div class="f"><label>Para confirmar, escribe su email</label><input id="dc" autocomplete="off" placeholder="' + esc(email) + '"></div><div id="md"></div>' +
      '<div class="row"><button type="button" class="btn ghost" data-x>Cancelar</button><button class="btn danger" id="dgo" disabled>Eliminar definitivamente</button></div></form>', true);
    $('[data-x]', $('#fd')).onclick = function () { userModal(id); };
    $('#dc').oninput = function () { $('#dgo').disabled = this.value.trim().toLowerCase() !== email.toLowerCase(); };
    $('#fd').onsubmit = async function (e) {
      e.preventDefault(); var b = $('#dgo'); busy(b, true);
      try { await fn('admin', { action: 'delete_user', id: id, confirm: $('#dc').value }); closeModal(); loadUsers(); }
      catch (err) { busy(b, false); note($('#md'), err.message); }
    };
  }

  // ------------------------------------------------------------ pedidos
  var ordersFilter = 'todos', ordersSearch = '', ordersPage = 0;
  async function viewOrders() {
    $('#view').innerHTML = '<div class="card"><div class="tools"><input id="os" type="search" placeholder="Buscar por email, nº de pedido, factura o nombre" value="' + esc(ordersSearch) + '">' +
      '<select id="of">' + [['todos', 'Todos'], ['paid', 'Pagados'], ['sin_factura', 'Pagados sin factura'], ['pending', 'Pendientes'], ['cancelled', 'Cancelados'], ['failed', 'Fallidos'], ['refunded', 'Reembolsados']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === ordersFilter ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>' +
      '<button class="btn ghost sm" id="expO">Exportar CSV</button></div><div id="ot"></div></div>';
    var t; $('#os').oninput = function () { clearTimeout(t); t = setTimeout(function () { ordersSearch = $('#os').value; ordersPage = 0; loadOrders(); }, 300); };
    $('#of').onchange = function () { ordersFilter = this.value; ordersPage = 0; loadOrders(); };
    $('#expO').onclick = async function () {
      var r = await rpc('admin_orders', { p_search: ordersSearch, p_status: ordersFilter, p_limit: 500, p_offset: 0 });
      download('pedidos.csv', csv([['numero', 'fecha', 'email', 'nombre', 'nif', 'importe', 'metodo', 'estado', 'factura', 'referencia']].concat(r.rows.map(function (o) { return [o.number, o.created_at, o.email, o.billing.simplified ? 'factura simplificada' : o.billing.bill_name, o.billing.bill_doc, (o.amount_cents / 100).toFixed(2).replace('.', ','), o.provider, o.status, o.invoice_number, o.provider_ref]; }))));
    };
    await loadOrders();
  }
  async function loadOrders() {
    var r = await rpc('admin_orders', { p_search: ordersSearch, p_status: ordersFilter, p_limit: PAGE, p_offset: ordersPage * PAGE });
    var st = { paid: '<span class="pill g">pagado</span>', pending: '<span class="pill">pendiente</span>', cancelled: '<span class="pill">cancelado</span>', failed: '<span class="pill r">fallido</span>', refunded: '<span class="pill y">reembolsado</span>' };
    $('#ot').innerHTML = '<div class="tbl"><table><thead><tr><th>Nº</th><th>Fecha</th><th>Cliente</th><th>Importe</th><th>Pago</th><th>Estado</th><th>Factura</th></tr></thead><tbody>' +
      (r.rows.length ? r.rows.map(function (o) {
        var inv = o.invoice_number ? (o.invoice_url ? '<a target="_blank" rel="noopener" href="' + esc(o.invoice_url) + '">' + esc(o.invoice_number) + '</a>' : esc(o.invoice_number))
          : o.status === 'paid' ? '<span class="pill r" title="' + esc(o.invoice_error || '') + '">sin factura</span> <button class="btn ghost sm" data-inv="' + o.id + '">Reintentar</button>' : '';
        return '<tr><td class="mono">' + o.number + '</td><td>' + date(o.created_at) + '</td><td><b>' + esc(o.email) + '</b><br><span class="small muted">' + (o.billing.simplified ? 'Factura simplificada' : esc(o.billing.bill_name || '') + ' · ' + esc(o.billing.bill_doc || '')) + '</span></td><td>' + money(o.amount_cents) + '</td><td>' + esc(o.provider) + '</td><td>' + (st[o.status] || o.status) + (o.recover_sent_at ? '<br><span class="small muted">recordatorio ' + date(o.recover_sent_at, true) + '</span>' : '') + (o.recover_optout_at ? '<br><span class="small muted">no quiere correos</span>' : '') + '</td><td>' + inv + (o.invoice_error && !o.invoice_number ? '<br><span class="small muted">' + esc(o.invoice_error.slice(0, 120)) + '</span>' : '') + '</td></tr>';
      }).join('') : '<tr><td colspan="7" class="muted center">Sin pedidos</td></tr>') + '</tbody></table></div>' + pager(r.total, ordersPage, function (p) { ordersPage = p; loadOrders(); });
    bindPager();
    $$('[data-inv]').forEach(function (b) {
      b.onclick = async function () {
        busy(b, true);
        try { var r = await fn('admin', { action: 'retry_invoice', id: b.dataset.inv }); if (!r.ok) alert('No emitida: ' + (r.error || r.skipped || r.status || '')); }
        catch (err) { alert(err.message); }
        loadOrders();
      };
    });
  }

  // ------------------------------------------------------------ facturas
  var invFilter = 'todas', invSearch = '', invPage = 0;
  var INV_ST = { pendiente: '<span class="pill">pendiente</span>', emitiendo: '<span class="pill b">emitiendo…</span>', emitida: '<span class="pill g">emitida</span>', error: '<span class="pill r">error</span>', incierta: '<span class="pill y">incierta</span>', anulada: '<span class="pill">anulada</span>' };
  async function viewInvoices() {
    var c = await rpc('admin_invoice_counts');
    $('#view').innerHTML = (c.rechazada ? '<div class="msg err">' + c.rechazada + ' factura(s) rechazadas o aceptadas con errores por Hacienda. Corrige los datos del cliente y pulsa «Reemitir».</div>' : '') + (c.incierta ? '<div class="msg info">⚠️ ' + c.incierta + ' factura(s) con resultado <b>incierto</b> (Facturantia no respondió). Búscalas en Facturantia por su identificador y márcalas como emitidas o no emitidas: no se reintentan solas para no duplicarlas.</div>' : '') +
      (c.sin_factura ? '<div class="msg info">' + c.sin_factura + ' cobro(s) aún sin factura creada (emisión desactivada, solo para administradores o venta fuera de España). La revisión diaria las crea en cuanto se pueda.</div>' : '') +
      '<div class="card"><div class="tools"><input id="is" type="search" placeholder="Buscar por email, identificador, número o nombre" value="' + esc(invSearch) + '">' +
      '<select id="if">' + [['todas', 'Todas'], ['emitida', 'Emitidas'], ['error', 'Con error'], ['incierta', 'Inciertas'], ['pendiente', 'Pendientes'], ['emitiendo', 'Emitiéndose']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === invFilter ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div><div id="it"></div></div>';
    var t; $('#is').oninput = function () { clearTimeout(t); t = setTimeout(function () { invSearch = $('#is').value; invPage = 0; loadInvoices(); }, 300); };
    $('#if').onchange = function () { invFilter = this.value; invPage = 0; loadInvoices(); };
    await loadInvoices();
  }
  async function loadInvoices() {
    var r = await rpc('admin_invoices', { p_search: invSearch, p_status: invFilter, p_limit: PAGE, p_offset: invPage * PAGE });
    $('#it').innerHTML = '<div class="tbl"><table><thead><tr><th>Identificador</th><th>Número</th><th>Pedido</th><th>Cliente</th><th>Tratamiento</th><th>Base</th><th>IVA</th><th>Total</th><th>Estado</th><th></th></tr></thead><tbody>' +
      (r.rows.length ? r.rows.map(function (i) {
        var act = (i.status === 'error' || i.status === 'pendiente') && i.kind === 'rectificativa' ? '<button class="btn ghost sm" data-rretry="' + i.id + '">Reintentar</button>'
          : i.status === 'error' || i.status === 'pendiente' ? '<button class="btn ghost sm" data-iretry="' + i.order_id + '">Reintentar</button>'
          : i.status === 'incierta' ? '<button class="btn ghost sm" data-iresolve="' + i.id + '" data-ext="' + esc(i.external_id) + '">Resolver</button>' : '';
        var aeatBad = i.aeat_status === 'rechazada' || i.aeat_status === 'aceptada_con_errores';
        if (i.status === 'emitida' && aeatBad && i.kind === 'ordinaria' && !i.superseded_by) act = '<button class="btn gold sm" data-ireissue="' + i.id + '" data-num="' + esc(i.number || '') + '" data-order="' + i.order_id + '">Reemitir</button>';
        else if (i.status === 'emitida') act = (i.pdf_ref ? '<button class="btn ghost sm" data-ipdf="' + i.id + '">PDF</button> ' : '') + (i.kind === 'ordinaria' ? '<button class="btn ghost sm" data-irect="' + i.id + '" data-ext="' + esc(i.external_id) + '" data-num="' + esc(i.number || '') + '" data-tot="' + i.total_cents + '">Rectificar</button>' : '');
        return '<tr><td class="mono">' + esc(i.external_id) + (i.kind === 'rectificativa' ? ' <span class="pill y">rect.</span>' : '') + '</td><td>' + (i.number ? esc(i.number) : '—') + '</td>' +
          '<td class="mono">' + i.order_number + '</td><td>' + esc(i.email) + '<br><span class="small muted">' + (i.billing.simplified ? 'Factura simplificada' : esc(i.billing.bill_name || '')) + '</span></td><td class="small">' + treat(i) + '</td><td>' + money(i.base_cents) + '</td><td>' + money(i.tax_cents) + '</td><td><b>' + money(i.total_cents) + '</b></td>' +
          '<td>' + (INV_ST[i.status] || i.status) + (i.superseded_by ? ' <span class="pill">sustituida</span>' : i.aeat_status === 'rechazada' ? ' <span class="pill r">rechazada por Hacienda</span>' : i.aeat_status === 'aceptada_con_errores' ? ' <span class="pill y">Hacienda: con errores</span>' : '') + ' <button class="link small" data-iatt="' + i.id + '">' + i.attempts + ' intento(s)</button>' + (i.last_error ? '<br><span class="small muted">' + esc(i.last_error.slice(0, 140)) + '</span>' : '') + '</td><td>' + act + '</td></tr>';
      }).join('') : '<tr><td colspan="10" class="muted center">Sin facturas</td></tr>') + '</tbody></table></div>' + pager(r.total, invPage, function (p) { invPage = p; loadInvoices(); });
    bindPager();
    $$('[data-iretry]').forEach(function (b) { b.onclick = async function () { busy(b, true); try { var x = await fn('admin', { action: 'retry_invoice', id: b.dataset.iretry }); if (!x.ok) alert('No emitida: ' + (x.error || x.skipped || x.status)); } catch (e) { alert(e.message); } loadInvoices(); }; });
    $$('[data-iatt]').forEach(function (b) { b.onclick = async function () {
      var a = await rpc('admin_invoice_attempts', { p_id: b.dataset.iatt });
      openModal('<h2>Intentos de emisión</h2>' + (a.length ? '<ul class="list small">' + a.map(function (x) { return '<li><span>' + (INV_ST[x.outcome] || esc(x.outcome)) + ' ' + esc(x.message || '') + '</span><span class="muted">' + date(x.at) + (x.http_status ? ' · HTTP ' + x.http_status : '') + '</span></li>'; }).join('') + '</ul>' : '<p class="muted">Aún ninguno.</p>'));
    }; });
    $$('[data-iresolve]').forEach(function (b) { b.onclick = function () { resolveModal(b.dataset.iresolve, b.dataset.ext); }; });
    $$('[data-rretry]').forEach(function (b) { b.onclick = async function () { busy(b, true); try { var x = await fn('admin', { action: 'emit_rect', id: b.dataset.rretry }); if (!x.ok) alert('No emitida: ' + (x.error || x.skipped || x.status)); } catch (e) { alert(e.message); } loadInvoices(); }; });
    $$('[data-ireissue]').forEach(function (b) { b.onclick = async function () {
      if (!confirm('Hacienda rechazó la factura ' + b.dataset.num + '. Se emitirá una factura nueva con los datos fiscales ACTUALES del cliente (corrígelos antes en Usuarios si hace falta) y la original quedará sustituida. ¿Continuar?')) return;
      busy(b, true);
      try { await rpc('admin_reissue_invoice', { p_id: b.dataset.ireissue, p_key: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())) }); var x = await fn('admin', { action: 'retry_invoice', id: b.dataset.order }); if (!x.ok) alert('Creada pero no emitida: ' + (x.error || x.skipped || x.status)); }
      catch (e) { alert(e.message); }
      loadInvoices();
    }; });
    $$('[data-ipdf]').forEach(function (b) { b.onclick = function () { downloadPdf(b, b.dataset.ipdf); }; });
    $$('[data-irect]').forEach(function (b) { b.onclick = function () { rectModal(b.dataset.irect, b.dataset.ext, b.dataset.num, +b.dataset.tot); }; });
  }
  var TREAT = { nacional: 'España', ue_b2b: 'UE empresa (ROI)', ue_oss: 'UE particular (OSS)', fuera_ue: 'Fuera de la UE' };
  function treat(i) {
    if (!i.tax_treatment || (i.status === 'pendiente' && !i.number)) return '<span class="muted">por decidir</span>';
    var t = esc(TREAT[i.tax_treatment] || i.tax_treatment);
    if (i.tax_treatment === 'ue_oss' && i.dest_country) t += '<br><span class="muted">' + esc(i.dest_country) + ' ' + (i.dest_vat_rate || 0) + ' %: ' + money(i.dest_tax_cents || 0) + '</span>';
    if (i.tax_treatment === 'ue_b2b') t += '<br><span class="muted">VIES ' + (i.vies_valid ? 'válido' : 'sin validar') + '</span>';
    return t;
  }
  async function downloadPdf(b, id) {
    busy(b, true);
    try {
      var s = await sb.auth.getSession();
      var r = await fetch(C.supabaseUrl.replace(/\/$/, '') + '/functions/v1/factura', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: C.supabaseKey, Authorization: 'Bearer ' + s.data.session.access_token }, body: JSON.stringify({ id: id }) });
      if (!r.ok) throw new Error('Facturantia no ha devuelto el PDF. Prueba más tarde o descárgalo desde Facturantia.');
      var a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = 'factura.pdf'; a.click();
    } catch (e) { alert(e.message); }
    busy(b, false);
  }
  var MOTIVOS = [['01', 'Número de la factura'], ['02', 'Serie de la factura'], ['03', 'Fecha de expedición'], ['04', 'Nombre o razón social del emisor'], ['05', 'Nombre o razón social del receptor'], ['06', 'Identificación fiscal del emisor'], ['07', 'Identificación fiscal del receptor'], ['08', 'Domicilio del emisor'], ['09', 'Domicilio del receptor'], ['10', 'Detalle de la operación'], ['11', 'Porcentaje impositivo'], ['12', 'Cuota tributaria'], ['13', 'Fecha o periodo'], ['14', 'Clase de factura'], ['15', 'Literales legales'], ['16', 'Base imponible (devolución o descuento)'], ['80', 'Cálculo de cuotas repercutidas'], ['81', 'Cálculo de cuotas retenidas'], ['82', 'Base modificada por devolución de envases'], ['83', 'Base modificada por descuentos y bonificaciones'], ['84', 'Base modificada por resolución firme'], ['85', 'Base modificada por cuotas no satisfechas (concurso)']];
  function rectModal(id, ext, num, total) {
    openModal('<h2>Rectificar factura ' + esc(num || ext) + '</h2><p class="small muted">Se emite una factura rectificativa por diferencias (importe negativo) en la serie rectificativa, enlazada a la original. Úsala para devoluciones. La licencia no se toca: si hay que quitarla, hazlo desde el usuario.</p>' +
      '<form id="frect"><div class="f"><label>Importe a devolver (€, IVA incluido). Máximo ' + money(total) + '</label><input id="ra" type="number" step="0.01" min="0.01" max="' + (total / 100) + '" value="' + (total / 100).toFixed(2) + '"></div>' +
      '<div class="f"><label>Motivo</label><select id="rm">' + MOTIVOS.map(function (m) { return '<option value="' + m[0] + '"' + (m[0] === '16' ? ' selected' : '') + '>' + m[0] + ' · ' + esc(m[1]) + '</option>'; }).join('') + '</select></div>' +
      '<div class="f"><label>Descripción (aparece en la factura)</label><input id="rr" maxlength="200" value="Devolución del importe de la licencia"></div><div id="mrect"></div>' +
      '<button class="btn gold">Emitir rectificativa</button></form>', true);
    var key = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random();
    $('#frect').onsubmit = async function (e) {
      e.preventDefault(); var b = this.querySelector('button');
      var cents = Math.round(+$('#ra').value * 100);
      if (!(cents > 0 && cents <= total)) return note($('#mrect'), 'El importe debe estar entre 0,01 € y ' + money(total) + '.');
      if (!confirm('Se emitirá en Facturantia una rectificativa de -' + money(cents) + '. No se puede deshacer. ¿Seguro?')) return;
      busy(b, true);
      try {
        var rid = await rpc('admin_create_rectificativa', { p_original: id, p_amount_cents: cents, p_motivo: $('#rm').value, p_reason: $('#rr').value.trim(), p_key: key });
        var x = await fn('admin', { action: 'emit_rect', id: rid });
        closeModal(); if (!x.ok) alert('Rectificativa creada pero no emitida: ' + (x.error || x.skipped || x.status) + '. Puedes reintentarla desde la lista.');
        loadInvoices();
      } catch (err) {
        busy(b, false);
        note($('#mrect'), { supera_importe_original: 'Entre todas las rectificativas no se puede devolver más que la factura original.', falta_serie_rectificativa: 'Falta la serie rectificativa en Ajustes → Facturación.', original_no_emitida: 'La factura original no está emitida.', importe_no_valido: 'Importe no válido.' }[err.message] || err.message);
      }
    };
  }
  function resolveModal(id, ext) {
    openModal('<h2>Resolver factura incierta</h2><p>Facturantia no respondió al emitir <b class="mono">' + esc(ext) + '</b>, así que puede que la factura exista. Búscala en Facturantia por ese identificador externo.</p>' +
      '<form id="fres"><div class="f"><label>Si existe, escribe su número</label><input id="rn" placeholder="Número de factura"></div><div id="mres"></div>' +
      '<div class="row"><button class="btn turq" data-yes>Existe: guardar número</button><button type="button" class="btn ghost" id="rno">No existe: permitir reintento</button></div></form>', true);
    $('#fres').onsubmit = async function (e) { e.preventDefault(); try { await rpc('admin_invoice_resolve', { p_id: id, p_exists: true, p_number: $('#rn').value }); closeModal(); loadInvoices(); } catch (err) { note($('#mres'), err.message === 'falta_numero' ? 'Escribe el número.' : err.message); } };
    $('#rno').onclick = async function () { if (!confirm('¿Seguro que NO existe en Facturantia? Si existiera, se duplicaría.')) return; await rpc('admin_invoice_resolve', { p_id: id, p_exists: false }); closeModal(); loadInvoices(); };
  }

  // ------------------------------------------------------------ códigos
  var codesFilter = 'todos', codesSearch = '', codesPage = 0;
  async function viewCodes() {
    $('#view').innerHTML = '<div class="card hl"><h3>🎁 Generar códigos de licencia</h3><p class="small muted">Cada código activa una licencia de por vida sin pagar, una sola vez. Úsalos para regalar o para vender fuera de la web (por ejemplo, en una tienda).</p>' +
      '<form id="fg" class="row"><div style="width:120px"><label>Cuántos</label><input id="gn" type="number" min="1" max="500" value="10"></div><div style="flex:1;min-width:160px"><label>Lote (para agruparlos)</label><input id="gb" placeholder="Navidad 2026"></div><div style="flex:2;min-width:200px"><label>Nota</label><input id="gnote" placeholder="Para quién o dónde se venden"></div><button class="btn gold" style="align-self:flex-end">Generar</button></form><div id="gout"></div></div>' +
      '<div class="card"><div class="tools"><input id="cs" type="search" placeholder="Buscar código, lote, nota, a quién se envió o quién lo usó" value="' + esc(codesSearch) + '">' +
      '<select id="cf">' + [['todos', 'Todos'], ['sin_usar', 'Sin usar (todos)'], ['enviados', 'Enviados y sin usar'], ['libres', 'Libres (sin enviar)'], ['usados', 'Usados'], ['anulados', 'Anulados']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === codesFilter ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>' +
      '<button class="btn ghost sm" id="expC">Exportar CSV</button></div><p class="small muted" id="cc"></p><div id="ct"></div></div>';
    $('#fg').onsubmit = async function (e) {
      e.preventDefault(); var b = this.querySelector('button'); busy(b, true);
      try {
        var codes = await rpc('admin_create_codes', { p_count: +$('#gn').value, p_batch: $('#gb').value, p_note: $('#gnote').value });
        busy(b, false);
        $('#gout').innerHTML = '<div class="msg okm">' + codes.length + ' códigos creados.</div><textarea class="codes-out" readonly>' + codes.join('\n') + '</textarea><div class="row" style="margin-top:10px"><button class="btn sm turq" id="cpy">Copiar</button><button class="btn ghost sm" id="dl">Descargar CSV</button></div>';
        $('#cpy').onclick = function () { navigator.clipboard.writeText(codes.join('\n')); this.textContent = '¡Copiados!'; };
        var batch = $('#gb').value;
        $('#dl').onclick = function () { download('codigos-' + (batch || 'lote').replace(/\W+/g, '-') + '.csv', csv([['codigo', 'lote']].concat(codes.map(function (c) { return [c, batch]; })))); };
        loadCodes();
      } catch (err) { busy(b, false); note($('#gout'), err.message); }
    };
    var t; $('#cs').oninput = function () { clearTimeout(t); t = setTimeout(function () { codesSearch = $('#cs').value; codesPage = 0; loadCodes(); }, 300); };
    $('#cf').onchange = function () { codesFilter = this.value; codesPage = 0; loadCodes(); };
    $('#expC').onclick = async function () {
      var r = await rpc('admin_codes', { p_search: codesSearch, p_filter: codesFilter, p_limit: 1000, p_offset: 0 });
      download('codigos.csv', csv([['codigo', 'lote', 'nota', 'creado', 'enviado_a', 'enviado_el', 'usado', 'usado_por', 'usado_el', 'primera_partida', 'ultima_partida', 'anulado']].concat(r.rows.map(function (c) { return [c.code, c.batch, c.note, c.created_at, c.sent_to, c.sent_at, c.redeemed_at ? 'sí' : 'no', c.redeemed_email, c.redeemed_at, c.first_play, c.last_play, c.revoked ? 'sí' : '']; }))));
    };
    await loadCodes();
  }
  async function loadCodes() {
    var r = await rpc('admin_codes', { p_search: codesSearch, p_filter: codesFilter, p_limit: PAGE, p_offset: codesPage * PAGE }), n = r.counts;
    if (n) $('#cc').innerHTML = '<b>' + n.used + '</b> usados · <b>' + n.sent_unused + '</b> enviados y sin usar · <b>' + n.free + '</b> libres';
    $('#ct').innerHTML = '<div class="tbl"><table><thead><tr><th>Código</th><th>Lote</th><th>Nota</th><th>Creado</th><th>Envío</th><th>Uso</th><th></th></tr></thead><tbody>' +
      (r.rows.length ? r.rows.map(function (c) {
        var sent = c.sent_at ? '<span class="pill y">enviado</span><div class="small">' + (c.sent_to ? esc(c.sent_to) + '<br>' : '') + date(c.sent_at, true) + '</div>' : '<span class="small muted">sin enviar</span>';
        var use = c.redeemed_at ? '<span class="pill g">usado</span><div class="small">' + esc(c.redeemed_email || '') + '<br>Activado: ' + date(c.redeemed_at) + '<br>' + (c.last_play ? 'Última partida: ' + date(c.last_play) : 'Aún no ha abierto el juego') + '</div>' :
          c.revoked ? '<span class="pill r">anulado</span>' : '<span class="pill">sin usar</span>';
        var free = !c.revoked && !c.redeemed_at;
        return '<tr><td class="mono"><b>' + esc(c.code) + '</b></td><td>' + esc(c.batch || '') + '</td><td class="small">' + esc(c.note || '') + '</td><td>' + date(c.created_at, true) + '</td><td>' + sent + '</td><td>' + use + '</td><td><div class="row" style="gap:6px;flex-wrap:nowrap">' + (free ? (c.sent_at ? '<button class="btn ghost sm" data-unsent="' + esc(c.code) + '">Quitar «enviado»</button>' : '<button class="btn sm turq" data-sent="' + esc(c.code) + '">Marcar enviado</button>') + '<button class="btn ghost sm" data-rv="' + esc(c.code) + '">Anular</button>' : '') + '</div></td></tr>';
      }).join('') : '<tr><td colspan="7" class="muted center">Sin códigos</td></tr>') + '</tbody></table></div>' + pager(r.total, codesPage, function (p) { codesPage = p; loadCodes(); });
    bindPager();
    $$('[data-sent]').forEach(function (b) { b.onclick = async function () { var to = prompt('¿A quién se lo has enviado? (opcional)', ''); if (to === null) return; await rpc('admin_mark_code_sent', { p_code: b.dataset.sent, p_sent: true, p_to: to }); loadCodes(); }; });
    $$('[data-unsent]').forEach(function (b) { b.onclick = async function () { if (!confirm('¿Quitar la marca de enviado del código ' + b.dataset.unsent + '? Volverá a aparecer como libre.')) return; await rpc('admin_mark_code_sent', { p_code: b.dataset.unsent, p_sent: false }); loadCodes(); }; });
    $$('[data-rv]').forEach(function (b) { b.onclick = async function () { if (!confirm('¿Anular el código ' + b.dataset.rv + '? Ya no se podrá canjear.')) return; await rpc('admin_revoke_code', { p_code: b.dataset.rv }); loadCodes(); }; });
  }

  // ------------------------------------------------------------ ajustes
  async function viewSettings() {
    var s = await rpc('admin_settings'), P = s.price || {}, S = s.shop || {}, A = s.alerts || {}, I = s.invoicing || {}, R = S.recover || {};
    $('#view').innerHTML =
      '<div class="card"><h3>💶 Precio</h3><form id="fpr"><div class="grid2"><div class="f"><label>Precio normal (€, IVA incluido)</label><input id="pr" type="number" step="0.01" min="0.5" value="' + P.regular + '"></div>' +
      '<div class="f"><label>Precio de oferta (€)</label><input id="po" type="number" step="0.01" min="0.5" value="' + P.offer + '"></div></div>' +
      '<label class="check"><input type="checkbox" id="pa"' + (P.offerActive ? ' checked' : '') + '> Oferta activa (se muestra el precio normal tachado y se cobra el de oferta)</label>' +
      '<div class="grid2"><div class="f"><label>Texto de la oferta</label><input id="pl" value="' + esc(P.offerLabel || '') + '"></div><div class="f"><label>IVA (%)</label><input id="pv" type="number" min="0" max="30" value="' + (P.vatRate == null ? 21 : P.vatRate) + '"></div></div>' +
      '<div class="f"><label>Último día de la oferta (opcional: la web avisa en grande «Oferta solo hasta el…»; el precio se cambia aparte)</label><input id="pu" type="date" value="' + esc(P.offerUntil || '') + '"></div>' +
      '<div id="mpr"></div><button class="btn">Guardar precio</button></form></div>' +
      '<div class="card"><h3>🛒 Tienda</h3><form id="fsh"><label class="check"><input type="checkbox" id="so"' + (S.open ? ' checked' : '') + '> Tienda abierta (si está cerrada, la web dice «¡Ya casi está!» y solo se pueden canjear códigos)</label>' +
      '<label class="check"><input type="checkbox" id="ss"' + (S.stripe !== false ? ' checked' : '') + '> Pago con tarjeta / Apple Pay / Google Pay (Stripe)</label>' +
      '<label class="check"><input type="checkbox" id="sp"' + (S.paypal !== false ? ' checked' : '') + '> Pago con PayPal</label>' +
      '<label class="check"><input type="checkbox" id="sq"' + (S.quickBuy ? ' checked' : '') + '> Compra rápida: por defecto solo se pide el email y se emite una factura simplificada (solo España, hasta 400 €). Quien quiera factura completa marca la casilla y rellena sus datos.</label>' +
      '<label class="check"><input type="checkbox" id="sg"' + (S.guestBuy ? ' checked' : '') + '> Comprar sin registrarse: con la compra rápida activa, quien no ha entrado paga solo con su email y recibe el código de acceso después. Para probarla antes de activarla: abre tvshow.es/cuenta.html?invitado=1 en una ventana privada y paga con el email de un administrador (se cobra el precio de prueba).</label>' +
      '<div class="f"><label>Precio de la compra de prueba (€). Solo la ven los administradores en «Mi cuenta»: emite una factura simplificada real y no cambia su licencia.</label><input id="stp" type="number" step="0.01" min="0.5" value="' + (S.testPrice || 1) + '"></div>' +
      '<div class="f"><label>Nombre del producto (aparece en el pago y en la factura)</label><input id="sn" value="' + esc(S.productName || '') + '"></div><div id="msh"></div><button class="btn">Guardar tienda</button></form></div>' +
      '<div class="card"><h3>📨 Compras sin terminar</h3><form id="frc"><p class="small muted">Un único correo, sin descuento y con enlace de baja, a quien empezó a pagar y no acabó. Sale entre las 9:00 y las 22:00 y nunca a quien ya tiene licencia o código, ni a quien no quiere correos.</p>' +
      '<label class="check"><input type="checkbox" id="rce"' + (R.enabled ? ' checked' : '') + '> Enviar el recordatorio automáticamente</label>' +
      '<div class="grid2"><div class="f"><label>A quién</label><select id="rca"><option value="permiso">Solo a quien lo pide al pagar o acepta novedades</option><option value="todos"' + (R.audience === 'todos' ? ' selected' : '') + '>A todos, salvo quien no quiere correos</option></select></div>' +
      '<div class="f"><label>Horas de espera</label><input id="rch" type="number" min="1" max="24" value="' + (R.hours || 3) + '"></div></div><div id="mrc"></div>' +
      '<div class="row"><button class="btn">Guardar recordatorio</button><button type="button" class="btn ghost sm" id="testRc">Enviarme un ejemplo</button></div></form></div>' +
      '<div class="card"><h3>📄 Facturación (Facturantia)</h3><form id="fin">' +
      '<label class="check"><input type="checkbox" id="ie"' + (I.enabled ? ' checked' : '') + '> Emisión activada</label>' +
      '<label class="check"><input type="checkbox" id="ia"' + (I.admin_only !== false ? ' checked' : '') + '> Solo para compras de administradores (modo de prueba). Las demás quedan pendientes y se pueden emitir a mano.</label>' +
      '<div class="grid2"><div class="f"><label>Prefijo del identificador externo</label><input id="ip" maxlength="3" value="' + esc(I.prefix || 'TV') + '"></div><div class="f"><label>AUID (enlace al PDF)</label><input id="iu" value="' + esc(I.auid || '') + '"></div>' +
      '<div class="f"><label>Serie ordinaria</label><input id="isr" value="' + esc(I.serie || '') + '"></div><div class="f"><label>Serie rectificativa</label><input id="isrr" value="' + esc(I.serie_rect || '') + '"></div></div>' +
      '<label class="check"><input type="checkbox" id="iroi"' + (I.roi ? ' checked' : '') + '> Alta en el ROI (operadores intracomunitarios)</label>' +
      '<label class="check"><input type="checkbox" id="ioss"' + (I.oss ? ' checked' : '') + '> Alta en el OSS (ventanilla única)</label>' +
      '<p class="small muted">España (con Canarias, Ceuta y Melilla): IVA indicado en Precio. Empresas de la UE con NIF-IVA válido en VIES y alta en el ROI: inversión del sujeto pasivo (IVA 0 %). Particulares de la UE con alta en el OSS: no sujeta en España; se guarda el IVA del país de destino para declararlo en el OSS. Fuera de la UE: no sujeta. Los prefijos V, S y H están reservados para tus otras apps.</p><div id="min"></div><button class="btn">Guardar facturación</button></form></div>' +
      '<div class="card"><h3>🇪🇺 IVA de los países de la UE (OSS)</h3><form id="foss"><p class="small muted">Tipo general de cada país, en %. Revísalos cuando cambien.</p><div class="grid4">' +
      Object.keys(s.oss_rates || {}).sort().map(function (k) { return '<div class="f"><label>' + esc(k) + '</label><input data-oss="' + esc(k) + '" type="number" step="0.1" min="0" max="40" value="' + s.oss_rates[k] + '"></div>'; }).join('') +
      '</div><div id="moss"></div><button class="btn">Guardar tipos</button></form></div>' +
      '<div class="card"><h3>⚖️ Textos legales de las facturas</h3><form id="ftx">' +
      [['ue_b2b', 'Empresa de la UE (inversión del sujeto pasivo)'], ['ue_oss', 'Particular de la UE (OSS)'], ['fuera_ue', 'Fuera de la UE']].map(function (k) { return '<div class="f"><label>' + k[1] + '</label><textarea data-tx="' + k[0] + '" rows="2">' + esc((s.tax_texts || {})[k[0]] || '') + '</textarea></div>'; }).join('') +
      '<div id="mtx"></div><button class="btn">Guardar textos</button></form></div>' +
      '<div class="card"><h3>🔔 Avisos</h3><form id="fal"><div class="grid2"><div class="f"><label>Email para avisos de límites</label><input id="ae" type="email" value="' + esc(A.email || '') + '"></div>' +
      '<div class="f"><label>Marcar una cuenta si usa más de este número de aparatos distintos en 30 días</label><input id="am" type="number" min="1" value="' + (A.maxDevices30d || 4) + '"></div></div><div id="mal"></div>' +
      '<div class="row"><button class="btn">Guardar avisos</button><button type="button" class="btn ghost sm" id="testMail">Enviarme un correo de prueba</button></div></form></div>';
    $('#fpr').onsubmit = save('price', function () { return { regular: +$('#pr').value, offer: +$('#po').value, offerActive: $('#pa').checked, offerLabel: $('#pl').value.trim(), offerUntil: $('#pu').value || null, currency: 'EUR', vatIncluded: true, vatRate: +$('#pv').value }; }, '#mpr');
    $('#fsh').onsubmit = save('shop', function () { return S = Object.assign({}, S, { open: $('#so').checked, stripe: $('#ss').checked, paypal: $('#sp').checked, quickBuy: $('#sq').checked, guestBuy: $('#sg').checked, testPrice: +$('#stp').value || 1, productName: $('#sn').value.trim() || '¿Quién lo sabe? · Licencia de por vida' }); }, '#msh');
    $('#frc').onsubmit = save('shop', function () { return S = Object.assign({}, S, { recover: { enabled: $('#rce').checked, audience: $('#rca').value, hours: Math.min(24, Math.max(1, +$('#rch').value || 3)) } }); }, '#mrc');
    $('#testRc').onclick = async function () { var b = this; busy(b, true); try { var r = await fn('admin', { action: 'test_recover' }); note($('#mrc'), r.ok ? 'Ejemplo enviado a tu email.' : 'No se ha podido enviar.', r.ok ? 'okm' : 'err'); } catch (e) { note($('#mrc'), e.message); } busy(b, false); };
    $('#fin').onsubmit = save('invoicing', function () { return { enabled: $('#ie').checked, admin_only: $('#ia').checked, prefix: $('#ip').value.trim().toUpperCase(), auid: $('#iu').value.trim(), serie: $('#isr').value.trim(), serie_rect: $('#isrr').value.trim(), roi: $('#iroi').checked, oss: $('#ioss').checked }; }, '#min');
    $('#foss').onsubmit = save('oss_rates', function () { var o = {}; $$('[data-oss]').forEach(function (i) { o[i.dataset.oss] = +i.value; }); return o; }, '#moss');
    $('#ftx').onsubmit = save('tax_texts', function () { var o = {}; $$('[data-tx]').forEach(function (i) { o[i.dataset.tx] = i.value.trim(); }); return o; }, '#mtx');
    $('#fal').onsubmit = save('alerts', function () { return { email: $('#ae').value.trim() || 'info@homerlin.com', maxDevices30d: +$('#am').value || 4 }; }, '#mal');
    $('#testMail').onclick = async function () { var b = this; busy(b, true); try { var r = await fn('admin', { action: 'test_email' }); note($('#mal'), r.ok ? 'Correo enviado a tu email.' : 'No se ha podido enviar: revisa RESEND_API_KEY y el dominio en Resend.', r.ok ? 'okm' : 'err'); } catch (e) { note($('#mal'), e.message); } busy(b, false); };
  }
  function save(key, read, out) {
    return async function (e) {
      e.preventDefault(); var b = this.querySelector('button'); busy(b, true);
      try { await rpc('admin_save_settings', { p_key: key, p_value: read() }); note($(out), 'Guardado. La web ya lo muestra.', 'okm'); }
      catch (err) { note($(out), { precio_no_valido: 'Revisa los precios.', prefijo_no_valido: 'El prefijo debe ser de 1 a 3 letras mayúsculas.', prefijo_reservado: 'Ese prefijo ya lo usa otra de tus apps.' }[err.message] || err.message); }
      busy(b, false);
    };
  }

  start();
})();
