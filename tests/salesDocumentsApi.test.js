import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  createBillingForInstallment,
  saveInstallmentPlan,
  cancelDocument,
  previewCancel,
  createTaxReceipt,
  fetchDocChain,
  createBillingNote,
  createCashTaxReceipt,
  fetchDocItems,
  fetchSalesDocs,
  fetchReferenceCandidates,
  isSummaryInstallmentLine,
  backfillBillingItems,
  resolveBillingParties,
} from '../src/lib/salesDocumentsApi.js'

// Chainable thenable fake: records calls, resolves to config[table] (reads) or the inserted row.
function fakeClient(config = {}) {
  const calls = []
  const client = {
    calls,
    rpc(name, args) {
      calls.push({ rpc: name, args })
      return Promise.resolve(config.rpc?.[name] ?? { data: null, error: null })
    },
    from(table) {
      const rec = { table, ops: [] }
      calls.push(rec)
      const res = () => config[table] ?? { data: [], error: null }
      const b = {
        select: (...a) => (rec.ops.push(['select', ...a]), b),
        eq: (...a) => (rec.ops.push(['eq', ...a]), b),
        in: (...a) => (rec.ops.push(['in', ...a]), b),
        order: (...a) => (rec.ops.push(['order', ...a]), b),
        neq: (...a) => (rec.ops.push(['neq', ...a]), b),
        or: (...a) => (rec.ops.push(['or', ...a]), b),
        not: (...a) => (rec.ops.push(['not', ...a]), b),
        gte: (...a) => (rec.ops.push(['gte', ...a]), b),
        lte: (...a) => (rec.ops.push(['lte', ...a]), b),
        ilike: (...a) => (rec.ops.push(['ilike', ...a]), b),
        range: (...a) => (rec.ops.push(['range', ...a]), b),
        delete: () => (rec.ops.push(['delete']), b),
        update: (v) => (rec.ops.push(['update', v]), b),
        insert: (v) => (rec.ops.push(['insert', v]), (rec.inserted = v), b),
        single: () =>
          Promise.resolve(
            rec.inserted ? { data: { id: 'new-bl', ...rec.inserted[0] }, error: null } : res()
          ),
        then: (ok, ko) => Promise.resolve(res()).then(ok, ko),
      }
      return b
    },
  }
  return client
}

const quotation = {
  id: 'q1',
  quotation_no: 'QT-1',
  type: 'product',
  vat_point: 'bl',
  customer_name: 'ACME',
  subtotal: 1000,
  vat_rate: 7,
  grand_total: 1070,
}

