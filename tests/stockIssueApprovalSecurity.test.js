import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Static check of the SQL text only: it does not prove behaviour against a database.
const sql = readFileSync(new URL('../supabase/migrations/079_stock_issue_approval.sql', import.meta.url), 'utf8')

test('079 guards every callable stock issue RPC by role', () => {
  for (const name of ['confirm_stock_issue', 'approve_stock_issue', 'reject_stock_issue']) {
    const body = sql.split(`CREATE OR REPLACE FUNCTION public.${name}(`)[1].split('$$;')[0]
    assert.match(body, /public\.get_my_role\(\)/, name)
    assert.match(sql, new RegExp(String.raw`REVOKE ALL ON FUNCTION public\.${name}\([^)]*\)\s+FROM public, anon`), name)
  }
})

test('079 never grants to anon or public and hides the posting helper', () => {
  assert.doesNotMatch(sql, /\bTO\b[^;]*\b(anon|public)\b\s*[,;]/)
  assert.match(sql, /REVOKE ALL ON FUNCTION public\._finalize_stock_issue_posting\(uuid\) FROM public, anon, authenticated/)
})
