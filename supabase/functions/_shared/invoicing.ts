// Emisión de facturas: un paso separado del cobro, idempotente y recuperable.
// - Una sola factura ordinaria por cobro (índice único en la base de datos).
// - invoice_claim reserva la factura de forma atómica: dos peticiones simultáneas no emiten dos veces.
// - Si Facturantia no responde (timeout, 5xx), la factura queda «incierta» y no se reemite sola:
//   hay que comprobarla en Facturantia y resolverla en el panel.
// - El tratamiento fiscal (España, UE empresa, UE particular OSS, fuera de la UE) se decide aquí, en el servidor.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { configured, emitInvoice, isSimplified, pdfLink, SIMPLIFIED_DOC, Uncertain, type Billing } from './facturantia.ts';
import { checkVies, decide, EU } from './tax.ts';
import { env, getSetting } from './util.ts';

export type InvoicingCfg = { enabled?: boolean; admin_only?: boolean; prefix?: string; serie?: string; serie_rect?: string; auid?: string; roi?: boolean; oss?: boolean };
const PRODUCT = '¿Quién lo sabe? · Licencia de por vida';

export async function issueInvoice(db: SupabaseClient, orderId: string, opts: { manual?: boolean } = {}) {
  const cfg = await getSetting<InvoicingCfg>(db, 'invoicing');
  if (!cfg.enabled) return { skipped: 'desactivada' };
  if (!configured() || !cfg.serie) return { skipped: 'sin_configurar' };
  const { data: order } = await db.from('orders').select('id, user_id, provider, paid_at, status').eq('id', orderId).single();
  if (!order || order.status !== 'paid') return { skipped: 'no_pagado' };
  if (cfg.admin_only && !opts.manual) {
    const { data: p } = await db.from('profiles').select('is_admin').eq('id', order.user_id).maybeSingle();
    if (!p?.is_admin) return { skipped: 'solo_admin' };
  }
  const { data: prep, error: e1 } = await db.rpc('invoice_prepare', { p_order: orderId });
  if (e1) throw e1;
  if (!['pendiente', 'error'].includes(prep.status)) return { status: prep.status, skipped: 'ocupada_o_hecha' };

  // Tratamiento fiscal (solo mientras no se ha emitido).
  const b = prep.billing as Billing & { bill_vat_eu?: string };
  // Compra rápida (factura simplificada): solo se ofrece para España, así que el tratamiento es siempre nacional.
  const simp = isSimplified(b);
  const country = simp ? 'ESP' : String(b.bill_country || 'ESP').toUpperCase();
  let vies: boolean | null = null;
  if (!simp && EU.includes(country) && b.bill_type === 'J' && b.bill_vat_eu) {
    vies = (await checkVies(country, b.bill_vat_eu)).valid;
    if (vies === null) {
      await db.from('invoices').update({ last_error: 'VIES no disponible: se reintentará' }).eq('id', prep.id).in('status', ['pendiente', 'error']);
      return { skipped: 'vies_no_disponible' };
    }
  }
  const price = await getSetting<{ vatRate?: number }>(db, 'price');
  const ossRates = await getSetting<Record<string, number>>(db, 'oss_rates');
  const t = decide({ country, billType: b.bill_type, vatEu: b.bill_vat_eu, viesValid: vies, totalCents: prep.total_cents, spainRate: price.vatRate ?? 21, roi: !!cfg.roi, oss: !!cfg.oss, ossRates });
  if ('error' in t) {
    await db.from('invoices').update({ last_error: t.error }).eq('id', prep.id).in('status', ['pendiente', 'error']);
    return { skipped: 'tratamiento', error: t.error };
  }
  await db.rpc('invoice_set_treatment', { p_id: prep.id, p: t });
  return emit(db, prep.id, order.provider, order.paid_at, cfg);
}

