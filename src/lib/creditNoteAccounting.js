import { supabase as defaultSupabase } from './supabase.js'
import { round2 } from './tax.js'
import { revenueAccountCode } from './salesDocuments.js'
import { localToday } from './dates.js'

const mustOk = async (promise) => {
  const { data, error } = await promise
  if (error) throw error
  return data
}

/**
 * Account codes used for Credit Notes
 */
export const CN_ACCOUNT_CODES = {
  REVENUE: '4110-01',     // รายได้จากสัญญาและงานขาย (Dr. เพื่อลดยอดขาย)
  OUTPUT_VAT: '2130-03',  // ภาษีขาย (Dr. เพื่อลดยอดภาษีขาย ภ.พ.30)
  AR: '1130-01',          // ลูกหนี้การค้า (Cr. เพื่อลดยอดหนี้คงค้าง)
  CASH: '1110-01',        // เงินสด (Cr. กรณีจ่ายคืนเงินสด)
  BANK: '1110-02',        // เงินฝากกระแสรายวัน/ออมทรัพย์ (Cr. กรณีโอนเงินคืน)
  WHT: '1160-01',         // ภาษีถูกหัก ณ ที่จ่าย (Cr. กลับรายการส่วนที่ลูกค้าหักไว้ เฉพาะ CN จาก INV)
}

/** CN_ACCOUNT_CODES with the role-mapped accounts (revenue_legacy/output_vat/ar_trade/wht_receivable) overriding; no roleCodes = old codes. */
export function resolveCnCodes(roleCodes = {}) {
  const r = roleCodes || {}
  return {
    ...CN_ACCOUNT_CODES,
    REVENUE: r.revenue_legacy || CN_ACCOUNT_CODES.REVENUE,
    OUTPUT_VAT: r.output_vat || CN_ACCOUNT_CODES.OUTPUT_VAT,
    AR: r.ar_trade || CN_ACCOUNT_CODES.AR,
    WHT: r.wht_receivable || CN_ACCOUNT_CODES.WHT,
  }
}

/** INV-sourced CNs refund the customer: cash or bank only (spec 6.2b). */
export function validateCreditNoteRefundMethod(method) {
  return method === 'cash' || method === 'bank'
}

/** Legacy BL credit notes keep 4110-01; INV-sourced ones reverse the revenue account the QT type posted to. */
export function creditNoteRevenueAccountCode({ quotationType, isLegacy = false } = {}, roleCodes = {}) {
  return isLegacy ? resolveCnCodes(roleCodes).REVENUE : revenueAccountCode(quotationType, roleCodes)
}

/**
 * INV-sourced CN refund: the customer paid net of WHT, so the WHT share of the CN reverses 1160-01
 * (pro rata to the INV) and only the rest is refunded in cash/bank.
 */
export function computeCreditNoteRefundSplit({ cnTotal, invTotal, invWht = 0 }) {
  const whtReversal = Number(invWht) > 0 && Number(invTotal) > 0 ? round2((Number(invWht) * Number(cnTotal)) / Number(invTotal)) : 0
  return { whtReversal, cashRefund: round2(Number(cnTotal) - whtReversal) }
}

/**
 * Generate official Credit Note Number: CN-YYYYMM-XXXX
 */
export function generateCreditNoteNo(dateStr) {
  const d = dateStr ? new Date(dateStr) : new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const rand = Math.floor(1000 + Math.random() * 9000)
  return `CN-${y}${m}-${rand}`
}

/**
 * Authoritative Credit Note calculation engine.
 * Supports:
 * 1) Mode 'goods' (ขายของ):
 *    - 'all': Full invoice cancellation/return
 *    - 'itemized': Select returned items & return quantities
 * 2) Mode 'services' (จ้างบริการทำของ):
 *    - 'all': Full service cancellation
 *    - 'partial':
 *        - 'percentage': Specify % (0 - 100)
 *        - 'amount': Specify Baht amount before VAT
 */
