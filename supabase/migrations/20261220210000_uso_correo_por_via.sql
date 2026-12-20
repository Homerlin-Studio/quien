-- Uso del plan: los límites de Resend (100/día, 3.000/mes) cuentan solo lo que sale por Resend.
-- Lo enviado por el SMTP de Piensa Solutions (via = 'smtp') se cuenta aparte.
-- Los correos sin via son anteriores al SMTP propio (19-dic) y salieron por Resend.
create or replace function public._usage()
returns jsonb language sql stable security definer set search_path = public, auth as $$
  select jsonb_build_object(
    'db_bytes', pg_database_size(current_database()),
    'db_limit_bytes', 500 * 1024 * 1024,
    'mau', (select count(*) from auth.users where last_sign_in_at > now() - interval '30 days'),
    'mau_limit', 50000,
    'emails_today', (select count(*) from email_log where created_at > date_trunc('day', now()) and coalesce(via, 'resend') = 'resend'),
    'emails_day_limit', 100,
    'emails_month', (select count(*) from email_log where created_at > date_trunc('month', now()) and coalesce(via, 'resend') = 'resend'),
    'emails_month_limit', 3000,
    'smtp_today', (select count(*) from email_log where created_at > date_trunc('day', now()) and via = 'smtp'),
    'smtp_month', (select count(*) from email_log where created_at > date_trunc('month', now()) and via = 'smtp'));
$$;
