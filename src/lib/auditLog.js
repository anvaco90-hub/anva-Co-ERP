import { supabase } from './supabase.js'

// Thai labels for the tables migration 157 audits (also the page's document-type filter).
export const AUDIT_TABLE_LABEL = {
  projects: 'โครงการ',
  boqs: 'BOQ',
  quotations: 'ใบเสนอราคา',
  sales_invoices: 'ใบแจ้งหนี้/ใบวางบิล',
  tax_receipts: 'ใบกำกับภาษี/ใบเสร็จ',
  credit_notes: 'ใบลดหนี้',
  delivery_notes: 'ใบส่งของ',
  purchase_requisitions: 'ใบขอซื้อ',
  purchase_orders: 'ใบสั่งซื้อ',
  goods_receipts: 'ใบรับของ',
  expenses: 'ค่าใช้จ่าย',
  payment_transactions: 'รายการรับ/จ่ายเงิน',
  payment_preparations: 'เตรียมจ่ายเงิน',
  stock_issues: 'ใบเบิกสินค้า',
  stock_adjustments: 'ใบปรับปรุงสต็อก',
  stock_loans: 'ใบยืม-คืน', // migration 244
  stock_loan_items: 'รายการยืม',
  stock_loan_returns: 'รายการคืน',
  inventory_items: 'สินค้า',
  journal_entries: 'สมุดรายวัน',
  tax_records: 'รายการภาษี',
  company_assets: 'สินทรัพย์',
  retention_guarantees: 'เงินประกันผลงาน',
  daily_labor_sheets: 'ค่าแรงรายวัน',
  fleet_card_expenses: 'ฟีดการ์ด',
  payroll_entries: 'เงินเดือน',
  contacts: 'ผู้ติดต่อ',
  chart_of_accounts: 'ผังบัญชี',
  accounting_period_locks: 'ล็อกงวดบัญชี', // migration 165
}

export const AUDIT_ACTION_LABEL = {
  INSERT: 'สร้าง',
  UPDATE: 'แก้ไข',
  DELETE: 'ลบ',
  CANCEL: 'ยกเลิก',
  REVERSE: 'กลับรายการ',
}

const IGNORED =new Set(['updated_at', 'updated_by'])
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** Field-level diff of an audit row. UPDATE: changed keys only (minus updated_at/updated_by); INSERT/DELETE: []. */
export function describeAuditChange(row) {
  if (row?.action !== 'UPDATE') return []
  const from = row.old_row ?? {}
  const to = row.new_row ?? {}
  const keys = [...new Set([...Object.keys(from), ...Object.keys(to)])]
  return keys
    .filter((k) => !IGNORED.has(k) && !same(from[k], to[k]))
    .map((k) => ({ field: k, from: from[k], to: to[k] }))
}

/** One page of `audit_log_all` (new trigger log + old purchase_audit_log), newest first. from/to are local YYYY-MM-DD, inclusive. */
export async function fetchAuditLog({ from, to, userId, action, table, docNo, page = 1, pageSize = 50 } = {}) {
  let q = supabase.from('audit_log_all').select('*', { count: 'exact' })
  if (from) q = q.gte('at', new Date(`${from}T00:00:00`).toISOString())
  if (to) {
    const end = new Date(`${to}T00:00:00`)
    end.setDate(end.getDate() + 1)
    q = q.lt('at', end.toISOString())
  }
  if (userId) q = q.eq('user_id', userId)
  if (action) q = q.eq('action', action)
  if (table) q = q.eq('table_name', table)
  if (docNo) q = q.ilike('doc_no', `%${docNo}%`)
  const start = (page - 1) * pageSize
  const { data, error, count } = await q.order('at', { ascending: false }).range(start, start + pageSize - 1)
  if (error) throw error
  return { rows: data ?? [], total: count ?? 0 }
}
