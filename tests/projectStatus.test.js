import test from 'node:test'
import assert from 'node:assert/strict'
import { setProjectStatus } from '../src/lib/projects.js'

const fake = (result) => {
  const calls = []
  const q = { then: (ok) => ok(result) }
  for (const m of ['from', 'update', 'eq', 'select', 'single']) q[m] = (...a) => (calls.push([m, ...a]), q)
  return { calls, from: q.from }
}

test('saves the status and returns the new updated_at', async () => {
  const client = fake({ data: { updated_at: 'T' }, error: null })
  assert.equal(await setProjectStatus(client, 'p1', 'on_hold'), 'T')
  const sent = client.calls.find((c) => c[0] === 'update')[1]
  assert.equal(sent.status, 'on_hold')
  assert.ok(sent.updated_at)
})

test('a refused update (no row) throws', async () => {
  await assert.rejects(setProjectStatus(fake({ data: null, error: { message: 'no rows' } }), 'p1', 'completed'), { message: 'no rows' })
})

test('an unknown status never reaches the database', async () => {
  const client = fake({ data: {}, error: null })
  await assert.rejects(setProjectStatus(client, 'p1', 'cancelled'))
  assert.equal(client.calls.length, 0)
})
