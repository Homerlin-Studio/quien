// Facturas con la API Verifactu de Facturantia (https://www.facturantia.com/api_verifactu.php).
// Se envía un XML con una proforma (EsquemaProformas.xsd) y la acción «emitir»; Facturantia la convierte
// en factura, la registra en Verifactu y devuelve su número y el QR de la AEAT.
import { env } from './util.ts';

const x = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!));
const n2 = (v: number) => v.toFixed(2);
const EU = ['AUT', 'BEL', 'BGR', 'HRV', 'CYP', 'CZE', 'DNK', 'EST', 'FIN', 'FRA', 'DEU', 'GRC', 'HUN', 'IRL', 'ITA', 'LVA', 'LTU', 'LUX', 'MLT', 'NLD', 'POL', 'PRT', 'ROU', 'SVK', 'SVN', 'SWE'];

export type Billing = {
  simplified?: boolean; // compra rápida sin datos fiscales: factura simplificada (F2) sin identificar al destinatario
  bill_type: 'F' | 'J'; bill_name: string; bill_doc_type: string; bill_doc: string;
  bill_address: string; bill_zip: string; bill_city: string; bill_province: string; bill_country: string; email?: string;
};

// Nombre asignado a la empresa EN LA API de Facturantia (no la razón social). Admite también el nombre de la referencia.
export const empresa = () => env('FACTURANTIA_EMPRESA') || env('FACTURANTIA_EMPRESA_API_NOMBRE');

export function configured() {
  return !!(env('FACTURANTIA_EMAIL') && env('FACTURANTIA_TOKEN') && empresa());
}

export type InvoiceInput = {
  externalId: string; serie: string; ejercicio: string; baseCents: number; taxCents: number; totalCents: number; vatRate: number;
  concept: string; billing: Billing & { bill_vat_eu?: string | null; phone?: string | null }; method: string; date: Date;
  treatment?: 'nacional' | 'ue_b2b' | 'ue_oss' | 'fuera_ue'; justification?: string;
  // Rectificativa (por diferencias, importes en negativo) de una factura ya emitida.
  rect?: { numero: string; ejercicio: string; fecha: string; motivo: string; tipo: 'I' | 'S' };
};

// Factura simplificada (art. 4 y 7 RD 1619/2012): sin datos del cliente, solo en España y hasta 400 € IVA incluido.
// En F2 sin identificación del destinatario (art. 6.1.d, <factura_simplificada_art_61d>) la AEAT no recibe datos del
// cliente, pero el esquema de Facturantia exige el bloque <cliente>: va una ficha genérica que solo vive en Facturantia
// (el mismo criterio que Sketch8, con marcador SINDOC). Si se rectifica, la rectificativa es R5.
export const SIMPLIFIED_MAX_CENTS = 40000;
export const SIMPLIFIED_DOC = 'SINDOC';
export const isSimplified = (b: { simplified?: unknown } | null | undefined) => b?.simplified === true;
const SIMPLIFIED_CLIENT: Billing = {
  bill_type: 'F', bill_name: 'Cliente sin identificar', bill_doc_type: '06', bill_doc: SIMPLIFIED_DOC,
  bill_address: 'No consta', bill_zip: '00000', bill_city: 'No consta', bill_province: 'No consta', bill_country: 'ESP',
};

// Bloque <fiscalidad_especial> por tratamiento (CLAVE_REGIMEN_TYPE y TIPO_OPERACION_TYPE del XSD).
const FISCAL: Record<string, { clave: string; tipo: string; taxBlock: boolean }> = {
  nacional: { clave: '01', tipo: 'S1', taxBlock: true },
  ue_b2b: { clave: '01', tipo: 'S2', taxBlock: true },     // inversión del sujeto pasivo, IVA 0 %
  ue_oss: { clave: '17', tipo: 'N2', taxBlock: false },    // OSS: sin impuestos repercutidos
  fuera_ue: { clave: '01', tipo: 'N2', taxBlock: false },  // no sujeta por reglas de localización
};

