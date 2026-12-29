import test from 'node:test'
import assert from 'node:assert/strict'
import { ensureCustomerByName, fetchUnifiedCustomers, fetchUnifiedVendors, syncContactToLegacyTables } from '../src/lib/contactsSync.js'
import { customerFormFields, draftCustomerPatch, findRenamedCustomer, requiredContactErrors, requiredCustomerErrors, findCustomerByName, findTaxIdConflict, mergeUnifiedEntities } from '../src/lib/contactsUtils.js'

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
      range: () => b, // the tables here stay under one page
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

test('a new name carrying an existing tax ID never renames the existing customer', async () => {
  const tax_id = '0105551234567'
  const { db, client } = fakeDb({
    contacts: [{ id: 'c-1', business_name: 'บริษัท เดิม', company_name: 'บริษัท เดิม', tax_id, is_customer: true, contact_type: 'customer' }],
    customers: [{ id: 'l-1', customer_name: 'บริษัท เดิม', tax_id }],
  })
  const out = await ensureCustomerByName('บริษัท ใหม่', { tax_id }, client)
  assert.equal(db.contacts[0].business_name, 'บริษัท เดิม')
  assert.equal(db.customers[0].customer_name, 'บริษัท เดิม')
  assert.equal(db.customers.length, 1)
  assert.equal(out.id, 'l-1')
  assert.equal(out.matchedByTax, true)
})

test('customer form fields: known customer fills every field, unknown one leaves nothing behind', () => {
  const list = [{ customer_name: 'บริษัท  ก', address: 'A', tax_id: '1', postal_code: '10110', branch_no: '00002' }]
  assert.deepEqual(customerFormFields(findCustomerByName(list, ' บริษัท ก ')), { address: 'A', postalCode: '10110', taxId: '1', branch: 'สาขาที่ 00002' })
  assert.deepEqual(customerFormFields(findCustomerByName(list, 'ใหม่')), { address: '', postalCode: '', taxId: '', branch: 'สำนักงานใหญ่' })
})

test('registry: a second branch with the same tax ID gets its own legacy rows, the first keeps its name', async () => {
  const tax_id = '0105551234567'
  const a = { id: 'c-1', business_name: 'บริษัท ก', tax_id, branch_code: '00000', is_customer: true, is_vendor: true }
  const b = { id: 'c-2', business_name: 'บริษัท ก (สาขา 00002)', tax_id, branch_code: '00002', is_customer: true, is_vendor: true }
  const { db, client } = fakeDb({ customers: [{ id: 'l-1', customer_name: 'บริษัท ก', tax_id }], vendors: [{ id: 'v-1', vendor_name: 'บริษัท ก', tax_id }] })
  await syncContactToLegacyTables(b, {}, client)
  assert.deepEqual(db.customers.map((r) => r.customer_name), ['บริษัท ก', 'บริษัท ก (สาขา 00002)'])
  assert.deepEqual(db.vendors.map((r) => r.vendor_name), ['บริษัท ก', 'บริษัท ก (สาขา 00002)'])
  // pairing must not depend on row order
  const merged = mergeUnifiedEntities([b, a], db.customers, 'customer')
  assert.deepEqual(merged.map((m) => [m.contactId, m.legacyId]).sort(), [['c-1', 'l-1'], ['c-2', db.customers[1].id]])
  // renaming still updates the same legacy row
  await syncContactToLegacyTables({ ...a, business_name: 'บริษัท ข' }, { previousName: 'บริษัท ก' }, client)
  assert.equal(db.customers.length, 2)
  assert.equal(db.customers[0].customer_name, 'บริษัท ข')
})

test('findTaxIdConflict: same branch or same name clashes, another branch with its own name does not', () => {
  const list = [{ id: 'c-1', business_name: 'บริษัท ก', tax_id: '0105551234567', branch_code: '00000' }]
  const base = { tax_id: '0105551234567', business_name: 'อื่น', branch_code: '00000' }
  assert.equal(findTaxIdConflict(list, base).sameBranch, true)
  assert.equal(findTaxIdConflict(list, { ...base, business_name: 'บริษัท ก', branch_code: '00002' }).sameBranch, false)
  assert.equal(findTaxIdConflict(list, { ...base, branch_code: '00002' }), null)
  assert.equal(findTaxIdConflict(list, { ...base, id: 'c-1' }), null)
  assert.equal(findTaxIdConflict(list, { ...base, tax_id: '' }), null)
})

test('linking an existing customer from a document never changes its stored data', async () => {
  const contact = { id: 'c-1', business_name: 'บริษัท ก', tax_id: '0105551234567', registered_address: 'เดิม', address: 'เดิม', is_vendor: true, contact_type: 'vendor' }
  const legacy = { id: 'l-1', customer_name: 'บริษัท ก', address: 'เดิม', phone: '02', tax_id: null }
  const { db, client } = fakeDb({ contacts: [{ ...contact }], customers: [{ ...legacy }] })
  const out = await ensureCustomerByName('บริษัท ก', { address: 'ใหม่', tax_id: '0999999999999' }, client)
  assert.deepEqual(db.customers, [legacy])
  assert.equal(db.contacts.length, 1)
  assert.equal(db.contacts[0].tax_id, contact.tax_id)
  assert.equal(db.contacts[0].registered_address, 'เดิม')
  assert.equal(db.contacts[0].is_customer, true, 'now listed as a customer too')
  assert.equal(out.contactId, 'c-1')
})

