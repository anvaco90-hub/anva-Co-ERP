import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { projectPayload, setProjectStatus, STATUS_LABELS, STATUS_TONE, STATUS_OPTIONS } from '../src/lib/projects.js'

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
  await assert.rejects(setProjectStatus(client, 'p1', 'bogus'))
  assert.equal(client.calls.length, 0)
})

test('cancelled project status has a Thai label and a color', () => {
  assert.equal(STATUS_LABELS.cancelled, 'ยกเลิก')
  assert.equal(STATUS_TONE.cancelled, 'danger')
})

test('cancelled is saved (migration 161 allows it in projects_status_check)', async () => {
  const client = fake({ data: { updated_at: 'T' }, error: null })
  assert.equal(await setProjectStatus(client, 'p1', 'cancelled'), 'T')
  assert.equal(client.calls.find((c) => c[0] === 'update')[1].status, 'cancelled')
})

test('status control offers every status, cancelled included', () => {
  assert.deepEqual(STATUS_OPTIONS.map((o) => o.value), Object.keys(STATUS_LABELS))
  assert.deepEqual(STATUS_OPTIONS.find((o) => o.value === 'cancelled'), { value: 'cancelled', label: 'ยกเลิก' })
})

test('every status has a color and a control icon (a status without an icon renders read-only)', () => {
  const src = readFileSync(new URL('../src/pages/projects/ProjectStatusControl.jsx', import.meta.url), 'utf8')
  const icons = /const ICONS = \{([^}]*)\}/.exec(src)?.[1] ?? ''
  for (const key of Object.keys(STATUS_LABELS)) {
    assert.ok(STATUS_TONE[key], `color for ${key}`)
    assert.match(icons, new RegExp(`\\b${key}:`), `icon for ${key}`)
  }
  assert.match(src, /STATUS_OPTIONS/, 'control builds its options from STATUS_OPTIONS')
})

test('no two project statuses share a dot color (the dot is the only color cue)', () => {
  const tones = Object.keys(STATUS_LABELS).map((key) => STATUS_TONE[key])
  assert.equal(new Set(tones).size, tones.length)
})

test('an edited project sends only the changed columns', () => {
  const loaded = { id: 'p1', project_code: 'P1', project_name: 'a', client_name: null, site_address: '', budget_total: 100, start_date: '', end_date: '', status: 'planning', contract_quotation_id: 'q1' }
  assert.deepEqual(projectPayload({ ...loaded, project_name: ' b ', budget_total: '100' }, loaded), { project_name: 'b' })
  const created = projectPayload(loaded)
  assert.equal(created.start_date, null)
  assert.equal('contract_quotation_id' in created || 'id' in created, false)
})
