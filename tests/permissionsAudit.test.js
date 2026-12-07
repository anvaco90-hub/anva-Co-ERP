import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const sql = () =>
  readFileSync(new URL('../supabase/tests/permissions_audit.sql', import.meta.url), 'utf8')
    .replace(/--.*$/gm, '')

test('permissions audit is one read-only statement', () => {
  const body = sql()
  assert.equal(body.split(';').filter((s) => s.trim()).length, 1, 'the SQL Editor shows only the last result')
  assert.match(body.trim(), /^select\b/i)
  const code = body.replace(/'[^']*'/g, "''") // words inside string literals are not commands
  assert.doesNotMatch(code, /\b(insert|update|delete|alter|drop|create|grant|revoke|truncate|call|do)\b/i)
})

test('permissions audit covers retired hr accounts, RLS, policies and definer functions', () => {
  const body = sql()
  for (const part of [/from public\.profiles/i, /role = 'hr'/i, /relrowsecurity/i, /from pg_policies/i, /prosecdef/i, /pg_get_functiondef/i]) {
    assert.match(body, part)
  }
})
