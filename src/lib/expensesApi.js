import { supabase as defaultSupabase, fetchAll } from './supabase.js'
import { deriveExpenseRow } from './expenseFormUtils.js'
import { toast } from './toast.js'

const unwrap = ({ data, error }) => {
  if (error) throw new Error(error.message || String(error))
  return data
}

const rpc = async (client, name, args) => unwrap(await client.rpc(name, args))

export const fetchChartAccounts = async (client = defaultSupabase) =>
  unwrap(
    await client
      .from('chart_of_accounts')
      .select('account_code, account_name_th, account_category, account_type, is_active')
      .eq('is_active', true)
      .order('account_code')
  ) || []

export const createExpense = (header, items, client = defaultSupabase) =>
  rpc(client, 'create_expense', { p_header: header, p_items: items })

export const updateExpense = (id, header, items, client = defaultSupabase) =>
  rpc(client, 'update_expense', { p_id: id, p_header: header, p_items: items })

export const cancelExpense = (id, reason, client = defaultSupabase) =>
  rpc(client, 'cancel_expense', { p_id: id, p_reason: reason })

// 099: moves the books with the status; going back from paid cancels the reimbursement and payments
export const setExpenseStatus = (id, status, reason = null, client = defaultSupabase) =>
  rpc(client, 'set_expense_status', { p_id: id, p_status: status, p_reason: reason })

export const payExpense = (
  { expenseId, amount, payDate, method, paymentAccountId = null, reference = null, notes = null, slipKeys = [], advancePayer = null },
  client = defaultSupabase
) =>
  rpc(client, 'pay_expense', {
    p_expense_id: expenseId,
    p_amount: amount,
    p_pay_date: payDate,
    p_method: method,
    p_payment_account_id: paymentAccountId,
    p_reference: reference,
    p_notes: notes,
    p_slip_keys: slipKeys,
    p_advance_payer: advancePayer,
  })

// whtForm is 'WHT_3' | 'WHT_53' (required by the RPC when direct items carry WHT); approver is required when the prep is still pending
export const payPaymentPreparation = (
  { id, payDate, paymentAccountId, whtForm = null, slipKeys = null, approver = null },
  client = defaultSupabase
) =>
  rpc(client, 'pay_payment_preparation', {
    p_id: id,
    p_pay_date: payDate,
    p_payment_account_id: paymentAccountId,
    p_wht_form: whtForm,
    p_slip_keys: slipKeys,
    p_approver: approver,
  })

// voids a prep in any status except already-cancelled; a paid prep also reverses its PV/JV/WHT records (075). reason is required
export const voidPaymentPreparation = ({ id, reason }, client = defaultSupabase) =>
  rpc(client, 'void_payment_preparation', { p_id: id, p_reason: reason })

export const cancelExpensePayment = (paymentId, reason, client = defaultSupabase) =>
  rpc(client, 'cancel_expense_payment', { p_payment_id: paymentId, p_reason: reason })

// 168: one transaction, locks the EXP and refuses a second reimbursement
export const reimburseExpenseAdvance = (
  { expenseId, paymentAccountId, payDate, slipReference = null, slipKey = null, slipName = null },
  client = defaultSupabase
) =>
  rpc(client, 'reimburse_expense_advance', {
    p_expense_id: expenseId,
    p_payment_account_id: paymentAccountId,
    p_pay_date: payDate,
    p_slip_reference: slipReference,
    p_slip_key: slipKey,
    p_slip_name: slipName,
  })

export async function fetchExpenses(
  { search = '', payStatus = '', projectId = '', from = '', to = '', page = 1, pageSize = 20 } = {},
  client = defaultSupabase
) {
  const term = String(search).trim().replace(/[,()%]/g, ' ')
  let q = client.from('expenses_with_payment').select('*', { count: 'exact' })
  if (term) q = q.or(`expense_no.ilike.%${term}%,reference_no.ilike.%${term}%`)
  if (payStatus) q = q.eq('pay_status', payStatus)
  if (projectId) q = q.eq('project_id', projectId)
  if (from) q = q.gte('expense_date', from)
  if (to) q = q.lte('expense_date', to)
  const start = (Math.max(1, page) - 1) * pageSize
  const res = await q.order('expense_date', { ascending: false }).order('created_at', { ascending: false }).range(start, start + pageSize - 1)
  if (res.error) throw new Error(res.error.message || String(res.error))
  return { rows: res.data || [], total: res.count ?? 0 }
}

/** `payments`: non-cancelled payment_transactions of the EXP, or of its linked PO. */
export async function fetchExpense(id, client = defaultSupabase) {
  const [expense] = unwrap(await client.from('expenses').select('*').eq('id', id)) || []
  if (!expense) throw new Error('ไม่พบใบค่าใช้จ่าย')
  const items = unwrap(await client.from('expense_items').select('*').eq('expense_id', id).order('line_no')) || []
  const payments =
    unwrap(
      await client
        .from('payment_transactions')
        .select('*')
        .in('document_type', expense.po_id ? ['PO', 'EXP'] : ['EXP'])
        .eq('document_id', expense.po_id || id)
        .or('status.is.null,status.neq.cancelled')
        .order('created_at')
    ) || []
  return { expense, items, payments }
}

export async function fetchPoExpense(poId, client = defaultSupabase) {
  const [row] =
    unwrap(await client.from('expenses').select('*').eq('po_id', poId).neq('status', 'ยกเลิก').limit(1)) || []
  return row || null
}

