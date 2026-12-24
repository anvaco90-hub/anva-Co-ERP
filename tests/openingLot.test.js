import test from 'node:test'
import assert from 'node:assert/strict'
import { createItemWithOpening } from '../src/lib/openingLot.js'

const item = {
  item_code: 'MAT-0001', item_name: 'สายไฟ', unit: 'ม้วน', category_id: 'c1',
  qty: 5, unit_cost: 12.5, reorder_point: 2, image_url: null, date: '2026-12-18',
}
const clientOf = (...results) => {
  const calls = []
  return { calls, rpc: async (name, args) => (calls.push([name, args]), results.shift()) }
}
const codeTaken = { code: '23505', message: 'duplicate key value violates unique constraint "inventory_items_item_code_key"' }

test('starting stock is saved by one RPC, not by separate table writes', async () => {
  const c = clientOf({ data: { item_id: 'i1', entry_no: 'JV2026120001' }, error: null })
  const r = await createItemWithOpening(item, 'MAT', c)
  assert.deepEqual(r, { itemId: 'i1', itemCode: 'MAT-0001', entryNo: 'JV2026120001' })
  assert.deepEqual(c.calls, [['create_item_with_opening', {
    p_item_code: 'MAT-0001', p_item_name: 'สายไฟ', p_unit: 'ม้วน', p_category_id: 'c1',
    p_qty: 5, p_unit_cost: 12.5, p_reorder_point: 2, p_image_url: null, p_date: '2026-12-18',
  }]])
})

test('a taken item code is retried with the next code', async () => {
  const c = clientOf({ data: null, error: codeTaken }, { data: { item_id: 'i2', entry_no: null }, error: null })
  const r = await createItemWithOpening(item, 'MAT', c)
  assert.equal(c.calls.length, 2)
  assert.notEqual(c.calls[1][1].p_item_code, 'MAT-0001')
  assert.equal(r.itemCode, c.calls[1][1].p_item_code)
})

test('gives up after 5 taken codes and reports the database error', async () => {
  const c = clientOf(...Array(6).fill({ data: null, error: codeTaken }))
  await assert.rejects(createItemWithOpening(item, 'MAT', c), (e) => e.code === '23505')
  assert.equal(c.calls.length, 5)
})

test('any other error is thrown at once with its code kept', async () => {
  const nameTaken = { code: '23505', message: 'duplicate key value violates unique constraint "inventory_items_name_unique"' }
  const c = clientOf({ data: null, error: nameTaken })
  await assert.rejects(createItemWithOpening(item, 'MAT', c), (e) => e.code === '23505' && /name_unique/.test(e.message))
  assert.equal(c.calls.length, 1)
})
