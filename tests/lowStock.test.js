import test from 'node:test'
import assert from 'node:assert/strict'
import { needsReorder } from '../src/lib/lowStock.js'

test('an active item at or below its reorder point needs a reorder', () => {
  assert.equal(needsReorder({ is_active: true, qty_on_hand: 5, reorder_point: 5 }), true)
  assert.equal(needsReorder({ qty_on_hand: 0, reorder_point: 5 }), true)
  assert.equal(needsReorder({ is_active: true, qty_on_hand: 6, reorder_point: 5 }), false)
  assert.equal(needsReorder({ is_active: true, qty_on_hand: 0, reorder_point: 0 }), false)
})

test('a deactivated item never asks for a reorder', () => {
  assert.equal(needsReorder({ is_active: false, qty_on_hand: 3, reorder_point: 5 }), false)
})
