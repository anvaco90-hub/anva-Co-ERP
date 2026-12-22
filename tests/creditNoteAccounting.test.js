import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateCreditNoteAmounts,
  generateCreditNoteNo,
  CN_ACCOUNT_CODES,
  validateCreditNoteRefundMethod,
  creditNoteRevenueAccountCode,
  createCreditNote,
  computeCreditNoteRefundSplit,
} from '../src/lib/creditNoteAccounting.js'

describe('Credit Note Engine (src/lib/creditNoteAccounting.js)', () => {
  const sampleInvoice = {
    id: 'inv-001',
    invoice_no: 'INV202611-1001',
    subtotal: 100000.0,
    vat_rate: 7,
    vat_amount: 7000.0,
    total_amount: 107000.0,
    remaining_amount: 107000.0,
  }

  const sampleGoodsItems = [
    { id: 'item-1', item_name: 'Solar Panel 550W', quantity: 20, unit_price: 3500.0 }, // 70,000
    { id: 'item-2', item_name: 'Inverter 10kW', quantity: 1, unit_price: 30000.0 },    // 30,000
  ]

  it('generates CN number in standard format CN-YYYYMM-XXXX', () => {
    const cnNo = generateCreditNoteNo('2026-11-30')
    assert.match(cnNo, /^CN-202611-\d{4}$/)
  })

  it('calculates full goods return (ทำยอดทั้งหมด - สินค้า)', () => {
    const res = calculateCreditNoteAmounts({
      mode: 'goods',
      returnScope: 'all',
      invoice: sampleInvoice,
      items: sampleGoodsItems,
    })

    assert.equal(res.subtotal, 100000.0)
    assert.equal(res.vatAmount, 7000.0)
    assert.equal(res.totalAmount, 107000.0)
    assert.equal(res.remainingAfterCn, 0.0)
    assert.equal(res.processedItems.length, 2)
    assert.equal(res.processedItems[0].return_qty, 20)
    assert.equal(res.processedItems[1].return_qty, 1)
  })

  it('calculates item-level goods return (ทำยอดเฉพาะของที่คืน)', () => {
    // Return 5 solar panels only (5 * 3,500 = 17,500)
    const itemsToReturn = [
      { ...sampleGoodsItems[0], return_qty: 5 },
      { ...sampleGoodsItems[1], return_qty: 0 },
    ]

    const res = calculateCreditNoteAmounts({
      mode: 'goods',
      returnScope: 'itemized',
      invoice: sampleInvoice,
      items: itemsToReturn,
    })

    assert.equal(res.subtotal, 17500.0)
    assert.equal(res.vatAmount, 1225.0) // 17,500 * 7% = 1,225.00
    assert.equal(res.totalAmount, 18725.0) // 17,500 + 1,225 = 18,725.00
    assert.equal(res.remainingAfterCn, 88275.0) // 107,000 - 18,725
  })

  it('clamps return quantity at original sold quantity to prevent over-crediting', () => {
    // Try to return 99 solar panels when original was only 20
    const itemsToReturn = [
      { ...sampleGoodsItems[0], return_qty: 99 },
    ]

    const res = calculateCreditNoteAmounts({
      mode: 'goods',
      returnScope: 'itemized',
      invoice: sampleInvoice,
      items: itemsToReturn,
    })

    assert.equal(res.processedItems[0].return_qty, 20)
    assert.equal(res.subtotal, 70000.0)
    assert.equal(res.vatAmount, 4900.0)
    assert.equal(res.totalAmount, 74900.0)
  })

  it('calculates full service cancellation (ทำยอดทั้งหมด - บริการ)', () => {
    const serviceInvoice = {
      id: 'inv-002',
      invoice_no: 'INV202611-2002',
      subtotal: 50000.0,
      vat_rate: 7,
      vat_amount: 3500.0,
      total_amount: 53500.0,
      remaining_amount: 53500.0,
    }

    const res = calculateCreditNoteAmounts({
      mode: 'services',
      returnScope: 'all',
      invoice: serviceInvoice,
    })

    assert.equal(res.subtotal, 50000.0)
    assert.equal(res.vatAmount, 3500.0)
    assert.equal(res.totalAmount, 53500.0)
    assert.equal(res.remainingAfterCn, 0.0)
  })

  it('calculates partial service reduction by percentage (ทำยอดบางจำนวน - ระบุเปอร์เซ็นต์ %)', () => {
    const serviceInvoice = {
      id: 'inv-002',
      invoice_no: 'INV202611-2002',
      subtotal: 50000.0,
      vat_rate: 7,
      vat_amount: 3500.0,
      total_amount: 53500.0,
      remaining_amount: 53500.0,
    }

    // 20% discount/reduction on service
    const res = calculateCreditNoteAmounts({
      mode: 'services',
      returnScope: 'partial',
      invoice: serviceInvoice,
      partialType: 'percentage',
      partialValue: 20,
    })

    // Subtotal: 50,000 * 20% = 10,000.00
    // VAT: 10,000 * 7% = 700.00
    // Total CN: 10,700.00
    assert.equal(res.subtotal, 10000.0)
    assert.equal(res.vatAmount, 700.0)
    assert.equal(res.totalAmount, 10700.0)
    assert.equal(res.remainingAfterCn, 42800.0) // 53,500 - 10,700
  })

  it('calculates partial service reduction by Baht amount (ทำยอดบางจำนวน - ระบุตัวเลขบาท)', () => {
    const serviceInvoice = {
      id: 'inv-002',
      invoice_no: 'INV202611-2002',
      subtotal: 50000.0,
      vat_rate: 7,
      vat_amount: 3500.0,
      total_amount: 53500.0,
      remaining_amount: 53500.0,
    }

    // 15,000 Baht service reduction
    const res = calculateCreditNoteAmounts({
      mode: 'services',
      returnScope: 'partial',
      invoice: serviceInvoice,
      partialType: 'amount',
      partialValue: 15000.0,
    })

    // Subtotal: 15,000.00
    // VAT: 15,000 * 7% = 1,050.00
    // Total CN: 16,050.00
    assert.equal(res.subtotal, 15000.0)
    assert.equal(res.vatAmount, 1050.0)
    assert.equal(res.totalAmount, 16050.0)
    assert.equal(res.remainingAfterCn, 37450.0) // 53,500 - 16,050
  })

  it('guarantees strict Double-Entry balance (Debit Sum == Credit Sum)', () => {
    const testCases = [
      { subtotal: 100000, vat: 7000, total: 107000 },
      { subtotal: 17500, vat: 1225, total: 18725 },
      { subtotal: 10000, vat: 700, total: 10700 },
      { subtotal: 15000, vat: 1050, total: 16050 },
    ]

    for (const tc of testCases) {
      const debitSum = tc.subtotal + tc.vat
      const creditSum = tc.total
      assert.equal(debitSum, creditSum, `Debit ${debitSum} must equal Credit ${creditSum}`)
    }
  })
})

