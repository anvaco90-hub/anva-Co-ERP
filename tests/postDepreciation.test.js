import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { postDepreciation } from '../src/lib/assetManagementUtils.js'

const rows = [
  { asset: { id: 'a1', depreciation_account_code: '5240-02', accum_depr_account_code: '1590-02' }, calc: { periodDepreciation: 60.1 } },
  { asset: { id: 'a2' }, calc: { periodDepreciation: 40.2 } },
]

test('a depreciation period is posted by one database call, to the accounts of each asset', async () => {
  const calls = []
  const db = { rpc: async (fn, args) => (calls.push([fn, args]), { data: 'DEP2026120001', error: null }) }
  assert.equal(await postDepreciation(db, { start: '2026-01-01', end: '2026-12-31', rows }), 'DEP2026120001')
  assert.deepEqual(calls, [['post_asset_depreciation', { p_start: '2026-01-01', p_end: '2026-12-31', p_asset_ids: ['a1', 'a2'], p_lines: [
    { code: '5240-02', debit: 60.1, credit: 0 }, { code: '5240-01', debit: 40.2, credit: 0 },
    { code: '1590-02', debit: 0, credit: 60.1 }, { code: '1590-01', debit: 0, credit: 40.2 },
  ] }]])
})

test('a refusal from the database reaches the page', async () => {
  const db = { rpc: async () => ({ error: { message: 'ช่วงเวลาซ้อน' } }) }
  await assert.rejects(postDepreciation(db, { start: 'a', end: 'b', rows }), /ช่วงเวลาซ้อน/)
})

test('migration 214: overlapping periods cannot exist, journal is approved in the same transaction', () => {
  const sql = readFileSync(new URL('../supabase/migrations/214_post_asset_depreciation.sql', import.meta.url), 'utf8').replace(/^\s*--.*$/gm, '')
  assert.match(sql, /exclude using gist/)
  assert.match(sql, /status <> 'cancelled'|<> 'cancelled'/)
  assert.match(sql, /can_write\('accounting'\)/)
  assert.match(sql, /'อนุมัติแล้ว'/)
  assert.match(sql, /revoke all on function public\.post_asset_depreciation\(date, date, numeric, integer\) from public, anon/)
})