describe('createBillingForInstallment', () => {
  it('reuses existing active BL for the installment seq', async () => {
    const existing = { id: 'b1', status: 'รอเก็บเงิน', installment_seq: 1 }
    const c = fakeClient({ sales_invoices: { data: [existing], error: null } })
    const r = await createBillingForInstallment(
      { quotation, installment: { seq: 1, label: 'x', amount: 1070 }, issueDate: '2026-12-01' },
      c
    )
    assert.equal(r.created, false)
    assert.equal(r.billing.id, 'b1')
  })

  it('reuses active legacy BL (null installment_seq) for seq 1, skipping other active seqs', async () => {
    const other = { id: 'seq2', status: 'รอเก็บเงิน', installment_seq: 2, is_legacy: false }
    const legacy = { id: 'old', status: 'รอเก็บเงิน', installment_seq: null, is_legacy: true }
    const c = fakeClient({ sales_invoices: { data: [other, legacy], error: null } })
    const r = await createBillingForInstallment(
      { quotation, installment: { seq: 1, label: 'x', amount: 1070 }, issueDate: '2026-12-01' },
      c
    )
    assert.equal(r.created, false)
    assert.equal(r.billing.id, 'old')
    assert.ok(!c.calls.some((x) => x.table === 'sales_invoices' && x.inserted))
  })

  it('creates a new BL for seq 2 when the only active row is legacy', async () => {
    const legacy = { id: 'old', status: 'รอเก็บเงิน', installment_seq: null, is_legacy: true }
    const c = fakeClient({
      sales_invoices: { data: [legacy], error: null },
      rpc: { create_billing_note: { data: { id: 'b2' }, error: null } },
    })
    const r = await createBillingForInstallment(
      { quotation, installment: { seq: 2, label: 'x', amount: 535 }, issueDate: '2026-12-01' },
      c
    )
    assert.equal(r.created, true)
  })

  it('surfaces create_billing_note errors', async () => {
    const c = fakeClient({ rpc: { create_billing_note: { data: null, error: { message: 'boom-053' } } } })
    await assert.rejects(
      createBillingForInstallment({ quotation, installment: { seq: 1, label: 'x', amount: 1070 }, issueDate: '2026-12-01' }, c),
      (e) => /boom-053/.test(e.message)
    )
  })

  it('creates the BL through create_billing_note with header amounts and one installment line', async () => {
    const row = { id: 'new', invoice_no: 'BL2026120001' }
    const c = fakeClient({ rpc: { create_billing_note: { data: row, error: null } } })
    const r = await createBillingForInstallment(
      { quotation, installment: { id: 'i1', seq: 2, label: 'x', amount: 535 }, issueDate: '2026-12-01' },
      c
    )
    assert.deepEqual(r, { billing: row, created: true })
    const call = c.calls.find((x) => x.rpc === 'create_billing_note')
    const h = call.args.p_header
    assert.equal(h.quotation_id, 'q1')
    assert.equal(h.installment_seq, 2)
    assert.equal(h.installment_id, 'i1')
    assert.equal(h.vat_point, 'bl')
    assert.equal(h.sale_type, 'product')
    assert.equal(h.customer_name, 'ACME')
    assert.equal(h.issue_date, '2026-12-01')
    assert.equal(h.total_amount, 535)
    assert.equal(h.subtotal, 500)
    assert.equal(h.vat_amount, 35)
    assert.equal('invoice_no' in h, false)
    assert.equal(call.args.p_items.length, 1)
    assert.match(call.args.p_items[0].item_name, /งวดที่ 2/)
    assert.match(call.args.p_items[0].item_name, /QT-1/)
    assert.equal(call.args.p_items[0].unit_price, 500)
    assert.ok(!c.calls.some((x) => x.table === 'sales_invoices' && x.inserted))
  })
})

