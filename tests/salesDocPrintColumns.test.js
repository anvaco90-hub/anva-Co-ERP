import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_PRINT_COLUMNS, visibleItemColumns, printColSpan } from '../src/lib/salesDocPrintColumns.js'

test('default shows all five in table order', () => {
  assert.deepEqual(visibleItemColumns(DEFAULT_PRINT_COLUMNS), ['quantity', 'unit', 'unitPrice', 'discount', 'lineTotal'])
})
test('switching off unitPrice and discount hides them', () => {
  assert.deepEqual(visibleItemColumns({ ...DEFAULT_PRINT_COLUMNS, unitPrice: false, discount: false }), ['quantity', 'unit', 'lineTotal'])
})
test('all off leaves only # and item (colspan 2)', () => {
  const off = { quantity: false, unit: false, unitPrice: false, discount: false, lineTotal: false }
  assert.deepEqual(visibleItemColumns(off), [])
  assert.equal(printColSpan(off), 2)
})
test('colspan matches visible count', () => {
  assert.equal(printColSpan(DEFAULT_PRINT_COLUMNS), 7)
  assert.equal(printColSpan({ ...DEFAULT_PRINT_COLUMNS, unit: false }), 6)
})
