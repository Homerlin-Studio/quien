-- set_marketing(null): ni pide novedades ni se opone (comprador que desmarca «No quiero recibir novedades»).
create or replace function public.set_marketing(p_ok boolean) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'sin_sesion' using errcode = '28000'; end if;
  update profiles set marketing_ok = coalesce(p_ok, false), marketing_no = coalesce(not p_ok, false), marketing_at = now() where id = u;
end $$;

revoke all on function public.set_marketing(boolean) from public, anon;
grant execute on function public.set_marketing(boolean) to authenticated;