describe('saveInstallmentPlan', () => {
  it('throws when an active BL exists and the plan switches to single', async () => {
    const c = fakeClient({ sales_invoices: { data: [{ status: 'รอเก็บเงิน', installment_seq: 1 }], error: null } })
    await assert.rejects(
      saveInstallmentPlan('q1', { plan: 'single', rows: [], vatPoint: 'bl' }, c),
      /มีใบวางบิลแล้ว/
    )
  })

  const billedQt = (extra = {}) => ({
    sales_invoices: { data: [{ status: 'รอเก็บเงิน', installment_seq: 1 }], error: null },
    quotations: { data: [{ id: 'q1', after_discount: 1000, vat_rate: 0, tax_type: 'vat_exempt', payment_plan: 'installments', vat_point: 'bl' }], error: null },
    quotation_installments: { data: [{ seq: 1, label: 'a', amount_type: 'percent', amount_value: 30 }], error: null },
    ...extra,
  })

  it('billed installment: edits only unbilled rows, keeps billed row', async () => {
    const c = fakeClient(billedQt())
    await saveInstallmentPlan('q1', {
      plan: 'installments', vatPoint: 'bl',
      rows: [{ seq: 1, label: 'a', amount_type: 'percent', amount_value: 30 }, { seq: 2, label: 'b', amount_type: 'percent', amount_value: 70 }],
    }, c)
    const del = c.calls.find((x) => x.table === 'quotation_installments' && x.ops.some((o) => o[0] === 'delete'))
    assert.deepEqual(del.ops.find((o) => o[0] === 'not'), ['not', 'seq', 'in', '(1)'])
    const ins = c.calls.find((x) => x.table === 'quotation_installments' && x.inserted)
    assert.deepEqual(ins.inserted.map((r) => r.seq), [2])
  })

  it('billed installment: rejects a change to the billed row', async () => {
    const c = fakeClient(billedQt())
    await assert.rejects(
      saveInstallmentPlan('q1', {
        plan: 'installments', vatPoint: 'bl',
        rows: [{ seq: 1, label: 'a', amount_type: 'percent', amount_value: 40 }, { seq: 2, label: 'b', amount_type: 'percent', amount_value: 60 }],
      }, c),
      /งวดที่ 1/
    )
  })

  it('billed installment: rejects a vat point change', async () => {
    const c = fakeClient(billedQt())
    await assert.rejects(
      saveInstallmentPlan('q1', {
        plan: 'installments', vatPoint: 'inv',
        rows: [{ seq: 1, label: 'a', amount_type: 'percent', amount_value: 30 }, { seq: 2, label: 'b', amount_type: 'percent', amount_value: 70 }],
      }, c),
      /จุดออกใบกำกับ/
    )
  })

  it('fails closed when billing lookup errors', async () => {
    const c = fakeClient({ sales_invoices: { data: null, error: new Error('boom') } })
    await assert.rejects(saveInstallmentPlan('q1', { plan: 'single', rows: [], vatPoint: 'bl' }, c), /boom/)
  })

  it('writes plan when unlocked', async () => {
    const c = fakeClient({ sales_invoices: { data: [{ status: 'ยกเลิก' }], error: null } })
    await saveInstallmentPlan(
      'q1',
      { plan: 'installments', rows: [{ seq: 1, label: 'a', amount_type: 'percent', amount_value: 100 }], vatPoint: 'inv' },
      c
    )
    const qt = c.calls.find((x) => x.table === 'quotations' && x.ops.some((o) => o[0] === 'update'))
    assert.deepEqual(qt.ops.find((o) => o[0] === 'update')[1], { payment_plan: 'installments', vat_point: 'inv' })
    assert.ok(c.calls.some((x) => x.table === 'quotation_installments' && x.inserted))
  })
})

describe('rpc wrappers', () => {
  it('cancelDocument calls cancel_sales_document with p_preview false', async () => {
    const c = fakeClient()
    await cancelDocument('BL', 'b1', 'oops', c)
    assert.deepEqual(c.calls[0], {
      rpc: 'cancel_sales_document',
      args: { p_doc_type: 'BL', p_doc_id: 'b1', p_reason: 'oops', p_preview: false },
    })
  })

  it('previewCancel returns rows with p_preview true', async () => {
    const rows = [{ doc_type: 'BL', doc_id: 'b1', doc_no: 'BL1', action: 'cancel' }]
    const c = fakeClient({ rpc: { cancel_sales_document: { data: rows, error: null } } })
    assert.deepEqual(await previewCancel('BL', 'b1', c), rows)
    assert.equal(c.calls[0].args.p_preview, true)
  })

  it('createTaxReceipt maps args to create_tax_receipt', async () => {
    const c = fakeClient({ rpc: { create_tax_receipt: { data: { id: 'r1' }, error: null } } })
    const r = await createTaxReceipt(
      { billingId: 'b1', issueDate: 'd1', receivedDate: 'd2', receiveAccountCode: '1110-02', whtRate: 3, slipKeys: ['k'], notes: 'n' },
      c
    )
    assert.equal(r.id, 'r1')
    assert.deepEqual(c.calls[0].args, {
      p_billing_id: 'b1', p_issue_date: 'd1', p_received_date: 'd2',
      p_receive_account_code: '1110-02', p_wht_rate: 3, p_slip_keys: ['k'], p_notes: 'n',
    }) // no p_amount: a full receipt matches the pre-103 function too
    await createTaxReceipt({ billingId: 'b1', amount: 500 }, c)
    assert.equal(c.calls[1].args.p_amount, 500)
  })
})

