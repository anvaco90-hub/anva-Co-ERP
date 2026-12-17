import test from 'node:test'
import assert from 'node:assert/strict'
import { buildBoqPrintGroups } from '../src/lib/boqLabor.js'

const item = (category, quantity, mat, lab = 0) => ({ category, quantity, material_unit_cost: mat, labor_unit_cost: lab })

test('print shows at most 2 items per category, drops labor, and still adds up', () => {
  const groups = buildBoqPrintGroups([
    item('PV', 1, 100), item('PV', 2, 100), item('PV', 3, 100), item('PV', 1, 50),
    item('OPT', 5, 10), item('OPT', 1, 10),
    item('6. งานค่าแรงติดตั้ง', 31200, 0, 3),
  ])
  assert.deepEqual(groups.map((g) => [g.category, g.shown.length, g.hiddenCount, g.hiddenTotal]), [['PV', 2, 2, 350], ['OPT', 2, 0, 0]])
  const printed = groups.reduce((s, g) => s + g.hiddenTotal + g.shown.reduce((t, i) => t + i.print_total, 0), 0)
  assert.equal(printed, 710)
})

test('print options bring back labor rows and every item', () => {
  const items = [item('PV', 1, 100), item('PV', 1, 100), item('PV', 1, 100), item('ค่าแรง', 10, 0, 3)]
  const groups = buildBoqPrintGroups(items, { withLabor: true, allItems: true })
  assert.deepEqual(groups.map((g) => [g.shown.length, g.hiddenCount]), [[3, 0], [1, 0]])
  assert.equal(groups[1].shown[0].print_unit, 3)
  assert.equal(groups[1].shown[0].print_total, 30)
})