export function calculateCreditNoteAmounts({
  mode = 'goods',
  returnScope = 'all',
  invoice = {},
  items = [],
  partialType = 'percentage',
  partialValue = 0,
}) {
  const invSubtotal = Number(invoice?.subtotal || 0)
  const invVatRate = invoice?.vat_rate != null ? Number(invoice.vat_rate) : 7
  const invVatAmount = Number(invoice?.vat_amount || 0)
  const invTotal = Number(invoice?.total_amount || 0)

  let subtotal = 0
  let vatAmount = 0
  let totalAmount = 0
  let processedItems = []

  if (mode === 'price') {
    // ลดราคาต่อหน่วย: ลดหนี้ = จำนวนเดิม x (ราคาเดิม - ราคาใหม่), ราคาใหม่จำกัดอยู่ระหว่าง 0 กับราคาเดิม
    let lineSum = 0
    processedItems = (items || []).map((it) => {
      const qty = Math.max(0, Number(it.quantity || 0))
      const oldPrice = Math.max(0, Number(it.unit_price || 0))
      const newPrice = Math.min(oldPrice, Math.max(0, Number(it.new_unit_price ?? oldPrice) || 0))
      const lineTotal = round2(qty * (oldPrice - newPrice))
      lineSum += lineTotal
      return { ...it, new_unit_price: newPrice, return_amount: lineTotal }
    })
    subtotal = round2(lineSum)
    vatAmount = invVatRate > 0 ? round2((subtotal * invVatRate) / 100) : 0
  } else if (mode === 'vat') {
    // แก้ภาษี: partialValue = VAT ที่ถูกต้อง; ลดหนี้เฉพาะ VAT ที่เรียกเก็บเกิน มูลค่าก่อน VAT ไม่เปลี่ยน
    const correctVat = Math.max(0, Number(partialValue) || 0)
    subtotal = 0
    vatAmount = round2(Math.max(0, invVatAmount - correctVat))
  } else if (mode === 'goods' || mode === 'qty') {
    // qty (ลดจำนวน) = คำนวณเหมือนคืนรายการ แต่ไม่ใช่การรับของคืน
    if (mode === 'goods' && returnScope === 'all') {
      subtotal = invSubtotal
      vatAmount = invVatAmount
      totalAmount = invTotal
      processedItems = (items || []).map((it) => ({
        ...it,
        return_qty: Number(it.quantity || 0),
        return_amount: round2(Number(it.quantity || 0) * Number(it.unit_price || 0)),
      }))
    } else {
      // Itemized return
      let lineSum = 0
      processedItems = (items || []).map((it) => {
        const origQty = Math.max(0, Number(it.quantity || 0))
        const returnQty = Math.min(origQty, Math.max(0, Number(it.return_qty || 0)))
        const unitPrice = Math.max(0, Number(it.unit_price || 0))
        const lineTotal = round2(returnQty * unitPrice)
        if (returnQty > 0) {
          lineSum += lineTotal
        }
        return {
          ...it,
          return_qty: returnQty,
          return_amount: lineTotal,
        }
      })

      subtotal = round2(lineSum)
      vatAmount = invVatRate > 0 ? round2((subtotal * invVatRate) / 100) : 0
      totalAmount = round2(subtotal + vatAmount)
    }
  } else {
    // Services mode
    if (returnScope === 'all') {
      subtotal = invSubtotal
      vatAmount = invVatAmount
      totalAmount = invTotal
    } else {
      // Partial service reduction
      if (partialType === 'percentage') {
        const pct = Math.min(100, Math.max(0, Number(partialValue) || 0))
        subtotal = round2((invSubtotal * pct) / 100)
      } else {
        // Absolute Baht amount
        const amt = Math.min(invSubtotal, Math.max(0, Number(partialValue) || 0))
        subtotal = round2(amt)
      }
      vatAmount = invVatRate > 0 ? round2((subtotal * invVatRate) / 100) : 0
      totalAmount = round2(subtotal + vatAmount)
    }
  }

  // Cap at invoice totals; VAT follows the capped base so the total cannot exceed the invoice
  const uncapped = subtotal
  subtotal = Math.min(invSubtotal, Math.max(0, subtotal))
  if (uncapped > invSubtotal && mode !== 'vat') {
    vatAmount = invVatRate > 0 ? Math.min(invVatAmount || Infinity, round2((subtotal * invVatRate) / 100)) : 0
  }
  vatAmount = Math.max(0, vatAmount)
  totalAmount = round2(subtotal + vatAmount)

  return {
    mode,
    returnScope,
    partialType,
    partialValue,
    subtotal: round2(subtotal),
    vatRate: invVatRate,
    vatAmount: round2(vatAmount),
    totalAmount: round2(totalAmount),
    processedItems,
    remainingAfterCn: round2(Math.max(0, Number(invoice?.remaining_amount ?? invTotal) - totalAmount)),
  }
}

