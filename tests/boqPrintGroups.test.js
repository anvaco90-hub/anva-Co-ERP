import test from 'node:test'
import assert from 'node:assert/strict'
import { buildBoqPrintGroups } from '../src/lib/boqLabor.js'

const item = (category, quantity, mat, lab = 0) => ({ category, quantity, material_unit_cost: mat, labor_unit_cost: lab })

test('print shows at most 2 items per category and drops labor', () => {
  const groups = buildBoqPrintGroups([
    item('PV', 1, 100), item('PV', 2, 100), item('PV', 3, 100), item('PV', 1, 50),
    item('OPT', 5, 10), item('OPT', 1, 10),
    item('6. งานค่าแรงติดตั้ง', 31200, 0, 3),
  ])
  assert.deepEqual(groups.map((g) => [g.category, g.shown.length]), [['PV', 2], ['OPT', 2]])
})

test('print options bring back labor rows and every item', () => {
  const items = [item('PV', 1, 100), item('PV', 1, 100), item('PV', 1, 100), item('ค่าแรง', 10, 0, 3)]
  const groups = buildBoqPrintGroups(items, { withLabor: true, allItems: true })
  assert.deepEqual(groups.map((g) => g.shown.length), [3, 1])
  assert.equal(groups[1].shown[0].print_unit, 3)
  assert.equal(groups[1].shown[0].print_total, 30)
})

import { boqLaborSummary } from '../src/lib/boqLabor.js'

test('boqLaborSummary adds up only labor-only rows (the part the customer copy collapses to one line)', () => {
  const s = boqLaborSummary([
    item('PV', 1, 100),
    item('6. งานค่าแรงติดตั้ง', 31200, 0, 3),
    item('ค่าแรง', 10, 0, 2.5),
  ])
  assert.deepEqual(s, { count: 2, total: 93625 })
  assert.deepEqual(boqLaborSummary([item('PV', 1, 100)]), { count: 0, total: 0 })
})
