import { toast } from './toast.js'

// Spec: docs/superpowers/specs/2026-12-07-role-permissions-design.md
// The manager (who also does HR work) uses the 'management' role; admin can do everything.
const ALL = ['management', 'accounting', 'purchasing', 'store']

export const WRITE_ROLES = {
  projects: ['management', 'purchasing'],
  quotations: ALL,
  sales_docs: ['management', 'accounting'],
  purchasing: ALL,
  stock_issue: ['purchasing', 'store'],
  stock_master: ['store'],
  expenses: ['management', 'accounting', 'purchasing'],
  accounting: ['management', 'accounting'],
  hr: ['management'],
}

export const MODULES = Object.keys(WRITE_ROLES)

export const STOCK_APPROVER_ROLES = ['admin', 'management', 'purchasing', 'store']

export const DENIED_MESSAGE = 'คุณมีสิทธิ์ดูอย่างเดียว'

/** May this role create/edit/delete in this module? An unknown module is denied, admin included, so typos show up. */
export const can = (role, module) =>
  MODULES.includes(module) && (role === 'admin' || WRITE_ROLES[module].includes(role))

export const canView = (role, module) =>
  module === 'hr' ? can(role, 'hr') : MODULES.includes(module) && (role === 'admin' || ALL.includes(role))

export function requireWrite(role, module) {
  const ok = can(role, module)
  if (!ok) toast(DENIED_MESSAGE, 'error')
  return ok
}

export const PURCHASING_PO_ONLY_MESSAGE = 'ฝ่ายจัดซื้อบันทึกได้เฉพาะค่าใช้จ่ายที่สร้างจาก PO'

/** An expense without a PO: purchasing is refused by the database too (expense_check_role, migration 058). */
export function requireExpenseWithoutPo(role) {
  if (role !== 'purchasing') return requireWrite(role, 'expenses')
  toast(PURCHASING_PO_ONLY_MESSAGE, 'error')
  return false
}

export const errorMessage = (err) =>
  err?.code === '42501' ? DENIED_MESSAGE : (err?.message ?? String(err))
