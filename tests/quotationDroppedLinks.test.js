import { test } from 'node:test'
import assert from 'node:assert/strict'
import { saveQuotation } from '../src/lib/saveQuotation.js'

const fk = (col) => ({ error: { message: `insert or update violates foreign key constraint "quotations_${col}_fkey"` } })
const fake = (...results) => {
  let n = 0
  return { rpc: async () => results[n++] || { data: { id: 'q1' } } }
}

test('links dropped to get the save through are named to the caller', async () => {
  const db = fake(fk('customer_id'), fk('item_id'))
  const res = await saveQuotation(db, { header: { customer_id: 'gone' }, items: [{ item_id: 'gone-too' }] })
  assert.match(res.warning, /ลูกค้า/)
  assert.match(res.warning, /สินค้า/)
})

test('a clean save carries no warning', async () => {
  const res = await saveQuotation(fake(), { header: { customer_id: 'ok' }, items: [] })
  assert.equal(res.warning, undefined)
})

test('a missing store item unlinks every line, and the warning says so', async () => {
  const res = await saveQuotation(fake(fk('item_id')), { header: {}, items: [{ item_id: 'ok' }, { item_id: 'gone' }] })
  assert.match(res.warning, /ทุกบรรทัด/)
})

test('the creator link alone is nothing the user can re-select: no warning', async () => {
  const res = await saveQuotation(fake(fk('created_by')), { header: { created_by: 'gone' } })
  assert.equal(res.warning, undefined)
})
