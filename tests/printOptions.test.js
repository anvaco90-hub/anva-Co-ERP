import test from 'node:test'
import assert from 'node:assert/strict'
import { BOQ_PRINT, DELIVERY_PRINT, PO_PRINT, PR_PRINT, SALES_PRINT, activePrintMode } from '../src/lib/printOptions.js'

const pick = (config, label) => {
  const mode = config.groups[0].modes.find((m) => m.label === label)
  return { ...config.defaults, ...mode.set }
}

test('every mode switch starts on a preset, and every chip has a default', () => {
  for (const c of [BOQ_PRINT, DELIVERY_PRINT, PO_PRINT, PR_PRINT, SALES_PRINT]) {
    for (const g of c.groups) assert.notEqual(activePrintMode(g.modes, c.defaults), -1, g.label)
    for (const [key] of [...c.columns, ...c.parts]) assert.equal(typeof c.defaults[key], 'boolean', key)
  }
})

test('documents sent outside hide cost and internal data', () => {
  const boq = pick(BOQ_PRINT, 'ส่งลูกค้า')
  assert.deepEqual([boq.unitPrice, boq.lineTotal, boq.costs], [false, false, false])
  const pr = pick(PR_PRINT, 'ส่งขอราคา')
  assert.deepEqual([pr.unitPrice, pr.lineTotal, pr.totals, pr.internalInfo], [false, false, false, false])
})

test('short sales document keeps quantity and amount, which a tax invoice must show', () => {
  const s = pick(SALES_PRINT, 'แบบย่อ')
  assert.ok(s.quantity && s.lineTotal)
})

test('changing one chip by hand leaves no preset highlighted', () => {
  assert.equal(activePrintMode(BOQ_PRINT.groups[0].modes, { ...pick(BOQ_PRINT, 'ส่งลูกค้า'), costs: true }), -1)
})

test('BOQ: internal copy lists labor rows in full, customer copy folds them into one line', () => {
  assert.equal(pick(BOQ_PRINT, 'ใช้ภายใน').labor, true)
  assert.equal(pick(BOQ_PRINT, 'ส่งลูกค้า').labor, false)
})