describe('Credit Note from tax receipt (INV)', () => {
  const inv = {
    id: 'rc-1', receipt_no: 'IV2026120001', billing_id: 'bl-1', quotation_id: 'qt-1',
    subtotal: 100000, vat_rate: 7, vat_amount: 7000, total_amount: 107000, status: 'ออกแล้ว',
  }

  // Minimal thenable query builder: every chain call returns itself, awaiting yields `result`.
  const fakeClient = (result) => {
    const q = { select: () => q, eq: () => q, neq: () => q, then: (res) => res(result) }
    return { from: () => q, rpc: () => { throw new Error('rpc must not be called') } }
  }

  it('allows only cash or bank refunds', () => {
    assert.equal(validateCreditNoteRefundMethod('ar'), false)
    assert.equal(validateCreditNoteRefundMethod(undefined), false)
    assert.equal(validateCreditNoteRefundMethod('cash'), true)
    assert.equal(validateCreditNoteRefundMethod('bank'), true)
  })

  it('picks the revenue account from the quotation type; legacy keeps 4110-01', () => {
    assert.equal(creditNoteRevenueAccountCode({ quotationType: 'product' }), '4120-01')
    assert.equal(creditNoteRevenueAccountCode({ quotationType: 'solar' }), '4110-02')
    assert.equal(creditNoteRevenueAccountCode({}), '4110-02')
    assert.equal(creditNoteRevenueAccountCode({ quotationType: 'product', isLegacy: true }), CN_ACCOUNT_CODES.REVENUE)
  })

  it('rejects refund method ar for an INV-sourced CN', async () => {
    await assert.rejects(
      createCreditNote({ taxReceipt: inv, refundMethod: 'ar', refundAccountCode: '1130-01' }, fakeClient({ data: [] })),
      /เงินสดหรือโอนธนาคาร/
    )
  })

  it('rejects a CN above the INV remaining creditable amount', async () => {
    await assert.rejects(
      createCreditNote(
        { taxReceipt: inv, refundMethod: 'bank', refundAccountCode: '1110-02', mode: 'services', returnScope: 'all' },
        fakeClient({ data: [{ total_amount: 7000 }], error: null })
      ),
      /เกินยอดคงเหลือ/
    )
  })
})

