import test from 'node:test'
import assert from 'node:assert/strict'
import { computeApBalance } from '../src/lib/goodsReceiptUtils.js'
import { resolveTypedVendor } from '../src/lib/contactsSync.js'
import { syncPoApPayment } from '../src/lib/poPaymentAccounting.js'

test('AP balance follows the AP debt (value received), not the whole PO', () => {
  // PO 100,000, only 40,000 received, deposit 10,000 paid
  assert.deepEqual(computeApBalance(40000, 10000), { remaining_amount: 30000, status: 'partial' })
})

test('AP balance never goes negative when paid ahead of receipt', () => {
  assert.deepEqual(computeApBalance(40000, 50000), { remaining_amount: 0, status: 'paid' })
  assert.deepEqual(computeApBalance(40000, 0), { remaining_amount: 40000, status: 'pending' })
})

test('paying a partly received PO leaves the AP balance within the AP debt', async () => {
  const written = []
  const client = {
    from: () => ({
      select: () => ({ eq: async () => ({ data: [{ id: 'ap1', total_debt: 40000 }], error: null }) }),
      update: (payload) => ({ eq: async () => { written.push(payload); return { error: null } } }),
    }),
  }
  // PO 100,000, 40,000 received, 10,000 paid: the PO still owes 90,000
  assert.equal(await syncPoApPayment(client, { poId: 'po1', paidTotal: 10000 }), null)
  const { updated_at, ...row } = written[0]
  assert.deepEqual(row, { paid_amount: 10000, remaining_amount: 30000, status: 'partial' })
})

const insertClient = (result) => ({
  from: () => ({ insert: () => ({ select: () => ({ single: async () => result }) }) }),
})
const others = [{ id: 'v-other', vendor_name: 'ร้านอื่น', legacyVendorId: 'v-other' }]

test('a failed vendor insert throws instead of picking another vendor', async () => {
  await assert.rejects(
    resolveTypedVendor({ vendor_name: 'ร้านใหม่' }, others, insertClient({ data: null, error: { message: 'duplicate key' } })),
    /เพิ่มผู้ขาย "ร้านใหม่" ไม่สำเร็จ: duplicate key/
  )
})

test('a typed name reuses the vendor with the same name, otherwise creates it', async () => {
  assert.deepEqual(
    await resolveTypedVendor({ vendor_name: ' ร้านอื่น ' }, others, insertClient({})),
    { vendorId: 'v-other', created: null }
  )
  const row = { id: 'v-new', vendor_name: 'ร้านใหม่' }
  assert.deepEqual(
    await resolveTypedVendor({ vendor_name: 'ร้านใหม่' }, others, insertClient({ data: row, error: null })),
    { vendorId: 'v-new', created: row }
  )
})

test('a duplicate vendor code is retried with a new code instead of failing the PO save', async () => {
  const seen = []
  const results = [{ data: null, error: { message: 'duplicate key value violates unique constraint "vendors_vendor_code_key"' } }, { data: { id: 'v-new' }, error: null }]
  const client = { from: () => ({ insert: (payload) => { seen.push(payload.vendor_code); return { select: () => ({ single: async () => results.shift() }) } } }) }
  const out = await resolveTypedVendor({ vendor_name: 'ร้านใหม่', vendor_code: 'VEND-1234' }, [], client)
  assert.equal(out.vendorId, 'v-new')
  assert.equal(seen.length, 2)
  assert.notEqual(seen[0], seen[1])
})