test('required customer data: juristic needs tax ID, individual does not, foreign needs only an address', () => {
  assert.deepEqual(Object.keys(requiredCustomerErrors({ juristic: true })).sort(), ['address', 'postalCode', 'taxId'])
  assert.deepEqual(requiredCustomerErrors({ address: 'ก', postalCode: '10110', juristic: false }), {})
  assert.deepEqual(Object.keys(requiredCustomerErrors({ address: 'ก', postalCode: '10110', taxId: '123' })), ['taxId'])
  assert.deepEqual(requiredCustomerErrors({ address: 'ก', juristic: true, foreign: true }), {})
})

test('draft quotation follows a renamed customer but keeps what was typed on it', () => {
  const before = { business_name: 'ก', registered_address: 'A', tax_id: '1', branch_code: '00000' }
  const after = { ...before, business_name: 'ข', registered_address: 'B' }
  const q = { customer_id: 'l-1', customer_name: 'ก', customer_address: 'A', customer_tax_id: '1', customer_branch: 'สำนักงานใหญ่' }
  assert.deepEqual(draftCustomerPatch(q, before, after, 'l-1'), { customer_name: 'ข', customer_address: 'B' })
  assert.deepEqual(draftCustomerPatch({ ...q, customer_address: 'ไซต์งาน' }, before, after, 'l-1'), { customer_name: 'ข' })
  assert.equal(draftCustomerPatch({ ...q, customer_id: 'l-2' }, before, after, 'l-1'), null)
  assert.equal(draftCustomerPatch({ ...q, customer_id: null, customer_name: 'อื่น' }, before, after, 'l-1'), null)
  // linked by id but still carrying a name from an earlier rename: refreshed even if nothing changed now
  const stale = { ...q, customer_name: 'เก่ามาก', customer_address: 'เก่า' }
  assert.deepEqual(draftCustomerPatch(stale, before, before, 'l-1'), { customer_name: 'ก', customer_address: 'A' })
  assert.equal(draftCustomerPatch(q, before, before, 'l-1'), null)
})

test('a quotation with a name gone from the registry finds its customer by id, then by unique tax ID', () => {
  const customers = [
    { id: 'l-1', contactId: 'c-1', customer_name: 'ใหม่', tax_id: '0105551234567' },
    { id: 'l-2', customer_name: 'สาขา 1', tax_id: '0105559999999' },
    { id: 'l-3', customer_name: 'สาขา 2', tax_id: '0105559999999' },
  ]
  assert.equal(findRenamedCustomer(customers, { customer_id: 'l-1', customer_name: 'เก่า' }).customer.id, 'l-1')
  assert.equal(findRenamedCustomer(customers, { customer_name: 'เก่า', customer_tax_id: '0105551234567' }).customer.id, 'l-1')
  assert.equal(findRenamedCustomer(customers, { customer_name: 'เก่า', customer_tax_id: '0105559999999' }).customer, null)
  assert.equal(findRenamedCustomer(customers, { customer_id: 'l-1', customer_name: 'ใหม่' }), null)
  assert.equal(findRenamedCustomer([], { customer_name: 'เก่า' }), null)
})

test('a short phone number is rejected, a full one or a foreign one is not', () => {
  const ok = { entity_type: 'individual', registered_address: 'A', postal_code: '10110' }
  assert.ok(requiredContactErrors({ ...ok, contact_person_mobile: '081234567' }).phone)
  assert.ok(requiredContactErrors({ ...ok, office_phone: '0212345' }).officePhone)
  assert.deepEqual(requiredContactErrors({ ...ok, contact_person_mobile: '081-234-5678', office_phone: '021234567' }), {})
  assert.deepEqual(requiredContactErrors({ ...ok, location_type: 'international', office_phone: '1234567' }), {})
})

test('customers and vendors come newest first', () => {
  const rows = [
    { id: '1', business_name: 'ก', contact_type: 'both', created_at: '2026-01-01T00:00:00Z' },
    { id: '2', business_name: 'ข', contact_type: 'both', created_at: '2026-12-01T00:00:00Z' },
  ]
  const names = (role, legacy = []) => mergeUnifiedEntities(rows, legacy, role).map((c) => c.name)
  assert.deepEqual(names('customer', [{ id: '3', customer_name: 'ค', created_at: '2026-06-01T00:00:00Z' }]), ['ข', 'ค', 'ก'])
  assert.deepEqual(names('vendor'), ['ข', 'ก'])
})

test('a register that cannot be read is an error, and no customer is created from it', async () => {
  const { db, client } = fakeDb()
  const from = (table) => {
    const b = client.from(table)
    if (table === 'contacts') b.then = (ok, bad) => Promise.resolve({ data: null, error: new Error('read boom') }).then(ok, bad)
    return b
  }
  await assert.rejects(fetchUnifiedCustomers({}, { from }), /read boom/)
  await assert.rejects(fetchUnifiedVendors({}, { from }), /read boom/)
  await assert.rejects(ensureCustomerByName('ลูกค้าเดิม', {}, { from }), /read boom/)
  assert.equal(db.contacts.length + db.customers.length, 0)
})
