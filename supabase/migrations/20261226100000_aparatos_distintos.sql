-- El aviso «revisar» cuenta aparatos distintos en 30 días, no activaciones: repetir en la misma tele no suma.
-- Cada navegador guarda un identificador aleatorio y lo envía al activar la pantalla.
-- Las funciones de siempre (sin identificador) siguen valiendo para las páginas que aún estén en caché.
alter table public.tv_pairings add column if not exists device_id text;
alter table public.tv_sessions add column if not exists device_id text;

create or replace function public._device_id(p text) returns text
language sql immutable set search_path = public as $$
  select nullif(left(trim(p), 64), '');
$$;

-- Activaciones sin identificador (anteriores a este cambio): se agrupan por tipo («Android · Chrome» y
-- «Android (directo)» son «Android») y no suman si ya hay un aparato identificado de ese mismo tipo.
create or replace function public._devices_30d(p_user uuid) returns bigint
language sql stable set search_path = public as $$
  with s as (
    select device_id, split_part(split_part(coalesce(device, ''), ' · ', 1), ' (', 1) as kind
    from tv_sessions where user_id = p_user and created_at > now() - interval '30 days'
  )
  select (select count(distinct device_id) from s)
       + (select count(distinct kind) from s where device_id is null and kind not in (select kind from s where device_id is not null));
$$;

create or replace function public.tv_pair_start(p_device text, p_device_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r tv_pairings; tries int := 0;
begin
  delete from tv_pairings where expires_at < now() - interval '1 day';
  loop
    begin
      insert into tv_pairings (code, secret, device, device_id)
      values (public._rand(6), public._rand(32, 'abcdefghijkmnpqrstuvwxyz23456789'), left(p_device, 120), public._device_id(p_device_id))
      returning * into r;
      exit;
    exception when unique_violation then
      tries := tries + 1; if tries > 5 then raise; end if;
    end;
  end loop;
  return jsonb_build_object('id', r.id, 'code', r.code, 'secret', r.secret, 'expires_at', r.expires_at);
end $$;

create or replace function public._new_tv_session(p_user uuid, p_device text, p_via text, p_device_id text) returns text
language plpgsql security definer set search_path = public as $$
declare tok text := public._rand(40, 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789');
begin
  update tv_sessions set revoked_at = now(), revoked_reason = 'otra_pantalla'
    where user_id = p_user and revoked_at is null;
  insert into tv_sessions (user_id, token_hash, device, via, device_id) values (p_user, public._hash(tok), left(p_device, 120), p_via, public._device_id(p_device_id));
  insert into access_log (user_id, kind, detail) values (p_user, 'pantalla_' || p_via, left(p_device, 120));
  return tok;
end $$;

create or replace function public.tv_pair_poll(p_id uuid, p_secret text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r tv_pairings; tok text;
begin
  select * into r from tv_pairings where id = p_id and secret = p_secret for update;
  if not found then return jsonb_build_object('status', 'invalido'); end if;
  if r.claimed_at is not null then return jsonb_build_object('status', 'invalido'); end if;
  if r.approved_by is null then
    return jsonb_build_object('status', case when r.expires_at < now() then 'caducado' else 'esperando' end);
  end if;
  if not public._has_license(r.approved_by) then return jsonb_build_object('status', 'sin_licencia'); end if;
  tok := public._new_tv_session(r.approved_by, r.device, 'qr', r.device_id);
  update tv_pairings set claimed_at = now() where id = r.id;
  return jsonb_build_object('status', 'ok', 'token', tok);
end $$;

create or replace function public.tv_session_self(p_device text, p_device_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'sin_sesion' using errcode = '28000'; end if;
  if not public._has_license(u) then return jsonb_build_object('ok', false, 'reason', 'sin_licencia'); end if;
  return jsonb_build_object('ok', true, 'token', public._new_tv_session(u, p_device, 'directo', p_device_id));
end $$;

create or replace function public.admin_users(p_search text default '', p_filter text default 'todos', p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q text := '%' || lower(coalesce(p_search, '')) || '%'; maxd int;
begin
  perform public._require_admin();
  select coalesce((value->>'maxDevices30d')::int, 4) into maxd from settings where key = 'alerts';
  return (
    with base as (
      select p.*, l.active as lic_active, l.source as lic_source, l.created_at as lic_at,
        public._devices_30d(p.id) as screens_30d,
        (select count(*) from tv_sessions s where s.user_id = p.id and s.created_at > now() - interval '30 days') as activations_30d,
        (select max(last_seen) from tv_sessions s where s.user_id = p.id) as last_play
      from profiles p left join licenses l on l.user_id = p.id
      where (lower(p.email) like q or lower(coalesce(p.bill_name, '')) like q or lower(coalesce(p.bill_doc, '')) like q or coalesce(p.phone, '') like q)
    ), f as (
      select * from base where case p_filter
        when 'con_licencia' then coalesce(lic_active, false)
        when 'sin_licencia' then not coalesce(lic_active, false)
        when 'regalo' then lic_source = 'code'
        when 'sospechosos' then screens_30d > maxd
        when 'bloqueados' then blocked
        else true end
    )
    select jsonb_build_object('total', (select count(*) from f),
      'rows', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'email', email, 'created_at', created_at, 'bill_name', bill_name,
        'is_admin', is_admin, 'blocked', blocked, 'license', lic_active, 'source', lic_source, 'screens_30d', screens_30d, 'activations_30d', activations_30d,
        'last_play', last_play, 'suspicious', screens_30d > maxd) order by created_at desc)
        from (select * from f order by created_at desc limit least(p_limit, 200) offset p_offset) x), '[]'::jsonb))
  );
end $$;

create or replace function public.admin_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_admin();
  return jsonb_build_object(
    'users', (select count(*) from profiles),
    'licenses', (select count(*) from licenses where active),
    'licenses_paid', (select count(*) from licenses where active and source in ('stripe', 'paypal')),
    'licenses_code', (select count(*) from licenses where active and source = 'code'),
    'revenue_cents', (select coalesce(sum(amount_cents), 0) from orders where status = 'paid'),
    'orders_paid', (select count(*) from orders where status = 'paid'),
    'revenue_30d_cents', (select coalesce(sum(amount_cents), 0) from orders where status = 'paid' and paid_at > now() - interval '30 days'),
    'invoice_errors', (select count(*) from orders where status = 'paid' and invoice_number is null),
    'codes_free', (select count(*) from redeem_codes where redeemed_at is null and not revoked and sent_at is null),
    'codes_sent', (select count(*) from redeem_codes where redeemed_at is null and not revoked and sent_at is not null),
    'screens_24h', (select count(*) from tv_sessions where last_seen > now() - interval '1 day'),
    'suspicious', (select count(*) from profiles p where public._devices_30d(p.id) > coalesce((select (value->>'maxDevices30d')::int from settings where key = 'alerts'), 4)),
    'usage', public._usage());
end $$;

revoke all on function public._device_id(text), public._devices_30d(uuid), public._new_tv_session(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.tv_pair_start(text, text), public.tv_session_self(text, text) from public, anon, authenticated;
grant execute on function public.tv_pair_start(text, text) to anon, authenticated;
grant execute on function public.tv_session_self(text, text) to authenticated;
grant execute on function public._device_id(text), public._devices_30d(uuid), public._new_tv_session(uuid, text, text, text),
  public.tv_pair_start(text, text), public.tv_session_self(text, text) to service_role;
