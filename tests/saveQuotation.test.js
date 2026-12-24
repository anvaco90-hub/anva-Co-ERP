import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { saveQuotation } from '../src/lib/saveQuotation.js'

const fake = (...results) => {
  const calls = []
  return { calls, rpc: async (fn, args) => (calls.push([fn, structuredClone(args)]), results[calls.length - 1] || { data: { id: 'q1', quotation_no: 'QT-1' } }) }
}

test('header and items go to the database in one call', async () => {
  const db = fake()
  const res = await saveQuotation(db, { id: 'q1', header: { quotation_no: 'QT-1' }, items: [{ item_name: 'a' }], expectedUpdatedAt: 't1' })
  assert.equal(res.quotation_no, 'QT-1')
  assert.deepEqual(db.calls, [['save_quotation_with_items', { p_id: 'q1', p_header: { quotation_no: 'QT-1' }, p_items: [{ item_name: 'a' }], p_expected_updated_at: 't1' }]])
})

test('items left out stay as they are in the database (null, never an empty list)', async () => {
  const db = fake()
  await saveQuotation(db, { id: 'q1', header: { quotation_no: 'QT-1' } })
  assert.equal(db.calls[0][1].p_items, null)
})

test('a new quotation whose number is taken is saved again under a new number', async () => {
  const db = fake({ error: { message: 'duplicate key value violates unique constraint "quotations_quotation_no_key"' } })
  await saveQuotation(db, { header: { quotation_no: 'QT-S-202612-1111', type: 'product' }, items: [] })
  assert.equal(db.calls.length, 2)
  assert.notEqual(db.calls[1][1].p_header.quotation_no, 'QT-S-202612-1111')
  assert.match(db.calls[1][1].p_header.quotation_no, /^QT-S-/)
})

test('someone else saved first: the message reaches the page and nothing is retried', async () => {
  const db = fake({ error: { message: 'ใบเสนอราคานี้ถูกแก้ไขจากที่อื่นแล้ว' } })
  await assert.rejects(saveQuotation(db, { id: 'q1', header: { quotation_no: 'QT-1' }, items: [] }), /ถูกแก้ไข/)
  assert.equal(db.calls.length, 1)
})

test('migration 204: one transaction, permission, stale check, not for anon', () => {
  const sql = readFileSync(new URL('../supabase/migrations/204_save_quotation.sql', import.meta.url), 'utf8').replace(/^\s*--.*$/gm, '')
  assert.match(sql, /security invoker/)
  assert.match(sql, /can_write\('quotations'\)/)
  assert.match(sql, /for update/)
  assert.match(sql, /p_expected_updated_at/)
  assert.match(sql, /revoke execute on function public\.save_quotation_with_items\(uuid, jsonb, jsonb, timestamptz\) from public, anon/)
})
