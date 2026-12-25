import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  billedInstallmentSeqs,
  defaultVatPoint,
  docTitles,
  effectiveVatPoint,
  printTitle,
  resolveInstallments,
  installmentRemaining,
  installmentRowsSum,
  validateInstallmentPlan,
  quotationBillingTotal,
  buildBillingAmounts,
  computeReceiptAmounts,
  isQuotationBillingLocked,
  installmentStatus,
  revenueAccountCode,
} from '../src/lib/salesDocuments.js'

const pct = (seq, value, label = `งวด ${seq}`) => ({ seq, label, amount_type: 'percent', amount_value: value })
const baht = (seq, value, label = `งวด ${seq}`) => ({ seq, label, amount_type: 'amount', amount_value: value })

describe('VAT point', () => {
  it('defaults: project → inv, product → bl', () => {
    assert.equal(defaultVatPoint('project'), 'inv')
    assert.equal(defaultVatPoint('product'), 'bl')
    assert.equal(defaultVatPoint(undefined), 'inv')
  })

  it('document titles follow the VAT point', () => {
    assert.deepEqual(docTitles('inv'), {
      bl: 'ใบแจ้งหนี้/ใบวางบิล',
      inv: 'ใบกำกับภาษี/ใบเสร็จรับเงิน',
    })
    assert.deepEqual(docTitles('bl'), {
      bl: 'ใบแจ้งหนี้/ใบกำกับภาษี',
      inv: 'ใบเสร็จรับเงิน',
    })
  })

  it('revenue account by quotation type', () => {
    assert.equal(revenueAccountCode('project'), '4110-02')
    assert.equal(revenueAccountCode('product'), '4120-01')
    assert.equal(revenueAccountCode('product', { revenue_product: '4120-09' }), '4120-09')
    assert.equal(revenueAccountCode('project', { revenue_project: '4110-09' }), '4110-09')
    assert.equal(revenueAccountCode('product', {}), '4120-01')
  })
})

describe('resolveInstallments', () => {
  it('single plan → one full-amount row', () => {
    assert.deepEqual(resolveInstallments({ plan: 'single', rows: [], total: 107000 }), [
      { seq: 1, label: 'ชำระเต็มจำนวน', amount: 107000 },
    ])
  })

  it('3 x 33.33% of 100,000 sums exactly; last absorbs rounding', () => {
    const r = resolveInstallments({
      plan: 'installments',
      total: 100000,
      rows: [pct(1, 33.33), pct(2, 33.33), pct(3, 33.34)],
    })
    assert.deepEqual(r.map((x) => x.amount), [33330, 33330, 33340])
  })

  it('uneven percent split keeps sum equal to total', () => {
    const r = resolveInstallments({
      plan: 'installments',
      total: 1000.01,
      rows: [pct(1, 33.33), pct(2, 33.33), pct(3, 33.34)],
    })
    const sum = Math.round(r.reduce((s, x) => s + x.amount, 0) * 100) / 100
    assert.equal(sum, 1000.01)
  })

  it('mixed percent + baht rows', () => {
    const r = resolveInstallments({
      plan: 'installments',
      total: 300000,
      rows: [pct(1, 50, 'มัดจำ'), pct(2, 40, 'ติดตั้งเสร็จ'), baht(3, 30000, 'ส่งมอบงาน')],
    })
    assert.deepEqual(r, [
      { seq: 1, label: 'มัดจำ', amount: 150000 },
      { seq: 2, label: 'ติดตั้งเสร็จ', amount: 120000 },
      { seq: 3, label: 'ส่งมอบงาน', amount: 30000 },
    ])
  })

  it('rows are ordered by seq', () => {
    const r = resolveInstallments({ plan: 'installments', total: 100, rows: [pct(2, 50), pct(1, 50)] })
    assert.deepEqual(r.map((x) => x.seq), [1, 2])
  })
})

