import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchAll } from '../src/lib/supabase.js'

const fakeTable = (n, failAt = -1) => () => {
  const rows = Array.from({ length: n }, (_, i) => ({ id: i }))
  return {
    order() { return this },
    range: async (from, to) =>
      from === failAt ? { data: null, error: new Error('boom') } : { data: rows.slice(from, to + 1), error: null },
  }
}

test('fetchAll reads past the 1000-row cap', async () => {
  const { data, error } = await fetchAll(fakeTable(2500))
  assert.equal(error, null)
  assert.equal(data.length, 2500)
})

test('fetchAll handles an exact page boundary', async () => {
  const { data } = await fetchAll(fakeTable(2000))
  assert.equal(data.length, 2000)
})

test('fetchAll returns the error from a failing page', async () => {
  const { data, error } = await fetchAll(fakeTable(2500, 1000))
  assert.equal(data, null)
  assert.equal(error.message, 'boom')
})

test('fetchAll orders by the given column, or skips order when null', async () => {
  const seen = []
  const make = () => ({
    order(col) { seen.push(col); return this },
    range: async () => ({ data: [], error: null }),
  })
  await fetchAll(make, 1000, 'code')
  await fetchAll(make, 1000, null)
  assert.deepEqual(seen, ['code'])
})
