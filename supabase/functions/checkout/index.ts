// Crea el pago (Stripe Checkout o PayPal) para el usuario con sesión iniciada y devuelve la URL a la que ir.
import { admin, billingMissing, SNAPSHOT_FIELDS, caller, currentPrice, env, getSetting, json, preflight, SITE, STRIPE_API } from '../_shared/util.ts';
import { paypalCreate } from '../_shared/paypal.ts';

// Marca de esta app en los pagos: si la cuenta de Stripe se comparte, el webhook ignora los pagos ajenos.
const APP = 'tvshow-quien';

Deno.serve(async (req) => {
  const pre = preflight(req); if (pre) return pre;
  try {
    const user = await caller(req);
    if (!user) return json({ error: 'sin_sesion' }, 401);
    const body = (await req.json().catch(() => ({}))) as { provider?: 'stripe' | 'paypal'; simplified?: boolean; terms?: boolean; test?: boolean };
    const provider = body.provider;
    if (provider !== 'stripe' && provider !== 'paypal') return json({ error: 'proveedor' }, 400);

    const db = admin();
    const shop = await getSetting<{ open?: boolean; stripe?: boolean; paypal?: boolean; productName?: string; quickBuy?: boolean; testPrice?: number }>(db, 'shop');
    if (!shop.open) return json({ error: 'tienda_cerrada' }, 403);
    if (shop[provider] === false) return json({ error: 'metodo_no_disponible' }, 403);
    const keys = provider === 'stripe' ? ['STRIPE_SECRET_KEY'] : ['PAYPAL_CLIENT_ID', 'PAYPAL_SECRET'];
    if (keys.some((k) => !env(k))) return json({ error: 'metodo_no_disponible' }, 503);

    const { data: prof } = await db.from('profiles').select('*').eq('id', user.id).single();
    if (prof.blocked) return json({ error: 'bloqueado' }, 403);
    // Compra de prueba: solo administradores, aunque ya tengan licencia y aunque la compra rápida esté apagada.
    // Se cobra el precio de prueba (Ajustes › Tienda, 1 € por defecto), con factura simplificada real y sin tocar la licencia.
    const test = body.test === true;
    if (test && !prof.is_admin) return json({ error: 'solo_admin' }, 403);
    const { data: lic } = await db.from('licenses').select('active').eq('user_id', user.id).maybeSingle();
    if (lic?.active && !test) return json({ error: 'ya_tiene_licencia' }, 409);
    // Compra rápida: sin datos fiscales; se emitirá una factura simplificada (solo España, hasta 400 €).
    const simplified = body.simplified === true && (shop.quickBuy === true || test);
    if (body.simplified === true && !simplified) return json({ error: 'compra_rapida_no_disponible' }, 403);
    if (simplified) {
      // En la compra rápida no se guarda el perfil fiscal (para no borrar uno anterior): la aceptación llega aquí.
      if (body.terms !== true && !prof.terms_accepted_at) return json({ error: 'condiciones' }, 400);
      if (body.terms === true) await db.from('profiles').update({ terms_accepted_at: new Date().toISOString() }).eq('id', user.id);
    } else {
      const missing = billingMissing(prof);
      if (missing.length) return json({ error: 'faltan_datos', missing }, 400);
      if (!prof.terms_accepted_at) return json({ error: 'condiciones' }, 400);
    }

    const price = await currentPrice(db);
    if (test) price.cents = Math.max(50, Math.round((Number(shop.testPrice) || 1) * 100)); // Stripe no cobra menos de 0,50 €
    if (simplified && price.cents > 40000) return json({ error: 'compra_rapida_no_disponible' }, 403);
    const billing = simplified
      ? { simplified: true, bill_country: 'ESP' }
      : Object.fromEntries(SNAPSHOT_FIELDS.map((k) => [k, prof[k]]));
    if (test) (billing as Record<string, unknown>).test = true;
    const { data: order, error } = await db.from('orders').insert({
      user_id: user.id, email: prof.email, provider, amount_cents: price.cents, currency: price.currency, billing,
    }).select().single();
    if (error) throw error;

    const product = (shop.productName || '¿Quién lo sabe? · Licencia de por vida') + (test ? ' (prueba)' : '');
    const back = SITE() + '/cuenta.html';

    if (provider === 'stripe') {
      const f = new URLSearchParams({
        mode: 'payment',
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': price.currency.toLowerCase(),
        'line_items[0][price_data][unit_amount]': String(price.cents),
        'line_items[0][price_data][product_data][name]': product,
        'line_items[0][price_data][tax_behavior]': 'inclusive',
        customer_email: prof.email,
        client_reference_id: order.id,
        'metadata[order_id]': order.id,
        'metadata[app]': APP,
        'payment_intent_data[metadata][app]': APP,
        'payment_intent_data[metadata][order_id]': order.id,
        'payment_intent_data[description]': `${product} · pedido ${order.number}`,
        locale: 'es',
        success_url: `${back}?pago=ok&pedido=${order.id}`,
        cancel_url: `${back}?pago=cancelado`,
      });
      const r = await fetch(STRIPE_API() + '/v1/checkout/sessions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + env('STRIPE_SECRET_KEY'), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: f,
      });
      const s = await r.json();
      if (!r.ok) { console.error('stripe', s); await db.from('orders').update({ status: 'failed' }).eq('id', order.id); return json({ error: 'stripe', detail: s.error?.message }, 502); }
      await db.from('orders').update({ provider_ref: s.id }).eq('id', order.id);
      return json({ url: s.url });
    }

    const p = await paypalCreate({ orderId: order.id, number: order.number, cents: price.cents, currency: price.currency, product, back })
      .catch(async (e) => { await db.from('orders').update({ status: 'failed' }).eq('id', order.id); throw e; });
    await db.from('orders').update({ provider_ref: p.id }).eq('id', order.id);
    return json({ url: p.approveUrl });
  } catch (e) {
    console.error(e);
    return json({ error: 'interno' }, 500);
  }
});
