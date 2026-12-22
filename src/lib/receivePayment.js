import { localToday } from './dates.js'
import { toast } from './toast.js'
import { supabase as defaultSupabase } from './supabase.js'
import { computePayStage } from './poPaymentAccounting.js'
import { nextJournalNo, randomJournalNo } from './journalNo.js'

/**
 * Receive (RC) path of PaymentActionModal: PO/AP disbursements go through rpc('pay_po_ap') and never reach here.
 * Writes JV + lines (Dr cash/bank + fee, Cr AR), payment_transactions, approves the JV,
 * then the sales invoice / quotation paid totals.
 * `uploadAttachment()` uploads the picked file and returns its key (or null).
 * Returns { voucherNo, jvNo, effectiveStage }; throws with a Thai message on failure.
 */
export async function executeReceivePayment({
  docType,
  docId,
  docNo,
  vendorId,
  contactId,
  contactName,
  projectId,
  totalAmount,
  alreadyPaid,
  numericPay,
  numericFee,
  remainingAfter,
  paymentStage,
  paymentMethod,
  payDate,
  companyBank,
  chequeBank,
  chequeNo,
  chequeDate,
  chequePayeeName,
  chequeAttachmentNote,
  cashSource,
  cashVoucherNo,
  slipRef,
  vendorBank,
  notes,
  attachedFile,
  uploadAttachment,
}, supabase = defaultSupabase) {
  const todayStr = payDate || localToday()
  let voucherNo = randomJournalNo('RC', todayStr)
  // sequential like PV; the random number stays only as fallback when the RPC fails
  const { data: rcNo } = await supabase.rpc('next_monthly_doc_no', { p_prefix: 'RC', p_date: todayStr })
  if (rcNo) voucherNo = rcNo
  const jvNo = await nextJournalNo('RC', todayStr, supabase)

  // 0. อัปโหลดไฟล์แนบหลักฐาน (ถ้ามี)
  const uploadedAttachmentUrl = await uploadAttachment()

  // 1. ระบุรหัสบัญชีการเงินที่ใช้ตัดเงิน (Dr. / Cr.)
  let selectedAccountCode = '1110-02'
  if (paymentMethod === 'transfer') {
    selectedAccountCode = companyBank
  } else if (paymentMethod === 'cheque') {
    selectedAccountCode = chequeBank
  } else if (paymentMethod === 'cash') {
    selectedAccountCode = cashSource
  }

  // ดึง ID ผังบัญชี
  const neededCodes = [
    selectedAccountCode,
    '1130-01', // ลูกหนี้การค้า
    '5250-01', // ค่าธรรมเนียมธนาคาร
  ]

  const { data: coaRows } = await supabase
    .from('chart_of_accounts')
    .select('id, account_code')
    .in('account_code', neededCodes)

  const coaMap = (coaRows || []).reduce((acc, c) => ({ ...acc, [c.account_code]: c.id }), {})
  const cashBankAccId = coaMap[selectedAccountCode]
  const arAccId = coaMap['1130-01']
  const feeAccId = coaMap['5250-01']

  // ตรวจว่าพบทุกบัญชีที่ต้องใช้ ก่อนสร้างหัว JV เพื่อไม่ให้เหลือ JV ที่ไม่สมดุล
  const missingAccounts = []
  if (!cashBankAccId) missingAccounts.push(`บัญชีเงินสด/ธนาคาร (${selectedAccountCode})`)
  if (numericFee > 0 && !feeAccId) missingAccounts.push('ค่าธรรมเนียมธนาคาร (5250-01)')
  if (!arAccId) missingAccounts.push('ลูกหนี้การค้า (1130-01)')
  if (missingAccounts.length > 0) {
    throw new Error(`ไม่พบบัญชีในผังบัญชี: ${missingAccounts.join(', ')} — ยังไม่ได้บันทึกการจ่ายเงิน กรุณาตรวจสอบผังบัญชี/บทบาทบัญชี`)
  }

  // 2. สร้าง Journal Entry (สมุดรายวันทั่วไป)
  // คำนวณ Stage จริงจากยอดคงเหลือหลังจ่ายเสมอ (ป้องกันจ่ายบางส่วนแล้วระบบบันทึกว่าเป็นปิดยอด)
  const effectiveStage = computePayStage({ remainingAfter, alreadyPaid, paymentStage })

  const stageLabel =
    effectiveStage === 'deposit'
      ? 'มัดจำงวดแรก'
      : effectiveStage === 'installment'
      ? 'แบ่งจ่ายบางส่วน (งวด)'
      : effectiveStage === 'remaining'
      ? 'งวดคงเหลือปิดยอด'
      : 'เต็มจำนวน'
  const methodLabel = paymentMethod === 'transfer' ? 'โอนเงิน' : paymentMethod === 'cheque' ? 'เช็ค' : 'เงินสด'

  const attachmentText = attachedFile ? ` [หลักฐานแนบ: ${attachedFile.name}]` : ''
  const entryDesc = `รับชำระเงิน${stageLabel} เอกสาร ${docNo} (${contactName || 'คู่ค้า'}) ผ่าน ${methodLabel} [${voucherNo}]${attachmentText}`

  // ใช้สถานะ 'รออนุมัติ' ก่อน เพื่อไม่ให้ติด trigger ตรวจดุลบัญชีก่อนสร้าง journal_entry_lines
  let currentJvId = null
  let jvErrMsg = '' // DB reason (e.g. period lock, migration 165) shown to the user when both inserts fail
  try {
    const { data: jv, error: jvErr } = await supabase
      .from('journal_entries')
      .insert({
        entry_no: jvNo,
        entry_date: todayStr,
        reference_type: 'RC',
        reference_id: docId || null,
        project_id: projectId || null,
        description: entryDesc,
        accounting_status: 'รออนุมัติ',
      })
      .select('id')
      .single()

    if (!jvErr && jv) {
      currentJvId = jv.id
    } else {
      console.warn('JV insert warning:', jvErr?.message)
      jvErrMsg = jvErr?.message || ''
      // Fallback: insert without status field
      const { data: fbJv, error: fbErr } = await supabase
        .from('journal_entries')
        .insert({
          entry_no: jvNo,
          entry_date: todayStr,
          reference_type: 'RC',
          reference_id: docId || null,
          project_id: projectId || null,
          description: entryDesc,
        })
        .select('id')
      if (fbJv && fbJv[0]) currentJvId = fbJv[0].id
      else if (fbErr?.message && fbErr.message !== jvErrMsg) jvErrMsg = [jvErrMsg, fbErr.message].filter(Boolean).join(' / ')
    }
  } catch (e) {
    console.warn('Journal entry create error:', e)
    jvErrMsg = jvErrMsg || e?.message || ''
  }
  if (!currentJvId) {
    throw new Error(jvErrMsg
      ? `สร้างรายการบัญชี (JV) ไม่สำเร็จ: ${jvErrMsg} — ยังไม่ได้บันทึกการจ่ายเงิน`
      : 'สร้างรายการบัญชี (JV) ไม่สำเร็จ — ยังไม่ได้บันทึกการจ่ายเงิน')
  }

  // 3. บันทึกบรรทัดเดบิต/เครดิต (Journal Entry Lines)
  if (currentJvId && cashBankAccId) {
    // ฝั่งรับเงิน (Receive Payment - RC): Dr. ธนาคาร / เงินสด (+ ค่าธรรมเนียม), Cr. ลูกหนี้การค้า
    const lines = [{
      journal_entry_id: currentJvId,
      account_id: cashBankAccId,
      debit: numericPay - numericFee,
      credit: 0,
      line_description: `รับชำระเงิน ${docNo} (${methodLabel}) [${voucherNo}]`,
    }]
    if (numericFee > 0 && feeAccId) {
      lines.push({
        journal_entry_id: currentJvId,
        account_id: feeAccId,
        debit: numericFee,
        credit: 0,
        line_description: `ค่าธรรมเนียมการโอนรับเงิน - ${docNo}`,
      })
    }
    if (arAccId) {
      lines.push({
        journal_entry_id: currentJvId,
        account_id: arAccId,
        debit: 0,
        credit: numericPay,
        line_description: `ตัดยอดลูกหนี้การค้า - ${docNo}`,
      })
    }

    const { error: linesErr } = await supabase.from('journal_entry_lines').insert(lines)
    if (linesErr) {
      // ลบหัว JV ที่ยังไม่มีบรรทัด เพื่อไม่ให้ค้าง JV ไม่สมดุล
      await supabase.from('journal_entries').delete().eq('id', currentJvId)
      throw new Error(`บันทึกรายการบัญชี (JV lines) ไม่สำเร็จ: ${linesErr.message || linesErr} — ยังไม่ได้บันทึกการจ่ายเงิน`)
    }
    // ยังไม่อนุมัติที่นี่: JV ที่อนุมัติแล้วลบบรรทัดไม่ได้ (trigger) จึงอนุมัติหลังบันทึก payment_transactions สำเร็จ
  }

  // 4. บันทึกลงตาราง payment_transactions แบบ Self-Healing & Robust Fallback
  const txPayload = {
    transaction_no: voucherNo,
    document_type: docType,
    document_id: docId || null,
    document_no: docNo,
    vendor_id: vendorId || null,
    contact_id: contactId || null,
    project_id: projectId || null,
    payment_stage: effectiveStage,
    payment_channel: paymentMethod === 'transfer' ? (companyBank || 'โอนเงิน') : paymentMethod === 'cheque' ? 'เช็ค' : 'เงินสด',
    amount_paid: numericPay,
    payment_date: todayStr,
    company_bank_account: paymentMethod === 'transfer' ? companyBank : null,
    company_bank_code: paymentMethod === 'transfer' ? companyBank : null,
    vendor_bank_name: vendorBank.bank_name || null,
    vendor_bank_account: vendorBank.bank_account_no || null,
    vendor_promptpay_no: vendorBank.promptpay_no || null,
    transfer_fee: numericFee,
    cheque_no: paymentMethod === 'cheque' ? chequeNo : null,
    cheque_bank: paymentMethod === 'cheque' ? chequeBank : null,
    cheque_date: paymentMethod === 'cheque' ? chequeDate : null,
    cheque_payee_name: paymentMethod === 'cheque' ? chequePayeeName : null,
    cash_source_account: paymentMethod === 'cash' ? cashSource : null,
    cash_voucher_no: paymentMethod === 'cash' ? cashVoucherNo : null,
    slip_reference_no:
      paymentMethod === 'transfer'
        ? (slipRef || uploadedAttachmentUrl || null)
        : paymentMethod === 'cash'
        ? (cashVoucherNo || uploadedAttachmentUrl || null)
        : (chequeAttachmentNote || uploadedAttachmentUrl || null),
    attachment_url: uploadedAttachmentUrl,
    attachment_name: attachedFile?.name || null,
    // the receive plan never withholds or treats a payment as a pre-receipt deposit
    wht_rate: 0,
    wht_amount: 0,
    wht_form_type: null,
    tax_base_amount: 0,
    is_pre_receipt_deposit: false,
    notes: [notes, uploadedAttachmentUrl ? `[ไฟล์แนบ: ${attachedFile?.name || uploadedAttachmentUrl}]` : null].filter(Boolean).join(' ') || null,
    journal_entry_id: currentJvId || null,
  }

  // คอลัมน์ที่ขาดไม่ได้ ถ้า DB แจ้งว่าไม่มีคอลัมน์เหล่านี้ห้ามตัดทิ้งเงียบๆ (จะได้รายการจ่ายที่ข้อมูลไม่ครบ)
  const CRITICAL_TX_COLS = new Set(['transaction_no', 'document_type', 'document_id', 'document_no', 'amount_paid', 'payment_date', 'journal_entry_id'])
  let activeTx = { ...txPayload }
  let txSaved = false
  let txLastErr = null
  for (let attempt = 0; attempt < 8; attempt++) {
    const { error: ptErr } = await supabase.from('payment_transactions').insert(activeTx)
    if (!ptErr) { txSaved = true; break }
    txLastErr = ptErr
    const colMatch =
      ptErr?.message?.match(/column "(.*?)" of relation "payment_transactions" does not exist/i) ||
      ptErr?.message?.match(/Could not find the '(.*?)' column of 'payment_transactions'/i) ||
      ptErr?.details?.match(/column "(.*?)"/i) ||
      ptErr?.message?.match(/column "(.*?)"/i)
    if (colMatch && colMatch[1] && !CRITICAL_TX_COLS.has(colMatch[1])) {
      delete activeTx[colMatch[1]]
      continue
    }
    break
  }
  if (!txSaved) {
    // ย้อน JV ที่เพิ่งสร้าง เพื่อไม่ให้มีรายการบัญชีโดยไม่มีรายการจ่ายเงิน
    const { error: delLinesErr } = await supabase.from('journal_entry_lines').delete().eq('journal_entry_id', currentJvId)
    const { error: delJvErr } = await supabase.from('journal_entries').delete().eq('id', currentJvId)
    const rbErr = delLinesErr || delJvErr
    throw new Error(
      `บันทึกรายการจ่ายเงินไม่สำเร็จ: ${txLastErr?.message || txLastErr}` +
      (rbErr
        ? ` — ย้อนรายการบัญชีไม่สำเร็จ (${rbErr.message}) JV ยังค้างในระบบ ต้องตรวจสอบและยกเลิกเอง`
        : ' — ยกเลิกรายการบัญชีที่สร้างไว้แล้ว')
    )
  }

  // 4.1 อนุมัติ JV เป็นขั้นสุดท้ายหลังรายการจ่ายบันทึกแล้ว (ถ้าพลาด JV ยังรออนุมัติ แก้ได้จากหน้าสมุดรายวัน ห้ามจ่ายซ้ำ)
  const { error: approveErr } = await supabase.from('journal_entries').update({ accounting_status: 'อนุมัติแล้ว' }).eq('id', currentJvId)
  if (approveErr) toast(`บันทึก ${voucherNo} แล้ว แต่อนุมัติรายการบัญชี ${jvNo} ไม่สำเร็จ: ${approveErr.message} (ห้ามจ่ายซ้ำ ให้อนุมัติ JV เอง)`, 'error')

  // 5. receive: write the paid total onto the sales invoice / quotation
  if (docType === 'INV' || docType === 'quotation') {
    // อัปเดตยอดรับชำระใน sales_invoices ก่อน (ค้นจาก docId หรือ quotation_id)
    let invRow = null
    const { data: invById } = await supabase
      .from('sales_invoices')
      .select('id, quotation_id, total_amount, paid_amount')
      .eq('id', docId)
      .maybeSingle()

    if (invById) {
      invRow = invById
    } else {
      const { data: invByQt } = await supabase
        .from('sales_invoices')
        .select('id, quotation_id, total_amount, paid_amount')
        .eq('quotation_id', docId)
        .neq('status', 'cancelled')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      invRow = invByQt || null
    }

    const linkedQtId = invRow?.quotation_id || (invRow ? null : docId)

    if (invRow) {
      const invTotal = Number(invRow.total_amount || totalAmount || 0)
      const prevPaid = Number(invRow.paid_amount ?? alreadyPaid ?? 0)
      const nextPaid = Math.min(invTotal, Math.round((prevPaid + numericPay) * 100) / 100)
      const nextRemain = Math.max(0, Math.round((invTotal - nextPaid) * 100) / 100)
      await supabase
        .from('sales_invoices')
        .update({
          paid_amount: nextPaid,
          remaining_amount: nextRemain,
          status: nextRemain <= 0.05 ? 'เก็บเงินแล้ว' : 'รอเก็บเงิน',
          updated_at: new Date().toISOString(),
        })
        .eq('id', invRow.id)
    }

    if (linkedQtId) {
      const nextQtStatus = remainingAfter <= 0.05 ? 'approved' : 'partial'
      await supabase
        .from('quotations')
        .update({
          status: nextQtStatus,
          updated_at: new Date().toISOString(),
        })
        .eq('id', linkedQtId)
    }
  }

  return { voucherNo, jvNo, effectiveStage }
}
