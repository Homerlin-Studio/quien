-- Registro de diagnóstico de partidas, solo para las cuentas de pruebas (settings.diag_emails).
-- La tele lo sube con su llave de pantalla; ni anon ni authenticated pueden leer la tabla.
create table if not exists public.diag_log (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles (id) on delete cascade,
  game text,
  device text,
  kind text not null,
  detail jsonb,
  at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists diag_log_user_idx on public.diag_log (user_id, created_at desc);
alter table public.diag_log enable row level security;

insert into public.settings (key, value) values ('diag_emails', '["magosartesanos@icloud.com"]'::jsonb)
on conflict (key) do nothing;

create or replace function public._diag_user(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare s tv_sessions; em text; lst jsonb;
begin
  select * into s from tv_sessions where token_hash = public._hash(coalesce(p_token, '')) and revoked_at is null;
  if not found then return null; end if;
  select lower(email) into em from profiles where id = s.user_id;
  select value into lst from settings where key = 'diag_emails';
  if lst is null or not exists (select 1 from jsonb_array_elements_text(lst) e where lower(e) = em) then return null; end if;
  return s.user_id;
end $$;

-- ¿Esta pantalla debe registrar? (solo dice sí o no)
create or replace function public.tv_diag_enabled(p_token text) returns boolean
language sql security definer set search_path = public as $$
  select public._diag_user(p_token) is not null;
$$;

-- Sube un lote de eventos: [{game, device, kind, detail, at}], máx. 300 por llamada.
create or replace function public.tv_diag_log(p_token text, p_events jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare u uuid; n int;
begin
  u := public._diag_user(p_token);
  if u is null or jsonb_typeof(p_events) <> 'array' then return 0; end if;
  if length(p_events::text) > 200000 then return 0; end if;
  insert into diag_log (user_id, game, device, kind, detail, at)
  select u, left(e->>'game', 40), left(e->>'device', 120), left(coalesce(e->>'kind', '?'), 40), e->'detail',
         coalesce(to_timestamp((e->>'at')::double precision / 1000), now())
  from (select value e from jsonb_array_elements(p_events) limit 300) x;
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public._diag_user(text) from public, anon, authenticated;
revoke execute on function public.tv_diag_enabled(text), public.tv_diag_log(text, jsonb) from public;
grant execute on function public.tv_diag_enabled(text), public.tv_diag_log(text, jsonb) to anon, authenticated;
grant execute on all functions in schema public to service_role;