describe('validateInstallmentPlan', () => {
  it('accepts a plan whose rows add up to the total', () => {
    const v = validateInstallmentPlan({
      plan: 'installments',
      total: 300000,
      rows: [pct(1, 50), pct(2, 40), baht(3, 30000)],
    })
    assert.deepEqual(v, { ok: true, errors: [] })
  })

  it('rejects rows that do not add up to the total', () => {
    const v = validateInstallmentPlan({ plan: 'installments', total: 300000, rows: [pct(1, 50), pct(2, 40)] })
    assert.equal(v.ok, false)
    assert.ok(v.errors.length > 0)
  })

  it('rejects a last baht row that overshoots the total', () => {
    const v = validateInstallmentPlan({
      plan: 'installments',
      total: 300000,
      rows: [pct(1, 50), pct(2, 40), baht(3, 40000)],
    })
    assert.equal(v.ok, false)
  })

  it('rejects zero or negative amounts', () => {
    const v = validateInstallmentPlan({ plan: 'installments', total: 100, rows: [pct(1, 100), baht(2, 0)] })
    assert.equal(v.ok, false)
  })

  it('rejects an installments plan with no rows', () => {
    assert.equal(validateInstallmentPlan({ plan: 'installments', total: 100, rows: [] }).ok, false)
  })

  it('single plan is always valid', () => {
    assert.deepEqual(validateInstallmentPlan({ plan: 'single', total: 100, rows: [] }), { ok: true, errors: [] })
  })
})

describe('billing and receipt amounts', () => {
  const vatExcludedQt = { subtotal: 100000, discount_amount: 0, vat_rate: 7, vat_amount: 7000, tax_type: 'vat_excluded', wht_rate: 3 }

  it('quotation billing total includes VAT', () => {
    assert.equal(quotationBillingTotal(vatExcludedQt), 107000)
  })

  it('50% installment of 107,000 → subtotal 50,000 / VAT 3,500', () => {
    assert.deepEqual(buildBillingAmounts({ quotation: vatExcludedQt, installmentAmount: 53500 }), {
      subtotal: 50000,
      vat_rate: 7,
      vat_amount: 3500,
      wht_rate: 3,
      wht_amount: 1500,
      total_amount: 53500,
    })
  })

  it('VAT-exempt quotation → no VAT on the bill', () => {
    const qt = { subtotal: 1000, vat_rate: 0, vat_amount: 0, tax_type: 'vat_exempt' }
    const a = buildBillingAmounts({ quotation: qt, installmentAmount: 500 })
    assert.equal(a.vat_amount, 0)
    assert.equal(a.subtotal, 500)
    assert.equal(a.total_amount, 500)
  })

  it('bill subtotal + VAT always equals the installment amount', () => {
    const a = buildBillingAmounts({ quotation: vatExcludedQt, installmentAmount: 33333.33 })
    assert.equal(Math.round((a.subtotal + a.vat_amount) * 100) / 100, 33333.33)
  })

  it('receipt: WHT 3% on subtotal 50,000 → WHT 1,500, net 52,000', () => {
    const billing = { subtotal: 50000, vat_amount: 3500, total_amount: 53500 }
    assert.deepEqual(computeReceiptAmounts({ billing, whtRate: 3 }), {
      subtotal: 50000,
      vat_amount: 3500,
      total_amount: 53500,
      wht_amount: 1500,
      net_received: 52000,
    })
  })

  it('receipt without WHT → net equals total', () => {
    const r = computeReceiptAmounts({ billing: { subtotal: 100, vat_amount: 7, total_amount: 107 }, whtRate: 0 })
    assert.equal(r.wht_amount, 0)
    assert.equal(r.net_received, 107)
  })
})

