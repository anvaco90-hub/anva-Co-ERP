import { calculateTaxBreakdown, inferQuotationTaxType, round2 } from './tax.js'
import { isCancelledStatus } from './projectFinancials.js'

/**
 * Pure helpers for the sales document chain QT → BL → INV → CN.
 * See docs/superpowers/specs/2026-12-02-sales-billing-documents-design.md
 */

export function defaultVatPoint(quotationType) {
  return quotationType === 'product' ? 'bl' : 'inv'
}

/** INV has one title whatever the VAT point (owner's decision 2026-12-25); only the BL title follows it. */
export function docTitles(vatPoint) {
  return {
    bl: vatPoint === 'bl' ? 'ใบแจ้งหนี้/ใบกำกับภาษี' : 'ใบแจ้งหนี้/ใบวางบิล',
    inv: 'ใบกำกับภาษี/ใบเสร็จรับเงิน',
  }
}

/** Legacy / pre-feature BLs (or an unknown BL) posted VAT at BL. */
export function effectiveVatPoint(billing) {
  return billing?.is_legacy || billing?.vat_point == null ? 'bl' : billing.vat_point
}

/** Receipts issued for each billing note: { BL number: 'IV1, IV2' }. Cancelled receipts are left out. */
export function receiptNosByBilling(billings = []) {
  return Object.fromEntries(billings
    .map((b) => [b.invoice_no, (b.tax_receipts || []).filter((r) => !isCancelledStatus(r.status)).map((r) => r.receipt_no).sort().join(', ')])
    .filter(([, nos]) => nos))
}

/** Printed title: BL by own vat_point, INV and CN fixed. */
export function printTitle(docType, doc) {
  if (docType === 'CN') return 'ใบลดหนี้/ใบกำกับภาษี'
  if (docType === 'BL') return docTitles(effectiveVatPoint(doc)).bl
  return docTitles().inv
}

/**
 * A document's own journal among the ones that name it (newest first), never a reversal. Receipt and credit
 * note journals name the BL too, and a credit note's reference is its invoice, so BL and INV match on type
 * and id; old journals without a reference are the fallback.
 */
export function pickDocJournal(journals, docType, docId) {
  const rows = (journals || []).filter((j) => !String(j.description || '').startsWith('กลับรายการ'))
  if (docType === 'CN') return rows[0] || null
  const type = docType === 'BL' ? 'INV' : 'RC'
  return rows.find((j) => j.reference_type === type && j.reference_id === docId) || rows.find((j) => !j.reference_id) || null
}

export function revenueAccountCode(quotationType, roleCodes = {}) {
  return quotationType === 'product' ? roleCodes?.revenue_product || '4120-01' : roleCodes?.revenue_project || '4110-02'
}

function rawInstallmentAmount(row, total) {
  const v = Number(row.amount_value) || 0
  return row.amount_type === 'percent' ? (total * v) / 100 : v
}

/** Sum of rows as typed (no last-row absorb): what the editor footer and the validator both use. */
export function installmentRowsSum(rows = [], total) {
  const t = round2(total)
  return round2(rows.reduce((s, r) => s + rawInstallmentAmount(r, t), 0))
}

