// Which documents must be cancelled before a cancel can go through, and cancelling them together with it.
// The list and the work are cancel_plan / cancel_with_blockers (migration 231). A failed lookup shows no window, so the
// page keeps showing the database's own message.
import { supabase as defaultSupabase } from './supabase.js'
import { cancelChainDialog } from './confirmDialog.js'
import { DOC_TYPE_LABEL } from './docTypeLabels.js'
import { documentPath, formatLinkLine } from './documentLinks.js'
import { rpcErrorText } from './rpcErrors.js'

const query = (params) => new URLSearchParams(params).toString()
// PO, PR and PV keep English codes in the database
const STATUS_LABEL = { active: 'จ่ายแล้ว', open: 'รอรับของ', partial: 'รับบางส่วน', received: 'รับครบแล้ว' }

function toItem(r) {
  const item = { id: r.id, parentId: r.parent ?? null, locked: r.locked, note: r.note || '' }
  if (r.type === 'WT') {
    return {
      ...item,
      text: `หัก ณ ที่จ่าย ${r.no} (${r.status}) ให้ปลดล็อกเป็น "รอยื่นภาษี" ก่อน`,
      to: `/expenses/withholding-tax?${query({ year: r.year, month: r.month, q: r.no })}`,
    }
  }
  if (r.type === 'POTAX') {
    return {
      ...item,
      text: `ภาษีซื้อของ ${r.no} ยื่นเดือน ${r.status} แล้ว ให้ยกเลิกการยื่นก่อน`,
      to: `/accounting/po-tax-filing?${query({ view: 'all', q: r.no })}`,
    }
  }
  const link = { doc_type: r.type, doc_id: r.id, doc_no: r.no, status: STATUS_LABEL[r.status] ?? r.status }
  return {
    ...item,
    note: r.amount ? `ยอด ${Number(r.amount).toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท` : item.note,
    text: formatLinkLine(link),
    to: documentPath(link, r.po_id ? { type: 'PO', id: r.po_id } : undefined),
  }
}

/** `status`: for an expense, the status to go back to instead of cancelling it. @returns {Promise<{items, refusal}|null>} null = lookup failed. */
export async function fetchCancelPlan({ type, ids, status = null }, client = defaultSupabase) {
  try {
    const { data, error } = await client.rpc('cancel_plan', { p_type: type, p_ids: ids, p_status: status })
    if (error) throw error
    return { items: (data?.rows || []).map(toItem), refusal: data?.refusal || '' }
  } catch (e) {
    console.warn('cancel_plan', type, e)
    return null
  }
}

/** Everything in the plan can be cancelled from the window. */
export const canCancelTogether = (plan) => plan.items.length > 0 && !plan.refusal && !plan.items.some((i) => i.locked)

/** Ticking a document ticks what blocks it; unticking one unticks the documents that need it cancelled. */
export function toggleTicked(items, ticked, id) {
  const next = new Set(ticked)
  if (next.has(id)) {
    for (let at = id; at; at = items.find((i) => i.id === at)?.parentId) next.delete(at)
    return next
  }
  const add = (at) => { next.add(at); items.filter((i) => i.parentId === at).forEach((i) => add(i.id)) }
  add(id)
  return next
}

const openDialog = ({ type, ids, status = null, subject, plan, reason = '' }, client) =>
  cancelChainDialog({
    subject,
    ...plan,
    canCancel: canCancelTogether(plan),
    reason,
    onConfirm: async (why, ticked) => {
      const { error } = await client.rpc('cancel_with_blockers', { p_type: type, p_ids: ids, p_reason: why, p_ticked: ticked, p_status: status })
      if (error) throw new Error(rpcErrorText(error))
    },
  })

/**
 * Opens the window when something blocks the cancel. `error`: the refusal already shown by the page.
 * @returns {Promise<false|'shown'|'cancelled'>} false = nothing to show; 'cancelled' = the document itself is cancelled too.
 */
export async function showCancelBlockers({ type, id, docNo, error, reason, status }, client = defaultSupabase) {
  const plan = await fetchCancelPlan({ type, ids: [id], status }, client)
  if (!plan || (!plan.items.length && (error || !plan.refusal))) return false
  const subject = docNo || DOC_TYPE_LABEL[type] || 'รายการจ่ายเงิน'
  return (await openDialog({ type, ids: [id], status, subject, plan, reason }, client)) ? 'cancelled' : 'shown'
}

/**
 * For several refused documents of one type: one window for all that can be cancelled with their blockers. When none can,
 * the window lists what to handle. `onFailed` gets the rows left out of the window. @returns {Promise<boolean>} true = cancelled.
 */
export async function showBulkCancelBlockers({ type, rows, reason, onFailed }, client = defaultSupabase) {
  const plans = []
  // one at a time: each plan tries the cancel, and two at once would wait on the same preparation
  for (const row of rows) plans.push({ row, plan: await fetchCancelPlan({ type, ids: [row.id] }, client) })
  const together = plans.filter((p) => p.plan && canCancelTogether(p.plan))
  const inWindow = together.length ? together : plans.filter((p) => p.plan?.items.length)
  const failed = plans.filter((p) => !inWindow.includes(p)).map((p) => p.row)
  if (failed.length) onFailed(failed)
  if (!inWindow.length) return false
  const ids = inWindow.map((p) => p.row.id)
  const plan = ids.length > 1 ? await fetchCancelPlan({ type, ids }, client) : inWindow[0].plan
  if (!plan) {
    onFailed(inWindow.map((p) => p.row))
    return false
  }
  return openDialog({ type, ids, subject: inWindow.map((p) => p.row.docNo).join(', '), plan, reason }, client)
}
