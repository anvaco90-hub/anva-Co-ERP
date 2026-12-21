import test from 'node:test'
import assert from 'node:assert/strict'
import { openingLotPayload } from '../src/lib/openingLot.js'

test('openingLotPayload: starting qty becomes a migration lot with every NOT NULL column set', () => {
  const p = openingLotPayload('i1', 5, 12.5, '2026-12-18')
  assert.deepEqual(p, {
    item_id: 'i1', source_project_id: null, lot_type: 'migration',
    qty_received: 5, qty_remaining: 5, unit_cost: 12.5, received_date: '2026-12-18',
  })
})

test('openingLotPayload: no lot when qty is 0 or missing', () => {
  assert.equal(openingLotPayload('i1', 0, 10, '2026-12-18'), null)
  assert.equal(openingLotPayload('i1', undefined, 10, '2026-12-18'), null)
})
