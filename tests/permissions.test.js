import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MODULES, DENIED_MESSAGE, can, canView, requireWrite, requireExpenseWithoutPo, errorMessage,
} from '../src/lib/permissions.js'

// Copied from docs/superpowers/specs/2026-12-07-role-permissions-design.md
const ROLES = ['admin', 'management', 'accounting', 'purchasing', 'store']
const MATRIX = {
  //             admin mgmt  acc   pur   store
  projects:     [true, true, false, true, false],
  quotations:   [true, true, true, true, true],
  sales_docs:   [true, true, true, false, false],
  purchasing:   [true, true, true, true, true],
  stock_issue:  [true, false, false, true, true],
  stock_master: [true, false, false, false, true],
  expenses:     [true, true, true, true, false],
  accounting:   [true, true, true, false, false],
  hr:           [true, true, false, false, false],
}

test('write matrix matches the spec for every role and module', () => {
  assert.deepEqual([...MODULES].sort(), Object.keys(MATRIX).sort())
  for (const [module, expected] of Object.entries(MATRIX)) {
    assert.deepEqual(ROLES.map((r) => can(r, module)), expected, module)
  }
})

test('an expense without a PO: purchasing and store are refused, accounting may', () => {
  assert.deepEqual(ROLES.map((r) => requireExpenseWithoutPo(r)), [true, true, true, false, false])
})

test('unknown role or module is denied', () => {
  assert.equal(can(undefined, 'purchasing'), false)
  assert.equal(can('admin', 'nope'), false)
  assert.equal(can('store', 'nope'), false)
  assert.equal(canView(undefined, 'projects'), false)
  assert.equal(canView('intern', 'projects'), false)
  // the old 'hr' role is retired: managers use 'management'
  assert.equal(can('hr', 'hr'), false)
  assert.equal(canView('hr', 'projects'), false)
})

test('HR, payroll included, is hidden from other departments', () => {
  assert.equal(canView('store', 'hr'), false)
  assert.equal(canView('accounting', 'hr'), false)
  assert.equal(canView('store', 'accounting'), true)
})

test('requireWrite and errorMessage', () => {
  assert.equal(requireWrite('store', 'stock_master'), true)
  assert.equal(requireWrite('accounting', 'stock_master'), false)
  assert.equal(errorMessage({ code: '42501', message: 'x' }), DENIED_MESSAGE)
  assert.equal(errorMessage({ message: 'boom' }), 'boom')
  assert.equal(errorMessage('plain'), 'plain')
})