// Estructura copiada del cliente verificado contra la AEAT (VIRT/Sketch8, referencia-sketch8/codigo/facturantia.server.ts).
// Diferencia consciente: fuera de la UE (N2) tampoco lleva bloque de IVA, porque la AEAT rechaza TipoImpositivo
// en operaciones N1/N2 (error 1237, ver gotchas.md punto 14).
export function buildXml(o: InvoiceInput) {
  if (o.baseCents + o.taxCents !== o.totalCents) throw new Error('importes que no cuadran');
  const tr = o.treatment || 'nacional', F = FISCAL[tr];
  const simp = isSimplified(o.billing);
  if (simp && tr !== 'nacional') throw new Error('factura simplificada solo para ventas en España');
  if (simp && Math.abs(o.totalCents) > SIMPLIFIED_MAX_CENTS) throw new Error('factura simplificada por encima de 400 €');
  if (!F.taxBlock && o.taxCents !== 0) throw new Error('tratamiento sin IVA con cuota distinta de 0');
  const day = o.date.toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' }); // AAAA-MM-DD en hora de Madrid
  const b: InvoiceInput['billing'] = simp ? { ...SIMPLIFIED_CLIENT, email: o.billing.email } : o.billing;
  const country = (b.bill_country || 'ESP').toUpperCase();
  const residence = country === 'ESP' ? 'R' : EU.includes(country) ? 'U' : 'E';
  const reverse = tr === 'ue_b2b' && !!b.bill_vat_eu;
  const docNum = reverse ? b.bill_vat_eu! : b.bill_doc;
  const docType = simp ? b.bill_doc_type : country === 'ESP' ? (/^[XYZ]/i.test(b.bill_doc) ? 'nie' : 'nif') : reverse ? '02' : '04';
  const company = b.bill_type === 'J';
  const parts = b.bill_name.trim().split(/\s+/);
  const whole = company || simp || parts.length < 2;
  const nombre = whole ? b.bill_name.trim() : parts[0], apellidos = whole ? '' : parts.slice(1).join(' ');
  const cut = (v: unknown, n: number) => x(String(v ?? '').slice(0, n));
  const eur = (c: number) => n2(c / 100);
  const fiscal = tr === 'nacional' ? null : { ...F, just: (o.justification || '').slice(0, 2500) };
  const imp = `
        <impuesto_repercutido>
          <impuesto>IVA</impuesto>
          <porcentaje>${o.vatRate}</porcentaje>
          <base_imponible>${eur(o.baseCents)}</base_imponible>
          <importe>${eur(o.taxCents)}</importe>
          <recargo_equivalencia_importe>0.00</recargo_equivalencia_importe>
          <importe_especial>0.00</importe_especial>
          <importe_total>${eur(o.taxCents)}</importe_total>
        </impuesto_repercutido>`;
  const r = o.rect;
  return `<?xml version="1.0" encoding="UTF-8"?>
<proformas>
  <proforma>
    <external_id>${cut(o.externalId, 60)}</external_id>
    <serie_factura>${cut(o.serie, 10)}</serie_factura>
    <ejercicio>${cut(o.ejercicio, 4)}</ejercicio>
    <fecha_emision>${day}</fecha_emision>
    <fecha_vencimiento>${day}</fecha_vencimiento>
    <descripcion_general>${cut(o.concept, 500)}</descripcion_general>
    <tipo_factura>${r ? (simp ? 'R5' : 'R1') : simp ? 'F2' : 'F1'}</tipo_factura>${simp && !r ? `
    <factura_simplificada_art_61d>1</factura_simplificada_art_61d>` : ''}${r ? `
    <factura_rectificativa>1</factura_rectificativa>
    <factura_rectificativa_numero>${cut(r.numero, 20)}</factura_rectificativa_numero>
    <factura_rectificativa_ejercicio>${cut(r.ejercicio, 4)}</factura_rectificativa_ejercicio>
    <factura_rectificativa_fecha_emision>${cut(r.fecha, 10)}</factura_rectificativa_fecha_emision>
    <factura_rectificativa_motivo_codigo>${cut(r.motivo || '16', 2)}</factura_rectificativa_motivo_codigo>
    <factura_rectificativa_tipo>${r.tipo || 'I'}</factura_rectificativa_tipo>` : ''}
    <permitir_email_y_afc>1</permitir_email_y_afc>
    <cliente>
      <tipo_persona>${company ? 'J' : 'F'}</tipo_persona>
      <nombre>${cut(nombre, 50)}</nombre>${apellidos ? `
      <apellidos>${cut(apellidos, 50)}</apellidos>` : ''}${company ? `
      <nombre_comercial>${cut(b.bill_name, 50)}</nombre_comercial>` : ''}
      <tipo_documento>${docType}</tipo_documento>
      <numero_documento>${cut(docNum, 20)}</numero_documento>
      <observacion>Cliente creado automáticamente desde tvshow.es</observacion>
      <tipo_residencia>${residence}</tipo_residencia>
      <codigo_pais>${cut(country, 3)}</codigo_pais>
      <domicilio>${cut(b.bill_address, 50)}</domicilio>
      <poblacion>${cut(b.bill_city, 50)}</poblacion>
      <provincia>${cut(b.bill_province || b.bill_city, 20)}</provincia>
      <cp>${cut(b.bill_zip, 5)}</cp>${b.phone ? `
      <telefono>${cut(b.phone, 15)}</telefono>` : ''}${b.email ? `
      <email>${cut(b.email, 100)}</email>
      <persona_contacto>${cut(simp ? b.email : b.bill_name, 50)}</persona_contacto>` : ''}
    </cliente>
    <conceptos>
      <concepto>
        <descripcion>${cut(o.concept, 500)}</descripcion>
        <unidad_medida>01</unidad_medida>
        <unidades>1</unidades>
        <base_unidad>${eur(o.baseCents)}</base_unidad>
${F.taxBlock ? `        <impuestos_repercutidos>${imp}
        </impuestos_repercutidos>
` : ''}        <total_impuestos_repercutidos>${eur(o.taxCents)}</total_impuestos_repercutidos>
        <importe_bruto>${eur(o.baseCents)}</importe_bruto>
        <base_imponible>${eur(o.baseCents)}</base_imponible>
        <importe_total>${eur(o.totalCents)}</importe_total>${fiscal ? `
        <fiscalidad_especial>
          <clave_regimen>${fiscal.clave}</clave_regimen>
          <tipo>${fiscal.tipo}</tipo>
          <justificacion>${x(fiscal.just)}</justificacion>
        </fiscalidad_especial>` : ''}
      </concepto>
    </conceptos>
    <importe_bruto>${eur(o.baseCents)}</importe_bruto>
    <total_descuentos>0</total_descuentos>
    <total_cargos>0</total_cargos>
    <total_importe_bruto>${eur(o.baseCents)}</total_importe_bruto>
${F.taxBlock ? `    <impuestos_repercutidos>${imp}
    </impuestos_repercutidos>
` : ''}    <total_impuestos_repercutidos>${eur(o.taxCents)}</total_impuestos_repercutidos>
    <total_impuestos_retenidos>0</total_impuestos_retenidos>
    <importe_total>${eur(o.totalCents)}</importe_total>
    <total_subvenciones>0</total_subvenciones>
    <total_anticipos>0</total_anticipos>
    <total_a_pagar>${eur(o.totalCents)}</total_a_pagar>
    <total_suplidos>0</total_suplidos>
    <total_gastos_financieros>0</total_gastos_financieros>
    <total_retencion>0</total_retencion>
    <total_pagos_especie>0</total_pagos_especie>
    <total_a_ejecutar>${eur(o.totalCents)}</total_a_ejecutar>
    <forma_pago>
      <metodo>${o.method}</metodo>
    </forma_pago>${fiscal ? `
    <literales_legales>${x(fiscal.just)}</literales_legales>` : ''}
  </proforma>
</proformas>`;
}

