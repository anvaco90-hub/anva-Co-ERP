import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const read = () => readFileSync(new URL('../supabase/migrations/207_inactive_account_lockdown.sql', import.meta.url), 'utf8').replace(/^\s*--.*$/gm, '')

test('migration 207: the three ledger and purchasing views obey RLS', () => {
  for (const v of ['view_general_ledger', 'view_trial_balance', 'project_purchasing_summary']) {
    assert.match(read(), new RegExp(`alter view if exists public\\.${v} set \\(security_invoker = true\\)`), v)
  }
})

// a function the app calls must stay executable, so it is guarded instead of revoked
test('migration 207 never revokes a function the app calls', () => {
  const src = new URL('../src/', import.meta.url)
  const code = readdirSync(src, { recursive: true }).filter((f) => /\.jsx?$/.test(f)).map((f) => readFileSync(new URL(f.replace(/\\/g, '/'), src), 'utf8')).join('\n')
  const revoked = read().match(/v_internal text\[\] := array\[([^\]]+)\]/)[1].match(/\w+/g)
  assert.ok(revoked.includes('next_doc_no'))
  for (const fn of revoked) assert.doesNotMatch(code, new RegExp(`rpc\\(['"]${fn}['"]`), fn)
  for (const fn of ['next_monthly_doc_no', 'generate_journal_entry_no', 'document_links']) assert.match(read(), new RegExp(`'${fn}'`), fn)
})
