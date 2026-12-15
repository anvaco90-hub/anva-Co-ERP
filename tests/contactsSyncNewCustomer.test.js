import test from 'node:test'
import assert from 'node:assert/strict'
import { ensureCustomerByName } from '../src/lib/contactsSync.js'

// In-memory fake of the supabase query builder calls contactsSync makes.
function fakeDb(tables = {}) {
  const db = { contacts: [], customers: [], vendors: [], ...tables }
  let seq = 1
  const from = (table) => {
    const q = { op: 'select', filters: [], payload: null }
    const run = () => {
      const rows = db[table]
      if (q.op === 'insert') {
        const added = q.payload.map((r) => ({ id: `${table}-${seq++}`, ...r }))
        rows.push(...added)
        return added
      }
      const hit = rows.filter((r) => q.filters.every(([c, v]) => r[c] === v))
      if (q.op === 'update') hit.forEach((r) => Object.assign(r, q.payload))
      return hit
    }
    const b = {
      select: () => b,
      order: () => b,
      eq: (c, v) => { q.filters.push([c, v]); return b },
      insert: (rows) => { q.op = 'insert'; q.payload = rows; return b },
      update: (p) => { q.op = 'update'; q.payload = p; return b },
      single: async () => ({ data: run()[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (ok, bad) => Promise.resolve({ data: run(), error: null }).then(ok, bad),
    }
    return b
  }
  return { db, client: { from } }
}

test('a customer typed on a quotation lands in contacts with the typed details', async () => {
  const { db, client } = fakeDb()
  const out = await ensureCustomerByName(
    'บริษัท ทดสอบ',
    { address: '1 ถนนสุขุมวิท', tax_id: '0105551234567', postal_code: '10110', branch: 'สาขาที่ 00002' },
    client
  )
  const contact = db.contacts.find((c) => c.business_name === 'บริษัท ทดสอบ')
  assert.ok(contact, 'contacts row exists')
  assert.equal(contact.is_customer, true)
  assert.equal(contact.contact_type, 'customer')
  assert.equal(contact.registered_address, '1 ถนนสุขุมวิท')
  assert.equal(contact.tax_id, '0105551234567')
  assert.equal(contact.postal_code, '10110')
  assert.equal(contact.branch_type, 'branch')
  assert.equal(contact.branch_code, '00002')
  assert.equal(db.customers.length, 1)
  assert.equal(db.customers[0].tax_id, '0105551234567')
  assert.equal(out.id, db.customers[0].id)
  assert.equal(out.contactId, contact.id)
})

test('name only still works and defaults to head office', async () => {
  const { db, client } = fakeDb()
  const out = await ensureCustomerByName('บริษัท ทดสอบ', undefined, client)
  assert.equal(db.contacts.length, 1)
  assert.equal(db.contacts[0].branch_type, 'head_office')
  assert.equal(db.contacts[0].branch_code, '00000')
  assert.ok(out.id && out.contactId)
})

test('an existing contact is reused, not duplicated', async () => {
  const { db, client } = fakeDb({
    contacts: [{ id: 'c-1', business_name: 'บริษัท ทดสอบ', company_name: 'บริษัท ทดสอบ', is_customer: true, contact_type: 'customer' }],
  })
  const out = await ensureCustomerByName('บริษัท ทดสอบ', {}, client)
  assert.equal(db.contacts.length, 1)
  assert.equal(out.contactId, 'c-1')
})