/** What is still unpaid after each row: amount (negative = the plan is over the total) and its % of the total. */
export function installmentRemaining(rows = [], total) {
  const t = round2(total)
  return rows.map((_, i) => {
    const amount = round2(t - installmentRowsSum(rows.slice(0, i + 1), t))
    return { amount, percent: t > 0 ? round2((amount / t) * 100) : 0 }
  })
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

  rows.forEach((r) => {
    if (r.amount_type === 'percent' && Number(r.amount_value) > 100) errors.push(`งวดที่ ${r.seq}: เปอร์เซ็นต์เกิน 100`)
  })

  const t = round2(total)
  const exactSum = installmentRowsSum(rows, t)
  if (rows.length > 0 && Math.abs(exactSum - t) >= 0.005) {
    errors.push(`ยอดรวมทุกงวด (${exactSum.toFixed(2)}) ไม่เท่ากับยอดใบเสนอราคา (${t.toFixed(2)})`)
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

/**
 * ยอดใบเสร็จของ BL (รับเต็มหรือแบ่งจ่าย) — ต้องตรงกับ create_tax_receipt (migration 103)
 * amount = ยอดรวม VAT ที่รับครั้งนี้ (ว่าง = ยอดคงเหลือทั้งหมด, เกินคงเหลือ = ตัดที่คงเหลือ)
 * แบ่ง VAT ตามสัดส่วน; งวดสุดท้ายรับเศษที่เหลือพอดี ยอดรวมทุกใบจึงเท่ากับ BL เสมอ
 */
export function computeReceiptAmounts({ billing, whtRate = 0, amount = null, paidTotal = 0, paidSubtotal = 0 }) {
  const blSub = round2(billing.subtotal)
  const blTotal = round2(billing.total_amount)
  const left = round2(blTotal - (Number(paidTotal) || 0))
  const want = amount == null || amount === '' ? left : round2(Math.max(0, Number(amount) || 0))
  const total = Math.min(want, left)
  const isLast = total >= left
  const subtotal = isLast
    ? round2(blSub - (Number(paidSubtotal) || 0))
    : blTotal > 0 ? round2((blSub * total) / blTotal) : 0
  const wht = round2((subtotal * (Number(whtRate) || 0)) / 100)
  return {
    subtotal,
    vat_amount: round2(total - subtotal),
    total_amount: total,
    wht_amount: wht,
    net_received: round2(total - wht),
  }
}

export function isQuotationBillingLocked(billings = []) {
  return billings.some((b) => !isCancelledStatus(b.status))
}

/** Installment seqs that already have a live BL (legacy BL without seq = installment 1). Those rows are frozen. */
export function billedInstallmentSeqs(billings = []) {
  return new Set(
    billings.filter((b) => !isCancelledStatus(b.status)).map((b) => (b.installment_seq == null || b.is_legacy ? 1 : Number(b.installment_seq)))
  )
}

export function installmentStatus(installment, billings = [], receipts = []) {
  // same rule as createBillingForInstallment: legacy BL (installment_seq null) is installment 1
  const billing = billings.find(
    (b) =>
      !isCancelledStatus(b.status) &&
      (b.installment_seq === installment.seq || (installment.seq === 1 && (b.installment_seq == null || b.is_legacy)))
  )
  if (!billing) return 'ยังไม่วางบิล'
  const live = receipts.filter((r) => r.billing_id === billing.id && !isCancelledStatus(r.status))
  if (!live.length) return 'รอเก็บเงิน'
  // receipts without amounts (old rows) = one full receipt
  if (billing.total_amount == null || live.some((r) => r.total_amount == null)) return 'เก็บเงินแล้ว'
  const paid = live.reduce((sum, r) => sum + Number(r.total_amount || 0), 0)
  return paid >= Number(billing.total_amount) - 0.005 ? 'เก็บเงินแล้ว' : 'รับชำระบางส่วน'
}

/** CN print reference: the tax invoice it reduces (INV, or the BL when VAT was posted at BL). null = unknown. */
export function creditNoteTaxInvoiceRef(cn, chain) {
  const receipts = chain?.receipts || []
  const live = (r) => r && !isCancelledStatus(r.status)
  const fmt = (no, date) => (no ? `ใบกำกับภาษี ${no}${date ? ` ลงวันที่ ${date}` : ''}` : null)
  if (cn?.tax_receipt_id) {
    const r = receipts.find((x) => x.id === cn.tax_receipt_id)
    return r ? fmt(r.receipt_no, r.issue_date) : null
  }
  const bl = chain?.billings?.find((b) => b.id === cn?.invoice_id)
  if (!bl) return null
  if (effectiveVatPoint(bl) === 'bl') return fmt(bl.invoice_no, bl.issue_date)
  const r = receipts.find((x) => x.billing_id === bl.id && live(x))
  return r ? fmt(r.receipt_no, r.issue_date) : null
}

/** วางบิลได้ทันทีหลังออกใบเสนอราคา (ไม่ต้องรอลูกค้าอนุมัติ): ห้ามเฉพาะฉบับร่าง/ยกเลิก/ถูกปฏิเสธ/หมดอายุ */
export const QT_NOT_BILLABLE = ['draft', 'cancelled', 'rejected', 'expired']
export function canBillQuotation(quotation) {
  return Boolean(quotation?.id) && !QT_NOT_BILLABLE.includes(quotation.status)
}