describe('createBillingForInstallment: guards', () => {
  it('refuses a cancelled quotation', async () => {
    const c = fakeClient({ quotations: { data: [{ id: 'q1', status: 'cancelled' }], error: null } })
    await assert.rejects(
      createBillingForInstallment({ quotation, installment: { seq: 1, label: 'x', amount: 1070 }, issueDate: '2026-12-01' }, c),
      /ยกเลิก/
    )
    assert.ok(!c.calls.some((x) => x.table === 'sales_invoices' && x.inserted))
  })

  it('returns the active BL another user just created (unique installment index)', async () => {
    const winner = { id: 'b-race', status: 'รอเก็บเงิน', installment_seq: 1 }
    let reads = 0
    const c = fakeClient({
      rpc: {
        create_billing_note: {
          data: null,
          error: { code: '23505', message: 'duplicate key value violates unique constraint "ux_bl_active_installment"' },
        },
      },
    })
    const orig = c.from
    c.from = (t) => {
      const b = orig(t)
      if (t === 'sales_invoices') b.then = (ok, ko) => Promise.resolve({ data: reads++ === 0 ? [] : [winner], error: null }).then(ok, ko)
      return b
    }
    const r = await createBillingForInstallment(
      { quotation, installment: { seq: 1, label: 'x', amount: 1070 }, issueDate: '2026-12-01' },
      c
    )
    assert.deepEqual(r, { billing: winner, created: false })
  })
})

describe('fetchDocChain from a quotation', () => {
  it('QT is the chain root: loads its BLs by its own id', async () => {
    const qt = { id: 'q1', quotation_no: 'QT1' }
    const bl = { id: 'b1', quotation_id: 'q1', installment_seq: 1 }
    const c = fakeClient({
      quotations: { data: [qt], error: null },
      sales_invoices: { data: [bl], error: null },
    })
    const chain = await fetchDocChain('QT', 'q1', c)
    assert.deepEqual(chain.quotation, qt)
    assert.deepEqual(chain.billings, [bl])
    assert.ok(c.calls.some((x) => x.table === 'sales_invoices' && x.ops.some((o) => o[0] === 'eq' && o[1] === 'quotation_id' && o[2] === 'q1')))
  })
})

describe('fetchDocChain without quotation', () => {
  const bl = { id: 'b1', invoice_no: 'BL1', quotation_id: null, vat_point: 'bl' }
  it('INV loads its BL by billing_id', async () => {
    const c = fakeClient({
      tax_receipts: { data: [{ id: 'r1', billing_id: 'b1', quotation_id: null }], error: null },
      sales_invoices: { data: [bl], error: null },
    })
    const chain = await fetchDocChain('INV', 'r1', c)
    assert.deepEqual(chain.billings, [bl])
    assert.ok(c.calls.some((x) => x.table === 'sales_invoices' && x.ops.some((o) => o[0] === 'eq' && o[1] === 'id' && o[2] === 'b1')))
  })
  it('CN loads its BL by invoice_id', async () => {
    const c = fakeClient({
      credit_notes: { data: [{ id: 'c1', invoice_id: 'b1', quotation_id: null }], error: null },
      sales_invoices: { data: [bl], error: null },
    })
    const chain = await fetchDocChain('CN', 'c1', c)
    assert.deepEqual(chain.billings, [bl])
  })
})

