// Claves temporales del servidor puente (Cloudflare TURN) para un móvil que no logra conectar directamente
// con la tele. Solo para salas abiertas por una tele con licencia y con límites de uso (relay_allow).
// Secretos: CLOUDFLARE_TURN_KEY_ID y CLOUDFLARE_TURN_KEY_SECRET (entorno o Vault).
import { admin, json, preflight, secret } from '../_shared/util.ts';

const TTL = 6 * 3600; // una partida larga cabe de sobra

Deno.serve(async (req) => {
  const pre = preflight(req); if (pre) return pre;
  if (req.method !== 'POST') return json({ error: 'metodo' }, 405);
  const body = await req.json().catch(() => ({}));
  const code = String(body?.sala || '');
  if (!/^[A-Z]{4}$/.test(code)) return json({ error: 'sala' }, 400);
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'desconocida';
  const db = admin();

  const { data: res, error } = await db.rpc('relay_allow', { p_code: code, p_ip: ip });
  if (error) { console.error('relay_allow', error.message); return json({ error: 'servidor' }, 500); }
  if (res !== 'ok') return json({ error: res }, res === 'limite' ? 429 : 404);

  const [id, key] = await Promise.all([secret('CLOUDFLARE_TURN_KEY_ID', db), secret('CLOUDFLARE_TURN_KEY_SECRET', db)]);
  if (!id || !key) return json({ error: 'sin_configurar' }, 503);
  const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${id}/credentials/generate-ice-servers`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttl: TTL }), signal: AbortSignal.timeout(5000),
  }).catch((e) => { console.error('turn', e.message); return null; });
  const d = r && r.ok ? await r.json().catch(() => null) : null;
  if (!d?.iceServers) { console.error('turn', r?.status); return json({ error: 'puente' }, 502); }

  // Limpieza de peticiones antiguas: no se guardan más de dos días.
  await db.from('relay_requests').delete().lt('at', new Date(Date.now() - 2 * 86400e3).toISOString());
  return json({ iceServers: d.iceServers, ttl: TTL });
});
