-- Códigos de licencia marcados como «enviados» (entregados a alguien aunque aún no se hayan canjeado),
-- para saber que ya están ocupados. Solo añade columnas y reemplaza funciones: nada destructivo.
alter table public.redeem_codes add column if not exists sent_at timestamptz;
alter table public.redeem_codes add column if not exists sent_to text;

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
    'suspicious', (select count(*) from (select user_id from tv_sessions where created_at > now() - interval '30 days'
                    group by user_id having count(*) > coalesce((select (value->>'maxDevices30d')::int from settings where key = 'alerts'), 4)) x),
    'usage', public._usage());
end $$;

create or replace function public.admin_codes(p_search text default '', p_filter text default 'todos', p_limit int default 100, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q text := '%' || lower(coalesce(p_search, '')) || '%';
begin
  perform public._require_admin();
  return (
    with f as (
      select * from redeem_codes
      where (lower(code) like q or lower(coalesce(batch, '')) like q or lower(coalesce(note, '')) like q or lower(coalesce(redeemed_email, '')) like q or lower(coalesce(sent_to, '')) like q)
        and case p_filter when 'libres' then redeemed_at is null and not revoked and sent_at is null
                          when 'enviados' then redeemed_at is null and not revoked and sent_at is not null
                          when 'usados' then redeemed_at is not null
                          when 'anulados' then revoked else true end
    )
    select jsonb_build_object('total', (select count(*) from f),
      'batches', coalesce((select jsonb_agg(distinct batch) from redeem_codes where batch is not null), '[]'::jsonb),
      'rows', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.code) from (select * from f order by created_at desc, code limit least(p_limit, 1000) offset p_offset) x), '[]'::jsonb))
  );
end $$;

-- Marca o desmarca un código como enviado (p_to: a quién, opcional). Solo códigos sin canjear ni anular.
create or replace function public.admin_mark_code_sent(p_code text, p_sent boolean, p_to text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_admin();
  update redeem_codes
     set sent_at = case when p_sent then now() else null end,
         sent_to = case when p_sent then nullif(trim(coalesce(p_to, '')), '') else null end
   where code = p_code and redeemed_at is null and not revoked;
end $$;

revoke all on function public.admin_mark_code_sent(text, boolean, text) from public, anon;
grant execute on function public.admin_mark_code_sent(text, boolean, text) to authenticated;