describe('locks and statuses', () => {
  it('quotation is locked while any billing is active', () => {
    assert.equal(isQuotationBillingLocked([]), false)
    assert.equal(isQuotationBillingLocked([{ status: 'ยกเลิก' }]), false)
    assert.equal(isQuotationBillingLocked([{ status: 'ยกเลิก' }, { status: 'รอเก็บเงิน' }]), true)
    assert.equal(isQuotationBillingLocked([{ status: 'เก็บเงินแล้ว' }]), true)
  })

  it('installment status follows its billing and receipt', () => {
    const inst = { seq: 2 }
    assert.equal(installmentStatus(inst, [], []), 'ยังไม่วางบิล')
    assert.equal(installmentStatus(inst, [{ id: 'b1', installment_seq: 1, status: 'รอเก็บเงิน' }], []), 'ยังไม่วางบิล')
    assert.equal(installmentStatus(inst, [{ id: 'b2', installment_seq: 2, status: 'ยกเลิก' }], []), 'ยังไม่วางบิล')
    assert.equal(installmentStatus(inst, [{ id: 'b2', installment_seq: 2, status: 'รอเก็บเงิน' }], []), 'รอเก็บเงิน')
    assert.equal(
      installmentStatus(
        inst,
        [{ id: 'b2', installment_seq: 2, status: 'รอเก็บเงิน' }],
        [{ billing_id: 'b2', status: 'ออกแล้ว' }]
      ),
      'เก็บเงินแล้ว'
    )
  })
})

describe('installmentStatus legacy BL', () => {
  it('legacy BL (installment_seq null) counts as installment 1 only', () => {
    const legacy = [{ id: 'L', installment_seq: null, is_legacy: true, status: 'รอเก็บเงิน' }]
    assert.equal(installmentStatus({ seq: 1 }, legacy, []), 'รอเก็บเงิน')
    assert.equal(installmentStatus({ seq: 2 }, legacy, []), 'ยังไม่วางบิล')
    assert.equal(installmentStatus({ seq: 1 }, [{ ...legacy[0], status: 'ยกเลิก' }], []), 'ยังไม่วางบิล')
    assert.equal(installmentStatus({ seq: 1 }, legacy, [{ billing_id: 'L', status: 'ออกแล้ว' }]), 'เก็บเงินแล้ว')
  })
})

describe('printTitle', () => {
  const chain = { billings: [{ id: 'b1', vat_point: 'bl' }, { id: 'b2', vat_point: 'inv' }] }
  it('BL follows its own vat_point', () => {
    assert.equal(printTitle('BL', { vat_point: 'inv' }, chain), 'ใบแจ้งหนี้/ใบวางบิล')
    assert.equal(printTitle('BL', { vat_point: 'bl' }, chain), 'ใบแจ้งหนี้/ใบกำกับภาษี')
  })
  it('INV follows its BL vat_point', () => {
    assert.equal(printTitle('INV', { billing_id: 'b1' }, chain), 'ใบเสร็จรับเงิน')
    assert.equal(printTitle('INV', { billing_id: 'b2' }, chain), 'ใบกำกับภาษี/ใบเสร็จรับเงิน')
  })
  it('cash INV (no BL) is a tax invoice: VAT is posted at the INV', () => {
    assert.equal(printTitle('INV', { billing_id: null }, { billings: [] }), 'ใบกำกับภาษี/ใบเสร็จรับเงิน')
  })
  it('INV with billing not in chain never claims to be a tax invoice', () => {
    assert.equal(printTitle('INV', { billing_id: 'zzz' }, chain), 'ใบเสร็จรับเงิน')
  })
  it('legacy BL (VAT already at BL) titles BL as tax invoice and its INV as receipt only', () => {
    const legacy = { billings: [{ id: 'L', vat_point: 'inv', is_legacy: true }, { id: 'N', vat_point: null }] }
    assert.equal(printTitle('BL', legacy.billings[0], legacy), 'ใบแจ้งหนี้/ใบกำกับภาษี')
    assert.equal(printTitle('INV', { billing_id: 'L' }, legacy), 'ใบเสร็จรับเงิน')
    assert.equal(printTitle('INV', { billing_id: 'N' }, legacy), 'ใบเสร็จรับเงิน')
  })
  it('CN ignores vat_point', () => {
    assert.equal(printTitle('CN', { vat_point: 'bl' }, chain), 'ใบลดหนี้/ใบกำกับภาษี')
  })
  it('CN is fixed', () => {
    assert.equal(printTitle('CN', {}, chain), 'ใบลดหนี้/ใบกำกับภาษี')
  })
})

