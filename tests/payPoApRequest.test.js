import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPayPoApRequest, computePayStage } from '../src/lib/poPaymentAccounting.js'

const base = {
  docType: 'PO',
  docId: 'po-1',
  docNo: 'PO2026-0001',
  amount: 1000,
  payDate: '2026-12-10',
  expectedPaid: 0,
  stage: 'full',
  method: 'transfer',
  fee: 0,
  plan: { whtForThisPayment: 0, whtBaseForThisPayment: 0, whtRate: 0, whtTaxType: 'WHT_53', whtAccountCode: '2120-02', depositToClear: 0, isPreReceiptDeposit: false },
  codes: { ap_trade: '2110-01', advance_deposit: '1170-01' },
  cashBankAccountCode: '1110-02',
  bank: { companyBank: '1110-02', chequeBank: '', chequeNo: '', chequeDate: '', chequePayeeName: '', cashSource: '', cashVoucherNo: '', slipRef: '', chequeAttachmentNote: '' },
  vendorBank: {},
  ids: { vendorId: 'v1', contactId: 'c1', projectId: 'p1' },
  vendor: { name: 'ผู้ขาย', taxId: '123' },
  attachment: { url: null, name: null },
  notes: '',
}

test('transfer with WHT: amounts are rounded and WHT fields are copied', () => {
  const r = buildPayPoApRequest({
    ...base,
    amount: 1000.004,
    fee: 30,
    plan: { ...base.plan, whtForThisPayment: 30, whtBaseForThisPayment: 1000, whtRate: 3, whtTaxType: 'WHT_53' },
  })
  assert.equal(r.p_amount, 1000)
  assert.equal(r.p_doc_type, 'PO')
  assert.equal(r.p_doc_id, 'po-1')
  assert.equal(r.p_pay_date, '2026-12-10')
  assert.equal(r.p_payload.wht_amount, 30)
  assert.equal(r.p_payload.tax_base_amount, 1000)
  assert.equal(r.p_payload.wht_form_type, 'WHT_53')
  assert.equal(r.p_payload.wht_rate, 3)
  assert.equal(r.p_payload.company_bank_code, '1110-02')
  assert.equal(r.p_payload.transfer_fee, 30)
})

test('no WHT: wht_rate 0 and wht_form_type null', () => {
  const r = buildPayPoApRequest(base)
  assert.equal(r.p_payload.wht_rate, 0)
  assert.equal(r.p_payload.wht_form_type, null)
  assert.equal(r.p_payload.wht_amount, 0)
})

test('cheque payment: cheque fields set, bank fields null', () => {
  const r = buildPayPoApRequest({
    ...base,
    method: 'cheque',
    bank: { ...base.bank, chequeBank: '1110-03', chequeNo: 'CQ1', chequeDate: '2026-12-20', chequePayeeName: 'ผู้ขาย' },
  })
  assert.equal(r.p_payload.payment_channel, 'เช็ค')
  assert.equal(r.p_payload.cheque_no, 'CQ1')
  assert.equal(r.p_payload.cheque_bank, '1110-03')
  assert.equal(r.p_payload.cheque_date, '2026-12-20')
  assert.equal(r.p_payload.cheque_payee_name, 'ผู้ขาย')
  assert.equal(r.p_payload.company_bank_account, null)
  assert.equal(r.p_payload.cash_voucher_no, null)
})

test('cash payment: cash fields set', () => {
  const r = buildPayPoApRequest({ ...base, method: 'cash', bank: { ...base.bank, cashSource: '1110-01', cashVoucherNo: 'CV-1' } })
  assert.equal(r.p_payload.payment_channel, 'เงินสด')
  assert.equal(r.p_payload.cash_source_account, '1110-01')
  assert.equal(r.p_payload.cash_voucher_no, 'CV-1')
  assert.equal(r.p_payload.company_bank_code, null)
})