describe('fetchDocChain for a cash INV', () => {
  it('returns the INV and its CNs with no BL or QT', async () => {
    const inv = { id: 'r9', billing_id: null, quotation_id: null }
    const cn = { id: 'c9', tax_receipt_id: 'r9' }
    const c = fakeClient({
      tax_receipts: { data: [inv], error: null },
      credit_notes: { data: [cn], error: null },
    })
    const chain = await fetchDocChain('INV', 'r9', c)
    assert.deepEqual(chain, { quotation: null, billings: [], receipts: [inv], creditNotes: [cn] })
    assert.ok(c.calls.some((x) => x.table === 'credit_notes' && x.ops.some((o) => o[0] === 'eq' && o[1] === 'tax_receipt_id' && o[2] === 'r9')))
  })
})

describe('standalone creation wrappers', () => {
  it('createBillingNote calls create_billing_note', async () => {
    const c = fakeClient({ rpc: { create_billing_note: { data: { id: 'b1' }, error: null } } })
    const r = await createBillingNote({ customer_name: 'A' }, [{ item_name: 'x', quantity: 1, unit_price: 1 }], c)
    assert.deepEqual(r, { id: 'b1' })
    assert.deepEqual(c.calls[0].args, { p_header: { customer_name: 'A' }, p_items: [{ item_name: 'x', quantity: 1, unit_price: 1 }] })
  })
  it('createCashTaxReceipt maps args to create_cash_tax_receipt', async () => {
    const c = fakeClient({ rpc: { create_cash_tax_receipt: { data: { id: 'r1' }, error: null } } })
    await createCashTaxReceipt({ header: { customer_name: 'A' }, items: [], receiveAccountCode: '1110-02', whtRate: 3, slipKeys: ['k'] }, c)
    assert.deepEqual(c.calls[0].args, {
      p_header: { customer_name: 'A' },
      p_items: [],
      p_receive_account_code: '1110-02',
      p_wht_rate: 3,
      p_slip_keys: ['k'],
    })
  })
})

describe('fetchDocItems', () => {
  it('returns stored rows', async () => {
    const rows = [{ seq: 1, item_name: 'แผง', quantity: 2, unit_price: 500, total_amount: 1000 }]
    const c = fakeClient({ sales_invoice_items: { data: rows, error: null } })
    assert.deepEqual(await fetchDocItems('BL', { id: 'b1', invoice_no: 'BL1', subtotal: 1000 }, c), rows)
  })
  it('falls back to one synthetic line from the doc amounts', async () => {
    const c = fakeClient({ tax_receipt_items: { data: [], error: null } })
    const items = await fetchDocItems('INV', { id: 'r1', receipt_no: 'IV1', subtotal: 900 }, c)
    assert.equal(items.length, 1)
    assert.equal(items[0].quantity, 1)
    assert.equal(items[0].unit_price, 900)
    assert.equal(items[0].total_amount, 900)
    assert.match(items[0].item_name, /IV1/)
  })
  it('CN has no item table: synthetic line without a query', async () => {
    const c = fakeClient()
    const items = await fetchDocItems('CN', { id: 'c1', cn_no: 'CN1', subtotal: 100 }, c)
    assert.equal(items[0].unit_price, 100)
    assert.equal(c.calls.length, 0)
  })
})

describe('fetchSalesDocs', () => {
  it('filters by date range and returns a per-status summary', async () => {
    const rows = [
      { id: 'a', status: 'รอเก็บเงิน', total_amount: 100 },
      { id: 'b', status: 'ยกเลิก', total_amount: 50 },
      { id: 'c', status: 'รอเก็บเงิน', total_amount: 25.5 },
    ]
    const c = fakeClient({
      sales_invoices: { data: rows, error: null, count: 3 },
      rpc: { sales_doc_summary: { data: [
        { status: 'รอเก็บเงิน', doc_count: 2, total: 125.5 },
        { status: 'ยกเลิก', doc_count: 1, total: 50 },
      ], error: null } },
    })
    const r = await fetchSalesDocs('BL', { search: 'BL26', dateFrom: '2026-12-01', dateTo: '2026-12-31' }, c)
    assert.equal(r.count, 3)
    assert.deepEqual(r.summary, { รอเก็บเงิน: { count: 2, total: 125.5 }, ยกเลิก: { count: 1, total: 50 } })
    // M6: summary aggregated in the DB, not by fetching every row (PostgREST caps at 1000)
    const sum = c.calls.find((x) => x.rpc === 'sales_doc_summary')
    assert.deepEqual(sum.args, { p_doc_type: 'BL', p_search: 'BL26', p_date_from: '2026-12-01', p_date_to: '2026-12-31' })
    assert.equal(c.calls.filter((x) => x.table === 'sales_invoices').length, 1)
    const list = c.calls.find((x) => x.table === 'sales_invoices')
    assert.ok(list.ops.some((o) => o[0] === 'gte' && o[1] === 'issue_date' && o[2] === '2026-12-01'))
    assert.ok(list.ops.some((o) => o[0] === 'lte' && o[1] === 'issue_date' && o[2] === '2026-12-31'))
  })
})

