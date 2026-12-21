import test from 'node:test'
import assert from 'node:assert/strict'
import { nextItemCode } from '../src/lib/nextItemCode.js'

test('nextItemCode: uses the highest number, not the count (a deleted item must not cause a clash)', () => {
  assert.equal(nextItemCode('NC', ['NC-001', 'NC-003']), 'NC-004')
})

test('nextItemCode: empty list starts at 001; other prefixes and bad codes are ignored', () => {
  assert.equal(nextItemCode('NC', []), 'NC-001')
  assert.equal(nextItemCode('NC', ['ITM-009', 'NC-abc', 'NCX-005']), 'NC-001')
})

test('nextItemCode: accepts nc_007 style and pads to 3 digits', () => {
  assert.equal(nextItemCode('NC', ['nc_007']), 'NC-008')
  assert.equal(nextItemCode('NC', ['NC-999']), 'NC-1000')
})