describe('effectiveVatPoint', () => {
  it('legacy or missing vat_point means VAT was posted at BL', () => {
    assert.equal(effectiveVatPoint({ vat_point: 'inv' }), 'inv')
    assert.equal(effectiveVatPoint({ vat_point: 'bl' }), 'bl')
    assert.equal(effectiveVatPoint({ vat_point: 'inv', is_legacy: true }), 'bl')
    assert.equal(effectiveVatPoint({ vat_point: null }), 'bl')
    assert.equal(effectiveVatPoint({}), 'bl')
    assert.equal(effectiveVatPoint(null), 'bl')
  })
})

it('creditNoteTaxInvoiceRef points at the tax invoice, not QT/BL', async () => {
  const { creditNoteTaxInvoiceRef } = await import('../src/lib/salesDocuments.js')
  const bl = { id: 'b1', invoice_no: 'BL-1', issue_date: '2026-12-01', vat_point: 'inv' }
  const chain = {
    billings: [bl],
    receipts: [
      { id: 'r0', billing_id: 'b1', receipt_no: 'INV-0', status: 'ยกเลิก' },
      { id: 'r1', billing_id: 'b1', receipt_no: 'INV-1', issue_date: '2026-12-05', status: 'active' },
    ],
  }
  assert.equal(creditNoteTaxInvoiceRef({ invoice_id: 'b1' }, chain), 'ใบกำกับภาษี INV-1 ลงวันที่ 2026-12-05')
  assert.equal(creditNoteTaxInvoiceRef({ tax_receipt_id: 'r1' }, chain), 'ใบกำกับภาษี INV-1 ลงวันที่ 2026-12-05')
  // VAT posted at BL: the BL itself is the tax invoice
  assert.equal(creditNoteTaxInvoiceRef({ invoice_id: 'b1' }, { billings: [{ ...bl, vat_point: 'bl' }] }), 'ใบกำกับภาษี BL-1 ลงวันที่ 2026-12-01')
  assert.equal(creditNoteTaxInvoiceRef({ invoice_id: 'zz' }, chain), null)
})

it('canBillQuotation: bill right after issuing, no customer approval needed', async () => {
  const { canBillQuotation } = await import('../src/lib/salesDocuments.js')
  assert.equal(canBillQuotation({ id: 'q', status: 'sent' }), true)
  assert.equal(canBillQuotation({ id: 'q', status: 'approved' }), true)
  for (const status of ['draft', 'cancelled', 'rejected', 'expired']) assert.equal(canBillQuotation({ id: 'q', status }), false)
  assert.equal(canBillQuotation(null), false)
})

describe('BL partial receipts', () => {
  const bl = { id: 'b1', installment_seq: 1, status: 'รอเก็บเงิน', subtotal: 1000, vat_amount: 70, total_amount: 1070 }

  it('computeReceiptAmounts: partial amount splits VAT pro rata; last payment takes the exact remainder', () => {
    const first = computeReceiptAmounts({ billing: bl, whtRate: 3, amount: 535 })
    assert.deepEqual(first, { subtotal: 500, vat_amount: 35, total_amount: 535, wht_amount: 15, net_received: 520 })
    const last = computeReceiptAmounts({ billing: bl, whtRate: 0, paidTotal: 535, paidSubtotal: 500 })
    assert.deepEqual(last, { subtotal: 500, vat_amount: 35, total_amount: 535, wht_amount: 0, net_received: 535 })
    // odd split: rounding drift lands in the last receipt, sums stay exact
    const a = computeReceiptAmounts({ billing: bl, amount: 333.33 })
    const b = computeReceiptAmounts({ billing: bl, paidTotal: a.total_amount, paidSubtotal: a.subtotal })
    assert.equal(Math.round((a.subtotal + b.subtotal) * 100), 100000)
    assert.equal(Math.round((a.vat_amount + b.vat_amount) * 100), 7000)
  })

  it('computeReceiptAmounts: amount above remaining is capped to remaining', () => {
    const r = computeReceiptAmounts({ billing: bl, amount: 5000, paidTotal: 1000, paidSubtotal: 934.58 })
    assert.equal(r.total_amount, 70)
  })

  it('installmentStatus: partial receipts show รับชำระบางส่วน until fully paid', () => {
    assert.equal(installmentStatus({ seq: 1 }, [bl], [{ billing_id: 'b1', status: 'ออกแล้ว', total_amount: 535 }]), 'รับชำระบางส่วน')
    assert.equal(
      installmentStatus({ seq: 1 }, [bl], [
        { billing_id: 'b1', status: 'ออกแล้ว', total_amount: 535 },
        { billing_id: 'b1', status: 'ออกแล้ว', total_amount: 535 },
      ]),
      'เก็บเงินแล้ว'
    )
    assert.equal(installmentStatus({ seq: 1 }, [bl], [{ billing_id: 'b1', status: 'ยกเลิก', total_amount: 1070 }]), 'รอเก็บเงิน')
  })
})

