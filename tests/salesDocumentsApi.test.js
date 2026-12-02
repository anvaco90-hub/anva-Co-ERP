import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  createBillingForInstallment,
  saveInstallmentPlan,
  cancelDocument,
  previewCancel,
  createTaxReceipt,
  fetchDocChain,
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
      rpc: { next_monthly_doc_no: { data: 'BL2026120002', error: null } },
    })
    const r = await createBillingForInstallment(
      { quotation, installment: { seq: 2, label: 'x', amount: 535 }, issueDate: '2026-12-01' },
      c
    )
    assert.equal(r.created, true)
  })

  it('does not strip vat_point when DB reports it missing', async () => {
    const c = fakeClient({ rpc: { next_monthly_doc_no: { data: 'BL2026120001', error: null } } })
    const orig = c.from
    c.from = (t) => {
      const b = orig(t)
      if (t === 'sales_invoices') {
        const ins = b.insert
        b.insert = (v) => (ins(v), {
          select: () => ({ single: () => Promise.resolve({ data: null, error: { message: `Could not find the 'vat_point' column of 'sales_invoices'` } }) }),
        })
      }
      return b
    }
    await assert.rejects(
      createBillingForInstallment({ quotation, installment: { seq: 1, label: 'x', amount: 1070 }, issueDate: '2026-12-01' }, c),
      (e) => /vat_point/.test(e.message)
    )
  })

  it('creates new BL with vat_point, installment_seq and RPC doc number', async () => {
    const c = fakeClient({ rpc: { next_monthly_doc_no: { data: 'BL2026120001', error: null } } })
    const r = await createBillingForInstallment(
      { quotation, installment: { id: 'i1', seq: 2, label: 'x', amount: 535 }, issueDate: '2026-12-01' },
      c
    )
    assert.equal(r.created, true)
    const ins = c.calls.find((x) => x.table === 'sales_invoices' && x.inserted).inserted[0]
    assert.equal(ins.invoice_no, 'BL2026120001')
    assert.equal(ins.vat_point, 'bl')
    assert.equal(ins.installment_seq, 2)
    assert.equal(ins.installment_id, 'i1')
    assert.equal(ins.status, 'รอเก็บเงิน')
    assert.equal(ins.is_legacy, false)
    assert.equal(ins.total_amount, 535)
    assert.equal(ins.remaining_amount, 535)
    assert.deepEqual(c.calls.find((x) => x.rpc).args, { p_prefix: 'BL', p_date: '2026-12-01' })
  })
})

describe('saveInstallmentPlan', () => {
  it('throws when an active BL exists', async () => {
    const c = fakeClient({ sales_invoices: { data: [{ status: 'รอเก็บเงิน' }], error: null } })
    await assert.rejects(
      saveInstallmentPlan('q1', { plan: 'single', rows: [], vatPoint: 'bl' }, c),
      /มีใบวางบิลแล้ว แก้แผนงวดไม่ได้/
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
    })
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

  it('returns the active BL another user just created instead of regenerating the number', async () => {
    const winner = { id: 'b-race', status: 'รอเก็บเงิน', installment_seq: 1 }
    let reads = 0
    const c = fakeClient({ rpc: { next_monthly_doc_no: { data: 'BL2026120001', error: null } } })
    const orig = c.from
    c.from = (t) => {
      const b = orig(t)
      if (t === 'sales_invoices') {
        const ins = b.insert
        b.insert = (v) => (ins(v), {
          select: () => ({
            single: () => Promise.resolve({
              data: null,
              error: { code: '23505', message: 'duplicate key value violates unique constraint "ux_bl_active_installment"' },
            }),
          }),
        })
        b.then = (ok, ko) => Promise.resolve({ data: reads++ === 0 ? [] : [winner], error: null }).then(ok, ko)
      }
      return b
    }
    const r = await createBillingForInstallment(
      { quotation, installment: { seq: 1, label: 'x', amount: 1070 }, issueDate: '2026-12-01' },
      c
    )
    assert.deepEqual(r, { billing: winner, created: false })
    assert.equal(c.calls.filter((x) => x.rpc === 'next_monthly_doc_no').length, 1)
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
