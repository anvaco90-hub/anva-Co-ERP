import { inferPoTaxType, computePoTotals, round2 } from './tax.js'
import { supabase as defaultSupabase } from './supabase.js'

export const ADVANCE_DEPOSIT_ACCOUNT_CODE = '1170-01'

const DEFAULT_ROLE_CODES = {
  ap_trade: '2110-01',
  advance_deposit: ADVANCE_DEPOSIT_ACCOUNT_CODE,
  wht_payable_pnd3: '2120-01',
  wht_payable_pnd53: '2120-02',
}

/** Merge role codes (from getRoleCodes) over the legacy defaults; null/empty entries keep the default. */
export function resolvePoRoleCodes(roleCodes = {}) {
  const out = { ...DEFAULT_ROLE_CODES }
  for (const k of Object.keys(out)) if (roleCodes?.[k]) out[k] = roleCodes[k]
  return out
}

/**
 * Determine Thai Withholding Tax form type ('WHT_3' | 'WHT_53') and GL liability account code.
 */
export function detectWhtFormType({
  vendorName = '',
  entityType = '',
  whtFormHint = '',
  isExplicitDeposit = false,
  roleCodes,
}) {
  const codes = resolvePoRoleCodes(roleCodes)
  if (whtFormHint === 'WHT_3' || whtFormHint === 'WHT_53') {
    return {
      taxType: whtFormHint,
      accountCode: whtFormHint === 'WHT_3' ? codes.wht_payable_pnd3 : codes.wht_payable_pnd53,
      label: whtFormHint === 'WHT_3' ? 'ภ.ง.ด. 3 (บุคคลธรรมดา)' : 'ภ.ง.ด. 53 (นิติบุคคล)',
    }
  }

  const isJuristic =
    entityType === 'corporate' ||
    /บริษัท|บจก|หจก|ห้างหุ้นส่วน|จำกัด|มหาชน|corp|co\.,?\s*ltd|ltd\.?|inc\.?/i.test(
      String(vendorName || '')
    )

  const taxType = isJuristic ? 'WHT_53' : 'WHT_3'
  return {
    taxType,
    accountCode: taxType === 'WHT_3' ? codes.wht_payable_pnd3 : codes.wht_payable_pnd53,
    label: taxType === 'WHT_3' ? 'ภ.ง.ด. 3 (บุคคลธรรมดา)' : 'ภ.ง.ด. 53 (นิติบุคคล)',
  }
}

/**
 * Compute authoritative Double-Entry Journal lines and Withholding Tax (tax_records) values
 * for a Purchase Order / Expense / Invoice payment execution.
 *
 * Guarantees:
 *   1. Pre-receipt PO deposit/CBD payments Dr. 1170-01 Advance Payment (NEVER negative AP 2110-01).
 *   2. Post-receipt PO payments Dr. 2110-01 AP AND auto-clear any prior uncleared 1170-01 deposit.
 *   3. PO payments with WHT Cr. 2120-01/2120-02 WHT Payable and emit exact tax_records WHT_3/WHT_53 amounts.
 *   4. Total Debit ALWAYS equals Total Credit to the exact satang.
 */