describe('fetchReferenceCandidates', () => {
  it('INV: BLs waiting for payment without an active INV', async () => {
    const c = fakeClient({
      sales_invoices: { data: [{ id: 'b1', status: 'รอเก็บเงิน' }, { id: 'b2', status: 'รอเก็บเงิน' }], error: null },
      tax_receipts: { data: [{ billing_id: 'b2', status: 'ออกแล้ว' }], error: null },
    })
    const rows = await fetchReferenceCandidates('INV', c)
    assert.deepEqual(rows.map((r) => r.id), ['b1'])
  })
  it('INV: partly-paid BL can take another receipt, fully-paid one cannot', async () => {
    const c = fakeClient({
      sales_invoices: { data: [{ id: 'p', status: 'รอเก็บเงิน', total_amount: 1070 }, { id: 'f', status: 'รอเก็บเงิน', total_amount: 100 }], error: null },
      tax_receipts: { data: [{ billing_id: 'p', status: 'ออกแล้ว', total_amount: 535 }, { billing_id: 'f', status: 'ออกแล้ว', total_amount: 100 }], error: null },
    })
    const rows = await fetchReferenceCandidates('INV', c)
    assert.deepEqual(rows.map((r) => r.id), ['p'])
  })
  it('CN: issued INVs only', async () => {
    const c = fakeClient({ tax_receipts: { data: [{ id: 'r1', status: 'ออกแล้ว' }], error: null } })
    const rows = await fetchReferenceCandidates('CN', c)
    assert.deepEqual(rows.map((r) => r.id), ['r1'])
    assert.ok(c.calls[0].ops.some((o) => o[0] === 'eq' && o[1] === 'status' && o[2] === 'ออกแล้ว'))
  })
  it('BL: any issued QT (no customer approval needed), not draft/cancelled/rejected/expired', async () => {
    const c = fakeClient({ quotations: { data: [
      { id: 'q1', status: 'approved' },
      { id: 'q2', status: 'partial' },
      { id: 'q3', status: 'sent', customer_po_no: 'PO-9' },
      { id: 'q4', status: 'expired', customer_po_no: 'PO-1' },
      { id: 'q5', status: 'cancelled', customer_po_no: 'PO-2' },
    ], error: null } })
    const rows = await fetchReferenceCandidates('BL', c)
    assert.deepEqual(rows.map((r) => r.id), ['q1', 'q2', 'q3'])
    assert.ok(c.calls[0].ops.some((o) => o[0] === 'not' && o[1] === 'status' && o[2] === 'in' && /draft/.test(o[3])))
  })
})

