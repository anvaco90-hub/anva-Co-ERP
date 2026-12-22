import test from 'node:test'
import assert from 'node:assert/strict'
import { isDateLocked } from '../src/lib/periodLock.js'

const march = { start_date: '2026-03-01', end_date: '2026-03-31', cleared_at: null }

test('last day of the range is locked (inclusive)', () => {
  assert.equal(isDateLocked('2026-03-31', [march]), true)
})
test('first day of the range is locked (inclusive)', () => {
  assert.equal(isDateLocked('2026-03-01', [march]), true)
})
test('day after the end is open', () => {
  assert.equal(isDateLocked('2026-04-01', [march]), false)
})
test('day before the start is open', () => {
  assert.equal(isDateLocked('2026-02-28', [march]), false)
})
test('a cleared lock is ignored', () => {
  assert.equal(isDateLocked('2026-03-15', [{ ...march, cleared_at: '2026-04-02T10:00:00Z' }]), false)
})
test('empty, null or undefined lock list is open', () => {
  assert.equal(isDateLocked('2026-03-15', []), false)
  assert.equal(isDateLocked('2026-03-15', null), false)
  assert.equal(isDateLocked('2026-03-15', undefined), false)
})
test('missing date is never locked', () => {
  assert.equal(isDateLocked(null, [march]), false)
  assert.equal(isDateLocked('', [march]), false)
})
test('timestamp string is compared by its date part', () => {
  assert.equal(isDateLocked('2026-03-31T23:00:00', [march]), true)
})
test('one active lock among cleared ones still locks', () => {
  assert.equal(isDateLocked('2026-03-10', [{ ...march, cleared_at: '2026-04-01' }, march]), true)
})
