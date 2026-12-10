import test from 'node:test'
import assert from 'node:assert/strict'
import { loadInventory } from '../src/lib/documentChainData.js'

// fake client: counts reads of inventory_items; each read answers after a tick
const makeClient = (rows) => {
  const calls = { n: 0 }
  const q = { select: () => q, order: () => q, range: async () => { calls.n++; await new Promise((r) => setTimeout(r, 5)); return { data: rows, error: null } } }
  return { calls, client: { from: () => q } }
}

test('two loads started together share one stock read', async () => {
  const { calls, client } = makeClient([{ id: 'a', qty_on_hand: 5 }])
  const [x, y] = await Promise.all([loadInventory(client), loadInventory(client)])
  assert.equal(calls.n, 1)
  assert.equal(x.data[0].qty_on_hand, 5)
  assert.equal(y.data[0].qty_on_hand, 5)
})

test('a load after the first one finished reads stock again, so a receipt or issue is never judged on old stock', async () => {
  const { calls, client } = makeClient([{ id: 'a', qty_on_hand: 5 }])
  await loadInventory(client)
  await loadInventory(client)
  assert.equal(calls.n, 2)
})
