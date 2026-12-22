import test from 'node:test'
import assert from 'node:assert/strict'
import { nextJournalNo, randomJournalNo } from '../src/lib/journalNo.js'

test('nextJournalNo uses the DB generator with prefix and date', async () => {
  let args = null
  const client = { rpc: async (fn, a) => { args = { fn, a }; return { data: 'PAY2026120007', error: null } } }
  assert.equal(await nextJournalNo('PAY', '2026-12-09', client), 'PAY2026120007')
  assert.deepEqual(args, { fn: 'generate_journal_entry_no', a: { p_date: '2026-12-09', p_prefix: 'PAY' } })
})

// A3/G10: no random number when the generator fails, the posting stops with an error instead
test('nextJournalNo rejects when the RPC fails, throws or returns no number', async () => {
  for (const client of [
    { rpc: async () => ({ data: null, error: { message: 'x' } }) },
    { rpc: async () => { throw new Error('net') } },
    { rpc: async () => ({ data: null, error: null }) },
  ]) {
    await assert.rejects(nextJournalNo('DEP', '2026-12-31', client))
  }
})

test('randomJournalNo stays within 1000-9999', () => {
  assert.equal(randomJournalNo('RC', '2026-12-09', () => 0), 'RC2026121000')
  assert.equal(randomJournalNo('RC', '2026-12-09', () => 0.9999999), 'RC2026129999')
})
