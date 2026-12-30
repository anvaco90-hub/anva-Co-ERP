import test from 'node:test'
import assert from 'node:assert/strict'
import { confirmWhtDocument, confirmWhtEntries, confirmWhtPayment } from '../src/lib/whtDuplicateCheck.js'
import { subscribeConfirm } from '../src/lib/confirmDialog.js'

// answers each table with fixed rows; filters are left to findWhtDuplicates, except the ones recorded in `calls`
function fakeClient(tables, { fail } = {}) {
  const calls = []
  const from = (table) => {
    const result = { data: tables[table] || [], error: fail === table ? { message: 'down' } : null }
    const q = { then: (ok, no) => Promise.resolve(result).then(ok, no), maybeSingle: async () => ({ ...result, data: result.data[0] || null }) }
    for (const m of ['select', 'like', 'neq', 'eq', 'in', 'or', 'order', 'range']) q[m] = (...a) => { calls.push([table, m, ...a]); return q }
    return q
  }
  return { from, calls }
}
async function asked(run, answer = false) {
  const messages = []
  const stop = subscribeConfirm((d) => { messages.push(d.message); d.resolve(answer) })
  try { return { result: await run(), messages } } finally { stop() }
}

const manual = {
  id: '1', document_no: 'WT-YL-2026120022', journal_entry_id: null, source_doc_no: null, vendor_tax_invoice_no: null, recipient_name: 'ร้าน ก',
  recipient_tax_id: '1111111111111', document_date: '2026-12-10', tax_month: 12, tax_year: 2026, base_amount: 100, wht_amount: 3, status: 'ดำเนินการแล้ว',
}
const paid = { ...manual, id: '2', document_no: 'WT-YL-2026120030', journal_entry_id: 'j', source_doc_no: 'PO2026-0001 (PV2026120001)' }
const pay = { whtAmount: 3, payDate: '2026-12-31', docNos: ['EXP2026120001'], vendorId: 'v' }
const vendors = [{ vendor_name: 'ร้าน ก', tax_id: '1111111111111' }]

test('a payment warns about a manual document of the same payee and follows the answer', async () => {
  const db = fakeClient({ vendors, tax_records: [manual, paid] })
  for (const answer of [false, true]) {
    const { result, messages } = await asked(() => confirmWhtPayment(pay, db), answer)
    assert.equal(result, answer)
    assert.equal(messages.length, 1)
    assert.match(messages[0], /WT-YL-2026120022/)
    assert.doesNotMatch(messages[0], /WT-YL-2026120030/, 'an earlier real payment is not a duplicate')
  }
})

test('a payment without withholding tax, or without a match, asks nothing', async () => {
  const db = fakeClient({ vendors, tax_records: [manual] })
  const free = await asked(() => confirmWhtPayment({ ...pay, whtAmount: 0 }, db))
  assert.deepEqual([free.result, free.messages.length, db.calls.length], [true, 0, 0])
  const other = await asked(() => confirmWhtPayment({ ...pay, payDate: '2027-01-01' }, db))
  assert.deepEqual([other.result, other.messages.length], [true, 0])
})

test('a preparation is matched by the numbers of the bills inside it', async () => {
  const db = fakeClient({ expenses: [{ expense_no: 'EXP2026110009' }], tax_records: [{ ...manual, tax_month: 11, vendor_tax_invoice_no: 'EXP2026110009' }] })
  const { messages } = await asked(() => confirmWhtPayment({ ...pay, vendorId: null, name: 'อื่น', docNos: ['PAY1'], expenseIds: ['e'] }, db))
  assert.equal(messages.length, 1)
})

test('a failed lookup stops the save instead of passing as "no duplicate"', async () => {
  for (const fail of ['tax_records', 'vendors']) {
    await assert.rejects(confirmWhtPayment(pay, fakeClient({ vendors, tax_records: [] }, { fail })), /ไม่สำเร็จ/)
  }
})

test('typed references cannot break the filter', async () => {
  const db = fakeClient({ tax_records: [] })
  await confirmWhtDocument({ ...manual, refs: ['A1%"b\\_'] }, null, db)
  const [, , filter] = db.calls.find((c) => c[1] === 'or')
  assert.equal(filter.split('vendor_tax_invoice_no')[0], 'source_doc_no.ilike."%A1\\\\%\\"B\\\\\\\\\\\\_%",')
})

test('an edit warns only about duplicates it creates; two paid documents are never compared', async () => {
  const db = fakeClient({ tax_records: [manual, paid] })
  const third = { ...manual, id: '3', document_no: 'WT-YL-2026120040' }
  assert.equal((await asked(() => confirmWhtDocument({ ...third, base_amount: 50 }, third, db))).messages.length, 0, 'already matched before')
  const moved = await asked(() => confirmWhtDocument(third, { ...third, tax_month: 11 }, db))
  assert.match(moved.messages[0], /WT-YL-2026120022[\s\S]*WT-YL-2026120030/)
  const paidMoved = await asked(() => confirmWhtDocument({ ...third, journal_entry_id: 'k' }, { ...third, journal_entry_id: 'k', tax_month: 11 }, db))
  assert.match(paidMoved.messages[0], /WT-YL-2026120022/)
  assert.doesNotMatch(paidMoved.messages[0], /WT-YL-2026120030/)
})

test('labor and retention entries warn by worker name, by its contact and by the retention number', async () => {
  const entry = (tax, date = '2026-12-15') => [{ date, tax: [{ tax_type: 'WHT_3', wht: 3, ...tax }] }]
  const ask = async (entries, row = {}, contacts = []) =>
    (await asked(() => confirmWhtEntries(entries, fakeClient({ contacts, tax_records: [{ ...manual, ...row }, paid] })))).messages

  const [byName] = await ask([...entry({ party_name: 'ร้าน ก', doc_no: 'ค่าแรง (ร้าน ก)' }), ...entry({ party_name: 'ร้าน ก' })])
  assert.equal(byName.match(/WT-YL-2026120022/g).length, 1, 'listed once')
  assert.doesNotMatch(byName, /WT-YL-2026120030/)
  const contact = { id: 'c', company_name: 'ช่าง ข', tax_id: '1111111111111' }
  assert.equal((await ask(entry({ party_name: 'ช่าง ข' }), {}, [contact])).length, 1, 'tax id of the contact')
  assert.equal((await ask(entry({ party_name: 'ช่าง ข' }), {}, [contact, { ...contact, id: 'd' }])).length, 0, 'two contacts share the name')
  assert.equal((await ask(entry({ party_name: 'อื่น', doc_no: 'RT-MJ1 (2027-01-05)' }, '2027-01-05'), { vendor_tax_invoice_no: 'RT-MJ1' })).length, 1, 'retention number')
  assert.equal((await ask(entry({ party_name: 'อื่น', doc_no: 'ค่าแรง 1-15 2026 (อื่น)' }), { vendor_tax_invoice_no: '2026' })).length, 0, 'sheet title is not a number')
  assert.equal((await ask(entry({ party_name: 'ร้าน ก' }, '2027-01-05'))).length, 0, 'other month')
  assert.equal((await ask(entry({ party_name: 'ร้าน ก', tax_type: 'INPUT_VAT' }))).length, 0, 'no withholding tax')
})
