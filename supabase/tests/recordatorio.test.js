// Pruebas del recordatorio de compra sin terminar (cron-check + recover.ts). Solo contra Supabase LOCAL y servidores simulados.
// Uso: igual que facturas.test.js; necesita ANON_KEY en el entorno.
const F = process.env.FUNCTIONS_URL || 'http://127.0.0.1:54321/functions/v1', A = 'http://127.0.0.1:54321', M = 'http://127.0.0.1:9911';
const { execFileSync } = require('child_process');
const sql = (q) => execFileSync('psql', ['postgresql://postgres:postgres@127.0.0.1:54322/postgres', '-At', '-c', q]).toString().trim();
const ANON = process.env.ANON_KEY;
let ok = 0, bad = 0, n = 0;
const t = (name, c, x = '') => { c ? ok++ : bad++; console.log((c ? '✓ ' : '✗ ') + name + (x ? '  [' + x + ']' : '')); };
const cron = async () => (await fetch(F + '/cron-check', { method: 'POST', headers: { 'x-cron-secret': 'cron123' } })).json();
const mails = async () => (await (await fetch(M + '/calls')).json()).filter((c) => c.mail).map((c) => c.mail);
const reset = () => fetch(M + '/mode?m=ok');
const shop = (recover) => sql(`update settings set value = (value - 'recover') || '${JSON.stringify({ open: true, ...(recover ? { recover } : {}) })}'::jsonb where key='shop'`);
// Crea una persona con una compra a medias. Devuelve email, usuario y pedido.
async function cart({ hours = 4, status = 'pending', billing = { simplified: true, guest: true }, prof = '', session = { status: 'open', payment_status: 'unpaid' }, email } = {}) {
  n++; const em = email || `c${n}-${Date.now()}@example.com`, ref = 'cs_rec_' + Date.now() + '_' + n;
  let u = sql(`select id from profiles where email='${em}'`);
  if (!u) { u = require('crypto').randomUUID(); sql(`insert into auth.users (id,email,aud,role) values ('${u}','${em}','authenticated','authenticated')`); }
  if (prof) sql(`update profiles set ${prof} where id='${u}'`);
  const id = sql(`insert into orders (user_id,email,provider,provider_ref,amount_cents,status,billing,created_at) values ('${u}','${em}','stripe','${ref}',1995,'${status}','${JSON.stringify(billing)}',now()-interval '${hours} hours') returning id`).split('\n')[0];
  await fetch(M + '/stripe-set', { method: 'POST', body: JSON.stringify({ id: ref, amount_total: 1995, metadata: { order_id: id, app: 'tvshow-quien' }, ...session }) });
  return { em, u, id };
}
(async () => {
  sql(`delete from licenses; delete from orders where provider_ref like 'cs_rec_%'`);
  await reset();
  const got = async () => (await mails()).filter((m) => /se quedó a medias/.test(m.subject)).map((m) => m.to);

  shop(null); const a = await cart();
  await cron(); t('Sin configurar: no se envía nada', (await got()).length === 0);
  shop({ enabled: false, audience: 'todos', hours: 3 });
  await cron(); t('Apagado: no se envía nada', (await got()).length === 0);

  shop({ enabled: true, audience: 'permiso', hours: 3 });
  const asked = await cart({ billing: { simplified: true, guest: true, remind: true } }), news = await cart({ prof: 'marketing_ok=true' });
  await cron(); let g = await got();
  t('Solo con permiso: a quien lo pidió y a quien acepta novedades', g.length === 2 && g.includes(asked.em) && g.includes(news.em), g.join());

  await reset(); shop({ enabled: true, audience: 'todos', hours: 3 });
  const no = {
    'recién empezada (2 h)': await cart({ hours: 2 }),
    'de hace más de 48 h': await cart({ hours: 50 }),
    'de quien no quiere correos': await cart({ prof: 'marketing_no=true' }),
    'de un usuario bloqueado': await cart({ prof: 'blocked=true' }),
    'de prueba': await cart({ billing: { test: true } }),
    'fallida': await cart({ status: 'failed' }),
    'con el pago aún procesándose': await cart({ session: { status: 'complete', payment_status: 'unpaid' } }),
    'pagada con aviso perdido': await cart({ session: { status: 'complete', payment_status: 'paid' } }),
  };
  const lic = await cart(); sql(`insert into licenses (user_id, source) values ('${lic.u}','admin')`); no['con licencia'] = lic;
  const old = await cart(); sql(`insert into licenses (user_id, source, active) values ('${old.u}','admin',false)`); no['con licencia retirada'] = old;
  const code = await cart(); sql(`insert into redeem_codes (code, sent_to, sent_at) values ('TVSREC${Date.now()}','${code.em.toUpperCase()}',now())`); no['con un código enviado'] = code;
  const again = await cart({ hours: 5 }); await cart({ hours: 1, email: again.em }); no['reintentada hace una hora'] = again;
  const paid = await cart({ hours: 6 }); await cart({ hours: 5, email: paid.em, status: 'paid' }); no['de quien ya compró en otro pedido'] = paid;
  const canc = await cart({ status: 'cancelled' });
  const twice = await cart({ hours: 8 }); await cart({ hours: 7, email: twice.em });
  await Promise.all([cron(), cron()]); g = await got();
  t('Para todos: pendiente y cancelada reciben el correo', g.includes(a.em) && g.includes(canc.em));
  t('Dos intentos de la misma persona y dos revisiones a la vez: un solo correo', g.filter((x) => x === twice.em).length === 1 && new Set(g).size === g.length);
  for (const [k, v] of Object.entries(no)) t('No se escribe por una compra ' + k, !g.includes(v.em));
  t('…y la pagada con aviso perdido queda pagada', sql(`select status from orders where id='${no['pagada con aviso perdido'].id}'`) === 'paid');
  t('No se repite a quien ya lo recibió', !g.includes(asked.em));
  const m = (await mails()).find((x) => x.to === a.em);
  t('El correo lleva el enlace de baja y el de compra', m.html.includes('/baja.html?p=' + a.id) && m.html.includes('/cuenta.html?'));
  await reset(); await cron(); t('La siguiente revisión no envía nada', (await got()).length === 0);

  const rpc = (f, b) => fetch(A + '/rest/v1/rpc/' + f, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const r = await rpc('recover_optout', { p_order: canc.id });
  t('La baja funciona sin iniciar sesión', r.ok && sql(`select marketing_no and not marketing_ok from profiles where id='${canc.u}'`) === 't');
  t('La baja con un pedido inexistente no dice nada', (await rpc('recover_optout', { p_order: '00000000-0000-0000-0000-000000000000' })).status === r.status);
  t('El navegador no puede ver los pedidos pendientes', !(await rpc('_recover_candidates', {})).ok);
  shop(null);
  console.log(`\n${ok} correctas, ${bad} fallidas`); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