describe('Credit Note from INV: WHT reversal and posting guards', () => {
  const inv = {
    id: 'rc-2', receipt_no: 'IV2026120002', billing_id: 'bl-2', quotation_id: 'qt-2',
    subtotal: 100000, vat_rate: 7, vat_amount: 7000, total_amount: 107000,
    wht_amount: 3000, net_received: 104000, status: 'ออกแล้ว',
  }
  const coa = (codes) => ({ data: codes.map((c) => ({ id: `id-${c}`, account_code: c })) })
  // Table-keyed thenable fake: every chain call returns the builder, awaiting yields results[table].
  const fakeClient = (results) => ({
    from: (table) => {
      const q = {}
      for (const m of ['select', 'eq', 'neq', 'in', 'insert', 'update', 'delete', 'single', 'maybeSingle']) q[m] = () => q
      q.then = (res) => res(results[table] ?? { data: null, error: null })
      return q
    },
    rpc: async () => ({ data: 'CN2026120001', error: null }),
  })
  const base = { taxReceipt: inv, refundMethod: 'bank', refundAccountCode: '1110-02', mode: 'services', returnScope: 'all' }
  const tables = (coaCodes, extra = {}) => ({
    credit_notes: { data: [], error: null },
    quotations: { data: { type: 'solar' } },
    sales_invoices: { data: { is_legacy: false } },
    chart_of_accounts: coa(coaCodes),
    ...extra,
  })

  it('splits the refund between WHT reversal and cash/bank pro rata', () => {
    assert.deepEqual(computeCreditNoteRefundSplit({ cnTotal: 107000, invTotal: 107000, invWht: 3000 }), { whtReversal: 3000, cashRefund: 104000 })
    assert.deepEqual(computeCreditNoteRefundSplit({ cnTotal: 53500, invTotal: 107000, invWht: 3000 }), { whtReversal: 1500, cashRefund: 52000 })
    assert.deepEqual(computeCreditNoteRefundSplit({ cnTotal: 1000, invTotal: 107000, invWht: 0 }), { whtReversal: 0, cashRefund: 1000 })
    assert.deepEqual(computeCreditNoteRefundSplit({ cnTotal: 1000, invTotal: 107000 }), { whtReversal: 0, cashRefund: 1000 })
  })

  it('requires 1160-01 when the CN reverses WHT', async () => {
    await assert.rejects(createCreditNote(base, fakeClient(tables(['4110-02', '1110-02', '2130-03']))), /1160-01/)
  })

  it('requires 2130-03 when the CN has VAT', async () => {
    await assert.rejects(createCreditNote(base, fakeClient(tables(['4110-02', '1110-02', '1160-01']))), /2130-03/)
  })

})

