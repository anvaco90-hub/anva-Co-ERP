import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// 210 patches the live trigger by pattern: prove the pattern hits the body that 209 installed, exactly once.
test('migration 210 turns the opening-only approval into approval of every billing note journal', () => {
  const sql = read('supabase/migrations/210_bl_journal_auto_approve.sql')
  const pattern = sql.match(/c_pattern constant text := '([^']+)';/)?.[1]
  assert.ok(pattern, 'pattern not found')
  const body = read('supabase/migrations/209_opening_balances.sql')
    .match(/create or replace function public\.on_sales_invoice_status_change\(\)[\s\S]*?\$\$;/)[0]
  const rx = new RegExp(pattern, 'g')
  assert.equal([...body.matchAll(rx)].length, 1)
  const patched = body.replace(rx, '$1')
  assert.match(patched, /\n\s+update journal_entries\s+set accounting_status = 'อนุมัติแล้ว'[^;]*;\n\s+end if;\n\n\s+return new;/)
  assert.match(sql, /to_regprocedure\('public\.sales_approve_void_reversal\(uuid, text\)'\) is null/)
  assert.match(sql, /^begin;$/m)
  assert.match(sql, /^commit;$/m)
})

test('the 210 check script never keeps its test rows', () => {
  const sql = read('supabase/tests/210_bl_journal_auto_approve_checks.sql')
  assert.doesNotMatch(sql, /^\s*commit\b/im)
  assert.match(sql, /raise exception 'OK: all 210 checks passed[^\n]*\n\s*end \$\$;\s*$/)
})