// Emite una factura ya preparada (ordinaria o rectificativa) usando el bloqueo atómico.
export async function emit(db: SupabaseClient, invoiceId: string, provider: string, paidAt: string | null, cfg: InvoicingCfg) {
  // Facturantia pide no enviar en paralelo a la misma empresa: se espera (hasta ~20 s) a que acabe otra emisión en curso.
  for (let i = 0; i < 10; i++) {
    const { count } = await db.from('invoices').select('id', { count: 'exact', head: true }).eq('status', 'emitiendo').neq('id', invoiceId).gt('locked_until', new Date().toISOString());
    if (!count) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  const { data: inv, error: e2 } = await db.rpc('invoice_claim', { p_id: invoiceId });
  if (e2) throw e2;
  if (!inv?.id) return { skipped: 'ocupada_o_hecha' };
  const shop = await getSetting<{ productName?: string }>(db, 'shop');
  const texts = await getSetting<Record<string, string>>(db, 'tax_texts');
  const b = inv.billing as Billing & { bill_vat_eu?: string };
  let rect;
  try {
    if (inv.kind === 'rectificativa') {
      const { data: o } = await db.from('invoices').select('number, ejercicio, issued_at').eq('id', inv.original_id).single();
      if (!o) throw new Error('original no encontrada');
      rect = { numero: o.number, ejercicio: o.ejercicio, fecha: new Date(o.issued_at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' }), motivo: inv.rect_motivo || '16', tipo: (inv.rect_tipo || 'I') as 'I' };
    }
    const r = await emitInvoice({
      externalId: inv.external_id, serie: inv.serie || cfg.serie!, ejercicio: inv.ejercicio,
      baseCents: inv.base_cents, taxCents: inv.tax_cents, totalCents: inv.total_cents, vatRate: Number(inv.tax_rate),
      concept: (shop.productName || PRODUCT) + (rect && inv.reason ? ' · Rectificación: ' + inv.reason : ''),
      billing: b, treatment: inv.tax_treatment,
      justification: (texts[inv.tax_treatment] || '').replaceAll('{pais}', inv.dest_country || '').replaceAll('{tipo}', String(inv.dest_vat_rate ?? '')),
      method: provider === 'paypal' ? env('FACTURANTIA_METODO_PAYPAL', 'tarjeta') : env('FACTURANTIA_METODO_STRIPE', 'tarjeta'),
      // Fecha de emisión = hoy (las series se comparten con otras apps y la numeración debe ir en orden de fecha).
      date: new Date(), rect,
    });
    const doc = isSimplified(b) ? SIMPLIFIED_DOC : inv.tax_treatment === 'ue_b2b' && b.bill_vat_eu ? b.bill_vat_eu : b.bill_doc;
    const pdf = r.pdf || (cfg.auid ? pdfLink(cfg.auid, inv.external_id, doc, inv.ejercicio) : null);
    await db.rpc('invoice_finish', { p_id: inv.id, p_outcome: 'emitida', p_http: r.status, p_msg: r.existed ? 'ya existía en Facturantia: se guarda su número' : 'ok', p_number: r.number, p_qr: r.qr, p_pdf: pdf });
    await db.from('invoices').update({ aeat_status: r.aeat }).eq('id', inv.id);
    const expected = inv.serie || cfg.serie; // si la serie no existe o no está activa, Facturantia usa la general
    if (expected && !String(r.number).startsWith(expected)) {
      await db.from('invoice_attempts').insert({ invoice_id: inv.id, outcome: 'aviso', message: `Facturantia la numeró fuera de la serie ${expected} (${r.number}): revisa que la serie exista y esté activa en ${inv.ejercicio}.` });
    }
    return { status: 'emitida', number: r.number, aeat: r.aeat };
  } catch (e) {
    const outcome = e instanceof Uncertain ? 'incierta' : 'error';
    await db.rpc('invoice_finish', { p_id: inv.id, p_outcome: outcome, p_http: null, p_msg: String((e as Error).message || e) });
    return { status: outcome, error: String((e as Error).message || e) };
  }
}
