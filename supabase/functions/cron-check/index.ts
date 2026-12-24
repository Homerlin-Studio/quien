// Revisión periódica (la lanza pg_cron cada hora desde la base de datos; también GitHub Actions si está configurado). Mantiene despierto el proyecto gratuito de Supabase
// (se pausa tras 7 días sin actividad), limpia restos y avisa por correo si algún límite del plan
// gratuito se acerca a lo que permitiría un buen uso del juego.
import { admin, getSetting, json, secret } from '../_shared/util.ts';
import { layout, sendMail } from '../_shared/mail.ts';
import { reconcile } from '../_shared/reconcile.ts';
import { syncNewsletter } from '../_shared/acumba.ts';
import { recoverCarts } from '../_shared/recover.ts';

Deno.serve(async (req) => {
  const db = admin();
  const cron = await secret('CRON_SECRET', db);
  if (!cron || req.headers.get('x-cron-secret') !== cron) return json({ error: 'no' }, 401);
  await db.from('tv_pairings').delete().lt('expires_at', new Date(Date.now() - 86400e3).toISOString());
  await db.from('otp_requests').delete().lt('at', new Date(Date.now() - 2 * 86400e3).toISOString());

  const rec = await reconcile(db);
  // Después de la reconciliación, que ya ha recuperado los pagos cuyo aviso no llegó.
  const recover = await recoverCarts(db).catch((e) => ({ enviados: 0, errores: [String((e as Error).message || e)] }));
  const nl = await syncNewsletter(db, { limit: 200, create: true });
  const { data: u, error } = await db.rpc('_usage');
  if (error) return json({ error: error.message }, 500);
  // Los límites de Resend solo cuentan lo que sale por Resend (no lo enviado por SMTP propio).
  const day0 = new Date(); day0.setUTCHours(0, 0, 0, 0);
  const month0 = new Date(Date.UTC(day0.getUTCFullYear(), day0.getUTCMonth(), 1));
  const viaResend = async (from: Date) => (await db.from('email_log').select('id', { count: 'exact', head: true }).gte('created_at', from.toISOString()).or('via.is.null,via.eq.resend')).count ?? 0;
  u.emails_today = await viaResend(day0);
  u.emails_month = await viaResend(month0);
  const warn: string[] = [];
  const pct = (a: number, b: number) => Math.round((100 * a) / b);
  if (u.db_bytes > 0.8 * u.db_limit_bytes) warn.push(`Base de datos al ${pct(u.db_bytes, u.db_limit_bytes)} % (${(u.db_bytes / 1048576).toFixed(0)} de 500 MB).`);
  if (u.mau > 0.8 * u.mau_limit) warn.push(`Usuarios activos del mes: ${u.mau} de ${u.mau_limit}.`);
  if (u.emails_today > 0.7 * u.emails_day_limit) warn.push(`Correos de hoy: unos ${u.emails_today} de ${u.emails_day_limit} diarios del plan gratuito de Resend. Si se pasa, los clientes no reciben el código para entrar.`);
  if (u.emails_month > 0.8 * u.emails_month_limit) warn.push(`Correos del mes: unos ${u.emails_month} de ${u.emails_month_limit}.`);
  const { count: unsure } = await db.from('invoices').select('id', { count: 'exact', head: true }).eq('status', 'incierta');
  if (unsure) warn.push(`${unsure} factura(s) con resultado incierto: compruébalas en Facturantia y resuélvelas en el panel (Facturas).`);
  const { count: fails } = await db.from('invoices').select('id', { count: 'exact', head: true }).eq('status', 'error').gte('attempts', 5);
  if (fails) warn.push(`${fails} factura(s) fallan tras 5 intentos. Revísalas en el panel (Facturas).`);
  const { count: rejected } = await db.from('invoices').select('id', { count: 'exact', head: true }).in('aeat_status', ['rechazada', 'aceptada_con_errores']).is('superseded_by', null);
  if (rejected) warn.push(`${rejected} factura(s) rechazadas o con errores en Hacienda: corrige los datos y reemítelas en el panel (Facturas).`);
  if (nl.errores.length) warn.push('Listas de Acumbamail: ' + nl.errores.slice(0, 3).join(' · '));
  if (recover.errores.length) warn.push('Recordatorios de compra: ' + recover.errores.slice(0, 3).join(' · '));
  if (rec.errores.length) warn.push('Reconciliación: ' + rec.errores.slice(0, 5).join(' · '));
  if (!(await secret('RESEND_API_KEY', db))) warn.push('Falta RESEND_API_KEY: no se envían correos.');

  const alerts = await getSetting<{ email?: string }>(db, 'alerts');
  let sent = false;
  if (warn.length) {
    // Un aviso como mucho cada 3 días por el mismo motivo general.
    const key = 'limites';
    const { data: last } = await db.from('alerts_sent').select('sent_at').eq('key', key).maybeSingle();
    if (!last || Date.now() - new Date(last.sent_at).getTime() > 3 * 86400e3) {
      sent = await sendMail(db, 'alerta', alerts.email || 'info@homerlin.com', 'Aviso de tvshow.es: revisa los límites del plan',
        layout('Revisa los límites del plan gratuito', '<ul>' + warn.map((w) => `<li>${w}</li>`).join('') + '</ul><p>Para ampliar: Supabase → Settings → Billing (plan Pro) o Resend → Billing.</p>'));
      if (sent) await db.from('alerts_sent').upsert({ key, sent_at: new Date().toISOString() });
    }
  }
  return json({ ok: true, usage: u, reconcile: rec, recover, newsletter: nl, warn, sent });
});
