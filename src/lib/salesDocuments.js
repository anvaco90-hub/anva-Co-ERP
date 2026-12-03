import { calculateTaxBreakdown, inferQuotationTaxType, round2 } from './tax.js'
import { isCancelledStatus } from './projectFinancials.js'

/**
 * Pure helpers for the sales document chain QT → BL → INV → CN.
 * See docs/superpowers/specs/2026-12-02-sales-billing-documents-design.md
 */

export function defaultVatPoint(quotationType) {
  return quotationType === 'product' ? 'bl' : 'inv'
}

export function docTitles(vatPoint) {
  return vatPoint === 'bl'
    ? { bl: 'ใบแจ้งหนี้/ใบกำกับภาษี', inv: 'ใบเสร็จรับเงิน' }
    : { bl: 'ใบแจ้งหนี้/ใบวางบิล', inv: 'ใบกำกับภาษี/ใบเสร็จรับเงิน' }
}

/** Legacy / pre-feature BLs (or an unknown BL) posted VAT at BL: never title their INV a tax invoice. */
export function effectiveVatPoint(billing) {
  return billing?.is_legacy || billing?.vat_point == null ? 'bl' : billing.vat_point
}

/** Printed title: BL by own vat_point, INV by its BL's vat_point, CN fixed. */
export function printTitle(docType, doc, chain) {
  if (docType === 'CN') return 'ใบลดหนี้/ใบกำกับภาษี'
  if (docType === 'BL') return docTitles(effectiveVatPoint(doc)).bl
  // cash sale INV (053): no BL, output VAT is posted by the INV itself
  if (doc && doc.billing_id == null) return docTitles('inv').inv
  const bl = chain?.billings?.find((b) => b.id === doc.billing_id)
  return docTitles(effectiveVatPoint(bl)).inv
}

export function revenueAccountCode(quotationType, roleCodes = {}) {
  return quotationType === 'product' ? roleCodes?.revenue_product || '4120-01' : roleCodes?.revenue_project || '4110-02'
}

function rawInstallmentAmount(row, total) {
  const v = Number(row.amount_value) || 0
  return row.amount_type === 'percent' ? (total * v) / 100 : v
}

export function resolveInstallments({ plan, rows = [], total }) {
  const t = round2(total)
  if (plan !== 'installments') return [{ seq: 1, label: 'ชำระเต็มจำนวน', amount: t }]

  const sorted = [...rows].sort((a, b) => a.seq - b.seq)
  let allocated = 0
  return sorted.map((row, i) => {
    // last installment absorbs rounding so the plan sums to the QT total exactly
    const amount = i === sorted.length - 1 ? round2(t - allocated) : round2(rawInstallmentAmount(row, t))
    allocated = round2(allocated + amount)
    return { seq: row.seq, label: row.label, amount }
  })
}

export function validateInstallmentPlan({ plan, rows = [], total }) {
  if (plan !== 'installments') return { ok: true, errors: [] }

  const errors = []
  if (rows.length === 0) errors.push('ต้องมีอย่างน้อย 1 งวด')
  if (rows.some((r) => !(Number(r.amount_value) > 0))) errors.push('ยอดแต่ละงวดต้องมากกว่า 0')

  const t = round2(total)
  const exactSum = rows.reduce((s, r) => s + rawInstallmentAmount(r, t), 0)
  if (rows.length > 0 && Math.abs(exactSum - t) >= 0.005) {
    errors.push(`ยอดรวมทุกงวด (${round2(exactSum).toFixed(2)}) ไม่เท่ากับยอดใบเสนอราคา (${t.toFixed(2)})`)
  }
  return { ok: errors.length === 0, errors }
}

function quotationVatRate(quotation) {
  return inferQuotationTaxType(quotation) === 'vat_exempt' ? 0 : Number(quotation?.vat_rate ?? 7)
}

/** Same total the existing AR invoice payload uses (buildSalesInvoicePayload). */
export function quotationBillingTotal(quotation) {
  const afterDisc =
    quotation?.after_discount != null && Number(quotation.after_discount) > 0
      ? Number(quotation.after_discount)
      : Math.max(0, Number(quotation?.subtotal || 0) - Number(quotation?.discount_amount || 0))
  const raw = afterDisc > 0 ? afterDisc : Number(quotation?.grand_total || quotation?.total_amount || 0)
  const breakdown = calculateTaxBreakdown({
    rawTotal: raw,
    taxType: inferQuotationTaxType(quotation || {}),
    vatRate: quotationVatRate(quotation),
  })
  return round2(breakdown.totalWithVat)
}

/** installmentAmount includes VAT; split back into subtotal + VAT so they always add up exactly. */
export function buildBillingAmounts({ quotation, installmentAmount }) {
  const total = round2(installmentAmount)
  const vatRate = quotationVatRate(quotation)
  const subtotal = vatRate > 0 ? round2((total * 100) / (100 + vatRate)) : total
  const whtRate = Number(quotation?.wht_rate || 0)
  return {
    subtotal,
    vat_rate: vatRate,
    vat_amount: round2(total - subtotal),
    wht_rate: whtRate,
    wht_amount: round2((subtotal * whtRate) / 100),
    total_amount: total,
  }
}

export function computeReceiptAmounts({ billing, whtRate = 0 }) {
  const subtotal = round2(billing.subtotal)
  const total = round2(billing.total_amount)
  const wht = round2((subtotal * (Number(whtRate) || 0)) / 100)
  return {
    subtotal,
    vat_amount: round2(billing.vat_amount),
    total_amount: total,
    wht_amount: wht,
    net_received: round2(total - wht),
  }
}

export function isQuotationBillingLocked(billings = []) {
  return billings.some((b) => !isCancelledStatus(b.status))
}

export function installmentStatus(installment, billings = [], receipts = []) {
  // same rule as createBillingForInstallment: legacy BL (installment_seq null) is installment 1
  const billing = billings.find(
    (b) =>
      !isCancelledStatus(b.status) &&
      (b.installment_seq === installment.seq || (installment.seq === 1 && (b.installment_seq == null || b.is_legacy)))
  )
  if (!billing) return 'ยังไม่วางบิล'
  const paid = receipts.some((r) => r.billing_id === billing.id && !isCancelledStatus(r.status))
  return paid ? 'เก็บเงินแล้ว' : 'รอเก็บเงิน'
}
