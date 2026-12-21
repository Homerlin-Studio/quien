// Cuando un pago se confirma: pedido pagado, licencia activa, factura en Facturantia y correo al cliente.
// Es idempotente: si Stripe o PayPal avisan dos veces, no se duplica nada.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { issueInvoice } from './invoicing.ts';
import { button, layout, sendMail } from './mail.ts';
import { esc, getSetting, SITE } from './util.ts';
import { syncNewsletter } from './acumba.ts';

export async function fulfill(db: SupabaseClient, orderId: string, providerRef: string | null, paidCents: number | null) {
  const { data: order, error } = await db.from('orders').select('*').eq('id', orderId).maybeSingle();
  if (error || !order) throw new Error('pedido no encontrado: ' + orderId);
  if (providerRef && order.provider_ref && order.provider_ref !== providerRef) throw new Error('referencia de pago distinta para el pedido ' + orderId);
  if (paidCents != null && paidCents < order.amount_cents) throw new Error(`importe pagado ${paidCents} menor que ${order.amount_cents}`);

  // Paso a «pagado» atómico: con avisos simultáneos, solo uno lo consigue (y solo ese manda el correo).
  let firstTime = false;
  if (order.status !== 'paid') {
    const upd: Record<string, unknown> = { status: 'paid', paid_at: new Date().toISOString() };
    if (providerRef && !order.provider_ref) upd.provider_ref = providerRef;
    const { data: won } = await db.from('orders').update(upd).eq('id', orderId).neq('status', 'paid').select('id');
    firstTime = !!won?.length;
    order.status = 'paid';
  }
  // Compra de prueba de un administrador: no toca su licencia (así un reembolso de la prueba no se la quita).
  const test = (order.billing as Record<string, unknown> | null)?.test === true;
  if (order.user_id && !test) {
    await db.from('licenses').upsert(
      { user_id: order.user_id, source: order.provider, order_id: order.id, active: true, revoked_at: null, revoked_reason: null },
      { onConflict: 'user_id' });
    if (firstTime) await db.from('access_log').insert({ user_id: order.user_id, kind: 'compra', detail: `${order.provider} #${order.number}` });
  }
  // La factura va aparte: si falla, el cliente ya tiene su licencia y la factura queda para reintentar.
  try { await issueInvoice(db, order.id); } catch (e) { console.error('factura', order.id, e); }
  // Correos: se marcan al enviarse, así que si fallan los reintenta la revisión periódica (y nunca se duplican).
  await purchaseMails(db, orderId);
  // Pasa al comprador de la lista de registrados a la de compradores (si falla, lo hace la revisión horaria).
  if (order.user_id && !test) await syncNewsletter(db, { user: order.user_id }).catch((e) => console.error('newsletter', e));
  return order;
}

// Correo de confirmación al comprador y aviso a la administración. Cada uno se «reserva» de forma atómica
// (receipt_sent_at / admin_notified_at) antes de enviarlo; si el envío falla se libera para reintentarlo.
export async function purchaseMails(db: SupabaseClient, orderId: string) {
  const { data: mine } = await db.from('orders').update({ receipt_sent_at: new Date().toISOString() }).eq('id', orderId).eq('status', 'paid').is('receipt_sent_at', null).select('id');
  if (mine?.length) {
    const ok = await receipt(db, orderId).catch((e) => { console.error('recibo', orderId, e); return false; });
    if (!ok) await db.from('orders').update({ receipt_sent_at: null }).eq('id', orderId);
  }
  const { data: adm } = await db.from('orders').update({ admin_notified_at: new Date().toISOString() }).eq('id', orderId).eq('status', 'paid').is('admin_notified_at', null).select('id');
  if (adm?.length) {
    const ok = await adminNotice(db, orderId).catch((e) => { console.error('aviso compra', orderId, e); return false; });
    if (!ok) await db.from('orders').update({ admin_notified_at: null }).eq('id', orderId);
  }
}

const money = (cents: number, cur = 'EUR') => new Intl.NumberFormat('es-ES', { style: 'currency', currency: cur }).format(cents / 100);

async function receipt(db: SupabaseClient, orderId: string) {
  const { data: o } = await db.from('orders').select('*').eq('id', orderId).single();
  const shop = await getSetting<{ instructionsUrl?: string }>(db, 'shop');
  const site = SITE().replace(/^https?:\/\//, '');
  const body = `<p>¡Gracias por tu compra! Tu licencia de por vida de <b>¿Quién lo sabe?</b> ya está activa.</p>
<p style="margin:18px 0 6px"><b>📺 Para empezar el concurso</b></p>
<ol style="padding-left:20px;margin:0">
<li>En la tele, abre el navegador y entra en <b>${esc(site)}/tv</b>. También puedes enviarlo con Chromecast o AirPlay.</li>
<li>¿Sin smart TV? Ábrelo en un ordenador (puedes conectarlo a la tele con un cable HDMI).</li>
<li>Escanea con tu móvil el código QR que aparece y pulsa <b>«Autorizar»</b>. Usa el email con el que compraste.</li>
<li>Los concursantes escanean el QR de la sala con su móvil, sin registrarse. ¡Y a jugar!</li>
</ol>
${shop.instructionsUrl ? `<p style="margin-top:16px">📘 <a style="color:#22e0d0" href="${esc(shop.instructionsUrl)}">Descarga las instrucciones del juego (PDF)</a></p>` : ''}
${button(SITE() + '/cuenta.html', 'Ir a mi cuenta')}
<p>Pedido nº ${o.number} · ${money(o.amount_cents, o.currency)} (IVA incluido)${o.invoice_number ? ` · Factura ${esc(o.invoice_number)}` : ''}<br>
${o.invoice_number ? 'Puedes descargar la factura' : 'La factura estará disponible'} en tu cuenta${o.invoice_number ? '' : ' en cuanto se emita'}.</p>
<p>¿Alguna duda? Responde a este correo y te ayudamos.</p>`;
  return sendMail(db, 'compra', o.email, '¡Ya tienes tu concurso! · Licencia activada', layout('Licencia activada', body));
}

async function adminNotice(db: SupabaseClient, orderId: string) {
  const { data: o } = await db.from('orders').select('*').eq('id', orderId).single();
  const alerts = await getSetting<{ email?: string }>(db, 'alerts');
  const to = alerts.email || 'info@homerlin.com';
  const b = (o.billing || {}) as Record<string, string>;
  const body = `<p>Nueva compra en tvshow.es.</p>
<p><b>Pedido nº ${o.number}</b> · ${money(o.amount_cents, o.currency)} · ${esc(o.provider)}<br>
Cliente: ${esc(o.email)}<br>
Facturación: ${(b as Record<string, unknown>).simplified === true ? 'compra rápida, factura simplificada (sin datos del cliente)' : `${esc(b.bill_name || '')} · ${esc(b.bill_doc || '')} · ${esc(b.bill_city || '')} (${esc(b.bill_country || '')})`}<br>
Factura: ${o.invoice_number ? esc(o.invoice_number) : 'pendiente'}</p>
${button(SITE() + '/admin.html', 'Abrir el panel')}`;
  return sendMail(db, 'aviso_compra', to, `Nueva compra nº ${o.number} · ${money(o.amount_cents, o.currency)}`, layout('Nueva compra', body));
}