describe('billedInstallmentSeqs', () => {
  it('collects seqs of live BLs; legacy BL counts as seq 1; cancelled ignored', () => {
    const s = billedInstallmentSeqs([
      { status: 'รอเก็บเงิน', installment_seq: 2 },
      { status: 'ยกเลิก', installment_seq: 3 },
      { status: 'เก็บเงินแล้ว', installment_seq: null },
    ])
    assert.deepEqual([...s].sort(), [1, 2])
  })
})

describe('installment footer and validator share one sum', () => {
  const row = (seq, amount_type, amount_value) => ({ seq, label: `งวดที่ ${seq}`, amount_type, amount_value })
  const total = 161195.5

  it('footer sum equals validator sum for the 45% / 20% / 36,418.42 / 20,000% case (total 161,195.50)', () => {
    const rows = [row(1, 'percent', 45), row(2, 'percent', 20), row(3, 'amount', 36418.42), row(4, 'percent', 20000)]
    const sum = installmentRowsSum(rows, total)
    const { ok, errors } = validateInstallmentPlan({ plan: 'installments', rows, total })
    assert.equal(ok, false)
    assert.ok(errors.some((e) => e.includes(sum.toFixed(2))))
  })

  it('percent above 100 is reported with the row number', () => {
    const rows = [row(1, 'percent', 50), row(2, 'percent', 150)]
    const { errors } = validateInstallmentPlan({ plan: 'installments', rows, total })
    assert.ok(errors.includes('งวดที่ 2: เปอร์เซ็นต์เกิน 100'))
  })

  it('rows loaded as strings ("45.00") sum correctly', () => {
    const rows = [row(1, 'percent', '45.00'), row(2, 'percent', '55.00')]
    assert.equal(installmentRowsSum(rows, total), total)
    assert.equal(validateInstallmentPlan({ plan: 'installments', rows, total }).ok, true)
  })

  it('remaining after each row, in baht and %, with mixed units, a blank row and an overrun', () => {
    const rows = [row(1, 'percent', 30), row(2, 'amount', '20000'), row(3, 'percent', ''), row(4, 'percent', 60)]
    assert.deepEqual(installmentRemaining(rows, 100000), [
      { amount: 70000, percent: 70 }, { amount: 50000, percent: 50 }, { amount: 50000, percent: 50 }, { amount: -10000, percent: -10 },
    ])
    const thirds = [row(1, 'percent', 33.33), row(2, 'percent', 33.33), row(3, 'percent', 33.34)]
    assert.equal(installmentRemaining(thirds, total).at(-1).amount, 0)
    assert.deepEqual(installmentRemaining([row(1, 'percent', 30)], 0), [{ amount: 0, percent: 0 }])
  })

  it('valid plan: 45% + 20% + 35% passes', () => {
    const rows = [row(1, 'percent', 45), row(2, 'percent', 20), row(3, 'percent', 35)]
    assert.deepEqual(validateInstallmentPlan({ plan: 'installments', rows, total }), { ok: true, errors: [] })
  })

  it('mixed % and baht rows summing exactly to total passes', () => {
    const rows = [row(1, 'percent', 50), row(2, 'amount', 80597.75)]
    assert.equal(installmentRowsSum(rows, total), total)
    assert.equal(validateInstallmentPlan({ plan: 'installments', rows, total }).ok, true)
  })
})
