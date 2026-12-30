import { matchesAccountingDateFilter } from './accountingDateFilter.js'
import { localYmd } from './dates.js'
import { fmtDateTime } from './purchasing.js'
import { loanEvents } from './stockLoans.js'
import { supabase, fetchAll } from './supabase.js'

// คอลัมน์ที่ issueRecord ใช้ (ศูนย์ประวัติ และประวัติใต้ฟอร์มเบิกของ)
export const ISSUE_COLUMNS =
  'id, issue_no, issue_date, notes, created_at, issue_target, issue_reason, target_location, approval_status, approved_at, reject_reason, requested_by, projects(id, project_code, project_name), issuer:profiles!issued_by(full_name), approver:profiles!approved_by(full_name), stock_issue_items(quantity, unit_cost, inventory_items(id, item_name, unit, item_code))'

const newestFirst = (table, cols) => fetchAll(() => supabase.from(table).select(cols).order('created_at', { ascending: false }))

/** ใบเบิกทั้งหมด ใหม่สุดก่อน -> { data, error } (คิวรีสำรองเมื่อ schema ยังไม่ครบ) */
export async function fetchIssues() {
  const res = await newestFirst('stock_issues', ISSUE_COLUMNS)
  if (!res.error) return res
  console.warn('Stock issues primary query warning, fallback query:', res.error)
  return newestFirst('stock_issues', 'id, issue_no, issue_date, notes, created_at, projects(id, project_code, project_name), stock_issue_items(quantity, unit_cost, inventory_items(id, item_name, unit, item_code))')
}

/** คืนของ / ตัดชำรุด / ปรับยอดทั้งหมด ใหม่สุดก่อน -> { data, error } */
export async function fetchAdjustments() {
  const cols = 'id, adj_no, qty_before, qty_after, unit_cost, reason, created_at, source_project_id, item_id, inventory_items(id, item_code, item_name, unit)'
  const res = await newestFirst('stock_adjustments', `${cols}, projects:source_project_id(id, project_code, project_name)`)
  return res.error ? newestFirst('stock_adjustments', cols) : res
}

/** แถว stock_issues -> รายการที่ตารางประวัติและ IssueDetailModal ใช้ */
export function issueRecord(r) {
  const itemsList = r.stock_issue_items || []
  const resolveLineCost = (i) =>
    Number(i.unit_cost || 0)
  const totalAmount = itemsList.reduce(
    (s, i) => s + Number(i.quantity || 0) * resolveLineCost(i),
    0
  )

  // Analyze target
  let targetType = r.issue_target || 'project'
  if (!r.issue_target) {
    if (r.notes && (r.notes.includes('ลูกค้า') || r.notes.includes('งานขาย'))) targetType = 'customer'
    else if (r.notes && r.notes.includes('ออฟฟิศ')) targetType = 'office'
    else if (r.notes && r.notes.includes('หน้างาน')) targetType = 'site'
  }

  const createdAt = new Date(r.created_at || r.issue_date || Date.now())
  return {
    id: `iss-${r.id}`,
    rawId: r.id,
    kind: 'issue',
    code: r.issue_no || 'ISSUE',
    approvalStatus: r.approval_status || 'อนุมัติแล้ว',
    requestedBy: r.requested_by || null,
    approverName: r.approver?.full_name || null,
    approvedAt: r.approved_at || null,
    rejectReason: r.reject_reason || null,
    createdAt,
    dateStr: localYmd(createdAt), // same day as the row shows; the raw timestamp is UTC (yesterday before 07:00)
    dateTimeStr: r.created_at ? fmtDateTime(r.created_at) : (r.issue_date || '-'),
    projectId: r.projects?.id || null,
    projectCode: r.projects?.project_code || '',
    projectName: r.projects?.project_name || '',
    targetType,
    targetLocation: r.target_location || '',
    reason: r.issue_reason || '',
    notes: r.notes || '',
    userName: r.issuer?.full_name || 'เจ้าหน้าที่สโตร์',
    items: itemsList.map((i) => {
      const uc = resolveLineCost(i)
      return {
        id: i.inventory_items?.id,
        name: i.inventory_items?.item_name || 'พัสดุ',
        code: i.inventory_items?.item_code || '',
        unit: i.inventory_items?.unit || '',
        quantity: Math.round(Number(i.quantity) || 0),
        unitCost: uc,
        totalCost: Number(i.quantity || 0) * uc,
      }
    }),
    totalAmount,
  }
}

