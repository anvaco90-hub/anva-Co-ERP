import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { approveJournalEntry, PROTECTED_ACCOUNT_CODES, isProtectedAccount, reversedJournalIds, canReverseJournal } from '../src/lib/journalGuards.js'

test('protected code list matches the trigger in migration 164', () => {
  const sql = readFileSync(new URL('../supabase/migrations/164_journal_reverse_guard.sql', import.meta.url), 'utf8')
  const m = sql.match(/old\.account_code = any \(array\[([^\]]+)\]\)/)
  assert.ok(m, 'trigger array not found')
  const dbCodes = m[1].split(',').map((s) => s.trim().replace(/'/g, ''))
  assert.deepEqual([...dbCodes].sort(), [...PROTECTED_ACCOUNT_CODES].sort())
  for (const c of ['1140-01', '5110-01', '5230-01', '5240-01', '1590-01']) assert.ok(PROTECTED_ACCOUNT_CODES.includes(c), c)
})

test('isProtectedAccount: hard-coded code or role-mapped account', () => {
  assert.equal(isProtectedAccount({ id: 'a', account_code: '1140-01' }), true)
  assert.equal(isProtectedAccount({ id: 'b', account_code: '5140-02' }), false)
  assert.equal(isProtectedAccount({ id: 'b', account_code: '5140-02' }, new Set(['b'])), true)
  assert.equal(isProtectedAccount(null), false)
})

test('reversedJournalIds collects originals of REV: journals', () => {
  const ids = reversedJournalIds([{ source_key: 'REV:x1' }, { source_key: 'LABOR:a:1' }, { source_key: null }, {}])
  assert.deepEqual([...ids], ['x1'])
})

test('canReverseJournal: approved manual journal not yet reversed only', () => {
  const ok = { id: 'j1', accounting_status: 'อนุมัติแล้ว', source_key: null, reference_id: null, reference_type: 'MANUAL' }
  assert.equal(canReverseJournal(ok), true)
  assert.equal(canReverseJournal(ok, new Set(['j1'])), false)
  assert.equal(canReverseJournal({ ...ok, accounting_status: 'รอดำเนินการ' }), false)
  assert.equal(canReverseJournal({ ...ok, accounting_status: 'ยกเลิก' }), false)
  assert.equal(canReverseJournal({ ...ok, source_key: 'REV:j0' }), false)
  assert.equal(canReverseJournal({ ...ok, source_key: 'LABOR:s:1' }), false)
  assert.equal(canReverseJournal({ ...ok, reference_id: 'doc' }), false)
  assert.equal(canReverseJournal({ ...ok, reference_type: 'ADJ' }), false) // depreciation JV
  assert.equal(canReverseJournal({ ...ok, reference_type: 'MANUAL' }), true) // opening balance
  assert.equal(canReverseJournal({ ...ok, reference_type: null }), true) // column default is MANUAL
  assert.equal(canReverseJournal(null), false)
})

test('approveJournalEntry only touches a pending entry and reports a stale page', async () => {
  const filters = []
  const client = (rows) => ({ from: () => ({ update(v) { filters.push(v); return this }, eq(k, v) { filters.push([k, v]); return this }, select: async () => ({ data: rows, error: null }) }) })
  await approveJournalEntry(client([{ id: 'j1' }]), 'j1', 'u1')
  assert.equal(filters[0].approved_by, 'u1')
  assert.deepEqual(filters[2], ['accounting_status', 'รอดำเนินการ'])
  await assert.rejects(approveJournalEntry(client([]), 'j1', 'u1'), /สถานะเปลี่ยนไปแล้ว/)
})