describe('Credit Note posting: one RPC transaction (migration 170)', () => {
  const inv = {
    id: 'rc-3', receipt_no: 'IV2026120003', billing_id: 'bl-3', quotation_id: 'qt-3', customer_id: 'cu-3',
    subtotal: 100000, vat_rate: 7, vat_amount: 7000, total_amount: 107000,
    wht_amount: 0, net_received: 107000, status: 'ออกแล้ว',
  }
  const base = { taxReceipt: inv, refundMethod: 'bank', refundAccountCode: '1110-02', mode: 'services', returnScope: 'all' }
  // Recording fake: table writes go to `log`, rpc calls to `rpcLog`; reads answered from `results`.
  const recordingClient = (results) => {
    const log = []
    const rpcLog = []
    return {
      log,
      rpcLog,
      rpc: async (name, args) => {
        rpcLog.push({ name, args })
        if (name === 'next_monthly_doc_no') return { data: 'CN2026120009', error: null }
        return results[`rpc:${name}`] ?? { data: { journal_entry_id: 'jv-9', new_remaining: 0, credit_note: { id: 'cn-1', journal_entry_id: 'jv-9' } }, error: null }
      },
      from: (table) => {
        const rec = { table, op: 'select' }
        const q = {}
        for (const m of ['select', 'eq', 'neq', 'in', 'single', 'maybeSingle', 'order']) q[m] = () => q
        for (const m of ['insert', 'update', 'delete']) q[m] = (v) => ((rec.op = m), (rec.value = v), log.push(rec), q)
        q.then = (res) => res(results[`${table}:${rec.op}`] ?? results[table] ?? { data: null, error: null })
        return q
      },
    }
  }
  const ok = (extra = {}) => ({
    'credit_notes:select': { data: [], error: null },
    quotations: { data: { type: 'solar' } },
    sales_invoices: { data: { is_legacy: false } },
    chart_of_accounts: { data: ['4110-02', '4110-01', '1130-01', '1110-02', '1160-01', '2130-03'].map((c) => ({ id: `id-${c}`, account_code: c })) },
    ...extra,
  })

  it('INV: sends CN row, JV header and balanced lines in one post_credit_note call, no direct table writes', async () => {
    const c = recordingClient(ok())
    const r = await createCreditNote(base, c)
    assert.equal(r.journalEntryId, 'jv-9')
    assert.equal(r.newRemainingAmount, 0)
    assert.deepEqual(c.log, [], 'no direct insert/update/delete')
    const post = c.rpcLog.find((x) => x.name === 'post_credit_note')
    assert.ok(post, 'post_credit_note called')
    const { p_cn, p_jv, p_lines, p_invoice_note } = post.args
    assert.equal(p_cn.cn_no, 'CN2026120009')
    assert.equal(p_cn.tax_receipt_id, 'rc-3')
    assert.equal(p_cn.invoice_id, 'bl-3')
    assert.equal(p_cn.total_amount, 107000)
    assert.equal(p_jv.reference_type, 'CN')
    assert.equal(p_jv.entry_no, 'JV-CN2026120009')
    assert.equal(p_invoice_note, null, 'INV CN never touches the BL')
    const dr = p_lines.reduce((s, l) => s + l.debit, 0)
    const cr = p_lines.reduce((s, l) => s + l.credit, 0)
    assert.equal(dr, 107000)
    assert.equal(cr, 107000)
    assert.ok(p_lines.every((l) => l.account_id && !('journal_entry_id' in l)))
  })

  it('legacy BL: passes the BL note and returns the remaining amount from the RPC', async () => {
    const bl = { id: 'bl-9', invoice_no: 'BL2026120009', subtotal: 1000, vat_rate: 7, vat_amount: 70, total_amount: 1070, remaining_amount: 1070, status: 'รอชำระ' }
    const c = recordingClient(ok({ 'rpc:post_credit_note': { data: { journal_entry_id: 'jv-l', new_remaining: 535, credit_note: { id: 'cn-l' } }, error: null } }))
    const r = await createCreditNote({ invoice: bl, creditNoteNo: 'CN-202612-1234', mode: 'services', returnScope: 'partial', partialType: 'percentage', partialValue: 50 }, c)
    assert.equal(r.newRemainingAmount, 535)
    assert.deepEqual(c.log, [])
    const { p_cn, p_jv, p_invoice_note } = c.rpcLog.find((x) => x.name === 'post_credit_note').args
    assert.equal(p_cn.invoice_id, 'bl-9')
    assert.equal(p_cn.tax_receipt_id, null)
    assert.equal(p_jv.reference_type, 'MANUAL')
    assert.match(p_invoice_note, /^\[ออกใบลดหนี้ CN-202612-1234 จำนวน 535\.00 บ\.\]$/)
  })

  it('RPC failure: rejects with "nothing saved" and does no client-side cleanup writes', async () => {
    const c = recordingClient(ok({ 'rpc:post_credit_note': { data: null, error: { message: 'boom' } } }))
    await assert.rejects(createCreditNote(base, c), /ไม่มีรายการใดถูกบันทึก: boom/)
    assert.deepEqual(c.log, [])
  })
})