export function computePoPaymentAccountingPlan({
  type = 'disburse',
  docType = 'PO',
  payAmount = 0,
  bankFee = 0,
  totalPayable = 0,
  alreadyPaid = 0,
  subtotalBeforeVat = 0,
  whtRate = 0,
  totalWhtAmount = 0,
  previouslyWithheldWht = 0,
  hasGoodsReceipt = true,
  unclearedDepositBalance = 0,
  vendorName = '',
  entityType = '',
  whtFormHint = '',
  isExplicitDeposit = false,
  roleCodes,
}) {
  const codes = resolvePoRoleCodes(roleCodes)
  const numericPay = Math.max(0, round2(payAmount))
  const numericFee = Math.max(0, round2(bankFee))
  const numericTotal = Math.max(0, round2(totalPayable))
  const numericAlreadyPaid = Math.max(0, round2(alreadyPaid))
  const remainingAfter = Math.max(0, round2(numericTotal - numericAlreadyPaid - numericPay))
  const isClosingPayment = numericTotal > 0 && remainingAfter <= 0.05

  const whtInfo = detectWhtFormType({ vendorName, entityType, whtFormHint, roleCodes })

  let whtForThisPayment = 0
  let whtBaseForThisPayment = 0

  const effectiveWhtRate = Number(whtRate) || 0
  const effectiveTotalWht = Math.max(0, round2(totalWhtAmount))

  if (type === 'disburse' && docType === 'PO' && effectiveWhtRate > 0 && effectiveTotalWht > 0 && numericPay > 0) {
    const remainingWhtToWithhold = Math.max(0, round2(effectiveTotalWht - (Number(previouslyWithheldWht) || 0)))
    if (isClosingPayment) {
      whtForThisPayment = remainingWhtToWithhold
    } else if (numericTotal > 0) {
      const ratio = Math.min(1, numericPay / numericTotal)
      whtForThisPayment = Math.min(remainingWhtToWithhold, round2(effectiveTotalWht * ratio))
    }

    if (whtForThisPayment > 0) {
      if (isClosingPayment && (Number(previouslyWithheldWht) || 0) <= 0.01 && Number(subtotalBeforeVat) > 0) {
        whtBaseForThisPayment = round2(subtotalBeforeVat)
      } else {
        whtBaseForThisPayment = round2((whtForThisPayment * 100) / effectiveWhtRate)
      }
    }
  }

  const isPreReceiptDeposit =
    (type === 'disburse' && docType === 'PO' && (!hasGoodsReceipt || isExplicitDeposit)) ||
    (type === 'disburse' && isExplicitDeposit)
  const settledObligation = round2(numericPay + whtForThisPayment)
  const depositToClear =
    type === 'disburse' && docType === 'PO' && !isPreReceiptDeposit
      ? Math.max(0, round2(unclearedDepositBalance))
      : 0

  return {
    numericPay,
    numericFee,
    remainingAfter,
    isClosingPayment,
    isPreReceiptDeposit,
    debitTargetCode: isPreReceiptDeposit ? codes.advance_deposit : codes.ap_trade,
    debitTargetAmount: round2(settledObligation + depositToClear),
    depositToClear,
    whtForThisPayment,
    whtBaseForThisPayment,
    whtRate: effectiveWhtRate,
    whtTaxType: whtInfo.taxType,
    whtAccountCode: whtInfo.accountCode,
    whtFormLabel: whtInfo.label,
    bankCreditAmount: round2(numericPay + numericFee),
    totalDebit: round2(settledObligation + depositToClear + numericFee),
    totalCredit: round2(numericPay + numericFee + whtForThisPayment + depositToClear),
  }
}

/**
 * Fetch live PO tax, WHT, GRN receipt status, prior withheld WHT, and uncleared 1170-01 deposit balance
 * so PaymentActionModal is accurate regardless of which parent page launched it.
 */
