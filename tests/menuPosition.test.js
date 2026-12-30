import test from 'node:test'
import assert from 'node:assert/strict'
import { placeMenu } from '../src/lib/menuPosition.js'

const view = { width: 1000, height: 600 }
const menu = { width: 200, height: 180 }

test('a menu opens below its button when there is room', () => {
  assert.deepEqual(placeMenu({ top: 100, bottom: 130, left: 900, right: 930 }, menu, view), { top: 136, left: 730 })
})
test('on the last row it opens above, fully visible', () => {
  assert.deepEqual(placeMenu({ top: 560, bottom: 590, left: 900, right: 930 }, menu, view), { top: 374, left: 730 })
})
test('with room on neither side it still stays inside the screen', () => {
  const p = placeMenu({ top: 90, bottom: 120, left: 0, right: 30 }, menu, { width: 300, height: 220 })
  assert.deepEqual(p, { top: 32, left: 8 })
})
