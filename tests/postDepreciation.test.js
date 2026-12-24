import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { postDepreciation } from '../src/lib/assetManagementUtils.js'

test('a depreciation period is posted by one database call', async () => {
  const calls = []
  const db = { rpc: async (fn, args) => (calls.push([fn, args]), { data: 'DEP2026120001', error: null }) }
  assert.equal(await postDepreciation(db, { start: '2026-01-01', end: '2026-12-31', total: 100.005, assetCount: 2 }), 'DEP2026120001')
  assert.deepEqual(calls, [['post_asset_depreciation', { p_start: '2026-01-01', p_end: '2026-12-31', p_total: 100.01, p_asset_count: 2 }]])
})

test('a refusal from the database reaches the page', async () => {
  const db = { rpc: async () => ({ error: { message: 'ช่วงเวลาซ้อน' } }) }
  await assert.rejects(postDepreciation(db, { start: 'a', end: 'b', total: 1, assetCount: 1 }), /ช่วงเวลาซ้อน/)
})

test('migration 205: overlapping periods cannot exist, journal is approved in the same transaction', () => {
  const sql = readFileSync(new URL('../supabase/migrations/205_post_asset_depreciation.sql', import.meta.url), 'utf8').replace(/^\s*--.*$/gm, '')
  assert.match(sql, /exclude using gist/)
  assert.match(sql, /status <> 'cancelled'|<> 'cancelled'/)
  assert.match(sql, /can_write\('accounting'\)/)
  assert.match(sql, /'อนุมัติแล้ว'/)
  assert.match(sql, /revoke all on function public\.post_asset_depreciation\(date, date, numeric, integer\) from public, anon/)
})
