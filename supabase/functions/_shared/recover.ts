// Recordatorio de compra sin terminar. Lo lanza la revisión horaria (cron-check) si settings.shop.recover.enabled es true.
// Un solo correo por persona, sin descuentos, con baja en un clic. A quién se escribe lo decide _recover_candidates.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { button, layout, sendMail } from './mail.ts';
import { paypalGet } from './paypal.ts';
import { currentPrice, env, esc, getSetting, SITE, STRIPE_API } from './util.ts';

export interface RecoverCfg { enabled?: boolean; hours?: number; audience?: 'permiso' | 'todos' }
type Order = { id: string; email: string; status: string; provider: string; provider_ref: string };

// Hora de Madrid (TEST_HOUR la fija, solo para pruebas automáticas).
const madridHour = () => Number(env('TEST_HOUR') || new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));

export async function recoverCarts(db: SupabaseClient, hour = madridHour()) {
  const out = { enviados: 0, errores: [] as string[] };
  const cfg = await getSetting<{ open?: boolean; recover?: RecoverCfg }>(db, 'shop');
  if (!cfg.open || cfg.recover?.enabled !== true) return out;
  if (hour < 9 || hour >= 22) return out; // de noche no se escribe: sale a la mañana siguiente
  const { data, error } = await db.rpc('_recover_candidates', { p_hours: cfg.recover.hours || 3, p_audience: cfg.recover.audience === 'todos' ? 'todos' : 'permiso', p_limit: 20 });
  if (error) { out.errores.push(error.message); return out; }
  for (const o of (data || []) as Order[]) {
    try {
      if (o.status === 'pending' && await maybePaid(o)) continue;
      // Se reserva antes de enviar (dos revisiones a la vez no lo duplican) y se libera si el envío falla.
      const { data: mine } = await db.from('orders').update({ recover_sent_at: new Date().toISOString() }).eq('id', o.id).in('status', ['pending', 'cancelled']).is('recover_sent_at', null).select('id');
      if (!mine?.length) continue;
      const ok = await recoverMail(db, o.email, o.id).catch((e) => { console.error('recordatorio', o.id, e); return false; });
      if (ok) out.enviados++;
      else { await db.from('orders').update({ recover_sent_at: null }).eq('id', o.id); out.errores.push('no enviado: ' + o.id); }
    } catch (e) { out.errores.push(`${o.id}: ${String((e as Error).message || e).slice(0, 120)}`); }
  }
  return out;
}

// ¿Puede estar pagado o procesándose, aunque aquí siga pendiente? Ante la duda (error del proveedor) lanza y no se escribe.
async function maybePaid(o: Order): Promise<boolean> {
  if (o.provider === 'stripe') {
    const r = await fetch(STRIPE_API() + '/v1/checkout/sessions/' + encodeURIComponent(o.provider_ref), { headers: { Authorization: 'Bearer ' + env('STRIPE_SECRET_KEY') } });
    if (!r.ok) throw new Error('stripe ' + r.status);
    const s = await r.json();
    return s.status === 'complete' || s.payment_status === 'paid';
  }
  try {
    const p = await paypalGet(o.provider_ref);
    return p.status === 'APPROVED' || p.status === 'COMPLETED';
  } catch (e) {
    if ((e as Error).message === 'paypal get 404') return false; // PayPal borra a las pocas horas los pedidos que nadie aprobó
    throw e;
  }
}

export async function recoverMail(db: SupabaseClient, to: string, orderId: string) {
  const price = await currentPrice(db);
  const money = new Intl.NumberFormat('es-ES', { style: 'currency', currency: price.currency }).format(price.cents / 100);
  const off = `${SITE()}/baja.html?p=${orderId}`;
  const body = `<p>Hola:</p>
<p>Empezaste a comprar la licencia de <b>¿Quién lo sabe?</b> en tvshow.es, pero el pago no llegó a completarse. <b>No se te ha cobrado nada.</b></p>
<p>Si quieres terminar la compra, puedes hacerlo aquí:</p>
${button(SITE() + '/cuenta.html?utm_source=recordatorio&utm_medium=email', 'Terminar mi compra')}
<p>Licencia de por vida · ${esc(money)} (IVA incluido) · pago único, sin suscripción.</p>
<p>¿Tuviste algún problema al pagar o tienes una duda? Responde a este correo y te ayudamos.</p>
<p style="font-size:13px;color:#a9afd6;margin-top:26px;border-top:1px solid #2b3470;padding-top:16px">Te escribimos una sola vez porque alguien empezó una compra con este email y no la terminó. Si no fuiste tú, no tienes que hacer nada.<br>
<a style="color:#a9afd6" href="${esc(off)}">No quiero recibir más correos</a><br>
Homerlin Studio S.L. · C/ Peña del Cuervo 6, 1.º B, 28035 Madrid</p>`;
  return sendMail(db, 'recordatorio', to, 'Tu compra en tvshow.es se quedó a medias', layout('Tu compra se quedó a medias', body), { 'List-Unsubscribe': `<${off}>` });
}