/**
 * Execute Credit Note issuance:
 * 1) Create Double-Entry Balanced GL Journal Entry (Dr. 4110-01, Dr. 2130-03 / Cr. 1130-01 or Refund)
 * 2) Insert negative OUTPUT_VAT record into tax_records (for ภ.พ.30)
 * 3) Update sales_invoices remaining_amount & notes/status
 * 4) Store Credit Note record (self-healing for table existence)
 * All writes run in one DB transaction: RPC post_credit_note (migration 170).
 */
export async function createCreditNote(
  {
    invoice,
    taxReceipt = null, // INV (tax_receipts row): CN numbered CNYYYYMMNNNN, refund cash/bank only
    refundAccountCode = null, // INV path: account credited, from company_payment_accounts
    creditNoteNo,
    issueDate = localToday(),
    mode = 'goods',
    returnScope = 'all',
    reason = '',
    refundMethod = 'ar', // 'ar' | 'cash' | 'bank'
    partialType = 'percentage',
    partialValue = 0,
    items = [],
    userId = null,
    roleCodes = {}, // from getRoleCodes(); missing keys fall back to the old hardcoded codes
  },
  client = defaultSupabase
) {
  if (taxReceipt) {
    if (!validateCreditNoteRefundMethod(refundMethod) || !refundAccountCode) {
      throw new Error('ใบลดหนี้จากใบกำกับภาษีต้องคืนเงินเป็นเงินสดหรือโอนธนาคารเท่านั้น กรุณาเลือกบัญชีที่จ่ายคืน')
    }
    if (taxReceipt.status === 'ยกเลิก') throw new Error('ใบกำกับภาษีถูกยกเลิกแล้ว ออกใบลดหนี้ไม่ได้')
    invoice = { ...taxReceipt, invoice_no: taxReceipt.receipt_no }
  }
  if (!invoice?.id) {
    throw new Error('ไม่พบข้อมูลใบแจ้งหนี้/ใบกำกับภาษีต้นทางสำหรับออกใบลดหนี้')
  }

  const codes = resolveCnCodes(roleCodes)
  const amounts = calculateCreditNoteAmounts({
    mode,
    returnScope,
    invoice,
    items,
    partialType,
    partialValue,
  })

  if (amounts.totalAmount <= 0) {
    throw new Error('ยอดเงินใบลดหนี้ต้องมากกว่า 0.00 บาท')
  }

  let remainingCreditable = null
  let revenueCode = codes.REVENUE
  if (taxReceipt) {
    const { data: activeCns, error: cnSumErr } = await client
      .from('credit_notes')
      .select('total_amount')
      .eq('tax_receipt_id', taxReceipt.id)
      .neq('status', 'ยกเลิก')
    if (cnSumErr) throw cnSumErr
    const credited = (activeCns || []).reduce((s, c) => s + Number(c.total_amount || 0), 0)
    remainingCreditable = round2(Number(taxReceipt.total_amount || 0) - credited)
    if (amounts.totalAmount > remainingCreditable) {
      throw new Error(
        `ยอดใบลดหนี้ ${amounts.totalAmount.toFixed(2)} บาท เกินยอดคงเหลือที่ลดหนี้ได้ของใบกำกับภาษี ${taxReceipt.receipt_no} (${Math.max(0, remainingCreditable).toFixed(2)} บาท)`
      )
    }
    // reverse the revenue account the sale posted to: legacy BL -> 4110-01, else QT type, BL sale_type, cash INV sale_type
    const none = { data: null }
    const [{ data: qt }, { data: bl }] = await Promise.all([
      taxReceipt.quotation_id ? client.from('quotations').select('type').eq('id', taxReceipt.quotation_id).maybeSingle() : none,
      taxReceipt.billing_id
        ? client.from('sales_invoices').select('is_legacy, sale_type').eq('id', taxReceipt.billing_id).maybeSingle()
        : none,
    ])
    revenueCode = creditNoteRevenueAccountCode({
      quotationType: qt?.type ?? bl?.sale_type ?? taxReceipt.sale_type,
      isLegacy: Boolean(bl?.is_legacy),
    }, roleCodes)
  }

  let cnNo = (creditNoteNo || generateCreditNoteNo(issueDate)).trim()
  if (taxReceipt) {
    const { data: nextNo, error: noErr } = await client.rpc('next_monthly_doc_no', { p_prefix: 'CN', p_date: issueDate })
    if (noErr || !nextNo) throw noErr || new Error('ออกเลขที่ใบลดหนี้ไม่สำเร็จ')
    cnNo = nextNo
  }
  const effectiveReason = reason.trim() || 'ใบลดหนี้/รับคืนตามข้อตกลง'

  // Step 1: Look up Chart of Accounts
  const { data: coaRows } = await client
    .from('chart_of_accounts')
    .select('id, account_code, account_name')
    .in('account_code', [
      revenueCode,
      ...(refundAccountCode ? [refundAccountCode] : []),
      codes.OUTPUT_VAT,
      codes.AR,
      codes.CASH,
      codes.BANK,
      codes.WHT,
    ])

  const coaMap = Object.fromEntries((coaRows || []).map((c) => [c.account_code, c.id]))
  const revenueAccId = coaMap[revenueCode]
  const vatAccId = coaMap[codes.OUTPUT_VAT]
  const arAccId = coaMap[codes.AR]
  const cashAccId = coaMap[codes.CASH]
  const bankAccId = coaMap[codes.BANK]

  const creditAccId = taxReceipt
    ? coaMap[refundAccountCode]
    : refundMethod === 'cash' && cashAccId
      ? cashAccId
      : refundMethod === 'bank' && bankAccId
      ? bankAccId
      : arAccId

  const refundSplit = taxReceipt
    ? computeCreditNoteRefundSplit({ cnTotal: amounts.totalAmount, invTotal: taxReceipt.total_amount, invWht: taxReceipt.wht_amount })
    : { whtReversal: 0, cashRefund: amounts.totalAmount }
  const whtAccId = coaMap[codes.WHT]

  if (taxReceipt) {
    const missing = [
      !revenueAccId && revenueCode,
      !creditAccId && refundAccountCode,
      amounts.vatAmount > 0 && !vatAccId && codes.OUTPUT_VAT,
      refundSplit.whtReversal > 0 && !whtAccId && codes.WHT,
    ].filter(Boolean)
    if (missing.length) throw new Error(`ไม่พบผังบัญชี ${missing.join(', ')} สำหรับลงบัญชีใบลดหนี้`)
  }
  // CN แก้ภาษี: ขา Dr มีแค่ภาษีขาย ถ้าไม่พบบัญชี JV จะไม่สมดุล
  if (amounts.subtotal === 0 && amounts.vatAmount > 0 && !vatAccId) {
    throw new Error(`ไม่พบผังบัญชีภาษีขาย ${codes.OUTPUT_VAT} สำหรับลงบัญชีใบลดหนี้แก้ภาษี`)
  }

  const contactId = invoice.contact_id || invoice.customer_id || null
  const buildLines = () => {
    // CN แก้ภาษี: subtotal = 0 จึงไม่มีบรรทัดลดรายได้
    const lines = amounts.subtotal > 0 ? [
      {
        account_id: revenueAccId,
        contact_id: contactId,
        debit: amounts.subtotal,
        credit: 0,
        line_description: `ลดรายได้ตามใบลดหนี้ ${cnNo}`,
      },
    ] : []
    if (amounts.vatAmount > 0 && vatAccId) {
      lines.push({
        account_id: vatAccId,
        contact_id: contactId,
        debit: amounts.vatAmount,
        credit: 0,
        line_description: `ลดยอดภาษีขาย (ภ.พ.30) ตามใบลดหนี้ ${cnNo}`,
      })
    }
    // Credit leg (AR or Cash/Bank refund)
    lines.push({
      account_id: creditAccId,
      contact_id: contactId,
      debit: 0,
      credit: refundSplit.cashRefund,
      line_description:
        refundMethod === 'ar'
          ? `ลดยอดลูกหนี้การค้าตามใบลดหนี้ ${cnNo}`
          : `คืนเงินลูกค้าตามใบลดหนี้ ${cnNo}`,
    })
    if (refundSplit.whtReversal > 0) {
      lines.push({
        account_id: whtAccId,
        contact_id: contactId,
        debit: 0,
        credit: refundSplit.whtReversal,
        line_description: `กลับรายการภาษีถูกหัก ณ ที่จ่ายตามใบลดหนี้ ${cnNo}`,
      })
    }
    return lines
  }

  const jvPayload = {
    entry_no: `JV-${cnNo}`,
    reference_type: taxReceipt ? 'CN' : 'MANUAL',
    reference_id: invoice.id,
    description: `ใบลดหนี้ ${cnNo} (อ้างอิง ${invoice.invoice_no}): ${effectiveReason}`,
  }

  if (!taxReceipt) {
    // เส้นทางเดิมของ BL ที่ไม่มีใบกำกับภาษี
    if (!revenueAccId || !creditAccId) {
      throw new Error('ไม่พบผังบัญชีรายได้/ลูกหนี้สำหรับใบลดหนี้ จึงยังไม่ได้บันทึก')
    }
    // cap: the CN amount comes from the BL total, so earlier active CNs must be subtracted here
    const { data: activeCns, error: cnSumErr } = await client.from('credit_notes').select('total_amount, status').eq('invoice_id', invoice.id)
    if (cnSumErr) throw cnSumErr
    const credited = (activeCns || [])
      .filter((c) => (c.status || 'ออกแล้ว') !== 'ยกเลิก')
      .reduce((sum, c) => sum + Number(c.total_amount || 0), 0)
    const creditable = round2(Number(invoice.total_amount || 0) - credited)
    if (amounts.totalAmount > creditable) {
      throw new Error(`ยอดใบลดหนี้ ${amounts.totalAmount.toFixed(2)} บาท เกินยอดคงเหลือที่ลดหนี้ได้ของ ${invoice.invoice_no} (${Math.max(0, creditable).toFixed(2)} บาท)`)
    }
  }

  const cnRow = {
    cn_no: cnNo,
    // INV CN: chain + cancel RPC find CNs of a BL via invoice_id
    invoice_id: taxReceipt ? taxReceipt.billing_id || null : invoice.id,
    tax_receipt_id: taxReceipt?.id || null,
    status: 'ออกแล้ว',
    quotation_id: invoice.quotation_id || null,
    customer_id: invoice.customer_id || null,
    contact_id: invoice.contact_id || null,
    project_id: invoice.project_id || null,
    issue_date: issueDate,
    mode,
    return_scope: returnScope,
    reason: effectiveReason,
    refund_method: refundMethod,
    subtotal: amounts.subtotal,
    vat_rate: amounts.vatRate,
    vat_amount: amounts.vatAmount,
    total_amount: amounts.totalAmount,
    created_by: userId,
  }
  // legacy BL only: appended to sales_invoices.notes (CreditNoteModal reads the CN number back from it)
  const invoiceNote = taxReceipt
    ? null
    : `[ออกใบลดหนี้ ${cnNo} จำนวน ${amounts.totalAmount.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.]`

  let posted
  try {
    posted = await mustOk(client.rpc('post_credit_note', { p_cn: cnRow, p_jv: jvPayload, p_lines: buildLines(), p_invoice_note: invoiceNote }))
  } catch (err) {
    throw new Error(`บันทึกใบลดหนี้ ${cnNo} ไม่สำเร็จ ไม่มีรายการใดถูกบันทึก: ${err?.message || err}`)
  }
  if (!posted?.journal_entry_id) throw new Error(`บันทึกใบลดหนี้ ${cnNo} ไม่สำเร็จ: ไม่ได้รับข้อมูลกลับ`)

  return {
    ok: true,
    creditNoteNo: cnNo,
    journalEntryId: posted.journal_entry_id,
    amounts,
    // INV: the BL is already settled (เก็บเงินแล้ว); the CN only refunds cash/bank. Legacy BL: remaining after the CN, from the locked row.
    newRemainingAmount: taxReceipt ? round2(remainingCreditable - amounts.totalAmount) : Number(posted.new_remaining),
    creditNote: posted.credit_note,
  }
}
