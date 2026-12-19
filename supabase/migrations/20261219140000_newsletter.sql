-- Listas de correo en Acumbamail: «registrados sin licencia» y «con licencia».
-- marketing_ok = ha pedido recibir novedades; marketing_no = se ha opuesto expresamente.
-- newsletter_list = en qué lista de Acumbamail está ahora ('reg', 'buy' o null), para saber qué cambiar.
-- Solo añade columnas y funciones: nada destructivo.
alter table public.profiles add column if not exists marketing_at timestamptz;
alter table public.profiles add column if not exists marketing_no boolean not null default false;
alter table public.profiles add column if not exists newsletter_list text;
alter table public.profiles add column if not exists newsletter_synced_at timestamptz;

-- El cliente cambia su preferencia (registro, «Mi cuenta» o al pagar).
create or replace function public.set_marketing(p_ok boolean) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'sin_sesion' using errcode = '28000'; end if;
  update profiles set marketing_ok = coalesce(p_ok, false), marketing_no = not coalesce(p_ok, false), marketing_at = now() where id = u;
end $$;

-- Lista que le toca a cada usuario. Con licencia activa → 'buy'; sin ella → 'reg'; sin permiso → null.
-- Si settings.newsletter.softOptIn es true, quien COMPRÓ entra en 'buy' salvo que se haya opuesto
-- (excepción de clientes de la LSSI, art. 21.2). Las licencias regaladas necesitan siempre el sí.
create or replace function public._newsletter_desired(pr profiles) returns text
language sql stable security definer set search_path = public as $$
  select case
    when pr.blocked then null
    when exists (select 1 from licenses l where l.user_id = pr.id and l.active) then
      case when pr.marketing_ok then 'buy'
           when not pr.marketing_no and coalesce((select (value->>'softOptIn')::boolean from settings where key = 'newsletter'), false)
                and exists (select 1 from licenses l where l.user_id = pr.id and l.active and l.source in ('stripe', 'paypal')) then 'buy'
           else null end
    when pr.marketing_ok then 'reg'
    else null end;
$$;

-- Usuarios cuya lista en Acumbamail no coincide con la que les toca (los procesa la revisión periódica).
create or replace function public._newsletter_pending(p_limit int default 100, p_user uuid default null)
returns table (id uuid, email text, current_list text, desired_list text)
language sql stable security definer set search_path = public as $$
  select p.id, p.email, p.newsletter_list, public._newsletter_desired(p)
    from profiles p
   where (p_user is null or p.id = p_user)
     and p.newsletter_list is distinct from public._newsletter_desired(p)
   order by p.created_at
   limit least(coalesce(p_limit, 100), 500);
$$;

revoke all on function public.set_marketing(boolean) from public, anon;
grant execute on function public.set_marketing(boolean) to authenticated;
revoke all on function public._newsletter_desired(profiles) from public, anon, authenticated;
revoke all on function public._newsletter_pending(int, uuid) from public, anon, authenticated;
grant execute on function public._newsletter_desired(profiles) to service_role;
grant execute on function public._newsletter_pending(int, uuid) to service_role;
