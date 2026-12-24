# Puesta en marcha de la tienda (tvshow.es)

Todo es gratis hasta que crezca: GitHub Pages (web), Supabase plan Free (base de datos, cuentas y funciones),
Resend plan Free (correos). Stripe y PayPal solo cobran comisión por venta. **Ninguna clave secreta se pega en el chat
ni en el código**: unas van a GitHub (para desplegar) y otras a Supabase (para cobrar y facturar).

## 1. Supabase
1. Crea el proyecto en supabase.com (región **Frankfurt / eu-central-1**, por el RGPD). Apunta la contraseña de la base de datos.
2. *Authentication → Sign In / Providers → Email*: activado, «Confirm email» activado. *Authentication → URL Configuration*:
   Site URL `https://www.tvshow.es` (mientras tanto, `https://homerlin-studio.github.io/quien/`).
3. Plantillas y SMTP de Supabase: **ya no hacen falta**. Los códigos de acceso los envía la función `codigo`
   (auth.admin.generateLink + Resend), con límites de 1 por minuto y 5 por hora por email y 20 por hora por IP.
   Solo hace falta `RESEND_API_KEY` en los secretos de las funciones y el dominio verificado en Resend.
4. *Project Settings → API Keys*: copia la **Project URL** y la clave **publishable** (o «anon»). Son públicas:
   van en `config.js` (`supabaseUrl`, `supabaseKey`).

