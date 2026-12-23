import test from 'node:test'
import assert from 'node:assert/strict'
import { createPile, digPile, pileMass, settlePile } from '../src/lib/snowPile.js'

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`)

test('digging lowers the pile under the pointer only, and returns exactly what it removed', () => {
  const pile = createPile(60, 6)
  const before = [...pile]
  const taken = digPile(pile, 30, 3, 4)
  assert.ok(taken > 0 && pile[30] < before[30])
  assert.deepEqual([pile[20], pile[40]], [before[20], before[40]])
  near(pileMass(pile) + taken, pileMass(before))
  assert.equal(digPile(pile, 30, 50, 4), 0) // pointer high above the pile
})

test('a steep heap slides into a gentle one without losing snow', () => {
  const pile = Array(40).fill(0)
  pile[0] = 30
  for (let i = 0; i < 2000; i += 1) settlePile(pile)
  near(pileMass(pile), 30)
  assert.ok(pile.every((h, i) => i === 0 || Math.abs(h - pile[i - 1]) < 1.7))
  assert.ok(Math.min(...pile) >= 0)
})
