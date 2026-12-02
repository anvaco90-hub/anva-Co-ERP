import { supabase as defaultSupabase } from './supabase.js'
import { round2 } from './tax.js'

/**
 * Account codes used for Credit Notes
 */
export const CN_ACCOUNT_CODES = {
  REVENUE: '4110-01',     // รายได้จากสัญญาและงานขาย (Dr. เพื่อลดยอดขาย)
  OUTPUT_VAT: '2130-01',  // ภาษีขาย (Dr. เพื่อลดยอดภาษีขาย ภ.พ.30)
  AR: '1130-01',          // ลูกหนี้การค้า (Cr. เพื่อลดยอดหนี้คงค้าง)
  CASH: '1110-01',        // เงินสด (Cr. กรณีจ่ายคืนเงินสด)
  BANK: '1110-02',        // เงินฝากกระแสรายวัน/ออมทรัพย์ (Cr. กรณีโอนเงินคืน)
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

  if (mode === 'goods') {
    if (returnScope === 'all') {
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

  // Cap at invoice totals
  subtotal = Math.min(invSubtotal, Math.max(0, subtotal))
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
 * 1) Create Double-Entry Balanced GL Journal Entry (Dr. 4110-01, Dr. 2130-01 / Cr. 1130-01 or Refund)
 * 2) Insert negative OUTPUT_VAT record into tax_records (for ภ.พ.30)
 * 3) Update sales_invoices remaining_amount & notes/status
 * 4) Store Credit Note record (self-healing for table existence)
 */
