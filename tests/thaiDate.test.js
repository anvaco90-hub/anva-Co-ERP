import test from 'node:test'
import assert from 'node:assert/strict'
import { formatThaiDate, formatThaiDateLong } from '../src/lib/accounting.js'

test('screen and print dates use the Buddhist year', () => {
  assert.equal(formatThaiDate('2026-12-01'), '01 ธ.ค. 2569')
  assert.equal(formatThaiDateLong('2026-12-01'), '1 ธันวาคม 2569')
  assert.equal(formatThaiDate(null), '-')
  assert.equal(formatThaiDateLong(''), '-')
})
