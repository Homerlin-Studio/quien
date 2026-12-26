-- Pruebas del aviso «revisar» (aparatos distintos en 30 días). Solo contra una base de datos LOCAL.
-- Uso: psql "$DB" -v ON_ERROR_STOP=1 -f supabase/tests/aparatos.test.sql   (no deja nada guardado)
begin;
create function pg_temp.t(name text, got anyelement, want anyelement) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception '✗ %: % (esperado %)', name, got, want; end if;
  raise notice '✓ %', name;
end $$;
do $$
declare a uuid := gen_random_uuid(); u uuid := gen_random_uuid(); p jsonb; r jsonb; i int;
begin
  insert into auth.users (id, email, aud, role) values (a, 'admin-ap@example.com', 'authenticated', 'authenticated'), (u, 'cliente-ap@example.com', 'authenticated', 'authenticated');
  update profiles set is_admin = true where id = a;
  insert into licenses (user_id, source) values (u, 'admin');
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', u::text, true);

  -- Páginas en caché: activan sin identificador.
  for i in 1..5 loop perform tv_session_self(p_device => 'Android · Chrome'); end loop;
  perform tv_session_self(p_device => 'Android (directo)');
  perform tv_session_self(p_device => 'Navegador (directo)');
  perform pg_temp.t('Sin identificador se agrupa por tipo', _devices_30d(u), 2::bigint);

  -- La misma tele, por QR, seis veces.
  for i in 1..6 loop
    p := tv_pair_start(p_device => 'Android · Chrome', p_device_id => 'tele-1');
    perform tv_pair_approve(p->>'code');
    r := tv_pair_poll((p->>'id')::uuid, p->>'secret');
    perform pg_temp.t('Activar por QR sigue funcionando', r->>'status', 'ok');
    perform pg_temp.t('…y la llave vale', (tv_session_check(r->>'token')->>'ok')::boolean, true);
  end loop;
  perform pg_temp.t('Repetir en la misma tele no suma', _devices_30d(u), 2::bigint);
  perform pg_temp.t('Solo queda una pantalla activa', (select count(*) from tv_sessions where user_id = u and revoked_at is null), 1::bigint);

  perform tv_session_self('Android (directo)', 'movil-1');
  perform tv_session_self('Mac (directo)', 'mac-1');
  perform pg_temp.t('Dos aparatos del mismo tipo cuentan como dos', _devices_30d(u), 4::bigint);

  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  r := admin_users('cliente-ap')->'rows'->0;
  perform pg_temp.t('Con 4 aparatos no se marca', (r->>'suspicious')::boolean, false);
  perform pg_temp.t('Se ven también las activaciones', (r->>'activations_30d')::int, 15);
  i := (admin_stats()->>'suspicious')::int;

  perform _new_tv_session(u, 'Mac · Safari', 'qr', 'mac-2');
  perform pg_temp.t('Con 5 aparatos se marca', (admin_users('cliente-ap', 'sospechosos')->>'total')::int, 1);
  perform pg_temp.t('…y suma en el resumen', (admin_stats()->>'suspicious')::int, i + 1);

  update tv_sessions set created_at = now() - interval '31 days' where user_id = u;
  perform pg_temp.t('Lo de hace más de 30 días no cuenta', _devices_30d(u), 0::bigint);
end $$;
select pg_temp.t('anon puede pedir código', has_function_privilege('anon', 'public.tv_pair_start(text,text)', 'execute'), true);
select pg_temp.t('anon no puede leer aparatos', has_function_privilege('anon', 'public._devices_30d(uuid)', 'execute'), false);
select pg_temp.t('anon no puede activar en directo', has_function_privilege('anon', 'public.tv_session_self(text,text)', 'execute'), false);
rollback;
