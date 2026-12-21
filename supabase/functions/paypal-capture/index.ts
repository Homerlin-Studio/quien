// Al volver de PayPal, la web llama aquí para cobrar el pedido aprobado y activar la licencia.
import { admin, caller, json, preflight } from '../_shared/util.ts';
import { paypalCapture } from '../_shared/paypal.ts';
import { fulfill } from '../_shared/fulfill.ts';

Deno.serve(async (req) => {
  const pre = preflight(req); if (pre) return pre;
  try {
    const user = await caller(req);
    const { token, pedido } = await req.json().catch(() => ({}));
    if (!token) return json({ error: 'falta_token' }, 400);
    const db = admin();
    const { data: order } = await db.from('orders').select('*').eq('provider', 'paypal').eq('provider_ref', token).maybeSingle();
    // Compra sin registrarse: no hay sesión al volver de PayPal; basta el token que PayPal da a quien aprobó el pago.
    const guestOk = !user && order?.billing?.guest === true && !!pedido && pedido === order.id;
    if (!user && !guestOk) return json({ error: 'sin_sesion' }, 401);
    if (!order || (user && order.user_id !== user.id) || (pedido && pedido !== order.id)) return json({ error: 'pedido' }, 404);
    if (order.status === 'paid') return json({ ok: true });
    const cap = await paypalCapture(token);
    if (cap.orderId !== order.id) return json({ error: 'pedido_distinto' }, 409);
    await fulfill(db, order.id, token, cap.cents);
    return json({ ok: true });
  } catch (e) {
    console.error(e);
    return json({ error: 'cobro', detail: String((e as Error).message || e).slice(0, 200) }, 502);
  }
});
