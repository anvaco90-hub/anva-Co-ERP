import test from 'node:test'
import assert from 'node:assert/strict'
import { buildBoqShareMessage, findLiveBoqQuotation } from '../src/lib/boqToQuotation.js'

// Each query resolves to the next response; records the filter used.
const client = (...responses) => {
  const filters = []
  const q = {
    select: () => q,
    or: (f) => (filters.push(f), q),
    eq: (c, v) => (filters.push(`${c}=${v}`), q),
    order: () => Promise.resolve(responses.shift()),
  }
  return { from: () => q, filters }
}
const boq = { id: 'b1', boq_no: 'BOQ-1' }

test('a cancelled or rejected quotation does not lock the BOQ', async () => {
  const dead = [{ id: 1, status: 'cancelled' }, { id: 2, status: 'rejected' }]
  assert.equal(await findLiveBoqQuotation(client({ data: dead }), boq), null)
  assert.equal((await findLiveBoqQuotation(client({ data: [...dead, { id: 3, status: 'sent' }] }), boq)).id, 3)
})

test('falls back to ref_no when boq_id is missing, and throws when nothing can be checked', async () => {
  const c = client({ error: { message: 'no boq_id' } }, { data: [{ id: 4, status: 'draft' }] })
  assert.equal((await findLiveBoqQuotation(c, boq)).id, 4)
  assert.equal(c.filters[1], 'ref_no=BOQ-1')
  await assert.rejects(async () => findLiveBoqQuotation(client({ error: new Error('x') }, { error: new Error('offline') }), boq), /offline/)
})

test('share text shows the selling price and never cost or markup', () => {
  const text = buildBoqShareMessage({ ...boq, title: 'งาน', grand_total: 115000, total_cost: 100000, markup_percent: 15, markup_amount: 15000 }, 'http://x/boq/b1')
  assert.match(text, /115,000/)
  assert.doesNotMatch(text, /100,000|[^1]15,000|ต้นทุน|กำไร/)
  assert.ok(text.includes('\n• ลิงก์ตรวจสอบเอกสาร: http://x/boq/b1'))
})
