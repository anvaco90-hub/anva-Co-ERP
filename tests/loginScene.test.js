import test from 'node:test'
import assert from 'node:assert/strict'
import { getDayPart, getHour, getLoginSeason, getSkyProgress, hourFromDrag } from '../src/lib/loginScene.js'

test('login season follows the Thai calendar, and festivals win over the season', () => {
  const season = (m, d) => getLoginSeason(new Date(2026, m - 1, d))
  assert.deepEqual(
    [[11, 30], [12, 1], [12, 25], [1, 5], [1, 6], [2, 28], [3, 1], [4, 9], [4, 10], [4, 16], [4, 17], [5, 31], [6, 1], [10, 31], [11, 1]].map(([m, d]) => season(m, d)),
    ['cool', 'xmas', 'xmas', 'xmas', 'cool', 'cool', 'summer', 'summer', 'songkran', 'songkran', 'summer', 'summer', 'rainy', 'rainy', 'cool']
  )
})

test('day part changes at 05:00, 10:00, 16:00 and 19:00; the sun and the moon each cross the sky once', () => {
  assert.equal(getHour(new Date(2026, 0, 10, 16, 30)), 16.5)
  assert.deepEqual([4.9, 5, 10, 16, 19, 0].map(getDayPart), ['night', 'morning', 'day', 'evening', 'night', 'night'])
  assert.deepEqual([5, 12, 19, 0].map(getSkyProgress), [0, 0.5, 0, 0.5])
})

test('a dragged sun or moon stays on its arc while held, and swaps when let go at the right end', () => {
  assert.equal(hourFromDrag(0.5, false), 12)
  assert.equal(hourFromDrag(0.5, true), 0)
  assert.deepEqual([-1, 2].map((p) => getDayPart(hourFromDrag(p, false))), ['morning', 'evening'])
  assert.deepEqual([-1, 2].map((p) => getDayPart(hourFromDrag(p, true))), ['night', 'night'])
  assert.equal(getDayPart(hourFromDrag(1, false, true)), 'night')
  assert.equal(getDayPart(hourFromDrag(1, true, true)), 'morning')
})
