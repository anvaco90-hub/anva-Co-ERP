import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { cancelApOpening, createApOpening, createOpeningJournal } from '../src/lib/openingBalances.js'
import { ROLE_DEFS, validateRoleAssignment } from '../src/lib/accountRoles.js'

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const clientOf = (result) => {
  const calls = []
  return { calls, rpc: async (name, args) => (calls.push([name, args]), result) }
}

test('AP opening: one RPC, blank vendor id and invoice number become null', async () => {
  const c = clientOf({ data: { ap_id: 'a1', ap_no: 'AP-OB-2026120001', entry_no: 'JV2026120001' }, error: null })
  const r = await createApOpening({ vendorId: '', vendorName: 'ร้าน ก', invoiceNo: ' ', invoiceDate: '2026-12-01', dueDate: '2026-12-31', amount: 1000 }, c)
  assert.equal(r.entry_no, 'JV2026120001')
  assert.deepEqual(c.calls, [['create_ap_opening', {
    p_vendor_id: null, p_vendor_name: 'ร้าน ก', p_invoice_no: null,
    p_invoice_date: '2026-12-01', p_due_date: '2026-12-31', p_amount: 1000,
  }]])
})

test('general opening journal: one RPC, returns the journal number', async () => {
  const c = clientOf({ data: 'JV2026120002', error: null })
  const no = await createOpeningJournal({ date: '2026-12-01', debitAccountId: 'd', creditAccountId: 'c', amount: 500, description: 'ยกมา' }, c)
  assert.equal(no, 'JV2026120002')
  assert.deepEqual(c.calls, [['create_opening_journal', {
    p_date: '2026-12-01', p_debit_account_id: 'd', p_credit_account_id: 'c', p_amount: 500, p_description: 'ยกมา',
  }]])
})

test('a failed RPC is thrown with the database text, or the "run migration" hint when missing', async () => {
  await assert.rejects(createOpeningJournal({}, clientOf({ data: null, error: { message: 'งวดบัญชีถูกล็อก' } })), /งวดบัญชีถูกล็อก/)
  await assert.rejects(createApOpening({}, clientOf({ data: null, error: { code: 'PGRST202', message: 'x' } })), /migration/)
})

test('the contra account can be chosen in account settings, Equity only', () => {
  assert.equal(ROLE_DEFS.find((r) => r.key === 'opening_balance_equity')?.category, 'Equity')
  assert.equal(validateRoleAssignment('opening_balance_equity', { account_category: 'Equity', is_active: true }), '')
  assert.notEqual(validateRoleAssignment('opening_balance_equity', { account_category: 'Revenue', is_active: true }), '')
})

// The SQL itself is proven by supabase/tests/209_opening_balances_checks.sql on a database.
// These only stop the file from losing its guards.
test('migration 209: one transaction, guarded RPCs, private posting helper', () => {
  const sql = read('supabase/migrations/209_opening_balances.sql')
  assert.match(sql, /^begin;$/m)
  assert.match(sql, /^commit;$/m)
  assert.match(sql, /v_opening boolean := coalesce\(new\.is_opening_balance, false\)/)
  const body = (name) => sql.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\nend \\$\\$;`))?.[0] ?? ''
  assert.match(body('create_ap_opening'), /can_write\('accounting'\)/)
  assert.match(body('create_opening_journal'), /can_write\('accounting'\)/)
  assert.match(body('create_item_with_opening'), /can_write\('stock_master'\)/)
  for (const f of ['create_ap_opening', 'create_opening_journal', 'create_item_with_opening'])
    assert.match(sql, new RegExp(`revoke all on function public\\.${f}\\([^)]*\\) from public, anon;`), f)
  assert.match(sql, /revoke all on function public\._post_opening_journal\([^)]*\) from public, anon, authenticated;/)
})

test('SQL parameter names match what the screens send', () => {
  const sql = read('supabase/migrations/209_opening_balances.sql')
  const params = (name) => [...(sql.match(new RegExp(`create or replace function public\\.${name}\\(([\\s\\S]*?)\\) returns`))?.[1] ?? '').matchAll(/\b(p_\w+)/g)].map((m) => m[1]).sort()
  const src = read('src/lib/openingBalances.js') + read('src/lib/openingLot.js')
  const sent = (name) => [...(src.match(new RegExp(`'${name}', \\{([\\s\\S]*?)\\}`))?.[1] ?? '').matchAll(/\b(p_\w+):/g)].map((m) => m[1]).sort()
  for (const f of ['create_ap_opening', 'create_opening_journal', 'create_item_with_opening']) {
    assert.ok(params(f).length > 0, f)
    assert.deepEqual(sent(f), params(f), f)
  }
})

test('AP opening keeps the vendor link: the page resolves a vendors id and the RPC does not drop it', () => {
  assert.match(read('src/pages/accounting/ApAgingPage.jsx'), /ensureLegacyVendorId\(selectedVendor\)/)
  assert.doesNotMatch(read('supabase/migrations/209_opening_balances.sql'), /from vendors where id = p_vendor_id/)
})

test('migration 209 refuses a database that could not reverse a cancelled opening billing note', () => {
  assert.match(read('supabase/migrations/209_opening_balances.sql'), /to_regprocedure\('public\.sales_approve_void_reversal\(uuid, text\)'\) is null/)
})

test('the 209 check script never keeps its test rows', () => {
  const sql = read('supabase/tests/209_opening_balances_checks.sql')
  assert.doesNotMatch(sql, /^\s*commit\b/im)
  assert.match(sql, /raise exception 'OK: all 209 checks passed[^\n]*\n\s*end \$\$;\s*$/)
})

test('cancelling an opening payable: one RPC with the reason', async () => {
  const c = clientOf({ data: null, error: null })
  await cancelApOpening('a1', 'พิมพ์ผิด', c)
  assert.deepEqual(c.calls, [['cancel_ap_opening', { p_ap_id: 'a1', p_reason: 'พิมพ์ผิด' }]])
})
