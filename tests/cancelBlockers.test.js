import test from 'node:test'
import assert from 'node:assert/strict'
import { subscribeConfirm } from '../src/lib/confirmDialog.js'
import { canCancelTogether, fetchCancelPlan, showBulkCancelBlockers, showCancelBlockers, toggleTicked } from '../src/lib/cancelBlockers.js'
import { documentPath } from '../src/lib/documentLinks.js'

const PO = { type: 'PO', id: 'p1', no: 'PO-1', status: 'open', parent: null, locked: false }
const PV = { type: 'PV', id: 'v1', no: 'PV-1', status: 'active', parent: 'p1', locked: false, po_id: 'p1', amount: 1070 }
const PAY = { type: 'PAY', id: 'y1', no: 'PAY-1', status: 'โอนจ่ายแล้ว', parent: null, locked: false, note: 'บิลอื่น' }
const WT = { type: 'WT', id: 'w1', no: 'WT-1', status: 'ยื่นภาษีแล้ว', parent: 'y1', locked: true, month: 12, year: 2026 }

// `plan(args)` answers cancel_plan; every call is kept in `calls`
const fakeClient = (plan, { runError = null } = {}) => {
  const calls = []
  return {
    calls,
    rpc: async (name, args) => {
      calls.push([name, args])
      return name === 'cancel_plan' ? { data: plan(args), error: null } : { data: null, error: runError }
    },
  }
}
// answers the window as a user would; returns what was shown
const withWindow = async (answer, run) => {
  const shown = []
  const off = subscribeConfirm(async (r) => { shown.push(r.chain); r.resolve(await answer(r.chain)) })
  try { return [await run(), shown] } finally { off() }
}

test('plan rows become lines with a link, the amount and the parent', async () => {
  const { items } = await fetchCancelPlan({ type: 'PR', ids: ['x'] }, fakeClient(() => ({ rows: [PO, PV, PAY, WT,
    { type: 'POTAX', id: 'tax:p1', no: 'PO-1', status: '2026-11', parent: 'p1', locked: true }] })))
  assert.deepEqual(items.map((i) => i.to), ['/purchasing/po/p1', '/purchasing/po/p1?tab=receiving', '/expenses/payment-prep?q=PAY-1',
    '/expenses/withholding-tax?year=2026&month=12&q=WT-1', '/accounting/po-tax-filing?view=all&q=PO-1'])
  assert.equal(items[0].text, 'ใบสั่งซื้อ PO-1 (รอรับของ)')
  assert.equal(items[1].note, 'ยอด 1,070.00 บาท')
  assert.equal(items[1].parentId, 'p1')
})

test('a locked document or a refusal means nothing can be cancelled from the window', () => {
  assert.equal(canCancelTogether({ items: [{ locked: false }], refusal: '' }), true)
  assert.equal(canCancelTogether({ items: [{ locked: false }, { locked: true }], refusal: '' }), false)
  assert.equal(canCancelTogether({ items: [{ locked: false }], refusal: 'ของถูกเบิกไปแล้ว' }), false)
})

test('ticking takes the blockers along; unticking a blocker unticks what needs it', () => {
  const items = [{ id: 'po', parentId: null }, { id: 'pv1', parentId: 'po' }, { id: 'pv2', parentId: 'po' }]
  const all = toggleTicked(items, new Set(), 'po')
  assert.deepEqual([...all].sort(), ['po', 'pv1', 'pv2'])
  assert.deepEqual([...toggleTicked(items, all, 'pv1')], ['pv2'])
})

test('confirming sends the ticked documents and the reason; the result says cancelled', async () => {
  const client = fakeClient(() => ({ rows: [PO, PV] }))
  const [result] = await withWindow(async (c) => { await c.onConfirm('ผิดร้าน', ['p1', 'v1']); return true },
    () => showCancelBlockers({ type: 'PR', id: 'x', docNo: 'PR-1' }, client))
  assert.equal(result, 'cancelled')
  assert.deepEqual(client.calls[1], ['cancel_with_blockers', { p_type: 'PR', p_ids: ['x'], p_reason: 'ผิดร้าน', p_ticked: ['p1', 'v1'], p_status: null }])
})

test('going back to unpaid keeps its status, so the expense itself is not cancelled', async () => {
  const client = fakeClient(() => ({ rows: [PAY] }))
  await withWindow(async (c) => { await c.onConfirm('r', ['y1']); return true },
    () => showCancelBlockers({ type: 'EXP', id: 'e1', status: 'รอชำระเงิน' }, client))
  assert.deepEqual(client.calls.map(([, a]) => a.p_status), ['รอชำระเงิน', 'รอชำระเงิน'])
})

test('a refused run throws to the window; closing it is not a cancel', async () => {
  const client = fakeClient(() => ({ rows: [PAY] }), { runError: { message: 'มีเอกสารที่ยังไม่ได้เลือก' } })
  const [result] = await withWindow(async (c) => { await assert.rejects(c.onConfirm('r', []), /ยังไม่ได้เลือก/); return false },
    () => showCancelBlockers({ type: 'EXP', id: 'e1' }, client))
  assert.equal(result, 'shown')
})

test('no window when nothing blocks, when the lookup fails, or when the page already shows the refusal', async () => {
  const run = (plan, args = {}) => withWindow(async () => false, () => showCancelBlockers({ type: 'PO', id: 'x', ...args }, fakeClient(plan)))
  assert.deepEqual(await run(() => ({ rows: [], refusal: null })), [false, []])
  assert.deepEqual(await run(() => { throw new Error('down') }), [false, []])
  assert.deepEqual(await run(() => ({ rows: [], refusal: 'ของถูกเบิก' }), { error: new Error('ของถูกเบิก') }), [false, []])
  const [result, shown] = await run(() => ({ rows: [], refusal: 'ของถูกเบิก' }))
  assert.equal(result, 'shown')
  assert.equal(shown[0].canCancel, false)
})

test('bulk: a filed bill is reported and does not stop the others', async () => {
  const client = fakeClient(({ p_ids }) => ({ rows: p_ids.includes('filed') ? [PAY, WT] : [PAY] }))
  let failed = []
  const [result, shown] = await withWindow(async (c) => { await c.onConfirm('r', ['y1']); return true },
    () => showBulkCancelBlockers({ type: 'EXP', reason: 'r', onFailed: (r) => { failed = r },
      rows: ['a', 'filed', 'b'].map((id) => ({ id, docNo: `EXP-${id}`, message: 'm' })) }, client))
  assert.equal(result, true)
  assert.deepEqual(failed.map((r) => r.id), ['filed'])
  assert.equal(shown[0].subject, 'EXP-a, EXP-b')
  assert.deepEqual(client.calls.at(-1)[1].p_ids, ['a', 'b'])
})

test('bulk: when none can be cancelled the window lists what to handle', async () => {
  const [result, shown] = await withWindow(async () => false, () => showBulkCancelBlockers({ type: 'EXP', reason: 'r',
    onFailed: () => assert.fail('listed in the window'), rows: [{ id: 'filed', docNo: 'EXP-1', message: 'm' }] }, fakeClient(() => ({ rows: [PAY, WT] }))))
  assert.equal(result, false)
  assert.equal(shown[0].canCancel, false)
})

test('documentPath: a payment opens the document it hangs on; types without a page have no link', () => {
  assert.equal(documentPath({ doc_type: 'PV' }, { type: 'EXP', id: 'e1' }), '/accounting/expenses/e1')
  assert.equal(documentPath({ doc_type: 'PV' }), null)
  assert.equal(documentPath({ doc_type: 'JV', doc_no: 'JV-1' }), null)
})
