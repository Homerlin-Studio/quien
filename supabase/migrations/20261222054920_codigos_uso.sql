-- Uso de los códigos de licencia: además de si se ha canjeado, si quien lo canjeó ha abierto el juego
-- en alguna pantalla (primera y última vez). Filtro «sin_usar» y recuentos. Solo reemplaza una función de lectura.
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
                          when 'sin_usar' then redeemed_at is null and not revoked
                          when 'usados' then redeemed_at is not null
                          when 'anulados' then revoked else true end
    )
    select jsonb_build_object('total', (select count(*) from f),
      'counts', (select jsonb_build_object(
          'used', count(*) filter (where redeemed_at is not null),
          'sent_unused', count(*) filter (where redeemed_at is null and not revoked and sent_at is not null),
          'free', count(*) filter (where redeemed_at is null and not revoked and sent_at is null)) from redeem_codes),
      'batches', coalesce((select jsonb_agg(distinct batch) from redeem_codes where batch is not null), '[]'::jsonb),
      'rows', coalesce((
        select jsonb_agg(to_jsonb(x) || jsonb_build_object('first_play', s.first_play, 'last_play', s.last_play) order by x.created_at desc, x.code)
        from (select * from f order by created_at desc, code limit least(p_limit, 1000) offset p_offset) x
        left join lateral (select min(t.created_at) as first_play, max(t.last_seen) as last_play from tv_sessions t
                           where t.user_id = x.redeemed_by and t.created_at >= x.redeemed_at) s on true), '[]'::jsonb))
  );
end $$;
