import test from 'node:test'
import assert from 'node:assert/strict'
import { toneFromClass } from '../src/lib/statusTone.js'

test('a coloured pill class keeps its meaning as a status dot', () => {
  assert.equal(toneFromClass('bg-emerald-100 text-emerald-800'), 'success')
  assert.equal(toneFromClass('bg-green-100 text-green-800'), 'success')
  assert.equal(toneFromClass('bg-rose-50 text-rose-600'), 'danger')
  assert.equal(toneFromClass('bg-red-100 text-red-800'), 'danger')
  assert.equal(toneFromClass('bg-amber-100 text-amber-900 border-amber-400'), 'warning')
  assert.equal(toneFromClass('bg-hivis/30 text-ink'), 'warning')
  assert.equal(toneFromClass('bg-sky-50 text-sky-800'), 'progress')
  assert.equal(toneFromClass('bg-blue-50 text-blue-800'), 'progress')
  assert.equal(toneFromClass('bg-steel-100 text-steel-500'), 'draft')
  assert.equal(toneFromClass(undefined), 'draft')
})