export async function fetchPoPaymentContext(
  { poId, fallbackVendorName = '', fallbackSubtotal = 0, fallbackWhtRate = 0, fallbackWhtAmount = 0, roleCodes },
  client = defaultSupabase
) {
  if (!poId) {
    return {
      hasGoodsReceipt: false,
      subtotalBeforeVat: round2(fallbackSubtotal),
      whtRate: Number(fallbackWhtRate) || 0,
      totalWhtAmount: round2(fallbackWhtAmount),
      previouslyWithheldWht: 0,
      unclearedDepositBalance: 0,
      vendorName: fallbackVendorName,
      vendorTaxId: '',
      entityType: '',
      taxType: 'vat_excluded',
      poNo: '',
      projectId: null,
      vendorId: null,
    }
  }

  const [poRes, itemsRes, grnRes, txRes, advCoaRes] = await Promise.all([
    client
      .from('purchase_orders')
      .select('*, vendors(id, vendor_name, tax_id)')
      .eq('id', poId)
      .maybeSingle(),
    client
      .from('purchase_order_items')
      .select('id, quantity, unit_price, total_amount')
      .eq('po_id', poId),
    client
      .from('goods_receipts')
      .select('id')
      .eq('po_id', poId),
    client
      .from('payment_transactions')
      .select('*')
      .eq('document_id', poId),
    client
      .from('chart_of_accounts')
      .select('id, account_code')
      .eq('account_code', resolvePoRoleCodes(roleCodes).advance_deposit)
      .maybeSingle(),
  ])

  // receipts clear the advance too (101), so their journals count or a later payment clears it twice
  const jvRes = await client
    .from('journal_entries')
    .select('id, accounting_status, journal_entry_lines(account_id, debit, credit)')
    .in('reference_id', [poId, ...(grnRes.data || []).map((g) => g.id)])
    .in('reference_type', ['PAY', 'RI'])
    .neq('accounting_status', 'ยกเลิก')

  const po = poRes.data || null
  const poItems = itemsRes.data || []
  const poTotals = po
    ? computePoTotals(po, poItems)
    : {
        taxType: inferPoTaxType(null),
        amountBeforeVat: round2(fallbackSubtotal),
        whtRate: Number(fallbackWhtRate) || 0,
        whtAmount: round2(fallbackWhtAmount),
      }

  const hasGoodsReceipt =
    (grnRes.data && grnRes.data.length > 0) ||
    ['partial', 'received'].includes(String(po?.status || '').toLowerCase())

  let previouslyWithheldWht = round2(
    (txRes.data || []).reduce((s, t) => s + (Number(t?.wht_amount) || 0), 0)
  )
  if (previouslyWithheldWht <= 0 && po?.po_no) {
    const { data: whtTaxRows } = await client
      .from('tax_records')
      .select('wht_amount')
      .in('tax_type', ['WHT_3', 'WHT_53'])
      .neq('status', 'ยกเลิก')
      .ilike('document_no', `${po.po_no}%`)
    if (whtTaxRows && whtTaxRows.length > 0) {
      previouslyWithheldWht = round2(
        whtTaxRows.reduce((s, r) => s + (Number(r?.wht_amount) || 0), 0)
      )
    }
  }

  const advAccId = advCoaRes.data?.id || null
  let unclearedDepositBalance = 0
  if (advAccId && jvRes.data) {
    for (const jv of jvRes.data) {
      for (const line of jv.journal_entry_lines || []) {
        if (line.account_id === advAccId) {
          unclearedDepositBalance += (Number(line.debit) || 0) - (Number(line.credit) || 0)
        }
      }
    }
  }
  unclearedDepositBalance = Math.max(0, round2(unclearedDepositBalance))

  return {
    hasGoodsReceipt,
    subtotalBeforeVat:
      poTotals.amountBeforeVat > 0 ? poTotals.amountBeforeVat : round2(fallbackSubtotal),
    whtRate: poTotals.whtRate > 0 ? poTotals.whtRate : Number(fallbackWhtRate) || 0,
    totalWhtAmount:
      poTotals.whtAmount > 0 ? poTotals.whtAmount : round2(fallbackWhtAmount),
    previouslyWithheldWht,
    unclearedDepositBalance,
    vendorName: po?.vendors?.vendor_name || po?.custom_vendor_name || fallbackVendorName || '',
    vendorTaxId: po?.vendors?.tax_id || '',
    entityType: '',
    taxType: poTotals.taxType || 'vat_excluded',
    poNo: po?.po_no || '',
    projectId: po?.project_id || null,
    vendorId: po?.vendor_id || null,
  }
}

/**
 * Account id mapped to the `advance_deposit` accounting role (migration 057). Never creates accounts.
 */
