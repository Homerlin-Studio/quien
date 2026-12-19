// Listas de correo en Acumbamail. Basta el secreto ACUMBAMAIL_TOKEN: la revisión horaria crea las dos listas
// la primera vez (o se pueden fijar con ACUMBAMAIL_LIST_REGISTRADOS y ACUMBAMAIL_LIST_COMPRADORES).
// Cada usuario está como mucho en una lista: al comprar pasa de «registrados» a «compradores».
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { env, getSetting, secret } from './util.ts';

const API = () => env('ACUMBAMAIL_API_URL', 'https://acumbamail.com/api/1');

async function call(fn: string, fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  const r = await fetch(`${API()}/${fn}/`, { method: 'POST', body: fd, headers: { 'Cache-Control': 'no-cache' } });
  const text = await r.text();
  if (!r.ok) throw new Error(`acumbamail ${fn} ${r.status}: ${text.slice(0, 200)}`);
  return text;
}

// Las listas: por secreto (ACUMBAMAIL_LIST_*) o, si no, las que se crearon solas y se guardaron en settings.newsletter.
async function config(db: SupabaseClient, create = false) {
  const token = await secret('ACUMBAMAIL_TOKEN', db);
  if (!token) return null;
  const nl = await getSetting<{ listReg?: string; listBuy?: string }>(db, 'newsletter');
  let reg = (await secret('ACUMBAMAIL_LIST_REGISTRADOS', db)) || nl.listReg || '';
  let buy = (await secret('ACUMBAMAIL_LIST_COMPRADORES', db)) || nl.listBuy || '';
  if ((!reg || !buy) && create) {
    // Primera vez: crea las dos listas en Acumbamail y guarda sus números.
    if (!reg) reg = await createList(token, 'tvshow.es · Registrados sin compra');
    if (!buy) buy = await createList(token, 'tvshow.es · Compradores');
    const { data: cur } = await db.from('settings').select('value').eq('key', 'newsletter').maybeSingle();
    await db.from('settings').upsert({ key: 'newsletter', value: { ...(cur?.value || {}), listReg: reg, listBuy: buy } }, { onConflict: 'key' });
    console.log('acumbamail: listas creadas', reg, buy);
  }
  if (!reg || !buy) return null;
  return { token, lists: { reg, buy } as Record<string, string> };
}

async function createList(token: string, name: string): Promise<string> {
  const text = await call('createList', {
    auth_token: token, name, sender_email: env('NEWSLETTER_SENDER', 'info@tvshow.es'),
    company: 'Homerlin Studio S.L.', country: 'España', city: 'Madrid', address: 'C/ Peña del Cuervo 6, 1.º B, 28035 Madrid', phone: '',
  });
  let v: unknown = text.trim();
  try { v = JSON.parse(text); } catch { /* número suelto */ }
  if (v && typeof v === 'object') v = (v as Record<string, unknown>).id ?? (v as Record<string, unknown>).list_id ?? Object.values(v as Record<string, unknown>)[0];
  const id = String(v ?? '').replace(/\D/g, '');
  if (!id) throw new Error('acumbamail createList: respuesta sin número de lista: ' + text.slice(0, 120));
  return id;
}

// Pone a cada usuario en la lista que le toca. p_user para uno solo (p. ej. justo después de comprar).
export async function syncNewsletter(db: SupabaseClient, opts: { user?: string; limit?: number; create?: boolean } = {}) {
  const out = { movidos: 0, errores: [] as string[] };
  let cfg;
  try { cfg = await config(db, opts.create); } catch (e) { out.errores.push(String((e as Error).message || e).slice(0, 160)); return out; }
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