// Enlace «predictivo» al área de cliente de Facturantia. Se guarda en la base de datos, pero nunca se envía al navegador.
const AFC = () => env('FACTURANTIA_AFC_URL', 'https://www.facturantia.com/ver_afc_api.php');
export function pdfLink(auid: string, externalId: string, doc: string, year: string) {
  const q = new URLSearchParams({ auid, aen: empresa(), aej: year, aeid: externalId, acn: doc });
  return AFC() + '?' + q.toString();
}

// Descarga el PDF desde el servidor, como el cliente verificado: abre el enlace siguiendo hasta 3 redirecciones
// (solo dentro de Facturantia) guardando PHPSESSID, y pide get_factura_cliente y get_factura_cliente_pdf.
export async function downloadPdf(link: string): Promise<{ bytes: ArrayBuffer; filename: string }> {
  const origin = new URL(AFC()).origin;
  let cur = new URL(link);
  if (cur.origin !== origin) throw new Error('enlace de factura no válido');
  // Enlace firmado de descarga directa (enlaces_descarga.pdf): se abre sin cabeceras ni cookies.
  if (cur.pathname.endsWith('/API/descargas.php')) {
    const r = await fetch(cur, { signal: AbortSignal.timeout(30000) });
    if (!r.ok || !(r.headers.get('content-type') || '').includes('application/pdf')) { await r.body?.cancel(); throw new Error('Facturantia no devolvió el PDF (' + r.status + ')'); }
    const filename = (r.headers.get('content-disposition') || '').match(/filename="?([^";]+)"?/i)?.[1] || 'factura.pdf';
    return { bytes: await r.arrayBuffer(), filename };
  }
  let cookie = '';
  for (let i = 0; i < 3; i++) {
    const r = await fetch(cur.toString(), { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
    cookie = (r.headers.get('set-cookie') || '').match(/PHPSESSID=[^;,\s]+/i)?.[0] || cookie;
    await r.body?.cancel();
    if (r.status < 300 || r.status >= 400) break;
    const next = new URL(r.headers.get('location') || '', cur);
    if (next.origin !== origin) throw new Error('Facturantia devolvió una ubicación no válida');
    cur = next;
  }
  if (!cookie || !cur.pathname.includes('/factura_cliente.php')) throw new Error('No se pudo abrir la factura en Facturantia');
  const receptor = new URL('factura_cliente/factura_cliente_receptor.php', cur).toString();
  const form = { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' };
  const j = await (await fetch(receptor, { method: 'POST', headers: form, body: new URLSearchParams({ a: 'get_factura_cliente' }) })).json().catch(() => ({}));
  if (!j.factura_cliente) throw new Error(j.mensaje_error || j.mensaje_atencion || 'Factura no disponible');
  const p = await fetch(receptor, { method: 'POST', headers: form, body: new URLSearchParams({ a: 'get_factura_cliente_pdf', d: JSON.stringify({ factura: j.factura_cliente }) }) });
  if (!p.ok || !(p.headers.get('content-type') || '').includes('application/pdf')) { await p.body?.cancel(); throw new Error(p.headers.get('x-error-message') || 'Facturantia no pudo generar el PDF'); }
  const filename = (p.headers.get('content-disposition') || '').match(/filename="?([^";]+)"?/i)?.[1] || 'factura.pdf';
  return { bytes: await p.arrayBuffer(), filename };
}

const headers = (ejercicio: string) => ({
  'X-Usuario-Email': env('FACTURANTIA_EMAIL'), 'X-Token': env('FACTURANTIA_TOKEN'), 'X-Empresa-Nombre': empresa(), 'X-Empresa-Ejercicio': ejercicio,
});
const pdfOf = (d: Record<string, any>, ext: string): string | null => d?.enlaces_descarga?.[ext]?.pdf ?? d?.enlaces_descarga?.pdf ?? null;

// Consulta de solo lectura de una factura emitida por su external_id (API/consultas.php).
// { found: false } solo si Facturantia responde 404 «no se ha encontrado»; cualquier otro fallo lanza.
export async function lookupInvoice(externalId: string, ejercicio: string): Promise<
  { found: false } | { found: true; number: string; qr: string | null; pdf: string | null; aeat: string; error: string | null }> {
  const u = new URL(env('FACTURANTIA_CONSULTAS_URL', 'https://www.facturantia.com/API/consultas.php'));
  u.searchParams.set('tipo', 'factura'); u.searchParams.set('external_id', externalId);
  const r = await fetch(u, { headers: headers(ejercicio), signal: AbortSignal.timeout(20000) });
  const d = await r.json().catch(() => null);
  if (r.status === 404 && d && /no se ha encontrado/i.test(String(d.error || ''))) return { found: false };
  if (!r.ok || !d?.factura?.numero_factura) throw new Error(`consulta a Facturantia fallida (${r.status}): ${String(d?.error || '').slice(0, 200)}`);
  const f = d.factura;
  return { found: true, number: f.numero_factura, qr: f.enlace_qr ?? null, pdf: f.enlaces_descarga?.pdf ?? null, aeat: aeatFromText(f.estado_aeat), error: f.descripcion_error || null };
}

// estado_aeat de las consultas: CORRECTA, RECHAZADA, ACEPTADA CON ERRORES, NO SE ENVÍA…
export function aeatFromText(t: unknown) {
  const v = String(t || '').toUpperCase();
  if (v.includes('RECHAZ')) return 'rechazada';
  if (v.includes('ERROR')) return 'aceptada_con_errores';
  if (v === 'CORRECTA' || v.includes('ACEPTAD')) return 'aceptada';
  return 'desconocido';
}

// Error con resultado incierto (timeout, corte de red, error 5xx): la factura pudo emitirse. No se reintenta a ciegas.
export class Uncertain extends Error {}

export async function emitInvoice(o: InvoiceInput, timeoutMs = Number(env('FACTURANTIA_TIMEOUT_MS', '30000'))) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  const xml = buildXml(o); // un error aquí no llega a enviar nada: es un error normal, no incierto
  let res: Response, text: string;
  try {
    res = await fetch(env('FACTURANTIA_API_URL', 'https://www.facturantia.com/API/proformas_receptor.php'), {
      method: 'POST',
      signal: ctrl.signal,
      headers: { ...headers(o.ejercicio), 'Content-Type': 'application/xml', 'X-Accion': 'emitir' },
      body: xml,
    });
    text = await res.text();
  } catch (e) {
    throw new Uncertain('sin respuesta de Facturantia: ' + String((e as Error).message || e));
  } finally { clearTimeout(t); }
  if (res.status >= 500) throw new Uncertain(`Facturantia respondió ${res.status}`);
  let data: Record<string, any> = {};
  try { data = JSON.parse(text); } catch { throw new Uncertain('respuesta no válida de Facturantia: ' + text.slice(0, 200)); }
  if (!res.ok || data.estado_envio_facturantia !== 'CORRECTO') {
    const msg = String(data.error || data.mensaje_error || data.mensaje_atencion || text || res.status).slice(0, 500);
    // Ya existe una factura con ese external_id (se emitió en un intento anterior sin respuesta): se adopta su número.
    if (/duplicate entry|duplicad/i.test(msg)) {
      const existing = data.facturas_existentes?.[o.externalId];
      if (!existing) throw new Uncertain('Facturantia dice que ya existe ' + o.externalId + ' pero no da su número: comprobar a mano');
      const l = await lookupInvoice(o.externalId, o.ejercicio).catch(() => null);
      const info = l && l.found ? l : null;
      return { number: String(existing), qr: info?.qr ?? null, pdf: info?.pdf ?? null, status: res.status, aeat: info?.aeat ?? 'desconocido', existed: true };
    }
    throw new Error(msg);
  }
  const number = data.numeros_facturas?.[o.externalId] ?? null;
  const qr = data.enlaces_qr?.[o.externalId] ?? null;
  if (!number) throw new Uncertain('Facturantia no devolvió número para ' + o.externalId);
  let pdf = pdfOf(data, o.externalId), aeat = aeatStatus(data);
  if (!pdf) { const l = await lookupInvoice(o.externalId, o.ejercicio).catch(() => null); if (l?.found) { pdf = l.pdf; if (aeat === 'desconocido') aeat = l.aeat; } }
  return { number: number as string, qr: qr as string | null, status: res.status, aeat, pdf, existed: false };
}

// Estado en Hacienda (Verifactu) según la respuesta de Facturantia.
export function aeatStatus(d: Record<string, any>) {
  if (d?.verifactu_total_facturas_enviadas == null) return 'desconocido';
  const n = (k: string) => Number(d[k] ?? 0);
  if (n('verifactu_total_facturas_rechazadas') > 0) return 'rechazada';
  if (n('verifactu_total_facturas_aceptadas_con_errores') > 0) return 'aceptada_con_errores';
  if (n('verifactu_total_facturas_correctas') > 0) return 'aceptada';
  return 'desconocido';
}