export async function createCreditNote(
  {
    invoice,
    creditNoteNo,
    issueDate = new Date().toISOString().slice(0, 10),
    mode = 'goods',
    returnScope = 'all',
    reason = '',
    refundMethod = 'ar', // 'ar' | 'cash' | 'bank'
    partialType = 'percentage',
    partialValue = 0,
    items = [],
    userId = null,
  },
  client = defaultSupabase
) {
  if (!invoice?.id) {
    throw new Error('ไม่พบข้อมูลใบแจ้งหนี้/ใบกำกับภาษีต้นทางสำหรับออกใบลดหนี้')
  }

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

  const cnNo = (creditNoteNo || generateCreditNoteNo(issueDate)).trim()
  const effectiveReason = reason.trim() || 'ใบลดหนี้/รับคืนตามข้อตกลง'

  // Step 1: Look up Chart of Accounts
  const { data: coaRows } = await client
    .from('chart_of_accounts')
    .select('id, account_code, account_name')
    .in('account_code', [
      CN_ACCOUNT_CODES.REVENUE,
      CN_ACCOUNT_CODES.OUTPUT_VAT,
      CN_ACCOUNT_CODES.AR,
      CN_ACCOUNT_CODES.CASH,
      CN_ACCOUNT_CODES.BANK,
    ])

  const coaMap = Object.fromEntries((coaRows || []).map((c) => [c.account_code, c.id]))
  const revenueAccId = coaMap[CN_ACCOUNT_CODES.REVENUE]
  const vatAccId = coaMap[CN_ACCOUNT_CODES.OUTPUT_VAT]
  const arAccId = coaMap[CN_ACCOUNT_CODES.AR]
  const cashAccId = coaMap[CN_ACCOUNT_CODES.CASH]
  const bankAccId = coaMap[CN_ACCOUNT_CODES.BANK]

  const creditAccId =
    refundMethod === 'cash' && cashAccId
      ? cashAccId
      : refundMethod === 'bank' && bankAccId
      ? bankAccId
      : arAccId

  // Step 2: Insert Double-Entry Journal Entry
  let journalEntryId = null
  if (revenueAccId && creditAccId) {
    const jvDescription = `ใบลดหนี้ ${cnNo} (อ้างอิง ${invoice.invoice_no}): ${effectiveReason}`
    const jvPayload = {
      entry_no: `JV-${cnNo}`,
      entry_date: issueDate,
      source_module: 'manual',
      reference_type: 'MANUAL',
      reference_id: invoice.id,
      project_id: invoice.project_id || null,
      description: jvDescription,
      accounting_status: 'รอดำเนินการ',
      ...(userId ? { created_by: userId } : {}),
    }

    let { data: jvRow, error: jvErr } = await client
      .from('journal_entries')
      .insert(jvPayload)
      .select('id')
      .single()

    if (jvErr) {
      const retryRes = await client
        .from('journal_entries')
        .insert({
          ...jvPayload,
          entry_no: `JV-${cnNo}-${String(Date.now()).slice(-4)}`,
        })
        .select('id')
        .single()
      jvRow = retryRes.data
      jvErr = retryRes.error
    }

    if (!jvErr && jvRow?.id) {
      journalEntryId = jvRow.id
      const lines = [
        {
          journal_entry_id: journalEntryId,
          account_id: revenueAccId,
          contact_id: invoice.contact_id || invoice.customer_id || null,
          debit: amounts.subtotal,
          credit: 0,
          line_description: `ลดรายได้ตามใบลดหนี้ ${cnNo}`,
        },
      ]

      if (amounts.vatAmount > 0 && vatAccId) {
        lines.push({
          journal_entry_id: journalEntryId,
          account_id: vatAccId,
          contact_id: invoice.contact_id || invoice.customer_id || null,
          debit: amounts.vatAmount,
          credit: 0,
          line_description: `ลดยอดภาษีขาย (ภ.พ.30) ตามใบลดหนี้ ${cnNo}`,
        })
      }

      // Credit leg (AR or Cash/Bank refund)
      lines.push({
        journal_entry_id: journalEntryId,
        account_id: creditAccId,
        contact_id: invoice.contact_id || invoice.customer_id || null,
        debit: 0,
        credit: amounts.totalAmount,
        line_description:
          refundMethod === 'ar'
            ? `ลดยอดลูกหนี้การค้าตามใบลดหนี้ ${cnNo}`
            : `คืนเงินลูกค้าตามใบลดหนี้ ${cnNo}`,
      })

      const { error: linesErr } = await client.from('journal_entry_lines').insert(lines)
      if (!linesErr) {
        await client
          .from('journal_entries')
          .update({ accounting_status: 'อนุมัติแล้ว' })
          .eq('id', journalEntryId)
      }
    }
  }

  // Step 3: Insert negative Output VAT record into tax_records (for ภ.พ.30)
  const dObj = new Date(issueDate)
  const taxMonth = !isNaN(dObj.getTime()) ? dObj.getMonth() + 1 : new Date().getMonth() + 1
  const taxYear = !isNaN(dObj.getTime()) ? dObj.getFullYear() : new Date().getFullYear()

  await client.from('tax_records').insert({
    tax_type: 'OUTPUT_VAT',
    document_no: cnNo,
    document_date: issueDate,
    tax_month: taxMonth,
    tax_year: taxYear,
    contact_id: invoice.contact_id || invoice.customer_id || null,
    project_id: invoice.project_id || null,
    base_amount: -Math.abs(amounts.subtotal),
    vat_amount: -Math.abs(amounts.vatAmount),
    status: 'รอยื่นภาษี',
    journal_entry_id: journalEntryId,
  })

  // Step 4: Update sales_invoices remaining amount and note/status
  const newRemaining = Math.max(0, Number(invoice.remaining_amount ?? invoice.total_amount) - amounts.totalAmount)
  const cnNoteSuffix = ` [ออกใบลดหนี้ ${cnNo} จำนวน ${amounts.totalAmount.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.]`
  const updatedNotes = (invoice.notes ? `${invoice.notes}; ` : '') + cnNoteSuffix.trim()
  const updatedStatus = newRemaining <= 0 ? 'ลดหนี้ครบถ้วน' : invoice.status

  await client
    .from('sales_invoices')
    .update({
      remaining_amount: round2(newRemaining),
      notes: updatedNotes,
      status: updatedStatus,
    })
    .eq('id', invoice.id)

  // Step 5: Self-healing insert into credit_notes table if present
  let creditNoteRow = null
  const cnMissing = typeof window !== 'undefined' && window.__anvaCreditNotesMissing
  if (!cnMissing) {
    try {
      const cnPayload = {
        cn_no: cnNo,
        invoice_id: invoice.id,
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
        journal_entry_id: journalEntryId,
        created_by: userId,
      }

      const { data: savedCn, error: cnErr } = await client.from('credit_notes').insert([cnPayload]).select('*').single()
      if (cnErr && (cnErr.code === 'PGRST205' || String(cnErr.message || '').includes('404') || cnErr.status === 404)) {
        if (typeof window !== 'undefined') window.__anvaCreditNotesMissing = true
      } else {
        creditNoteRow = savedCn || null
      }
    } catch {
      // If credit_notes table does not exist yet in Supabase, the GL journal and tax_records persist the financial truth
    }
  }

  return {
    ok: true,
    creditNoteNo: cnNo,
    journalEntryId,
    amounts,
    newRemainingAmount: newRemaining,
    creditNote: creditNoteRow,
  }
}
