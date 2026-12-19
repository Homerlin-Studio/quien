-- Por dónde salió cada correo (smtp, resend o ninguno), para contar bien el límite de Resend.
alter table public.email_log add column if not exists via text;
