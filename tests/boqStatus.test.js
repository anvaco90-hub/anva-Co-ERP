import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setBoqStatus, releaseBoq } from '../src/lib/boqStatus.js'

// boqs: what the update answers; quotations: what the "other quotations" read answers
const fake = ({ boqs = { data: [{ id: 'b1' }] }, quotations = { data: [] } } = {}) => {
  const updates = []
  const from = (table) => {
    const res = { boqs, quotations }[table]
    const q = {
      update: (row) => (updates.push(row.status), q),
      select: () => q, eq: () => q, limit: () => q,
      then: (ok, ko) => Promise.resolve(res).then(ok, ko),
    }
    return q
  }
  return { updates, from }
}
const boq = { id: 'b1', boq_no: 'BOQ-1', status: 'converted_to_quotation' }

test('a saved status says nothing', async () => {
  assert.equal(await setBoqStatus(fake(), 'b1', 'approved'), '')
})

test('a refused update is reported, not thrown', async () => {
  assert.match(await setBoqStatus(fake({ boqs: { error: { message: 'ไม่มีสิทธิ์' } } }), 'b1', 'approved'), /สถานะ BOQ.*ไม่มีสิทธิ์/)
})

test('an update that touched no row (RLS) is reported', async () => {
  assert.match(await setBoqStatus(fake({ boqs: { data: [] } }), 'b1', 'approved'), /สถานะ BOQ/)
})

test('deleting the last quotation gives the BOQ back', async () => {
  const db = fake()
  assert.equal(await releaseBoq(db, boq), '')
  assert.deepEqual(db.updates, ['approved'])
})

test('another quotation still uses the BOQ: status stays', async () => {
  const db = fake({ quotations: { data: [{ id: 'q2' }] } })
  assert.equal(await releaseBoq(db, boq), '')
  assert.deepEqual(db.updates, [])
})

test('unreadable quotation list: status is not touched, and the user is told', async () => {
  const db = fake({ quotations: { data: null, error: { message: 'offline' } } })
  assert.match(await releaseBoq(db, boq), /offline/)
  assert.deepEqual(db.updates, [])
})

test('a BOQ that was never converted is left alone', async () => {
  const db = fake()
  assert.equal(await releaseBoq(db, { ...boq, status: 'draft' }), '')
  assert.deepEqual(db.updates, [])
})