## Secretos en la bóveda (Vault) y revisión automática
Si un secreto no está en las variables de las funciones, se lee de *Vault* con el mismo nombre en minúsculas:
`stripe_webhook_secret`, `cron_secret`, `resend_api_key`. La revisión (`cron-check`) la lanza **pg_cron cada hora**
(minuto 7) desde la propia base de datos, con `project_url` (https://<ref>.supabase.co) y `cron_secret` de Vault.
Si falta `project_url`, no se lanza nada. GitHub Actions ya no es imprescindible.

## 2. Secretos en GitHub (para desplegar)
Repositorio → *Settings → Secrets and variables → Actions → New repository secret*:

| Nombre | Qué es |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | supabase.com → Account → Access Tokens → Generate |
| `SUPABASE_PROJECT_REF` | lo que va antes de `.supabase.co` en la Project URL |
| `SUPABASE_DB_PASSWORD` | la contraseña de la base de datos |
| `CRON_SECRET` | un texto largo inventado |

Y en *Settings → General → Default branch* pon **gh-pages** (así funciona la revisión diaria automática).
Después, *Actions → Servidor (Supabase) → Run workflow*. Crea las tablas, sube las funciones y crea la cuenta
`info@homerlin.com` con la contraseña temporal.

## 3. Secretos en Supabase (para cobrar, facturar y enviar correos)
Supabase → *Edge Functions → Secrets → Add new secret*:

| Nombre | Valor |
|---|---|
| `SITE_URL` | `https://www.tvshow.es` (o la URL provisional de GitHub Pages) |
| `STRIPE_SECRET_KEY` | Stripe → Developers → API keys → Secret key (`sk_live_…`) |
| `STRIPE_WEBHOOK_SECRET` | ver punto 5 (`whsec_…`) |
| `PAYPAL_CLIENT_ID` / `PAYPAL_SECRET` | developer.paypal.com → Apps & Credentials → **Live** → tu app |
| `PAYPAL_MODE` | `live` (o `sandbox` para pruebas) |
| `FACTURANTIA_EMAIL` | el email de tu usuario de Facturantia |
| `FACTURANTIA_TOKEN` | Facturantia → Cuenta → Permitir conexión vía API |
| `FACTURANTIA_EMPRESA` | el nombre exacto de la empresa en Facturantia |
| `RESEND_API_KEY` | resend.com → API Keys |
| `MAIL_FROM` | `¿Quién lo sabe? <info@tvshow.es>` |

## 4. Resend (correos)
Añade el dominio `tvshow.es` en Resend y crea en tu DNS los registros que te indique. No hace falta SMTP en Supabase:
los códigos, recibos y avisos salen por la API de Resend desde las funciones.

## 5. Stripe
*Developers → Webhooks → Add destination*: URL `https://<REF>.supabase.co/functions/v1/stripe-webhook`, eventos
`checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`,
`checkout.session.expired` y `charge.refunded`. Copia el «Signing secret» en `STRIPE_WEBHOOK_SECRET`.
Los métodos de pago (tarjeta, Google Pay, Apple Pay, Link…) se activan o desactivan en *Settings → Payment methods*.

## 6. Abrir la tienda
Entra en `/admin.html` con `info@homerlin.com` y la contraseña temporal (te pedirá cambiarla). En *Ajustes* revisa
el precio y marca **Tienda abierta**. Con «Enviarme un correo de prueba» compruebas Resend.

## Facturación (Facturantia / Verifactu)
- Se configura en el panel → Ajustes → Facturación: emisión activada o no, **solo para administradores** (modo de prueba),
  prefijo del identificador externo (por defecto `TV`; V, S y H están reservados para otras apps), **serie ordinaria y
  rectificativa existentes** en Facturantia (la numeración la pone Facturantia, así que se respeta la secuencia actual),
  AUID para el enlace al PDF, y altas en ROI y OSS.
- Empieza desactivada. Cada cobro genera como mucho una factura ordinaria (`invoices`, índice único por referencia de pago),
  con identificador `<prefijo>-<nº de pedido>`, copia de los datos fiscales y base/IVA/total en céntimos que cuadran con el cobro.
- Estados: pendiente → emitiendo → emitida | error | **incierta**. Incierta = Facturantia no respondió (timeout, 5xx o corte):
  puede que exista, así que nunca se reemite sola. Se comprueba en Facturantia y se resuelve en Panel → Facturas.
- La revisión diaria reconcilia: pregunta a Stripe/PayPal por pedidos pendientes (webhooks perdidos), reintenta facturas en
  error (máx. 5) y crea las que faltan en cobros ya pagados. Los pagos de Stripe de otras apps (sin `metadata.app = tvshow-quien`) se ignoran.
- Tratamiento fiscal (decidido en el servidor; el precio cobrado no cambia):
  España, con Canarias, Ceuta y Melilla: IVA de Ajustes → Precio.
  Empresa de la UE con NIF-IVA válido en VIES y alta en el ROI: S2, clave 01, IVA 0 %, documento tipo 02.
  Particular de la UE (o empresa sin NIF-IVA válido) con alta en el OSS: N2, clave 17, sin impuestos repercutidos;
  se guarda aparte el IVA del país de destino (Ajustes → IVA de los países de la UE) para la declaración OSS.
  Sin alta en el OSS se aplica IVA español. Fuera de la UE: N2, clave 01, sin impuestos.
  Si VIES no responde, la factura espera y se reintenta (no se adivina el tratamiento).
- Rectificativas por diferencias desde Panel → Facturas → Rectificar: importe negativo, serie rectificativa, enlazada a la
  original (R1, motivo y número original), idempotentes y sin superar entre todas el importe original.
- PDF: el cliente y el administrador lo descargan a través de la función `factura`, que lo pide a Facturantia desde el
  servidor (sigue redirecciones y la cookie de sesión). El enlace nunca llega al navegador del cliente.
- Alineado con el cliente ya verificado con la AEAT en VIRT/Sketch8 (referencia en project-files quien-lo-sabe/tienda/referencia-sketch8):
  external_id = prefijo + secuencia (TV1, TV2…), fecha de emisión = día de emisión, «Duplicate entry» = incierta,
  estado en Hacienda guardado (`aeat_status`) y reemisión de las rechazadas desde el panel (no se rectifican).
  Única diferencia: fuera de la UE (N2) va sin bloque de IVA, como el OSS, porque la AEAT no admite tipo en N1/N2 (error 1237).
  Secretos: también vale `FACTURANTIA_EMPRESA_API_NOMBRE` (el nombre de la empresa EN LA API, no la razón social).
- Facturantia API/consultas.php (solo lectura): la revisión diaria resuelve sola las «inciertas» (si existe, guarda su número;
  si Facturantia confirma que no existe y el intento tiene más de 10 min, se reintenta) y actualiza el estado AEAT.
  «Duplicate entry» con facturas_existentes adopta el número existente. El PDF se guarda como enlaces_descarga.pdf
  (descarga directa firmada); el enlace del área de clientes (auid + PHPSESSID) queda como respaldo.
- Pruebas automáticas (simuladas, sin llamadas reales): `supabase/tests/facturas.test.js` (60 comprobaciones) y `supabase/tests/codigos.test.js` (11).
- Recordatorio de compra sin terminar: apagado por defecto; se activa en Panel → Ajustes → Compras sin terminar. Lo envía `cron-check` (`_shared/recover.ts`), la baja es `baja.html` y sus pruebas, `supabase/tests/recordatorio.test.js`.

## Cómo funciona
- **Cuenta**: email + código de 6 cifras (sin contraseña, sin SMS). La sesión queda guardada en el móvil.
- **Tele**: `tvshow.es/tv` muestra un QR; el dueño lo escanea con su móvil y pulsa «Autorizar». Una sola pantalla
  activa por licencia: al abrir otra, la anterior se bloquea (lo comprueba cada 4 minutos y al volver a la pestaña).
- **Concursantes**: entran con el QR de la sala, sin cuenta (igual que antes).
- **Pago**: Stripe Checkout o PayPal → licencia activa → factura en Facturantia (Verifactu) → correo de confirmación.
  Si Facturantia falla, el pedido queda «sin factura» en el panel con un botón para reintentar.
- **Códigos**: `TVS-XXXX-XXXX-XXXX`, de un solo uso, se crean por lotes en el panel.
- **Avisos**: cada día GitHub Actions llama a `cron-check`, que mantiene despierto el proyecto (Supabase Free se pausa
  tras 7 días sin uso) y escribe a info@homerlin.com si la base de datos, los usuarios activos o los correos pasan del 80 %.

## Probar en local
`supabase start`, `supabase functions serve --no-verify-jwt --env-file …` y pon la URL local y la clave
publishable en `config.js`. Los correos se ven en Mailpit (http://127.0.0.1:54324).
