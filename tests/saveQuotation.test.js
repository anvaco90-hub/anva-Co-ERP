import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { saveQuotation } from '../src/lib/saveQuotation.js'
import { buildQuotationPayloadFromBoq } from '../src/lib/boqToQuotation.js'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const fake = (...results) => {
  const calls = []
  return { calls, rpc: async (fn, args) => (calls.push([fn, structuredClone(args)]), results[calls.length - 1] || { data: { id: 'q1', quotation_no: 'QT-1' } }) }
}
const taken = { error: { code: '23505', message: 'duplicate key value violates unique constraint "quotations_quotation_no_key"' } }

test('header and items go to the database in one call, with the version and status the page loaded', async () => {
  const db = fake()
  const res = await saveQuotation(db, { id: 'q1', header: { quotation_no: 'QT-1' }, items: [{ item_name: 'a' }], expectedUpdatedAt: 't1', expectedStatus: 'sent' })
  assert.equal(res.quotation_no, 'QT-1')
  assert.deepEqual(db.calls, [['save_quotation_with_items', { p_id: 'q1', p_header: { quotation_no: 'QT-1', status: 'sent' }, p_items: [{ item_name: 'a' }], p_expected_updated_at: 't1' }]])
})

test('items left out stay as they are in the database (null, never an empty list)', async () => {
  const db = fake()
  await saveQuotation(db, { id: 'q1', header: { quotation_no: 'QT-1' } })
  assert.equal(db.calls[0][1].p_items, null)
})

test('a new quotation whose number is taken is saved again under a new number', async () => {
  const db = fake(taken)
  await saveQuotation(db, { header: { quotation_no: 'QT-S-202612-1111', type: 'product' }, items: [] })
  assert.equal(db.calls.length, 2)
  assert.notEqual(db.calls[1][1].p_header.quotation_no, 'QT-S-202612-1111')
  assert.match(db.calls[1][1].p_header.quotation_no, /^QT-S-/)
})

test('an edit never changes its number and is not retried', async () => {
  const db = fake(taken)
  await assert.rejects(saveQuotation(db, { id: 'q1', header: { quotation_no: 'QT-S-1', type: 'product' } }))
  assert.equal(db.calls.length, 1)
})

test('someone else saved first: the message reaches the page and nothing is retried', async () => {
  const db = fake({ error: { message: 'ใบเสนอราคานี้ถูกแก้ไขจากที่อื่นแล้ว' } })
  await assert.rejects(saveQuotation(db, { id: 'q1', header: { quotation_no: 'QT-1' }, items: [] }), /ถูกแก้ไข/)
  assert.equal(db.calls.length, 1)
})

test('migrations 213 and 217: one transaction, permission, stale check, not for anon', () => {
  for (const f of ['213_save_quotation', '217_merge_quotation_and_depreciation_rules']) {
    const sql = read(`supabase/migrations/${f}.sql`).replace(/^\s*--.*$/gm, '')
    assert.match(sql, /security invoker/)
    assert.match(sql, /can_write\('quotations'\)/)
    assert.match(sql, /for update/)
    assert.match(sql, /p_expected_updated_at/)
    assert.match(sql, /revoke execute on function public\.save_quotation_with_items\(uuid, jsonb, jsonb, timestamptz\) from public, anon/)
  }
})

// the function skips a key that is not a column, so a misspelled key would be lost without an error
test('every header and item key the pages send is a column', () => {
  const schema = read('dev_schema.sql') + read('supabase/migrations/156_quotation_item_category.sql')
  const isColumn = (k) => new RegExp(`"${k}" |\\b${k} (text|integer|int|boolean|numeric|uuid)`).test(schema)
  const form = read('src/pages/quotations/QuotationForm.jsx')
  const payload = form.slice(form.indexOf('const payload = {'), form.indexOf('if (isUUID(profile?.id)) {'))
  const header = [...payload.matchAll(/^ {6}(\w+):/gm)].map((m) => m[1])
  assert.ok(header.length > 35)
  assert.ok(!header.includes('status'), 'the form does not write a status')
  const { payload: boqHeader, itemRows } = buildQuotationPayloadFromBoq({
    boq: { id: 'b1', boq_no: 'BOQ-1', project_id: 'p1', customer_name: 'ก', grand_total: 100, total_cost: 80 },
    boqItems: [{ id: 'i1', category: 'งานปูน', description: 'ปูน', quantity: 2, unit: 'ถุง', material_unit_price: 50, labor_unit_price: 0, sort_order: 1 }],
    quotationNo: 'QT-P-1',
    customerId: 'c1',
  })
  assert.ok(itemRows.length > 0)
  assert.deepEqual([...header, ...Object.keys(boqHeader), ...itemRows.flatMap(Object.keys)].filter((k) => !isColumn(k)), [])
})

test('converting a BOQ goes through the call that refuses a second quotation', async () => {
  const db = fake()
  await saveQuotation(db, { boqId: 'b1', header: { quotation_no: 'QT-1' }, items: [{ item_name: 'a' }] })
  assert.deepEqual(db.calls, [['convert_boq_to_quotation', { p_boq_id: 'b1', p_header: { quotation_no: 'QT-1' }, p_items: [{ item_name: 'a' }] }]])
})
