import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_PRINT_COLUMNS, visibleItemColumns } from '../src/lib/salesDocPrintColumns.js'

test('default shows all five in table order', () => {
  assert.deepEqual(visibleItemColumns(DEFAULT_PRINT_COLUMNS), ['quantity', 'unit', 'unitPrice', 'discount', 'lineTotal'])
})
test('switching off unitPrice and discount hides them', () => {
  assert.deepEqual(visibleItemColumns({ ...DEFAULT_PRINT_COLUMNS, unitPrice: false, discount: false }), ['quantity', 'unit', 'lineTotal'])
})
test('all off leaves no optional columns', () => {
  const off = { quantity: false, unit: false, unitPrice: false, discount: false, lineTotal: false }
  assert.deepEqual(visibleItemColumns(off), [])
})
