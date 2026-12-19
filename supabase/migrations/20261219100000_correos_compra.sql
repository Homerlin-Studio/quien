-- Correo de confirmación al comprador y aviso de compra a la administración: se marcan al enviarse para que la
-- revisión periódica reintente los que fallen y no se dupliquen. Sin drop ni alter destructivos.
alter table public.orders add column if not exists receipt_sent_at timestamptz;
alter table public.orders add column if not exists admin_notified_at timestamptz;
