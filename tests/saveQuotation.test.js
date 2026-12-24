import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildQuotationPayloadFromBoq, saveQuotationDocument } from '../src/lib/boqToQuotation.js'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const fakeClient = (...results) => {
  const calls = []
  return { calls, rpc: async (name, args) => (calls.push([name, args]), results[calls.length - 1]) }
}
const taken = { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "quotations_quotation_no_key"' } }

test('a new quotation whose number is taken is saved under a new number', async () => {
  const c = fakeClient(taken, { data: 'q1', error: null })
  const res = await saveQuotationDocument(c, { header: { quotation_no: 'QT-S-1', type: 'product' }, itemRows: [{}] })
  assert.equal(res.id, 'q1')
  assert.match(res.quotation_no, /^QT-S-\d{6}-\d{5}$/)
  assert.equal(c.calls[1][1].p_header.quotation_no, res.quotation_no)
})

test('an edit never changes its number and is not retried', async () => {
  const c = fakeClient(taken)
  await assert.rejects(saveQuotationDocument(c, { id: 'q1', header: { quotation_no: 'QT-S-1', type: 'product' }, itemRows: null, expectedStatus: 'sent' }))
  assert.equal(c.calls.length, 1)
  assert.equal(c.calls[0][1].p_expected_status, 'sent')
  assert.equal(c.calls[0][1].p_items, null)
})

test('every header key QuotationForm sends is written by migration 200', () => {
  const form = read('src/pages/quotations/QuotationForm.jsx')
  const payload = form.slice(form.indexOf('const payload = {'), form.indexOf('if (isUUID(profile?.id)) {'))
  const keys = [...payload.matchAll(/^ {6}(\w+):/gm)].map((m) => m[1])
  assert.ok(keys.length > 35)
  assert.ok(!keys.includes('status'), 'the form does not send a status')
  const sql = read('supabase/migrations/200_save_quotation.sql')
  const update = sql.slice(sql.indexOf('update quotations set'), sql.indexOf('where id = v_id;'))
  for (const k of keys) {
    assert.ok(update.includes(`${k} = h.${k}`), `update misses ${k}`)
    assert.equal(sql.split(`h.${k},`).length > 1, true, `insert misses ${k}`)
  }
})

test('every header and item key a BOQ conversion sends is written by migration 200', () => {
  const boq = { id: 'b1', boq_no: 'BOQ-1', project_id: 'p1', customer_name: 'ก', grand_total: 100, total_cost: 80 }
  const { payload, itemRows } = buildQuotationPayloadFromBoq({
    boq,
    boqItems: [{ id: 'i1', category: 'งานปูน', description: 'ปูน', quantity: 2, unit: 'ถุง', material_unit_price: 50, labor_unit_price: 0, sort_order: 1 }],
    quotationNo: 'QT-P-1',
    customerId: 'c1',
  })
  assert.ok(itemRows.length > 0)
  assert.equal(payload.status, 'draft') // the function always inserts a draft
  const sql = read('supabase/migrations/200_save_quotation.sql')
  const headerMissing = [...Object.keys(payload)].filter((k) => !['status', 'updated_at'].includes(k) && !new RegExp(`\\bh\\.${k}\\b|p_header\\s*->>?\\s*'${k}'`).test(sql))
  const itemMissing = [...new Set(itemRows.flatMap(Object.keys))].filter((k) => !new RegExp(`\\b\\w+\\.${k}\\b|->>?\\s*'${k}'`).test(sql))
  assert.deepEqual({ headerMissing, itemMissing }, { headerMissing: [], itemMissing: [] })
})