/** แถว stock_adjustments -> รายการประวัติ: เพิ่มสต็อก = คืนของ, ลดสต็อก = ตัดชำรุด/ปรับยอด */
export function adjustmentRecord(a) {
  const isReturn = Number(a.qty_after) > Number(a.qty_before) || Boolean(a.reason && a.reason.includes('คืนของ'))
  const diffQty = Math.abs(Number(a.qty_after || 0) - Number(a.qty_before || 0))
  const unitCost = Number(a.unit_cost || 0)
  const totalAmount = diffQty * unitCost

  // Detect origin from reason string or project
  let targetType = 'project'
  if (a.projects) targetType = 'project'
  else if (a.reason && a.reason.includes('ออฟฟิศ')) targetType = 'office'
  else if (a.reason && a.reason.includes('หน้างาน')) targetType = 'site'

  const createdAt = new Date(a.created_at || Date.now())
  return {
    id: `adj-${a.id}`,
    kind: isReturn ? 'return' : 'adjust',
    code: a.adj_no || 'ADJ',
    createdAt,
    dateStr: localYmd(createdAt),
    dateTimeStr: a.created_at ? fmtDateTime(a.created_at) : '-',
    projectId: a.projects?.id || null,
    projectCode: a.projects?.project_code || '',
    projectName: a.projects?.project_name || '',
    targetType,
    targetLocation: '',
    reason: a.reason || '',
    notes: a.reason || '',
    userName: a.creator?.full_name || 'เจ้าหน้าที่สโตร์',
    qtyBefore: Math.round(Number(a.qty_before) || 0),
    qtyAfter: Math.round(Number(a.qty_after) || 0),
    diffQty: Math.round(diffQty),
    unitCost,
    items: a.inventory_items ? [{
      id: a.inventory_items.id,
      name: a.inventory_items.item_name || 'พัสดุ',
      code: a.inventory_items.item_code || '',
      unit: a.inventory_items.unit || '',
      quantity: Math.round(diffQty),
      unitCost,
      totalCost: totalAmount,
    }] : [],
    totalAmount,
  }
}

/** loanView rows -> one record per action (borrow, lend, return, loss); items saved together share it. No value: a loan is not a cost. */
export function loanRecords(views) {
  return views.flatMap((v) => {
    const byAction = new Map()
    for (const e of loanEvents([v])) {
      const key = [e.label, e.date, e.at, e.cancelled, e.notes].join('|')
      if (!byAction.has(key)) {
        byAction.set(key, {
          id: `loan-${e.key}`,
          kind: 'loan',
          label: e.label,
          code: e.loan_no,
          party: e.party_name || '',
          cancelled: e.cancelled,
          createdAt: new Date(e.at || e.date),
          dateStr: e.date,
          dateTimeStr: new Date(`${e.date}T00:00:00`).toLocaleDateString('th-TH', { dateStyle: 'medium' }),
          projectId: v.project_id || null,
          projectCode: v.projects?.project_code || '',
          projectName: v.projects?.project_name || '',
          reason: '',
          notes: e.notes || '',
          userName: e.by || '',
          items: [],
          totalAmount: null,
        })
      }
      byAction.get(key).items.push({
        id: e.key, name: e.item?.item_name || 'พัสดุ', code: e.item?.item_code || '', unit: e.item?.unit || '', quantity: e.qty,
      })
    }
    return [...byAction.values()]
  })
}

const KIND_LABEL = { issue: 'เบิกของ', return: 'คืนของ', adjust: 'ตัดชำรุด / ปรับยอด' }
export const historyLabel = (r) => r.label || KIND_LABEL[r.kind]

