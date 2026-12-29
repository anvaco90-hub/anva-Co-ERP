import { test } from 'node:test'
import assert from 'node:assert/strict'
import { progressSegments } from '../src/lib/progressSegments.js'

const strip = (done, total) => { const { count, filled } = progressSegments(done, total); return `${filled}/${count}` }

test('up to four units: one segment each', () => {
  assert.deepEqual([strip(0, 3), strip(1, 2), strip(2, 3), strip(4, 4), strip(1, 1)], ['0/3', '1/2', '2/3', '4/4', '1/1'])
})

test('more units are scaled, and a part never looks like nothing or everything', () => {
  assert.deepEqual([strip(1, 500), strip(250, 500), strip(499, 500), strip(500, 500), strip(0, 500)], ['1/4', '2/4', '3/4', '4/4', '0/4'])
})

test('over-received is full; no total or bad input shows no strip', () => {
  assert.deepEqual([strip(6, 5), strip(0, 0), strip(null, undefined)], ['4/4', '0/0', '0/0'])
})