test('slip reference: transfer uses slip ref then attachment url; cash uses voucher no then attachment url', () => {
  const t1 = buildPayPoApRequest({ ...base, bank: { ...base.bank, slipRef: 'S1' }, attachment: { url: 'k1', name: 'a.png' } })
  assert.equal(t1.p_payload.slip_reference_no, 'S1')
  const t2 = buildPayPoApRequest({ ...base, attachment: { url: 'k1', name: 'a.png' } })
  assert.equal(t2.p_payload.slip_reference_no, 'k1')
  assert.equal(t2.p_payload.attachment_url, 'k1')
  assert.equal(t2.p_payload.attachment_name, 'a.png')
  const c = buildPayPoApRequest({ ...base, method: 'cash', bank: { ...base.bank, cashVoucherNo: 'CV-9' }, attachment: { url: 'k2', name: 'b.png' } })
  assert.equal(c.p_payload.slip_reference_no, 'CV-9')
})

test('pre-receipt deposit flag and deposit_to_clear are passed through', () => {
  const r = buildPayPoApRequest({ ...base, plan: { ...base.plan, isPreReceiptDeposit: true, depositToClear: 200 } })
  assert.equal(r.p_payload.is_pre_receipt_deposit, true)
  assert.equal(r.p_payload.deposit_to_clear, 200)
})

test('p_expected_paid is the paid total the page held, rounded', () => {
  const r = buildPayPoApRequest({ ...base, expectedPaid: 0.1 + 0.2 })
  assert.equal(r.p_expected_paid, 0.3)
})

test('stage, ids, role codes and account code are in the payload', () => {
  const r = buildPayPoApRequest({ ...base, stage: 'remaining' })
  assert.equal(r.p_payload.payment_stage, 'remaining')
  assert.equal(r.p_payload.vendor_id, 'v1')
  assert.equal(r.p_payload.contact_id, 'c1')
  assert.equal(r.p_payload.project_id, 'p1')
  assert.equal(r.p_payload.cash_bank_account_code, '1110-02')
  assert.equal(r.p_payload.ap_trade_code, '2110-01')
  assert.equal(r.p_payload.advance_deposit_code, '1170-01')
  assert.equal(r.p_payload.wht_account_code, '2120-02')
  assert.equal(r.p_payload.vendor_name, 'ผู้ขาย')
  assert.equal(r.p_payload.vendor_tax_id, '123')
})

test('total_payable (the document total the page used) is passed so the database can bound the amount', () => {
  const r = buildPayPoApRequest({ ...base, totalPayable: 1070.004 })
  assert.equal(r.p_payload.total_payable, 1070)
})

test('method_label is the readable method, not the bank account code', () => {
  assert.equal(buildPayPoApRequest(base).p_payload.method_label, 'โอนเงิน')
  assert.equal(buildPayPoApRequest({ ...base, method: 'cheque' }).p_payload.method_label, 'เช็ค')
  assert.equal(buildPayPoApRequest({ ...base, method: 'cash' }).p_payload.method_label, 'เงินสด')
})

test('computePayStage: closing payment is full, or remaining when something was paid before', () => {
  assert.equal(computePayStage({ remainingAfter: 0, alreadyPaid: 0, paymentStage: 'full' }), 'full')
  assert.equal(computePayStage({ remainingAfter: 0.05, alreadyPaid: 500, paymentStage: 'installment' }), 'remaining')
})

test('computePayStage: a part payment is deposit only for the first payment picked as deposit, else installment', () => {
  assert.equal(computePayStage({ remainingAfter: 300, alreadyPaid: 0, paymentStage: 'deposit' }), 'deposit')
  assert.equal(computePayStage({ remainingAfter: 300, alreadyPaid: 0, paymentStage: 'installment' }), 'installment')
  assert.equal(computePayStage({ remainingAfter: 300, alreadyPaid: 200, paymentStage: 'deposit' }), 'installment')
})
