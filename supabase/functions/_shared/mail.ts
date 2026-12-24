// Correo: por SMTP propio si está configurado (SMTP_HOST, SMTP_USER, SMTP_PASS; puerto 465 con SSL,
// porque Supabase bloquea el 25 y el 587) y, si no hay SMTP o falla, por Resend (gratis: 100 al día).
// Se apunta cada envío en email_log para vigilar los límites.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6';
import { env, esc, secret, SITE } from './util.ts';

const FROM = () => env('MAIL_FROM', '¿Quién lo sabe? <info@tvshow.es>');
const REPLY_TO = () => env('MAIL_REPLY_TO', 'info@homerlin.com');

type Headers = Record<string, string>;
async function viaSmtp(db: SupabaseClient, to: string, subject: string, html: string, headers?: Headers): Promise<boolean | null> {
  const host = await secret('SMTP_HOST', db);
  if (!host) return null;
  const user = await secret('SMTP_USER', db), pass = await secret('SMTP_PASS', db);
  const port = Number(env('SMTP_PORT', '465'));
  try {
    const t = nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000 });
    // El remitente debe ser el propio buzón (si no, el servidor lo rechaza o va a spam).
    await t.sendMail({ from: env('SMTP_FROM', '') || `¿Quién lo sabe? <${user}>`, to, subject, html, replyTo: REPLY_TO(), headers });
    return true;
  } catch (e) {
    console.error('smtp', e instanceof Error ? e.message : e);
    return false;
  }
}

async function viaResend(db: SupabaseClient, to: string, subject: string, html: string, headers?: Headers): Promise<boolean | null> {
  const key = await secret('RESEND_API_KEY', db);
  if (!key) return null;
  const r = await fetch(env('RESEND_API_URL', 'https://api.resend.com/emails'), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM(), to: [to], subject, html, reply_to: REPLY_TO(), headers }),
  });
  if (!r.ok) console.error('resend', r.status, await r.text());
  return r.ok;
}

export async function sendMail(db: SupabaseClient, kind: string, to: string, subject: string, html: string, headers?: Headers) {
  let ok = false, via = 'ninguno';
  const smtp = await viaSmtp(db, to, subject, html, headers);
  if (smtp) { ok = true; via = 'smtp'; }
  else {
    const resend = await viaResend(db, to, subject, html, headers);
    if (resend) { ok = true; via = 'resend'; }
    else if (smtp === null && resend === null) console.warn('Sin SMTP ni RESEND_API_KEY: no se envía', subject);
  }
  await db.from('email_log').insert({ kind, to_email: to, ok, via });
  return ok;
}

// Plantilla sencilla con los colores del concurso.
export function layout(title: string, body: string) {
  return `<!doctype html><html><body style="margin:0;background:#070b1e;font-family:Arial,Helvetica,sans-serif;color:#f7f5ff">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#070b1e;padding:32px 12px"><tr><td align="center">
<table width="100%" style="max-width:560px;background:#141b48;border-radius:20px;padding:32px" cellpadding="0" cellspacing="0"><tr><td>
<div style="font-size:30px;font-weight:900;color:#ffd23f;margin-bottom:6px">¿Quién lo sabe?</div>
<h1 style="font-size:22px;margin:0 0 16px;color:#fff">${esc(title)}</h1>
<div style="font-size:16px;line-height:1.55;color:#dfe2ff">${body}</div>
<p style="font-size:13px;color:#8d93c0;margin-top:28px">tvshow.es · Homerlin Studio · <a style="color:#8d93c0" href="${SITE()}">${SITE().replace(/^https?:\/\//, '')}</a></p>
</td></tr></table></td></tr></table></body></html>`;
}

export const button = (href: string, text: string) =>
  `<p style="margin:24px 0"><a href="${esc(href)}" style="background:#ff4d5e;color:#fff;text-decoration:none;font-weight:900;padding:14px 26px;border-radius:999px;display:inline-block">${esc(text)}</a></p>`;
