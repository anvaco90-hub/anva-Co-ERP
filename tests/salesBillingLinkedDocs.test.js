import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchQuotationLinkedDocs } from '../src/lib/salesBilling.js'

// chainable fake: every builder method returns itself, awaiting it yields { data, error } for the table
function fakeClient(byTable) {
  const make = (table) => {
    const q = {}
    for (const m of ['select', 'or', 'order', 'eq', 'in', 'like', 'ilike']) q[m] = () => q
    q.then = (res, rej) => Promise.resolve(byTable[table] || { data: [], error: null }).then(res, rej)
    return q
  }
  return { from: make }
}
const quotation = { id: 'q1', quotation_no: 'QT-1' }
const ok = (data) => ({ data, error: null })
const fail = (message) => ({ data: null, error: { message } })

// S7: a failed read must not look like "no documents" (the direct-issue flow trusts the issue list)
test('fetchQuotationLinkedDocs reports reads that failed in loadErrors', async () => {
  const docs = await fetchQuotationLinkedDocs(quotation, fakeClient({
    sales_invoices: ok([]),
    stock_issues: fail('boom'),
  }))
  assert.deepEqual(docs.issues, [])
  assert.deepEqual(docs.loadErrors.map((e) => e.table), ['stock_issues'])
})

test('fetchQuotationLinkedDocs: loadErrors is empty when every read works', async () => {
  const docs = await fetchQuotationLinkedDocs(quotation, fakeClient({ sales_invoices: ok([{ id: 'b1' }]), tax_receipts: ok([]) }))
  assert.deepEqual(docs.loadErrors, [])
  assert.equal(docs.invoices.length, 1)
})

test('fetchQuotationLinkedDocs reports a failed invoice read and a failed receipt read', async () => {
  const bad = await fetchQuotationLinkedDocs(quotation, fakeClient({ sales_invoices: fail('x') }))
  assert.deepEqual(bad.loadErrors.map((e) => e.table), ['sales_invoices'])
  const rc = await fetchQuotationLinkedDocs(quotation, fakeClient({ sales_invoices: ok([{ id: 'b1' }]), tax_receipts: fail('y') }))
  assert.deepEqual(rc.loadErrors.map((e) => e.table), ['tax_receipts'])
})
