-- Recordatorio de compra sin terminar: un único correo a quien empezó a pagar y no acabó.
-- Se configura en settings.shop.recover = { enabled, hours, audience } y está APAGADO mientras no exista.
--   audience 'permiso' = solo quien lo pidió al pagar (billing.remind) o acepta novedades; 'todos' = todos salvo quien se opuso.
-- Solo añade columnas y funciones: nada destructivo.
alter table public.orders add column if not exists recover_sent_at timestamptz;
alter table public.orders add column if not exists recover_optout_at timestamptz;

-- Pedidos a los que toca escribir ahora: el último de cada email, entre p_hours y 48 horas después de empezarlo.
-- Nunca a quien ya tiene (o tuvo) licencia, ha pagado, tiene un código enviado, se opuso, está bloqueado o ya recibió uno.
create or replace function public._recover_candidates(p_hours int default 3, p_audience text default 'permiso', p_limit int default 20)
returns setof public.orders
language sql stable security definer set search_path = public as $$
  select o.*
    from orders o join profiles p on p.id = o.user_id
   where o.status in ('pending', 'cancelled')
     and o.provider_ref is not null
     and o.created_at < now() - make_interval(hours => greatest(coalesce(p_hours, 3), 1))
     and o.created_at > now() - interval '48 hours'
     and coalesce(o.billing->>'test', '') <> 'true'
     and not p.blocked and not p.is_admin and not p.marketing_no
     and (p_audience = 'todos' or p.marketing_ok or o.billing->>'remind' = 'true')
     and not exists (select 1 from licenses l where l.user_id = p.id)
     and not exists (select 1 from redeem_codes c where not c.revoked and lower(o.email) in (lower(c.sent_to), lower(c.redeemed_email)))
     and not exists (select 1 from orders x where lower(x.email) = lower(o.email)
                      and (x.status in ('paid', 'refunded') or x.recover_sent_at is not null or x.recover_optout_at is not null
                           or (x.created_at, x.id) > (o.created_at, o.id)))
   order by o.created_at
   limit least(coalesce(p_limit, 20), 100);
$$;

-- Baja desde el enlace del correo (baja.html), sin iniciar sesión: basta el identificador del pedido, que solo va en ese correo
-- y en la vuelta del pago. No dice si el pedido existe.
create or replace function public.recover_optout(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  update orders set recover_optout_at = coalesce(recover_optout_at, now()) where id = p_order returning user_id into u;
  if u is not null then
    update profiles set marketing_ok = false, marketing_no = true, marketing_at = now() where id = u;
  end if;
end $$;

revoke all on function public._recover_candidates(int, text, int) from public, anon, authenticated;
grant execute on function public._recover_candidates(int, text, int) to service_role;
revoke all on function public.recover_optout(uuid) from public;
grant execute on function public.recover_optout(uuid) to anon, authenticated;
