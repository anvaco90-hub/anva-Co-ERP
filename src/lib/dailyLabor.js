// Daily / temporary labor sheets: days or hours worked x rate per line (daily_rate = rate per pay_unit, 236).
// A worker who moves between sites gets one line per site and date range.
import { matchesAccountingDateFilter } from './accountingDateFilter.js'

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

/** Inclusive day count between two ISO dates; 0 when missing or reversed. */
export function workDays(startIso, endIso) {
  if (!startIso || !endIso) return 0
  const d = Math.round((Date.parse(endIso) - Date.parse(startIso)) / 86400000) + 1
  return d > 0 ? d : 0
}

/** The day after an ISO date; '' when missing. */
export const nextDay = (iso) => (iso ? new Date(Date.parse(iso) + 86400000).toISOString().slice(0, 10) : '')

/** Days used for pay: a typed override (days off excluded) wins over the date range. */
export const lineDays = (l) => (l.days !== '' && l.days != null ? Number(l.days) || 0 : workDays(l.start_date, l.end_date))
export const isHourly = (l) => l.pay_unit === 'hour'
/** Paid quantity in the line's unit: hours or days. */
export const lineQty = (l) => (isHourly(l) ? Number(l.hours) || 0 : lineDays(l))
export const lineUnit = (l) => (isHourly(l) ? 'ชม.' : 'วัน')
export const lineAmount = (l) => r2(lineQty(l) * (Number(l.daily_rate) || 0))

/** Sheet totals; viaLead = lines paid in one transfer to the lead worker. */
export function laborTotals(lines = []) {
  let total = 0
  let viaLead = 0
  let viaLeadWorkers = new Set()
  for (const l of lines) {
    const a = lineAmount(l)
    total = r2(total + a)
    if (l.pay_via_lead) {
      viaLead = r2(viaLead + a)
      if (l.worker_name?.trim()) viaLeadWorkers.add(l.worker_name.trim())
    }
  }
  return { total, viaLead, direct: r2(total - viaLead), viaLeadCount: viaLeadWorkers.size }
}

export function validateLaborLines(lines = []) {
  const errors = []
  if (!lines.length) errors.push('ต้องมีอย่างน้อย 1 รายการ')
  if (lines.some((l) => !l.worker_name?.trim())) errors.push('กรุณาระบุชื่อทุกรายการ')
  if (lines.some((l) => !l.start_date || !l.end_date || workDays(l.start_date, l.end_date) === 0))
    errors.push('วันที่เริ่ม-สิ้นสุดไม่ถูกต้อง')
  if (lines.some((l) => !(Number(l.daily_rate) > 0))) errors.push('อัตราค่าแรงต้องมากกว่า 0')
  if (lines.some((l) => !isHourly(l) && lineDays(l) > workDays(l.start_date, l.end_date))) errors.push('จำนวนวันทำงานเกินช่วงวันที่')
  if (lines.some((l) => isHourly(l) && !(lineQty(l) > 0))) errors.push('กรุณาระบุจำนวนชั่วโมง')
  if (lines.some((l) => isHourly(l) && lineQty(l) > 24 * workDays(l.start_date, l.end_date))) errors.push('จำนวนชั่วโมงเกินช่วงวันที่')
  return { ok: errors.length === 0, errors }
}

/**
 * WHT at rate %, one group per worker (one ภ.ง.ด.3 line per person), split over the worker's projects:
 * parts sum exactly to the worker's WHT (rounding remainder on the largest part).
 * home = project carrying the worker's tax record. Line amounts: amount if stored, else computed.
 */
export function laborWhtGroups(lines = [], rate = 0) {
  const groups = new Map()
  for (const l of lines) {
    const name = (l.worker_name || '').trim() || 'ไม่ระบุชื่อ'
    const g = groups.get(name) || { name, base: 0, lead: 0, parts: new Map() }
    const a = l.amount != null ? Number(l.amount) : lineAmount(l)
    const pid = l.project_id || ''
    g.base = r2(g.base + a)
    if (l.pay_via_lead) g.lead = r2(g.lead + a)
    g.parts.set(pid, r2((g.parts.get(pid) || 0) + a))
    groups.set(name, g)
  }
  return [...groups.values()].map((g) => {
    const wht = r2((g.base * (Number(rate) || 0)) / 100)
    const parts = [...g.parts.entries()]
      .map(([project_id, base]) => ({ project_id, base, wht: g.base ? r2((wht * base) / g.base) : 0 }))
      .sort((a, b) => b.base - a.base)
    if (parts.length) parts[0].wht = r2(parts[0].wht + wht - parts.reduce((s, p) => s + p.wht, 0))
    return { name: g.name, base: g.base, lead: g.lead, wht, parts, home: parts[0]?.project_id ?? '' }
  })
}

/** Total WHT and net (match the JV); leadNet = the lead-transfer part, its WHT share taken per worker. */
export function laborWht(lines = [], rate = 0) {
  const groups = laborWhtGroups(lines, rate)
  const total = r2(groups.reduce((s, g) => s + g.base, 0))
  const wht = r2(groups.reduce((s, g) => s + g.wht, 0))
  const lead = r2(groups.reduce((s, g) => s + g.lead, 0))
  const leadWht = r2(groups.reduce((s, g) => s + (g.base ? r2((g.wht * g.lead) / g.base) : 0), 0))
  return { wht, net: r2(total - wht), leadNet: r2(lead - leadWht) }
}

/**
 * Pay history: one row per line of the paid sheets, newest first, and the total before withholding tax.
 * payDate = the sheet's paid date; sheets saved before 118 have none and use the line's last work day.
 */
export function laborHistory(sheets = [], { dateFilter, query = '', projectId = '', unit = '' } = {}) {
  const t = query.trim().toLowerCase()
  const rows = sheets
    .filter((s) => s.status === 'จ่ายแล้ว')
    .flatMap((s) => (s.daily_labor_lines || []).map((l) => ({ ...l, sheet: s, payDate: s.paid_date || l.end_date, paid: l.amount != null ? Number(l.amount) : lineAmount(l) })))
    .filter((r) => matchesAccountingDateFilter(r.payDate, dateFilter)
      && (!projectId || r.project_id === projectId)
      && (!unit || (r.pay_unit || 'day') === unit)
      && (!t || [r.worker_name, r.position, r.work_detail, r.sheet.title].some((v) => String(v || '').toLowerCase().includes(t))))
    .sort((a, b) => String(b.payDate).localeCompare(String(a.payDate)) || a.worker_name.localeCompare(b.worker_name, 'th'))
  return { rows, total: r2(rows.reduce((sum, r) => sum + r.paid, 0)), people: new Set(rows.map((r) => r.worker_name)).size }
}
