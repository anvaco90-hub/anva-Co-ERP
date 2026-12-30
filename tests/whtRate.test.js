import test from 'node:test'
import assert from 'node:assert/strict'
import { parseWhtRate, WHT_MAX_RATE } from '../src/lib/whtRate.js'

test('empty means no WHT', () => {
  for (const v of ['', null, undefined, '  ']) {
    assert.deepEqual(parseWhtRate(v), { ok: true, rate: 0, error: null })
  }
})
test('accepts 0, 3, 7.5, 15', () => {
  for (const v of ['0', 3, '7.5', '15', 15]) assert.equal(parseWhtRate(v).ok, true)
  assert.equal(WHT_MAX_RATE, 15)
})
test('rejects -1, 15.01, abc, 1.234, NaN', () => {
  for (const v of ['-1', '15.01', 'abc', '1.234', NaN, 'Infinity']) {
    const r = parseWhtRate(v)
    assert.equal(r.ok, false)
    assert.equal(r.rate, 0)
    assert.equal(r.error, 'หัก ณ ที่จ่ายต้องอยู่ระหว่าง 0 ถึง 15%')
  }
})
test('returns a number not a string', () => {
  assert.equal(parseWhtRate('3').rate, 3)
  assert.equal(parseWhtRate('7.5').rate, 7.5)
})
