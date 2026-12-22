import test from 'node:test'
import assert from 'node:assert/strict'
import { executeReceivePayment } from '../src/lib/receivePayment.js'

// Fake supabase client: records every call; payment_transactions insert fails when txFails.
function fakeClient({ txFails, jvError }) {
  const calls = []
  const query = (table) => {
    const q = {
      _op: null,
      select() { return q },
      in: async () => ({ data: [{ id: 'cash', account_code: '1110-02' }, { id: 'ar', account_code: '1130-01' }, { id: 'fee', account_code: '5250-01' }] }),
      insert(row) {
        calls.push({ table, op: 'insert', row })
        if (table === 'payment_transactions') return Promise.resolve({ error: txFails ? { message: 'boom' } : null })
        if (table === 'journal_entry_lines') return Promise.resolve({ error: null })
        if (table === 'journal_entries' && jvError) {
          // both the first insert (.single()) and the fallback (awaited .select()) fail with the DB message
          const failed = { data: null, error: { message: jvError } }
          return { select: () => ({ single: async () => failed, then: (resolve) => resolve(failed) }) }
        }
        q._op = 'insert'
        return q
      },
      single: async () => ({ data: { id: 'jv1' }, error: null }),
      update(row) { calls.push({ table, op: 'update', row }); q._op = 'update'; return q },
      delete() { calls.push({ table, op: 'delete' }); q._op = 'delete'; return q },
      eq: async () => ({ error: null }),
    }
    return q
  }
  return {
    calls,
    from: query,
    rpc: async (fn) => (fn === 'next_monthly_doc_no' ? { data: 'RC2026120001' } : { data: 'RC2026120001', error: null }),
  }
}

const input = {
  docType: 'AR',
  docId: 'doc1',
  docNo: 'AR-1',
  contactName: 'ลูกค้า',
  totalAmount: 1000,
  alreadyPaid: 0,
  numericPay: 1000,
  numericFee: 0,
  remainingAfter: 0,
  paymentStage: 'full',
  paymentMethod: 'transfer',
  payDate: '2026-12-14',
  companyBank: '1110-02',
  vendorBank: {},
  notes: '',
  attachedFile: null,
  uploadAttachment: async () => null,
}

test('receive payment: failed payment row rolls the JV back and throws', async () => {
  const client = fakeClient({ txFails: true })
  await assert.rejects(executeReceivePayment(input, client), /ยกเลิกรายการบัญชีที่สร้างไว้แล้ว/)
  const deleted = client.calls.filter((c) => c.op === 'delete').map((c) => c.table)
  assert.deepEqual(deleted, ['journal_entry_lines', 'journal_entries'])
  assert.equal(client.calls.some((c) => c.op === 'update' && c.table === 'journal_entries'), false) // never approved
})

test('receive payment: JV insert refused by the period lock shows the DB message and saves nothing', async () => {
  const client = fakeClient({ txFails: false, jvError: 'งวดบัญชีถูกล็อก (วันที่ 2026-12-14)' })
  await assert.rejects(
    executeReceivePayment(input, client),
    { message: 'สร้างรายการบัญชี (JV) ไม่สำเร็จ: งวดบัญชีถูกล็อก (วันที่ 2026-12-14) — ยังไม่ได้บันทึกการจ่ายเงิน' },
  )
  assert.equal(client.calls.some((c) => c.table === 'payment_transactions' || c.table === 'journal_entry_lines'), false)
})

test('receive payment: success writes balanced RC lines and approves the JV', async () => {
  const client = fakeClient({ txFails: false })
  const out = await executeReceivePayment(input, client)
  assert.equal(out.voucherNo, 'RC2026120001')
  const lines = client.calls.find((c) => c.table === 'journal_entry_lines').row
  const dr = lines.reduce((s, l) => s + l.debit, 0)
  const cr = lines.reduce((s, l) => s + l.credit, 0)
  assert.equal(dr, cr)
  assert.equal(client.calls.find((c) => c.table === 'journal_entries' && c.op === 'insert').row.reference_type, 'RC')
  assert.ok(client.calls.some((c) => c.op === 'update' && c.table === 'journal_entries' && c.row.accounting_status === 'อนุมัติแล้ว'))
})
