import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// a cancelled invoice keeps its remaining_amount in the DB, but the customer owes nothing
test('AR aging: a cancelled invoice has no outstanding amount', () => {
  const src = readFileSync(new URL('../src/pages/accounting/ArAgingPage.jsx', import.meta.url), 'utf8')
  assert.match(src, /const outstanding = isCancelledStatus\(inv\.status\) \? 0 : Number\(inv\.remaining_amount/)
})

test('AP aging: a cancelled payable is left out, as in the AP by PO report', () => {
  const src = readFileSync(new URL('../src/pages/accounting/ApAgingPage.jsx', import.meta.url), 'utf8')
  assert.match(src, /if \(isCancelledStatus\(ap\.status\)\) return false/)
})
