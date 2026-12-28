import test from 'node:test'
import assert from 'node:assert/strict'
import { whtPeriodFromParams, whtFormFromParams } from '../src/lib/whtUtils.js'

const now = new Date(2026, 11, 28)
const read = (q) => whtPeriodFromParams(new URLSearchParams(q), now)

test('WT page opens on the period in the link', () => {
  assert.deepEqual(read('year=2026&month=11'), { year: 2026, month: 11 })
  assert.deepEqual(read('year=2024&month=1'), { year: 2024, month: 1 })
})

test('WT page opens on the form in the link, or every form', () => {
  const form = (q) => whtFormFromParams(new URLSearchParams(q))
  assert.equal(form('form=WHT_53'), 'WHT_53')
  for (const q of ['', 'form=ALL', 'form=WHT_99']) assert.equal(form(q), 'ALL', q)
})

test('a missing or invalid period opens the current month', () => {
  for (const q of ['', 'year=2026', 'month=5', 'year=2026&month=13', 'year=2026&month=1.5', 'year=1999&month=5', 'year=x&month=y']) {
    assert.deepEqual(read(q), { year: 2026, month: 12 }, q)
  }
})
