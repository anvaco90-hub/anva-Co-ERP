import test from 'node:test'
import assert from 'node:assert/strict'
import { deleteProject, projectActionErrorText } from '../src/lib/projectDelete.js'

// fake supabase client: records calls, every chain resolves to `result`
const fake = (result) => {
  const calls = []
  const q = { then: (ok) => ok(result) }
  for (const m of ['from', 'update', 'delete', 'eq', 'select', 'single']) q[m] = (...a) => (calls.push([m, ...a]), q)
  return { calls, from: q.from }
}
const link = { doc_type: 'QT', doc_no: 'QT-1', status: 'draft' }

test('no links + confirmed: deletes the project row', async () => {
  const client = fake({ data: [{ id: 'p1' }], error: null })
  const r = await deleteProject({ id: 'p1', status: 'planning' }, { client, fetchLinks: async () => [], confirm: async () => true })
  assert.deepEqual(r, { deleted: true, cancelledAt: null })
  assert.ok(client.calls.some((c) => c[0] === 'delete'))
})

test('RLS refusal (0 rows deleted) is an error, not a success', async () => {
  const client = fake({ data: [], error: null })
  await assert.rejects(
    deleteProject({ id: 'p1' }, { client, fetchLinks: async () => [], confirm: async () => true }),
    /ลบไม่ได้/,
  )
})

test('links: offers "ยกเลิกโครงการ"; choosing it sets status cancelled, never deletes', async () => {
  const client = fake({ data: { updated_at: 'T' }, error: null })
  let shown
  const r = await deleteProject({ id: 'p1', status: 'in_progress' }, {
    client,
    fetchLinks: async () => [link],
    showBlocked: async (a) => { shown = a; return true },
  })
  assert.equal(shown.actionLabel, 'ยกเลิกโครงการ')
  assert.deepEqual(r, { deleted: false, cancelledAt: 'T' })
  assert.equal(client.calls.find((c) => c[0] === 'update')[1].status, 'cancelled')
  assert.ok(!client.calls.some((c) => c[0] === 'delete'))
})

test('links on an already cancelled project: alert only, nothing written', async () => {
  const client = fake({ data: {}, error: null })
  let shown
  const r = await deleteProject({ id: 'p1', status: 'cancelled' }, {
    client,
    fetchLinks: async () => [link],
    showBlocked: async (a) => { shown = a; return false },
  })
  assert.equal(shown.actionLabel, undefined)
  assert.deepEqual(r, { deleted: false, cancelledAt: null })
  assert.equal(client.calls.length, 0)
})

test('a failed cancel is reported as a cancel failure, not a delete failure', async () => {
  const client = fake({ data: null, error: { message: 'new row violates check constraint' } })
  const err = await deleteProject({ id: 'p1', status: 'planning' }, {
    client,
    fetchLinks: async () => [link],
    showBlocked: async () => true,
  }).catch((e) => e)
  assert.equal(err.failedAction, 'cancel')
  assert.equal(projectActionErrorText(err), 'ยกเลิกโครงการไม่สำเร็จ: new row violates check constraint')
})

test('a failed delete keeps the delete wording', () => {
  assert.equal(projectActionErrorText(new Error('ลบไม่ได้: x')), 'ลบโครงการไม่สำเร็จ: ลบไม่ได้: x')
})