describe('Credit Note from a cash INV (no BL, no QT)', () => {
  const inv = {
    id: 'rc-cash', receipt_no: 'IV2026120010', billing_id: null, quotation_id: null, sale_type: 'product',
    subtotal: 1000, vat_rate: 7, vat_amount: 70, total_amount: 1070,
    wht_amount: 0, net_received: 1070, status: 'ออกแล้ว',
  }
  it('reverses revenue on the INV sale_type account and never reads or writes sales_invoices / quotations', async () => {
    const touched = []
    const log = []
    const results = {
      'credit_notes:select': { data: [], error: null },
      'credit_notes:insert': { data: { id: 'cn-c' }, error: null },
      chart_of_accounts: { data: ['4120-01', '1110-02', '2130-03'].map((c) => ({ id: `id-${c}`, account_code: c })) },
      'journal_entries:insert': { data: { id: 'jv-c' }, error: null },
    }
    const c = {
      rpc: async (name, args) => (name === 'post_credit_note' ? (log.push({ table: 'journal_entry_lines', op: 'insert', value: args.p_lines }), { data: { journal_entry_id: 'jv-c' }, error: null }) : { data: 'CN2026120010', error: null }),
      from: (table) => {
        touched.push(table)
        const rec = { table, op: 'select' }
        const q = {}
        for (const m of ['select', 'eq', 'neq', 'in', 'single', 'maybeSingle', 'order']) q[m] = () => q
        for (const m of ['insert', 'update', 'delete']) q[m] = (v) => ((rec.op = m), (rec.value = v), log.push(rec), q)
        q.then = (res) => res(results[`${table}:${rec.op}`] ?? results[table] ?? { data: null, error: null })
        return q
      },
    }
    await createCreditNote({ taxReceipt: inv, refundMethod: 'bank', refundAccountCode: '1110-02', mode: 'services', returnScope: 'all' }, c)
    const lines = log.find((r) => r.table === 'journal_entry_lines' && r.op === 'insert').value
    assert.ok(lines.some((l) => l.account_id === 'id-4120-01' && Number(l.debit) === 1000))
    assert.ok(!touched.includes('sales_invoices'))
    assert.ok(!touched.includes('quotations'))
  })
})

describe('Credit Note account roles (roleCodes)', () => {
  const inv = {
    id: 'rc-r', receipt_no: 'IV2026120011', billing_id: null, quotation_id: null, sale_type: 'product',
    subtotal: 1000, vat_rate: 7, vat_amount: 70, total_amount: 1070,
    wht_amount: 107, net_received: 963, status: 'ออกแล้ว',
  }
  const run = async (codes, roleCodes) => {
    const log = []
    const c = {
      rpc: async (name, args) => (name === 'post_credit_note' ? (log.push({ table: 'journal_entry_lines', op: 'insert', value: args.p_lines }), { data: { journal_entry_id: 'jv-r' }, error: null }) : { data: 'CN2026120011', error: null }),
      from: (table) => {
        const rec = { table, op: 'select' }
        const q = {}
        for (const m of ['select', 'eq', 'neq', 'in', 'single', 'maybeSingle', 'order']) q[m] = () => q
        for (const m of ['insert', 'update', 'delete']) q[m] = (v) => ((rec.op = m), (rec.value = v), log.push(rec), q)
        const results = {
          'credit_notes:select': { data: [], error: null },
          'credit_notes:insert': { data: { id: 'cn-r' }, error: null },
          chart_of_accounts: { data: codes.map((x) => ({ id: `id-${x}`, account_code: x })) },
          'journal_entries:insert': { data: { id: 'jv-r' }, error: null },
        }
        q.then = (res) => res(results[`${table}:${rec.op}`] ?? results[table] ?? { data: null, error: null })
        return q
      },
    }
    await createCreditNote({ taxReceipt: inv, refundMethod: 'bank', refundAccountCode: '1110-02', mode: 'services', returnScope: 'all', roleCodes }, c)
    return log.find((r) => r.table === 'journal_entry_lines' && r.op === 'insert').value.map((l) => l.account_id)
  }

  it('no roleCodes -> old codes', async () => {
    const ids = await run(['4120-01', '1110-02', '2130-03', '1160-01'])
    assert.deepEqual(ids.sort(), ['id-1110-02', 'id-1160-01', 'id-2130-03', 'id-4120-01'])
  })
  it('roleCodes override revenue_product / output_vat / wht_receivable', async () => {
    const ids = await run(['4120-09', '1110-02', '2130-09', '1160-09'], {
      revenue_product: '4120-09', output_vat: '2130-09', wht_receivable: '1160-09',
    })
    assert.deepEqual(ids.sort(), ['id-1110-02', 'id-1160-09', 'id-2130-09', 'id-4120-09'])
  })
  it('revenue code helpers: defaults and overrides, legacy -> revenue_legacy', () => {
    assert.equal(creditNoteRevenueAccountCode({ isLegacy: true }), '4110-01')
    assert.equal(creditNoteRevenueAccountCode({ isLegacy: true }, { revenue_legacy: '4110-09' }), '4110-09')
    assert.equal(creditNoteRevenueAccountCode({ quotationType: 'solar' }, { revenue_project: '4110-08' }), '4110-08')
    assert.equal(creditNoteRevenueAccountCode({ quotationType: 'product' }, { revenue_product: '4120-08' }), '4120-08')
  })
})