const ISSUE_STATUS = { 'รออนุมัติ': 'waiting_approval', 'ไม่อนุมัติ': 'rejected', 'ยกเลิก': 'cancelled' }
/** Key for StatusBadge, or null when the record has no status of its own. */
export const historyStatus = (r) =>
  r.kind === 'issue' ? ISSUE_STATUS[r.approvalStatus] || 'approved' : r.cancelled ? 'cancelled' : null
export const historyStatusText = (r) => (r.kind === 'issue' ? r.approvalStatus : r.cancelled ? 'ยกเลิก' : '')

const TARGET = { customer: 'งานขาย', office: 'ออฟฟิศ', site: 'หน้างาน' }
/** Where the goods went to or came from, in one line. */
export function historyPlace(r) {
  const project = [r.projectCode, r.projectName].filter(Boolean).join(' ')
  if (r.kind === 'loan') return [r.party, project].filter(Boolean).join(' · ') || '-'
  return project || [TARGET[r.targetType] || 'ส่วนกลาง', r.targetLocation].filter(Boolean).join(' · ')
}

/** ประเภทปลายทาง/ต้นทาง สำหรับตัวกรอง (ใบยืมไม่มี) */
export const HISTORY_PLACES = [['project', 'โครงการ'], ['customer', 'งานขาย'], ['office', 'ออฟฟิศ'], ['site', 'หน้างาน'], ['central', 'ส่วนกลาง']]
export const historyPlaceKind = (r) =>
  r.kind === 'loan' ? null : r.projectName ? 'project' : TARGET[r.targetType] ? r.targetType : 'central'

export const HISTORY_SORTS = [
  { value: 'date_desc', label: 'วันที่ (ใหม่ ไป เก่า)' },
  { value: 'date_asc', label: 'วันที่ (เก่า ไป ใหม่)' },
  { value: 'code_desc', label: 'เลขที่ (มาก ไป น้อย)' },
  { value: 'code_asc', label: 'เลขที่ (น้อย ไป มาก)' },
  { value: 'amount_desc', label: 'มูลค่า (มาก ไป น้อย)' },
  { value: 'amount_asc', label: 'มูลค่า (น้อย ไป มาก)' },
]
const byDate = (a, b) => a.dateStr.localeCompare(b.dateStr) || a.createdAt - b.createdAt
const COMPARE = {
  date: byDate,
  code: (a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }),
  amount: (a, b) => (a.totalAmount || 0) - (b.totalAmount || 0),
}

/** kind: ประเภทของรายการ หรือ pending = ใบเบิกรออนุมัติ, back = คืนของ + ตัดชำรุด (งานหน้าเดียวกัน) */
export const ofKind = (records, kind) =>
  !kind || kind === 'all' ? records : records.filter((r) => (
    kind === 'pending' ? r.kind === 'issue' && r.approvalStatus === 'รออนุมัติ' : kind === 'back' ? r.kind === 'return' || r.kind === 'adjust' : r.kind === kind
  ))

/** `date` = AccountingDateFilter value. */
export function filterHistory(records, { kind = 'all', projectId = '', date, search = '', sort = 'date_desc' } = {}) {
  const q = search.trim().toLowerCase()
  const [key, dir] = sort.split('_')
  const compare = COMPARE[key] || byDate
  return ofKind(records, kind)
    .filter((r) => (!projectId || r.projectId === projectId)
      && matchesAccountingDateFilter(r.dateStr, date)
      && (!q || [r.code, historyPlace(r), r.notes, r.reason, ...r.items.flatMap((i) => [i.name, i.code])].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => (dir === 'asc' ? compare(a, b) : compare(b, a)))
}

/** Value per kind. ใบที่ไม่อนุมัติไม่ได้ตัดสต็อก ใบที่ยกเลิก (162) คืนสต็อกแล้ว จึงไม่นับ */
export function historyTotals(records) {
  const sum = { issue: 0, return: 0, adjust: 0 }
  for (const r of records) {
    if (r.kind === 'loan' || ['ไม่อนุมัติ', 'ยกเลิก'].includes(r.approvalStatus)) continue
    sum[r.kind] += r.totalAmount
  }
  return sum
}