describe('final review fixes', () => {
  it('I1: CN of a cash INV resolves its chain through tax_receipt_id', async () => {
    const inv = { id: 'r9', billing_id: null, quotation_id: null, customer_name: 'CASH CO' }
    const cn = { id: 'c9', tax_receipt_id: 'r9', invoice_id: null, quotation_id: null }
    const c = fakeClient({
      tax_receipts: { data: [inv], error: null },
      credit_notes: { data: [cn], error: null },
    })
    const chain = await fetchDocChain('CN', 'c9', c)
    assert.deepEqual(chain, { quotation: null, billings: [], receipts: [inv], creditNotes: [cn] })
  })

  it('I2: QT-referenced BL carries the QT branch and postal code', async () => {
    const c = fakeClient({ rpc: { create_billing_note: { data: { id: 'n' }, error: null } } })
    const qt = { ...quotation, customer_address: '1 ถนนสุขุมวิท', customer_postal_code: '10110', customer_branch: 'สาขา 00002' }
    await createBillingForInstallment({ quotation: qt, installment: { seq: 1, label: 'x', amount: 1070 }, issueDate: '2026-12-01' }, c)
    const h = c.calls.find((x) => x.rpc === 'create_billing_note').args.p_header
    assert.equal(h.customer_branch, 'สาขา 00002')
    assert.equal(h.customer_address, '1 ถนนสุขุมวิท 10110')
  })

  it('I3: INV without own items shows its BL items', async () => {
    const rows = [{ seq: 1, item_name: 'แผง', quantity: 2, unit_price: 500, total_amount: 1000 }]
    const c = fakeClient({ tax_receipt_items: { data: [], error: null }, sales_invoice_items: { data: rows, error: null } })
    assert.deepEqual(await fetchDocItems('INV', { id: 'r1', billing_id: 'b1', receipt_no: 'IV1', subtotal: 1000 }, c), rows)
    assert.ok(c.calls.some((x) => x.table === 'sales_invoice_items' && x.ops.some((o) => o[0] === 'eq' && o[1] === 'billing_id' && o[2] === 'b1')))
  })

  it('I4: notes typed on a QT-referenced BL are kept', async () => {
    const c = fakeClient({ rpc: { create_billing_note: { data: { id: 'n' }, error: null } } })
    await createBillingForInstallment({ quotation, installment: { seq: 1, label: 'x', amount: 1070 }, issueDate: '2026-12-01', notes: 'ส่งงานแล้ว' }, c)
    assert.equal(c.calls.find((x) => x.rpc === 'create_billing_note').args.p_header.notes, 'ส่งงานแล้ว')
  })
})

describe('minor fixes', () => {
  it('M5: QT-referenced BL sends the QT tax type', async () => {
    const c = fakeClient({ rpc: { create_billing_note: { data: { id: 'n' }, error: null } } })
    const qt = { ...quotation, tax_type: 'vat_included' }
    await createBillingForInstallment({ quotation: qt, installment: { seq: 1, label: 'x', amount: 1070 }, issueDate: '2026-12-01' }, c)
    assert.equal(c.calls.find((x) => x.rpc === 'create_billing_note').args.p_header.tax_type, 'vat_included')
  })

  it('detects both installment and Thai document summary lines accurately', () => {
    assert.equal(isSummaryInstallmentLine([{ item_name: 'ตามเอกสาร INV-202612-5738' }]), true)
    assert.equal(isSummaryInstallmentLine([{ item_name: 'ตามเอกสาร' }]), true)
    assert.equal(isSummaryInstallmentLine([{ item_name: 'งวดที่ 1 (ชำระเต็มจำนวน) ตามใบเสนอราคา QT-S-202612-2850' }]), true)
    assert.equal(isSummaryInstallmentLine([{ item_name: 'ไม้กวาดดอกหญ้า' }]), false)
    assert.equal(isSummaryInstallmentLine([{ item_name: 'ตามเอกสาร A' }, { item_name: 'รายการ B' }]), false)
  })

  it('resolves QT chain from doc notes when quotation_id is missing on legacy BL', async () => {
    const bl = { id: 'b-old', invoice_no: 'INV-202612-1000', quotation_id: null, notes: 'ออกใบแจ้งหนี้อ้างอิง QT-S-202612-2850' }
    const qt = { id: 'qt-found', quotation_no: 'QT-S-202612-2850' }
    const c = fakeClient({
      sales_invoices: { data: [bl], error: null },
      quotations: { data: [qt], error: null },
    })
    const chain = await fetchDocChain('BL', 'b-old', c)
    assert.equal(chain.quotation?.id, 'qt-found')
  })

  it('backfillBillingItems passes items and optional quotationId to RPC', async () => {
    const c = fakeClient({ rpc: { backfill_sales_invoice_items: { data: { id: 'b1' }, error: null } } })
    const items = [{ item_name: 'ปั๊มน้ำ', quantity: 2, unit: 'เครื่อง', unit_price: 2527, discount_percent: 0 }]
    await backfillBillingItems({ billingId: 'b1', items, quotationId: 'q1' }, c)
    assert.deepEqual(c.calls[0], {
      rpc: 'backfill_sales_invoice_items',
      args: { p_billing_id: 'b1', p_items: items, p_quotation_id: 'q1' },
    })
  })
})

