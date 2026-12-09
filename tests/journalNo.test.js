import test from 'node:test'
import assert from 'node:assert/strict'
import { nextJournalNo, randomJournalNo } from '../src/lib/journalNo.js'

test('nextJournalNo uses the DB generator with prefix and date', async () => {
  let args = null
  const client = { rpc: async (fn, a) => { args = { fn, a }; return { data: 'PAY2026120007', error: null } } }
  assert.equal(await nextJournalNo('PAY', '2026-12-09', client), 'PAY2026120007')
  assert.deepEqual(args, { fn: 'generate_journal_entry_no', a: { p_date: '2026-12-09', p_prefix: 'PAY' } })
})

test('nextJournalNo falls back to PREFIX+YYYYMM+4 digits when the RPC fails or throws', async () => {
  for (const client of [
    { rpc: async () => ({ data: null, error: { message: 'x' } }) },
    { rpc: async () => { throw new Error('net') } },
  ]) {
    assert.match(await nextJournalNo('DEP', '2026-12-31', client), /^DEP202612\d{4}$/)
  }
})

test('randomJournalNo stays within 1000-9999', () => {
  assert.equal(randomJournalNo('RC', '2026-12-09', () => 0), 'RC2026121000')
  assert.equal(randomJournalNo('RC', '2026-12-09', () => 0.9999999), 'RC2026129999')
})
