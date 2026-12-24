// Acciones del panel que necesitan la clave de servicio: borrar usuarios, reintentar facturas, crear usuarios.
import { admin, caller, json, preflight } from '../_shared/util.ts';
import { emit, issueInvoice, type InvoicingCfg } from '../_shared/invoicing.ts';
import { getSetting } from '../_shared/util.ts';
import { layout, sendMail } from '../_shared/mail.ts';
import { recoverMail } from '../_shared/recover.ts';
import { removeFromNewsletter } from '../_shared/acumba.ts';

Deno.serve(async (req) => {
  const pre = preflight(req); if (pre) return pre;
  try {
    const user = await caller(req);
    if (!user) return json({ error: 'sin_sesion' }, 401);
    const db = admin();
    const { data: me } = await db.from('profiles').select('is_admin, blocked, email').eq('id', user.id).single();
    if (!me?.is_admin || me.blocked) return json({ error: 'solo_admin' }, 403);
    const body = await req.json().catch(() => ({}));

    switch (body.action) {
      case 'delete_user': {
        if (body.id === user.id) return json({ error: 'no_puedes_borrarte' }, 400);
        const { data: p } = await db.from('profiles').select('email, newsletter_list').eq('id', body.id).single();
        if (!p || p.email.toLowerCase() !== String(body.confirm || '').trim().toLowerCase()) return json({ error: 'confirmacion' }, 400);
        // Los pedidos se conservan (obligación fiscal); quedan sin usuario pero con email y datos de facturación.
        await removeFromNewsletter(db, p.email, p.newsletter_list);
        const { error } = await db.auth.admin.deleteUser(body.id);
        if (error) throw error;
        console.log('usuario borrado', p.email, 'por', me.email);
        return json({ ok: true });
      }
      case 'create_user': {
        const email = String(body.email || '').trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'email' }, 400);
        const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true });
        if (error) return json({ error: 'existe', detail: error.message }, 409);
        if (body.license) await db.from('licenses').upsert({ user_id: data.user.id, source: 'admin', active: true }, { onConflict: 'user_id' });
        return json({ ok: true, id: data.user.id });
      }
      case 'retry_invoice': {
        // Reintento manual desde el panel. Nunca reemite una factura emitida o incierta (lo impide invoice_claim).
        const r = await issueInvoice(db, body.id, { manual: true });
        return json({ ok: r.status === 'emitida', ...r });
      }
      case 'emit_rect': {
        // La rectificativa la crea el panel (admin_create_rectificativa, idempotente); aquí solo se emite.
        const { data: inv } = await db.from('invoices').select('id, kind, order_id').eq('id', body.id).single();
        if (!inv || inv.kind !== 'rectificativa') return json({ error: 'no_es_rectificativa' }, 400);
        const cfg = await getSetting<InvoicingCfg>(db, 'invoicing');
        if (!cfg.enabled) return json({ ok: false, skipped: 'desactivada' });
        const { data: o } = await db.from('orders').select('provider, paid_at').eq('id', inv.order_id).single();
        if (!o) return json({ error: 'pedido' }, 404);
        const r = await emit(db, inv.id, o.provider, o.paid_at, cfg);
        return json({ ok: r.status === 'emitida', ...r });
      }
      case 'test_email': {
        const ok = await sendMail(db, 'prueba', me.email, 'Prueba de correo de tvshow.es', layout('Prueba de correo', '<p>Si lees esto, el envío de correos funciona.</p>'));
        return json({ ok });
      }
      case 'test_recover': {
        // El mismo correo que recibiría un cliente, pero al email de quien lo pide y con un pedido inexistente en el enlace de baja.
        const ok = await recoverMail(db, me.email, '00000000-0000-0000-0000-000000000000');
        return json({ ok });
      }
      default:
        return json({ error: 'accion' }, 400);
    }
  } catch (e) {
    console.error(e);
    return json({ error: 'interno', detail: String((e as Error).message || e).slice(0, 200) }, 500);
  }
});