describe('saveInstallmentPlan restore', () => {
  it('puts the old rows back when the new insert fails', async () => {
    const old = [{ quotation_id: 'q1', seq: 1, label: 'old', amount_type: 'percent', amount_value: 100 }]
    let inserts = 0
    const c = fakeClient({ sales_invoices: { data: [], error: null }, quotations: { data: [{ id: 'q1', grand_total: 100, subtotal: 100, vat_amount: 0 }], error: null }, quotation_installments: { data: old, error: null } })
    const realFrom = c.from.bind(c)
    c.from = (table) => {
      const b = realFrom(table)
      if (table === 'quotation_installments') {
        const ins = b.insert
        b.insert = (v) => {
          ins(v)
          inserts += 1
          return inserts === 1 ? Promise.resolve({ data: null, error: new Error('insert boom') }) : b
        }
      }
      return b
    }
    await assert.rejects(
      saveInstallmentPlan('q1', { plan: 'installments', rows: [{ seq: 1, label: 'new', amount_type: 'percent', amount_value: 100 }], vatPoint: 'inv' }, c),
      /insert boom/
    )
    assert.equal(inserts, 2)
    const restored = c.calls.filter((x) => x.table === 'quotation_installments' && x.inserted).pop()
    assert.deepEqual(restored.inserted, old)
  })
})

// G8: the reference picker reads every candidate and never builds a URL from a long id list
describe('fetchReferenceCandidates paging', () => {
  it('INV: receipts are read through the BL status join, not an id list', async () => {
    const c = fakeClient({ sales_invoices: { data: [{ id: 'b1', status: 'รอเก็บเงิน' }], error: null } })
    await fetchReferenceCandidates('INV', c)
    const rc = c.calls.find((x) => x.table === 'tax_receipts')
    assert.ok(rc.ops.some((o) => o[0] === 'eq' && o[1] === 'sales_invoices.status' && o[2] === 'รอเก็บเงิน'))
    assert.ok(rc.ops.some((o) => o[0] === 'select' && /sales_invoices!inner/.test(o[1])))
    assert.equal(rc.ops.some((o) => o[0] === 'in'), false)
  })
  it('CN: a list past 1000 rows is read in full', async () => {
    const c = {
      from() {
        let from = 0
        const b = { range: (a) => ((from = a), b), then: (ok) => ok({ data: Array.from({ length: from === 0 ? 1000 : 3 }, (_, i) => ({ id: `${from}-${i}` })), error: null }) }
        for (const m of ['select', 'eq', 'order']) b[m] = () => b
        return b
      },
    }
    assert.equal((await fetchReferenceCandidates('CN', c)).length, 1003)
  })
})

describe('resolveBillingParties', () => {
  it('stops when the customer list cannot be read, instead of billing nobody', async () => {
    const down = { data: null, error: { message: 'network down' } }
    const client = fakeClient({ contacts: down, customers: down })
    await assert.rejects(resolveBillingParties({ customer_name: 'A' }, client), /network down/)
  })
})