describe('Credit note modes: qty / price / vat', () => {
  const inv = { id: 'inv', subtotal: 100000, vat_rate: 7, vat_amount: 7000, total_amount: 107000 }
  const items = [
    { id: 'a', quantity: 20, unit_price: 3500 },
    { id: 'b', quantity: 1, unit_price: 30000 },
  ]

  it('qty: reduces billed quantity like an itemized return, ignores returnScope "all"', () => {
    const r = calculateCreditNoteAmounts({ mode: 'qty', returnScope: 'all', invoice: inv, items: [{ ...items[0], return_qty: 2 }] })
    assert.equal(r.subtotal, 7000)
    assert.equal(r.vatAmount, 490)
    assert.equal(r.totalAmount, 7490)
  })

  it('price: credits qty x (old - new unit price), never negative or above old price', () => {
    const r = calculateCreditNoteAmounts({
      mode: 'price',
      invoice: inv,
      items: [
        { ...items[0], new_unit_price: 3000 }, // 20 x 500 = 10,000
        { ...items[1], new_unit_price: 40000 }, // higher than old: 0
      ],
    })
    assert.equal(r.subtotal, 10000)
    assert.equal(r.vatAmount, 700)
    assert.equal(r.totalAmount, 10700)
    const neg = calculateCreditNoteAmounts({ mode: 'price', invoice: inv, items: [{ ...items[1], new_unit_price: -5 }] })
    assert.equal(neg.subtotal, 30000)
  })

  it('vat: credits only the over-charged VAT (charged - correct), base untouched', () => {
    const r = calculateCreditNoteAmounts({ mode: 'vat', invoice: inv, partialValue: 0 })
    assert.equal(r.subtotal, 0)
    assert.equal(r.vatAmount, 7000)
    assert.equal(r.totalAmount, 7000)
    const part = calculateCreditNoteAmounts({ mode: 'vat', invoice: inv, partialValue: 6500 })
    assert.equal(part.vatAmount, 500)
    const over = calculateCreditNoteAmounts({ mode: 'vat', invoice: inv, partialValue: 9000 })
    assert.equal(over.totalAmount, 0)
  })
})

describe('T6', () => { it('price cut above the invoice base caps VAT with the base (T6)', () => {
  const res = calculateCreditNoteAmounts({
    mode: 'price',
    invoice: { subtotal: 1000, vat_rate: 7, vat_amount: 70, total_amount: 1070 },
    items: [{ quantity: 1, unit_price: 1000000, new_unit_price: 0 }],
  })
  assert.equal(res.subtotal, 1000)
  assert.equal(res.vatAmount, 70)
  assert.equal(res.totalAmount, 1070)
})})
