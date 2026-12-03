import { supabase as defaultSupabase } from './supabase.js'

const unwrap = ({ data, error }) => {
  if (error) throw error
  return data
}

// Phase 1 only; phase 2 roles are added in Task 12.
export const ROLE_DEFS = [
  { key: 'ap_trade', label: 'เจ้าหนี้การค้า', category: 'Liability', defaultCode: '2110-01', phase: 1 },
  { key: 'input_vat', label: 'ภาษีซื้อ', category: 'Asset', defaultCode: '1150-01', phase: 1 },
  { key: 'wht_payable_pnd3', label: 'ภาษีหัก ณ ที่จ่ายค้างจ่าย (ภ.ง.ด.3)', category: 'Liability', defaultCode: '2120-01', phase: 1 },
  { key: 'wht_payable_pnd53', label: 'ภาษีหัก ณ ที่จ่ายค้างจ่าย (ภ.ง.ด.53)', category: 'Liability', defaultCode: '2120-02', phase: 1 },
  { key: 'advance_deposit', label: 'เงินจ่ายล่วงหน้า/มัดจำ', category: 'Asset', defaultCode: '1170-01', phase: 1 },
  { key: 'employee_advance_payable', label: 'เงินสำรองจ่ายพนักงานรอคืน', category: 'Liability', defaultCode: '2160-01', phase: 1 },
  { key: 'retention_payable', label: 'เงินประกันผลงานค้างจ่าย', category: 'Liability', defaultCode: '2140-01', phase: 1 },
  { key: 'default_expense', label: 'ค่าใช้จ่ายตั้งต้น', category: 'Expense', defaultCode: '5270-01', phase: 1 },
]

export function validateRoleAssignment(roleKey, account) {
  const def = ROLE_DEFS.find((r) => r.key === roleKey)
  if (!def) return 'ไม่พบบทบาทบัญชีนี้'
  if (!account?.is_active) return 'บัญชีนี้ปิดใช้งานอยู่'
  if (account.account_category !== def.category) return `บทบาทนี้ต้องใช้บัญชีหมวด ${def.category}`
  return ''
}

const ROLE_SELECT = 'role_key, label, account_id, chart_of_accounts(account_code, account_name_th)'

export async function fetchAccountRoles(client = defaultSupabase) {
  const rows = unwrap(await client.from('accounting_account_roles').select(ROLE_SELECT)) || []
  return rows.map((r) => ({
    role_key: r.role_key,
    label: r.label,
    account_id: r.account_id,
    account_code: r.chart_of_accounts?.account_code ?? null,
    account_name_th: r.chart_of_accounts?.account_name_th ?? null,
  }))
}

let roleCodesCache = null // shortcut: per-client not keyed, fine for the single app client

export function invalidateRoleCodes() {
  roleCodesCache = null
}

export async function getRoleCodes(client = defaultSupabase) {
  if (!roleCodesCache) {
    const rows = await fetchAccountRoles(client)
    roleCodesCache = Object.fromEntries(rows.map((r) => [r.role_key, r.account_code]))
  }
  return roleCodesCache
}

export async function saveAccountRole(roleKey, accountId, client = defaultSupabase) {
  unwrap(
    await client
      .from('accounting_account_roles')
      .update({ account_id: accountId, updated_at: new Date().toISOString() })
      .eq('role_key', roleKey)
  )
  invalidateRoleCodes()
}

const PAY_SELECT =
  'id, account_id, kind, display_name, bank_name, account_no, is_active, sort_order, chart_of_accounts(account_code)'

export async function fetchPaymentAccounts({ activeOnly = true } = {}, client = defaultSupabase) {
  let q = client.from('company_payment_accounts').select(PAY_SELECT)
  if (activeOnly) q = q.eq('is_active', true)
  const rows = unwrap(await q.order('sort_order', { ascending: true })) || []
  return rows.map(({ chart_of_accounts, sort_order, ...r }) => ({
    ...r,
    account_code: chart_of_accounts?.account_code ?? null,
  }))
}

export async function savePaymentAccount(row, client = defaultSupabase) {
  const { id, account_code, ...fields } = row // account_code is derived from the COA join
  const t = client.from('company_payment_accounts')
  unwrap(await (id ? t.update(fields).eq('id', id) : t.insert(fields)))
}

export async function deactivatePaymentAccount(id, client = defaultSupabase) {
  unwrap(await client.from('company_payment_accounts').update({ is_active: false }).eq('id', id))
}
