import test from 'node:test'
import assert from 'node:assert/strict'
import { subscribeConfirm } from '../src/lib/confirmDialog.js'
import { findCancelBlockers, showCancelBlockers } from '../src/lib/cancelBlockers.js'
import { documentPath } from '../src/lib/documentLinks.js'

// every filter returns the table's rows; `links` answers document_links
const fakeClient = ({ links = [], tables = {}, error = null } = {}) => ({
  rpc: async () => ({ data: links, error }),
  from: (table) => {
    const res = { data: tables[table] || [], error }
    const q = new Proxy({}, { get: (_, k) => (k === 'then' ? (ok, no) => Promise.resolve(res).then(ok, no) : () => q) })
    return q
  },
})

test('PR: only live POs block, each with a link to its page', async () => {
  const links = [
    { doc_type: 'PO', doc_id: 'p1', doc_no: 'PO-1', status: 'open' },
    { doc_type: 'PO', doc_id: 'p2', doc_no: 'PO-2', status: 'cancelled' },
  ]
  assert.deepEqual(await findCancelBlockers({ type: 'PR', id: 'x' }, fakeClient({ links })),
    [{ text: 'ใบสั่งซื้อ PO-1 (รอรับของ)', to: '/purchasing/po/p1' }])
})

test('PO: payments and a filed month block; a goods receipt does not', async () => {
  const items = await findCancelBlockers({ type: 'PO', id: 'p1' }, fakeClient({
    links: [{ doc_type: 'GR', doc_no: 'RI-1' }, { doc_type: 'PV', doc_no: 'PV-1', status: 'active' }, { doc_type: 'AP', doc_no: 'AP-1' }],
    tables: { purchase_orders: [{ po_no: 'PO-1', tax_filing_month: '2026-11' }] },
  }))
  assert.deepEqual(items.map((i) => i.to), ['/purchasing/po/p1?tab=receiving', '/accounting/po-tax-filing?view=all&q=PO-1'])
})

test('EXP: filed WHT comes before the PAY that must be cancelled after it', async () => {
  const items = await findCancelBlockers({ type: 'EXP', id: 'e1' }, fakeClient({
    links: [{ doc_type: 'PV', doc_no: 'PV-1' }, { doc_type: 'PAY', doc_no: 'PAY-1', status: 'โอนจ่ายแล้ว' }, { doc_type: 'ASSET', doc_no: 'AS-1' }],
    tables: {
      expenses: [{ po_id: null }],
      payment_transactions: [{ journal_entry_id: 'j1' }],
      tax_records: [{ document_no: 'WT-1', tax_month: 12, tax_year: 2026 }],
    },
  }))
  assert.deepEqual(items.map((i) => i.to), ['/expenses/withholding-tax?year=2026&month=12&q=WT-1', '/expenses/payment-prep?q=PAY-1'])
})

test('EXP: an asset is listed only when the refusal names it', async () => {
  const client = fakeClient({ links: [{ doc_type: 'ASSET', doc_no: 'AS-1', status: 'in_use' }], tables: { expenses: [{ po_id: null }] } })
  const at = async (message) => (await findCancelBlockers({ type: 'EXP', id: 'e1', error: { message } }, client)).map((i) => i.to)
  assert.deepEqual(await at('สินทรัพย์ AS-1 (งวด DEP-9) ลงค่าเสื่อมราคาแล้ว'), ['/expenses/assets?tab=depreciation'])
  assert.deepEqual(await at('สินทรัพย์ AS-1 จำหน่ายและลงบัญชีแล้ว'), ['/expenses/assets?q=AS-1'])
  assert.deepEqual(await at('ไม่มีสิทธิ์'), [])
})

test('EXP of a purchase order points at the order', async () => {
  const client = fakeClient({ tables: { expenses: [{ po_id: 'p1', purchase_orders: { po_no: 'PO-1', status: 'received' } }] } })
  assert.equal((await findCancelBlockers({ type: 'EXP', id: 'e1' }, client))[0].to, '/purchasing/po/p1')
})

test('nothing found or a failed lookup shows no window', async () => {
  let shown = 0
  const off = subscribeConfirm((r) => { shown++; r.resolve(false) })
  assert.equal(await showCancelBlockers({ type: 'PAY', id: 'x' }, fakeClient()), false)
  assert.equal(await showCancelBlockers({ type: 'PR', id: 'x' }, fakeClient({ error: new Error('down') })), false)
  assert.equal(shown, 0)
  const links = [{ doc_type: 'PO', doc_id: 'p1', doc_no: 'PO-1', status: 'open' }]
  assert.equal(await showCancelBlockers({ type: 'PR', id: 'x', docNo: 'PR-1' }, fakeClient({ links })), true)
  assert.equal(shown, 1)
  off()
})

test('documentPath: a payment opens the document it hangs on; types without a page have no link', () => {
  assert.equal(documentPath({ doc_type: 'PV' }, { type: 'EXP', id: 'e1' }), '/accounting/expenses/e1')
  assert.equal(documentPath({ doc_type: 'PV' }), null)
  assert.equal(documentPath({ doc_type: 'JV', doc_no: 'JV-1' }), null)
})
