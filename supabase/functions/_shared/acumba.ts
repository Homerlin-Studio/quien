// Listas de correo en Acumbamail. Secretos: ACUMBAMAIL_TOKEN, ACUMBAMAIL_LIST_REGISTRADOS y
// ACUMBAMAIL_LIST_COMPRADORES (números de lista). Sin ellos no se hace nada.
// Cada usuario está como mucho en una lista: al comprar pasa de «registrados» a «compradores».
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { env, secret } from './util.ts';

const API = () => env('ACUMBAMAIL_API_URL', 'https://acumbamail.com/api/1');

async function call(fn: string, fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  const r = await fetch(`${API()}/${fn}/`, { method: 'POST', body: fd, headers: { 'Cache-Control': 'no-cache' } });
  const text = await r.text();
  if (!r.ok) throw new Error(`acumbamail ${fn} ${r.status}: ${text.slice(0, 200)}`);
  return text;
}

async function config(db: SupabaseClient) {
  const token = await secret('ACUMBAMAIL_TOKEN', db);
  const reg = await secret('ACUMBAMAIL_LIST_REGISTRADOS', db);
  const buy = await secret('ACUMBAMAIL_LIST_COMPRADORES', db);
  if (!token || !reg || !buy) return null;
  return { token, lists: { reg, buy } as Record<string, string> };
}

// Pone a cada usuario en la lista que le toca. p_user para uno solo (p. ej. justo después de comprar).
export async function syncNewsletter(db: SupabaseClient, opts: { user?: string; limit?: number } = {}) {
  const out = { movidos: 0, errores: [] as string[] };
  const cfg = await config(db);
  if (!cfg) return out;
  const { data: rows, error } = await db.rpc('_newsletter_pending', { p_limit: opts.limit ?? 100, p_user: opts.user ?? null });
  if (error) { out.errores.push('newsletter: ' + error.message); return out; }
  for (const r of (rows || []) as { id: string; email: string; current_list: string | null; desired_list: string | null }[]) {
    try {
      if (r.desired_list) {
        await call('addSubscriber', { auth_token: cfg.token, list_id: cfg.lists[r.desired_list], 'merge_fields[email]': r.email, double_optin: '0', update_subscriber: '1', complete_json: '1' });
      }
      if (r.current_list && cfg.lists[r.current_list] && r.current_list !== r.desired_list) {
        await call('deleteSubscriber', { auth_token: cfg.token, list_id: cfg.lists[r.current_list], email: r.email });
      }
      await db.from('profiles').update({ newsletter_list: r.desired_list, newsletter_synced_at: new Date().toISOString() }).eq('id', r.id);
      out.movidos++;
    } catch (e) {
      out.errores.push(String((e as Error).message || e).slice(0, 160));
      if (out.errores.length >= 5) break; // si Acumbamail falla, no insistir con todos
    }
  }
  return out;
}

// Antes de borrar un usuario: sacarlo de la lista en la que esté.
export async function removeFromNewsletter(db: SupabaseClient, email: string, list: string | null) {
  const cfg = await config(db);
  if (!cfg || !list || !cfg.lists[list]) return;
  try { await call('deleteSubscriber', { auth_token: cfg.token, list_id: cfg.lists[list], email }); } catch (e) { console.error('acumbamail baja', e); }
}
