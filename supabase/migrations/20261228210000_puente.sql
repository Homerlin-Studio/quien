-- Servidor puente (TURN) para los móviles que no pueden conectar directamente con la tele.
-- La tele anuncia su sala con su llave de pantalla; la función «puente» solo da claves para salas anunciadas.
create table if not exists public.tv_rooms (
  code text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  seen_at timestamptz not null default now()
);
create table if not exists public.relay_requests (
  id bigint generated always as identity primary key,
  code text not null,
  ip_hash text not null,
  granted boolean not null,
  at timestamptz not null default now()
);
create index if not exists relay_requests_at_idx on public.relay_requests (at);
alter table public.tv_rooms enable row level security;
alter table public.relay_requests enable row level security;

create or replace function public.tv_room_open(p_token text, p_code text) returns boolean
language plpgsql security definer set search_path = public as $$
declare s tv_sessions;
begin
  if p_code is null or p_code !~ '^[A-Z]{4}$' then return false; end if;
  select * into s from tv_sessions where token_hash = public._hash(coalesce(p_token, '')) and revoked_at is null;
  if not found or not public._has_license(s.user_id) then return false; end if;
  insert into tv_rooms (code, user_id) values (p_code, s.user_id)
  on conflict (code) do update set user_id = excluded.user_id, seen_at = now();
  return true;
end $$;

-- ok | sin_sala | limite.
-- CORTE PARA NO PAGAR NUNCA: el tramo gratuito de Cloudflare son 1.000 GB al mes. Se dan como mucho 900 claves
-- cada 31 días (cada clave sirve a un móvil durante 3 horas), así que aunque cada una gastase 1 GB, muchísimo más
-- que una partida, no se saldría del tramo gratuito. Después el puente deja de darse y el móvil pide usar el wifi.
-- Además: 20 claves por sala y hora, y 30 intentos fallidos por IP y hora.
create or replace function public.relay_allow(p_code text, p_ip text) returns text
language plpgsql security definer set search_path = public as $$
declare h text := public._hash('puente:' || coalesce(p_ip, '')); r text := 'ok';
begin
  perform pg_advisory_xact_lock(hashtext('puente'));
  if (select count(*) from relay_requests where granted and at > now() - interval '31 days') >= 900
    or (select count(*) from relay_requests where code = p_code and granted and at > now() - interval '1 hour') >= 20
    or (select count(*) from relay_requests where ip_hash = h and not granted and at > now() - interval '1 hour') >= 30 then return 'limite'; end if;
  if not exists (select 1 from tv_rooms where code = p_code and seen_at > now() - interval '2 hours') then r := 'sin_sala'; end if;
  insert into relay_requests (code, ip_hash, granted) values (left(p_code, 4), case when r = 'ok' then '' else h end, r = 'ok');
  return r;
end $$;

revoke all on table public.tv_rooms, public.relay_requests from anon, authenticated;
grant select, insert, update, delete on table public.tv_rooms, public.relay_requests to service_role;
revoke all on function public.tv_room_open(text, text), public.relay_allow(text, text) from public, anon, authenticated;
grant execute on function public.tv_room_open(text, text) to anon, authenticated, service_role;
grant execute on function public.relay_allow(text, text) to service_role;

-- La función «puente» lee de Vault la clave de Cloudflare TURN.
create or replace function public.server_secret(p_name text) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_name not in ('stripe_webhook_secret', 'cron_secret', 'resend_api_key', 'cloudflare_turn_key_id', 'cloudflare_turn_key_secret') then return null; end if;
  return (select decrypted_secret from vault.decrypted_secrets where name = p_name order by created_at desc limit 1);
end $$;