export async function ensureAdvanceDepositAccountId(client = defaultSupabase) {
  const { data } = await client
    .from('accounting_account_roles')
    .select('account_id')
    .eq('role_key', 'advance_deposit')
    .maybeSingle()
  return data?.account_id || null
}

/** payment_stage value (CHECK-constrained column) from what the page knows: closing, first deposit, or a part payment. */
export function computePayStage({ remainingAfter, alreadyPaid, paymentStage }) {
  if (remainingAfter <= 0.05) return Number(alreadyPaid) > 0 ? 'remaining' : 'full'
  return paymentStage === 'deposit' && Number(alreadyPaid) === 0 ? 'deposit' : 'installment'
}

/**
 * Arguments for the pay_po_ap RPC (migration 133). Pure: the same field rules the modal used for its payment_transactions row.
 * The accounting plan (WHT, deposit) is computed by the browser and only validated by the database.
 */
export function buildPayPoApRequest({
  docType, docId, docNo, amount, payDate, expectedPaid, totalPayable = 0, stage, method, fee = 0,
  plan, codes, cashBankAccountCode, bank = {}, vendorBank = {}, ids = {}, vendor = {}, attachment = {}, notes = '',
}) {
  const wht = round2(plan?.whtForThisPayment || 0)
  const attUrl = attachment.url || null
  const transfer = method === 'transfer'
  const cheque = method === 'cheque'
  const cash = method === 'cash'
  return {
    p_doc_type: docType,
    p_doc_id: docId,
    p_amount: round2(amount),
    p_pay_date: payDate,
    p_expected_paid: round2(expectedPaid || 0),
    p_payload: {
      document_no: docNo,
      total_payable: round2(totalPayable),
      payment_stage: stage,
      method_label: transfer ? 'โอนเงิน' : cheque ? 'เช็ค' : 'เงินสด',
      payment_channel: transfer ? (bank.companyBank || 'โอนเงิน') : cheque ? 'เช็ค' : 'เงินสด',
      company_bank_account: transfer ? bank.companyBank : null,
      company_bank_code: transfer ? bank.companyBank : null,
      vendor_bank_name: vendorBank.bank_name || null,
      vendor_bank_account: vendorBank.bank_account_no || null,
      vendor_promptpay_no: vendorBank.promptpay_no || null,
      transfer_fee: round2(fee),
      cheque_no: cheque ? bank.chequeNo : null,
      cheque_bank: cheque ? bank.chequeBank : null,
      cheque_date: cheque ? bank.chequeDate : null,
      cheque_payee_name: cheque ? bank.chequePayeeName : null,
      cash_source_account: cash ? bank.cashSource : null,
      cash_voucher_no: cash ? bank.cashVoucherNo : null,
      slip_reference_no: transfer
        ? (bank.slipRef || attUrl || null)
        : cash
        ? (bank.cashVoucherNo || attUrl || null)
        : (bank.chequeAttachmentNote || attUrl || null),
      attachment_url: attUrl,
      attachment_name: attachment.name || null,
      wht_rate: wht > 0 ? plan.whtRate : 0,
      wht_amount: wht,
      wht_form_type: wht > 0 ? plan.whtTaxType : null,
      tax_base_amount: round2(plan?.whtBaseForThisPayment || 0),
      is_pre_receipt_deposit: Boolean(plan?.isPreReceiptDeposit),
      deposit_to_clear: round2(plan?.depositToClear || 0),
      notes: notes || null,
      vendor_id: ids.vendorId || null,
      contact_id: ids.contactId || null,
      project_id: ids.projectId || null,
      cash_bank_account_code: cashBankAccountCode,
      ap_trade_code: codes?.ap_trade,
      advance_deposit_code: codes?.advance_deposit,
      wht_account_code: plan?.whtAccountCode || null,
      wht_tax_type: plan?.whtTaxType || null,
      vendor_name: vendor.name || null,
      vendor_tax_id: vendor.taxId || null,
    },
  }
}