export function buildExpenseFromPo(po, poItems = []) {
  return {
    header: {
      po_id: po.id,
      project_id: po.project_id ?? null,
      quotation_id: po.quotation_id ?? null,
      reference_no: po.po_no,
      vendor_id: po.vendor_id ?? null,
      contact_id: po.contact_id ?? null,
      tax_type: po.tax_type || 'vat_excluded',
    },
    items: poItems.map((i) => ({
      item_name: i.item_name,
      quantity: i.quantity,
      unit: i.unit,
      unit_price: i.unit_price,
      discount_percent: 0,
      account_code: '',
    })),
  }
}

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100

/**
 * Mirrors pay_expense (Task 5): final payment (remaining <= 0.005) takes the WHT left, else pro-rata.
 * `paidSoFar` = view `paid_amount` (sum of amount_paid + wht_amount of non-cancelled payments), optional; without it only a full-amount payment counts as final.
 */
export function previewPaymentWht({ payAmount, totalAmount, whtTotal, whtPaidSoFar = 0, paidSoFar = 0 }) {
  const left = Math.max(0, r2(whtTotal - whtPaidSoFar))
  if (!(Number(totalAmount) > 0)) return 0
  if (r2(totalAmount - paidSoFar - payAmount) <= 0.005) return left
  return Math.min(left, r2((whtTotal * payAmount) / totalAmount))
}

/** Expense rows with their real paid state (see deriveExpenseRow). Rows need is_legacy and po_id. */
export async function withPayState(rows, { vendors = [] } = {}, client = defaultSupabase) {
  const [view, tx] = await Promise.all([
    fetchAll(() => client.from('expenses_with_payment').select('id, pay_status, paid_amount')),
    fetchAll(() => client
      .from('payment_transactions')
      .select('document_type, document_id, payment_stage, payment_method, company_bank_account, amount_paid, status, slip_keys')),
  ])
  // keep the page usable, but never show unpaid-looking rows without saying why
  const readError = view.error || tx.error
  if (readError) toast(`อ่านสถานะการจ่ายเงินไม่สำเร็จ สถานะที่แสดงอาจไม่ถูกต้อง: ${readError.message}`, 'error')
  const payStatusById = Object.fromEntries((view.data || []).map((r) => [r.id, r.pay_status]))
  const paidById = Object.fromEntries((view.data || []).map((r) => [r.id, Number(r.paid_amount) || 0]))
  const txByDoc = {}
  for (const t of tx.data || []) (txByDoc[t.document_id] ||= []).push(t)
  return {
    payStatusById,
    paidById,
    rows: (rows || []).map((e) => deriveExpenseRow(e, {
      payStatus: payStatusById[e.id],
      // a PO-linked EXP is paid through its PO
      payments: tx.error ? null : [...(txByDoc[e.id] || []), ...(e.po_id ? txByDoc[e.po_id] || [] : [])],
      vendors,
    })),
  }
}

/** 104: replace an expense's planned installments and its reminder channel. rows = [{ due_date, amount, note }] */
export async function savePaymentSchedule(expenseId, { channel = null, rows = [], contractorTrade = null, payee = {} }, client = defaultSupabase) {
  // 119/120 columns are only sent when filled, so saves without them work before those migrations
  const patch = channel === 'contractor' ? { pay_reminder: channel, contractor_trade: contractorTrade } : { pay_reminder: channel }
  for (const k of ['payee_bank_name', 'payee_bank_account_no', 'billing_date']) if (payee[k]?.trim?.()) patch[k] = payee[k].trim()
  unwrap(await client.from('expenses').update(patch).eq('id', expenseId))
  unwrap(await client.from('expense_payment_schedules').delete().eq('expense_id', expenseId))
  if (rows.length) {
    unwrap(
      await client.from('expense_payment_schedules').insert(
        rows.map((r, i) => ({ expense_id: expenseId, seq: i + 1, due_date: r.due_date, amount: Number(r.amount), note: r.note || null }))
      )
    )
  }
}

/**
 * Adds payment_schedule and paid_amount to expense rows for reminders.
 * shortcut: a read error (e.g. 104 not applied) leaves rows without schedules, so reminders fall back to due_date.
 */
export async function withPaymentSchedules(rows, client = defaultSupabase) {
  const [sched, paid, chan] = await Promise.all([
    fetchAll(() => client.from('expense_payment_schedules').select('expense_id, seq, due_date, amount')),
    fetchAll(() => client.from('expenses_with_payment').select('id, paid_amount')),
    fetchAll(() => client.from('expenses').select('id, pay_reminder').not('pay_reminder', 'is', null)),
  ])
  const byExp = {}
  for (const s of sched.error ? [] : sched.data || []) (byExp[s.expense_id] ||= []).push(s)
  const paidById = Object.fromEntries((paid.error ? [] : paid.data || []).map((r) => [r.id, Number(r.paid_amount) || 0]))
  const chanById = Object.fromEntries((chan.error ? [] : chan.data || []).map((r) => [r.id, r.pay_reminder]))
  return (rows || []).map((e) => ({
    ...e,
    pay_reminder: chanById[e.id] ?? e.pay_reminder ?? null,
    payment_schedule: byExp[e.id] || [],
    paid_amount: paidById[e.id] ?? e.paid_amount ?? 0,
  }))
}
