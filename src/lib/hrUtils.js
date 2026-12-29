import { round2 } from './tax.js'
import { localToday } from './dates.js'

export const LEAVE_TYPE_LABELS = {
  sick: 'ลาป่วย',
  personal: 'ลากิจ',
  annual: 'ลาพักร้อน',
  ceremony: 'ลาแต่งงาน / รับปริญญา',
  resign: 'ลาออกจากงาน',
}

/** สิทธิ์ลาต่อปี (วัน) ตามกติกาบริษัท ใช้เท่ากันทุกคน; คอลัมน์ *_leave_quota ใน employees ไม่ได้ใช้แล้ว */
export const LEAVE_QUOTAS = { personal: 3, annual: 6, sick: 30, ceremony: 7 }

export const isDailyWage = (employee) => employee?.employment_type === 'daily'

/** employees.salary คืออัตราค่าจ้าง: ต่อเดือน หรือต่อวันของพนักงานรายวัน (234) */
export const wageUnit = (employee) => (isDailyWage(employee) ? 'บาท/วัน' : 'บาท/เดือน')

/** ช่วงวันที่ของใบลา; ใบลาออกมีแค่วันที่มีผล */
export const leaveSpan = (l, format = (d) => d) =>
  (l?.leave_type === 'resign' ? `มีผล ${format(l.start_date)}` : `${format(l?.start_date)} ถึง ${format(l?.end_date)}`)

export const LEAVE_STATUS_META = {
  pending: { label: 'รออนุมัติ', tone: 'amber' },
  // old two-step leaves only: HR approval alone is final now
  manager_approved: { label: 'หัวหน้าอนุมัติแล้ว (รอ HR)', tone: 'sky' },
  approved: { label: 'อนุมัติแล้ว', tone: 'emerald' },
  rejected: { label: 'ไม่อนุมัติ', tone: 'rose' },
}

export const DEFAULT_HR_DEPARTMENTS = [
  { dept_code: 'ENG', dept_name: 'วิศวกรรมและโครงการ' },
  { dept_code: 'ACC', dept_name: 'บัญชีและการเงิน' },
  { dept_code: 'PUR', dept_name: 'จัดซื้อ' },
  { dept_code: 'STR', dept_name: 'สโตร์และคลังสินค้า' },
  { dept_code: 'SAL', dept_name: 'ขายและการตลาด' },
  { dept_code: 'HR', dept_name: 'ทรัพยากรบุคคล' },
  { dept_code: 'ADM', dept_name: 'ธุรการและบริหาร' },
]

export function getActiveEmployees(employees = []) {
  return (employees || []).filter((e) => e.status !== 'inactive')
}

/** ลาออกที่อนุมัติแล้วและถึงวันที่มีผล = พ้นสภาพ แม้ status ในฐานข้อมูลยังเป็น active */
export function withResignation(employee, todayIso = localToday()) {
  const left = employee?.resign_date && employee.resign_date <= todayIso
  return left && employee.status !== 'inactive' ? { ...employee, status: 'inactive' } : employee
}

/** คนที่จ่ายเงินเดือนงวดนี้ได้: ยังทำงานอยู่ หรือลาออกหลังวันเริ่มงวด (มีวันทำงานในงวดนี้) */
export function payrollCandidates(employees = [], payPeriodStart = '') {
  return employees.filter((e) => e.status !== 'inactive' || (payPeriodStart && e.resign_date > payPeriodStart))
}

export function generateEmpCodeForDepartment(deptCode, existingEmployees = []) {
  const cleanCode = String(deptCode || 'EMP')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '') || 'EMP'
  const prefix = `EMP-${cleanCode}-`
  let maxNum = 0
  for (const emp of existingEmployees || []) {
    const code = String(emp?.emp_code || '').toUpperCase()
    if (code.startsWith(prefix)) {
      const n = parseInt(code.slice(prefix.length), 10)
      if (!Number.isNaN(n) && n > maxNum) maxNum = n
    }
  }
  return `${prefix}${String(maxNum + 1).padStart(3, '0')}`
}

export function filterEmployees(employees = [], query = '', department = 'ALL') {
  const q = String(query || '').trim().toLowerCase()
  return (employees || []).filter((e) => {
    if (department !== 'ALL' && e.department !== department) return false
    if (!q) return true
    return [e.emp_code, e.full_name, e.department, e.position, e.phone]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q))
  })
}

export function calculateLeaveBalances(employee, leaves = [], year) {
  const targetYear = String(year || new Date().getFullYear())
  const used = { sick: 0, personal: 0, annual: 0, ceremony: 0 }
  for (const lv of leaves || []) {
    if (employee?.id && lv.emp_id !== employee.id) continue
    if (lv.status !== 'approved') continue
    if (lv.start_date && !String(lv.start_date).startsWith(targetYear)) continue
    if (used[lv.leave_type] !== undefined) {
      used[lv.leave_type] = round2(used[lv.leave_type] + Number(lv.days || 0))
    }
  }

  return Object.fromEntries(Object.entries(LEAVE_QUOTAS).map(([type, quota]) =>
    [type, { quota, used: used[type], remaining: Math.max(0, round2(quota - used[type])) }]))
}

export function validateLeaveRequestQuota({ employee, leaves = [], leaveType, days, year }) {
  const rawNum = Number(days)
  const reqDays = Number.isFinite(rawNum) && rawNum > 0 ? Math.round(rawNum) : 0
  if (!employee || !leaveType) {
    return { valid: true, requestedDays: reqDays, remaining: null, quota: null, message: '' }
  }
  const balances = calculateLeaveBalances(employee, leaves, year)
  const bal = balances[leaveType]
  if (!bal) {
    return { valid: true, requestedDays: reqDays, remaining: null, quota: null, message: '' }
  }
  if (reqDays === 0) {
    return {
      valid: true,
      requestedDays: 0,
      remaining: bal.remaining,
      quota: bal.quota,
      used: bal.used,
      message: '',
    }
  }
  const exceeded = reqDays > bal.remaining
  // ลาป่วยเกินสิทธิ์ยื่นได้ แต่วันที่เกินถูกหักจากเงินเดือน (computeAbsentDeduction); รายวันไม่ได้ค่าจ้างวันที่ไม่มาอยู่แล้ว
  if (exceeded && leaveType === 'sick') {
    const overDays = reqDays - bal.remaining
    return {
      valid: true,
      requestedDays: reqDays,
      remaining: bal.remaining,
      quota: bal.quota,
      used: bal.used,
      overDays,
      message: `ลาป่วยเกินสิทธิ์ ${overDays} วัน ยื่นได้ แต่${isDailyWage(employee) ? 'ไม่ได้ค่าจ้างวันที่ลา' : 'จะหักจากเงินเดือนวันละ เงินเดือน/30'}`,
    }
  }
  return {
    valid: !exceeded,
    requestedDays: reqDays,
    remaining: bal.remaining,
    quota: bal.quota,
    used: bal.used,
    message: exceeded
      ? `จำนวนวันลาเกินสิทธิ์คงเหลือ (${LEAVE_TYPE_LABELS[leaveType] || leaveType}: ขอลา ${reqDays} วัน แต่คงเหลือ ${bal.remaining} วัน)`
      : '',
  }
}

export function computeAttendanceStats(attendance = [], todayIso, monthPrefix) {
  const today = todayIso || localToday()
  const month = monthPrefix || today.slice(0, 7)
  let lateToday = 0
  let lateMonth = 0
  let absentMonth = 0
  let otHoursMonth = 0
  let presentToday = 0

  for (const a of attendance || []) {
    const wd = String(a.work_date || '')
    const isToday = wd === today
    const isMonth = wd.startsWith(month)

    if (isToday) {
      if (a.status === 'late') lateToday += 1
      if (a.status === 'present' || a.status === 'late') presentToday += 1
    }
    if (isMonth) {
      if (a.status === 'late') lateMonth += 1
      if (a.status === 'absent') absentMonth += 1
      otHoursMonth = round2(otHoursMonth + Number(a.ot_hours || 0))
    }
  }

  return { presentToday, lateToday, lateMonth, absentMonth, otHoursMonth }
}

export function computeHrExecutiveKpis({
  employees = [],
  attendance = [],
  leaves = [],
  payrollHistory = [],
  todayIso,
  monthPrefix,
}) {
  const today = todayIso || localToday()
  const month = monthPrefix || today.slice(0, 7)
  const year = today.slice(0, 4)

  const activeEmployees = (employees || []).filter((e) => e.status !== 'inactive')
  const monthlySalaryExpense = round2(
    activeEmployees.reduce((s, e) => s + (isDailyWage(e) ? 0 : Number(e.salary || 0)), 0)
  )

  const onLeaveTodayRows = (leaves || []).filter(
    (l) => l.status === 'approved' && l.leave_type !== 'resign' && l.start_date <= today && l.end_date >= today
  )
  const onLeaveToday = onLeaveTodayRows.length
  const onLeaveTodayNames = onLeaveTodayRows.map((l) => l.emp_name).filter(Boolean)

  const pendingLeaveCount = (leaves || []).filter(
    (l) => l.status === 'pending' || l.status === 'manager_approved'
  ).length

  const paidThisMonth = round2(
    (payrollHistory || [])
      .filter((p) => String(p.pay_date || '').startsWith(month) && p.status !== 'cancelled')
      .reduce((s, p) => s + Number(p.net_pay ?? p.gross_pay ?? 0), 0)
  )
  const paidThisYear = round2(
    (payrollHistory || [])
      .filter((p) => String(p.pay_date || '').startsWith(year) && p.status !== 'cancelled')
      .reduce((s, p) => s + Number(p.net_pay ?? p.gross_pay ?? 0), 0)
  )

  const otHoursYear = round2(
    (attendance || [])
      .filter((a) => String(a.work_date || '').startsWith(year))
      .reduce((s, a) => s + Number(a.ot_hours || 0), 0)
  )

  const attStats = computeAttendanceStats(attendance, today, month)

  return {
    todayIso: today,
    monthPrefix: month,
    yearPrefix: year,
    totalEmployees: activeEmployees.length,
    monthlySalaryExpense,
    paidThisMonth,
    paidThisYear,
    onLeaveToday,
    onLeaveTodayNames,
    pendingLeaveCount,
    otHoursYear,
    ...attStats,
  }
}

/** ไฟล์โอนธนาคาร: 1 บรรทัดต่อคนต่อรอบต่อวันจ่าย (เงินเดือน + OT วันเดียวกันรวมเป็นยอดเดียว) */
export function buildPayrollBankCsvRows(payrollRows = [], employees = []) {
  const empMap = new Map((employees || []).map((e) => [e.id, e]))
  const lines = new Map()
  for (const row of payrollRows || []) {
    if (row.status === 'cancelled') continue
    const key = `${row.run_code}|${row.pay_date}|${row.emp_id || `name:${row.emp_name}`}`
    const line = lines.get(key)
    if (line) {
      line.ยอดโอนสุทธิ = round2(line.ยอดโอนสุทธิ + Number(row.net_pay || 0))
      continue
    }
    const emp = empMap.get(row.emp_id) || {}
    lines.set(key, {
      รหัสรอบจ่าย: row.run_code || '',
      รหัสพนักงาน: emp.emp_code || '',
      ชื่อพนักงาน: row.emp_name || emp.full_name || '',
      ธนาคาร: emp.bank_name || '-',
      เลขที่บัญชี: emp.bank_account_no || '-',
      วันที่จ่าย: row.pay_date || '',
      ยอดโอนสุทธิ: round2(row.net_pay || 0),
    })
  }
  return [...lines.values()]
}

/** ภาษีไม่เกินยอดที่จ่าย และไม่ติดลบ */
export const capWht = (wht, gross) => Math.min(Math.max(0, round2(Number(wht) || 0)), Math.max(0, Number(gross) || 0))

const BLOCKING_LEAVE_STATUSES = new Set(['pending', 'manager_approved', 'approved'])

/**
 * ตรวจสอบว่าช่วงวันลาทับซ้อนกับคำขอลาเดิมที่รออนุมัติหรืออนุมัติแล้วหรือไม่
 */
export function findOverlappingLeave({
  empId,
  startDate,
  endDate,
  leaves = [],
  excludeLeaveId = null,
}) {
  if (!empId || !startDate || !endDate) {
    return { hasOverlap: false, conflict: null, message: '' }
  }
  const conflict = (leaves || []).find((l) => {
    if (!l || l.emp_id !== empId || l.leave_type === 'resign') return false
    if (excludeLeaveId && l.id === excludeLeaveId) return false
    if (!BLOCKING_LEAVE_STATUSES.has(l.status)) return false
    const lStart = String(l.start_date || '')
    const lEnd = String(l.end_date || l.start_date || '')
    if (!lStart || !lEnd) return false
    return lStart <= endDate && lEnd >= startDate
  })

  if (!conflict) {
    return { hasOverlap: false, conflict: null, message: '' }
  }

  const typeLabel = LEAVE_TYPE_LABELS[conflict.leave_type] || conflict.leave_type || 'ลา'
  const statusLabel = LEAVE_STATUS_META[conflict.status]?.label || conflict.status
  return {
    hasOverlap: true,
    conflict,
    message: `มีรายการลาที่ทับซ้อนในช่วงวันที่นี้แล้ว (${conflict.start_date} ถึง ${conflict.end_date} · ${typeLabel} · ${statusLabel})`,
  }
}

/** คำขอลาออกของปีเดียวกันที่รออนุมัติหรืออนุมัติแล้ว (ลาออกได้ปีละ 1 ครั้ง ตรงกับ unique index 234) */
export function findResignation({ empId, date, leaves = [] }) {
  const year = String(date || '').slice(0, 4)
  return leaves.find((l) => l.leave_type === 'resign' && l.emp_id === empId && BLOCKING_LEAVE_STATUSES.has(l.status) && String(l.start_date).startsWith(year)) || null
}

/**
 * ตรวจสอบว่ามีพนักงานที่ถูกจ่ายเงินเดือนในงวดวันที่ทับซ้อนกันแล้วหรือไม่
 * payTypes: ประเภทที่กำลังจะจ่าย ('salary' | 'ot' | 'bonus') ซ้ำเฉพาะประเภทเดียวกัน (ตรงกับ constraint 227)
 */
export function findDuplicatePayrollEmployees({
  selectedEmployees = [],
  payrollHistory = [],
  payPeriodStart,
  payPeriodEnd,
  payTypes = ['salary'],
}) {
  if (!payPeriodStart || !payPeriodEnd || !selectedEmployees.length) {
    return { hasDuplicates: false, duplicates: [], message: '' }
  }

  const activeEntries = (payrollHistory || []).filter((p) => p && p.status !== 'cancelled' && payTypes.includes(p.pay_type || 'salary'))
  const duplicates = []

  for (const emp of selectedEmployees) {
    if (!emp?.id) continue
    const match = activeEntries.find((p) => {
      if (p.emp_id !== emp.id) return false
      if (p.pay_period_start && p.pay_period_end) {
        return p.pay_period_start <= payPeriodEnd && p.pay_period_end >= payPeriodStart
      }
      const payMonth = String(p.pay_date || '').slice(0, 7)
      return payMonth && (payMonth === payPeriodStart.slice(0, 7) || payMonth === payPeriodEnd.slice(0, 7))
    })
    if (match) {
      duplicates.push({
        empId: emp.id,
        empName: emp.full_name || match.emp_name || '',
        runCode: match.run_code || '',
        payPeriodStart: match.pay_period_start || '',
        payPeriodEnd: match.pay_period_end || '',
        status: match.status || '',
      })
    }
  }

  if (duplicates.length === 0) {
    return { hasDuplicates: false, duplicates: [], message: '' }
  }

  const names = duplicates.map((d) => `${d.empName} (${d.runCode})`).join(', ')
  return {
    hasDuplicates: true,
    duplicates,
    message: `พบพนักงานที่บันทึกจ่ายเงินเดือนในงวดที่ทับซ้อนแล้ว: ${names}`,
  }
}

const RELEASED_ASSET_STATUSES = new Set(['available', 'returned', 'disposed', 'retired'])

/**
 * ค้นหาทรัพย์สินบริษัทที่พนักงานยังถือครองอยู่ (ยังไม่ส่งคืน/จำหน่าย)
 */
export function findEmployeeHeldAssets(employee, assets = []) {
  if (!employee) return []
  const fullName = String(employee.full_name || '').trim().toLowerCase()
  const empCode = String(employee.emp_code || '').trim().toLowerCase()
  if (!fullName && !empCode) return []

  return (assets || []).filter((ast) => {
    if (!ast) return false
    const status = String(ast.status || 'in_use').toLowerCase()
    if (RELEASED_ASSET_STATUSES.has(status)) return false
    const assigned = String(ast.assigned_to || '').trim().toLowerCase()
    if (!assigned) return false
    return (fullName && assigned === fullName) || (empCode && assigned === empCode) || (fullName && assigned.includes(fullName))
  })
}

/**
 * ค้นหาพนักงานที่พ้นสภาพ (inactive) แต่ยังมีทรัพย์สินบริษัทค้างส่งคืน
 */
export function findInactiveEmployeesWithHeldAssets(employees = [], assets = []) {
  return (employees || [])
    .filter((e) => e && e.status === 'inactive')
    .map((employee) => ({
      employee,
      heldAssets: findEmployeeHeldAssets(employee, assets),
    }))
    .filter((item) => item.heldAssets.length > 0)
}

/**
 * ตรวจสอบสถานะการลงเวลาเข้า-ออกงานของพนักงานในวันที่กำหนด
 */
export function getTodayAttendanceStatus(empId, attendance = [], todayIso) {
  const today = todayIso || localToday()
  if (!empId) {
    return { record: null, hasCheckedIn: false, hasCheckedOut: false, pendingCheckout: false }
  }
  const record = (attendance || []).find(
    (a) => a && a.emp_id === empId && String(a.work_date || '') === today
  ) || null

  if (!record) {
    return { record: null, hasCheckedIn: false, hasCheckedOut: false, pendingCheckout: false }
  }

  const hasCheckedIn = Boolean(record.check_in_at) || record.status === 'present' || record.status === 'late'
  const hasCheckedOut = Boolean(record.check_out_at)
  return {
    record,
    hasCheckedIn,
    hasCheckedOut,
    pendingCheckout: hasCheckedIn && !hasCheckedOut,
  }
}

/**
 * ค้นหารายการลงเวลาที่เข้างานแล้วแต่ยังไม่ได้ Check-out
 */
export function findPendingCheckouts(attendance = []) {
  return (attendance || []).filter(
    (a) => a && a.status !== 'absent' && Boolean(a.check_in_at) && !a.check_out_at
  )
}

/**
 * OT hours of one employee in a pay period. Only approved OT is paid; OT still waiting
 * (pending, or 'none' with hours from rows before migration 084) is returned as unapprovedHours
 * so payroll can show it instead of paying or dropping it silently.
 */
export function sumPayrollOtHours({ empId, attendance = [], payPeriodStart, payPeriodEnd }) {
  let approvedHours = 0
  let unapprovedHours = 0
  for (const a of attendance || []) {
    if (!a || a.emp_id !== empId) continue
    const wd = String(a.work_date || '')
    if ((payPeriodStart && wd < payPeriodStart) || (payPeriodEnd && wd > payPeriodEnd)) continue
    const h = Number(a.ot_hours || 0)
    if (!(h > 0) || a.ot_status === 'rejected') continue
    if (a.ot_status === 'approved') approvedHours += h
    else unapprovedHours += h
  }
  return { approvedHours: round2(approvedHours), unapprovedHours: round2(unapprovedHours) }
}

// กติกาบริษัท (28 ธ.ค. 2569): ค่าจ้าง 1 วัน = เงินเดือน / 30, OT 1 ชั่วโมง = ค่าจ้าง 1 วัน / 8 x 2 ทุกวัน
const DAYS_PER_MONTH = 30
const HOURS_PER_DAY = 8
const OT_MULT = 2

/** ค่า OT ต่อชั่วโมง จากเงินเดือน หรือจากค่าแรงต่อวันของพนักงานรายวัน */
export const otHourlyRate = (rate, employmentType) =>
  round2(((Number(rate) || 0) / (employmentType === 'daily' ? 1 : DAYS_PER_MONTH) / HOURS_PER_DAY) * OT_MULT)

const inPeriod = (date, from, to) => (!from || date >= from) && (!to || date <= to)

/** วันมาทำงานในงวด: นับวันที่ลงเวลาไม่ซ้ำวัน ไม่นับแถวขาดงาน */
export function countWorkDays({ empId, attendance = [], payPeriodStart, payPeriodEnd }) {
  return new Set(attendance
    .filter((a) => a.emp_id === empId && a.status !== 'absent' && inPeriod(String(a.work_date || ''), payPeriodStart, payPeriodEnd))
    .map((a) => a.work_date)).size
}

/** วันที่ลาป่วยเกินโควตา: ไล่วันลาที่อนุมัติตามลำดับ นับแยกตามปีของวันเริ่มลา ให้ตรงกับ calculateLeaveBalances */
function overQuotaSickDates(employee, leaves) {
  const used = {}
  const dates = []
  const sick = leaves
    .filter((l) => l.emp_id === employee.id && l.leave_type === 'sick' && l.status === 'approved' && l.start_date)
    .sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)))
  for (const l of sick) {
    const year = String(l.start_date).slice(0, 4)
    const day = new Date(`${l.start_date}T00:00:00Z`)
    for (let i = 0; i < Number(l.days || 0); i += 1) {
      used[year] = (used[year] || 0) + 1
      if (used[year] > LEAVE_QUOTAS.sick) dates.push(day.toISOString().slice(0, 10))
      day.setUTCDate(day.getUTCDate() + 1)
    }
  }
  return dates
}

/**
 * ยอดหักของงวด: วันขาดงาน + วันลาป่วยที่เกินโควตา วันละ เงินเดือน/30 วันเดียวกันหักครั้งเดียว
 * พนักงานรายวันไม่หัก เพราะวันที่ไม่มาไม่ได้ค่าจ้างอยู่แล้ว
 * shortcut: ใบลาป่วยที่อนุมัติหลังจ่ายงวดนั้นไปแล้วไม่ถูกหักย้อนหลัง; เก็บยอดค้างหักเมื่อเกิดบ่อย
 */
export function computeAbsentDeduction({ employee, attendance = [], leaves = [], payPeriodStart, payPeriodEnd, deductAbsent = true }) {
  if (!employee?.id || isDailyWage(employee)) {
    return { absentDays: 0, absentAmount: 0, sickDays: 0, sickAmount: 0, dailyRate: 0, deductionAmount: 0 }
  }
  const salary = Number(employee.salary || 0)
  const dailyRate = round2(salary / DAYS_PER_MONTH)
  const absent = new Set(!deductAbsent ? [] : (attendance || [])
    .filter((a) => a && a.emp_id === employee.id && a.status === 'absent' && inPeriod(String(a.work_date || ''), payPeriodStart, payPeriodEnd))
    .map((a) => a.work_date))
  const sickDays = overQuotaSickDates(employee, leaves).filter((d) => inPeriod(d, payPeriodStart, payPeriodEnd) && !absent.has(d)).length
  const absentDays = absent.size
  const absentAmount = Math.min(salary, round2(absentDays * dailyRate))
  const sickAmount = Math.min(round2(salary - absentAmount), round2(sickDays * dailyRate))
  return { absentDays, absentAmount, sickDays, sickAmount, dailyRate, deductionAmount: round2(absentAmount + sickAmount) }
}

export const HR_ASSET_CATEGORIES = [
  { name: 'โทรศัพท์', prefix: 'PHN' },
  { name: 'คอมพิวเตอร์และไอที', prefix: 'IT' },
  { name: 'ยานพาหนะ', prefix: 'VEH' },
  { name: 'เครื่องมือวัดและก่อสร้าง', prefix: 'TLS' },
  { name: 'อุปกรณ์สำนักงาน', prefix: 'OFF' },
]

/** Next free asset code of a category, e.g. AST-IT-02. '' for a category without a prefix. */
export function nextHrAssetCode(category, codes = []) {
  const prefix = HR_ASSET_CATEGORIES.find((c) => c.name === category)?.prefix
  if (!prefix) return ''
  const pattern = new RegExp(`^AST-${prefix}-(\\d+)$`, 'i')
  const last = codes.reduce((max, code) => Math.max(max, Number(pattern.exec(String(code || '').trim())?.[1] || 0)), 0)
  return `AST-${prefix}-${String(last + 1).padStart(2, '0')}`
}

const PIT_BRACKETS = [
  [150000, 0], [300000, 0.05], [500000, 0.1], [750000, 0.15],
  [1000000, 0.2], [2000000, 0.25], [5000000, 0.3], [Infinity, 0.35],
]

/**
 * ภาษี ภ.ง.ด.1 ต่อเดือนแบบประมาณทั้งปี: (เงินได้เดือนนี้ x 12) หักค่าใช้จ่าย 50% ไม่เกิน 100,000
 * ลดหย่อนส่วนตัว 60,000 และประกันสังคมทั้งปี แล้วใช้อัตราก้าวหน้า หาร 12
 * shortcut: ไม่นับลดหย่อนอื่น (คู่สมรส บุตร ประกัน กองทุน) จึงอาจหักเกินจริง แก้รายคนในหน้าเงินเดือนได้; เก็บข้อมูลลดหย่อนรายคนเมื่อต้องแม่นขึ้น
 */
export function monthlyPitWithholding({ monthlyIncome = 0, monthlySso = 0 }) {
  const annual = Math.max(0, Number(monthlyIncome) || 0) * 12
  const expense = Math.min(annual * 0.5, 100000)
  const taxable = Math.max(0, annual - expense - 60000 - Math.max(0, Number(monthlySso) || 0) * 12)
  let tax = 0
  let floor = 0
  for (const [ceil, rate] of PIT_BRACKETS) {
    if (taxable <= floor) break
    tax += (Math.min(taxable, ceil) - floor) * rate
    floor = ceil
  }
  return round2(tax / 12)
}

// กฎกระทรวงประกันสังคม (ให้ไว้ 11 ธ.ค. 2568): เพดานตามช่วงวันที่ เรียงจากใหม่ไปเก่า ใช้จำกัดยอดลดหย่อนภาษีเท่านั้น
const SSO_WAGE_CEILINGS = [
  ['2032-01-01', 23000],
  ['2029-01-01', 20000],
  ['2026-01-01', 17500],
  ['0000-01-01', 15000],
]
export const SSO_RATE = 0.05

/** เพดานฐานค่าจ้างประกันสังคม ตามวันที่จ่าย (YYYY-MM-DD) */
export const ssoWageCeiling = (payDate) => SSO_WAGE_CEILINGS.find(([from]) => String(payDate || '') >= from)?.[1] ?? 15000

/**
 * เงินประกันสังคมส่วนลูกจ้าง (= ส่วนนายจ้าง): เงินเดือนของพนักงานคนนั้น x อัตรา
 * บริษัทเลือกคิดจากเงินเดือนเต็ม ไม่ใช้ฐานขั้นต่ำ/เพดานของกฎกระทรวง
 */
export function ssoContribution({ wage = 0, rate = SSO_RATE }) {
  // พ.ร.บ.ประกันสังคม ม.46: เศษตั้งแต่ 50 สตางค์นับเป็น 1 บาท น้อยกว่านั้นปัดทิ้ง
  return Math.round(round2(Math.max(0, Number(wage) || 0) * rate))
}

/** ประกันสังคมของพนักงานที่จ่ายหลายงวดในเดือนเดียว (รายวัน): คิดจากค่าจ้างทั้งเดือน ลบส่วนที่หักไปแล้ว */
export function monthlyTopUpSso({ empId, wage = 0, payDate = '', payrollHistory = [], rate = SSO_RATE }) {
  if (!(wage > 0)) return 0
  const month = String(payDate).slice(0, 7)
  const paid = payrollHistory.filter((p) => p.emp_id === empId && p.status !== 'cancelled' && (p.pay_type || 'salary') === 'salary' && String(p.pay_date || '').slice(0, 7) === month)
  const sum = (k) => paid.reduce((s, p) => s + (Number(p[k]) || 0), 0)
  return Math.max(0, round2(ssoContribution({ wage: round2(sum('base_salary') + wage), rate }) - sum('ssf_employee')))
}

/** วันลาตามปฏิทินนับรวมวันแรกและวันสุดท้าย จากช่วงวันที่ (YYYY-MM-DD); 0 ถ้าช่วงวันที่ว่างหรือสิ้นสุดก่อนเริ่ม */
export function leaveDaysBetween(startDate, endDate) {
  if (!startDate || !endDate) return 0
  const diff = Math.round((new Date(`${endDate}T00:00:00Z`) - new Date(`${startDate}T00:00:00Z`)) / 86400000) + 1
  return Number.isFinite(diff) && diff >= 1 ? diff : 0
}

/**
 * ภาษีเมื่อแยกจ่ายเงินเดือนกับ OT คนละวัน: คิดจากรายได้ทั้งเดือน (ที่จ่ายไปแล้ว + รอบนี้) แล้วลบภาษีที่หักไปแล้วในเดือนเดียวกัน
 * ไม่งั้นการคิดแต่ละก้อนแยกกันจะทำให้ยอดทั้งเดือนหักขาด
 * payTypes = ประเภทที่จ่ายไปแล้วซึ่งนับรวม; ไม่นับโบนัส เพราะสูตรคูณ 12 เดือน และโบนัสหักภาษีของตัวเอง
 */
export function monthlyTopUpWithholding({ empId, income = 0, sso = 0, payDate = '', payrollHistory = [], payTypes = ['salary', 'ot'] }) {
  const month = String(payDate).slice(0, 7)
  const paid = (payrollHistory || []).filter((p) => p.emp_id === empId && p.status !== 'cancelled' && payTypes.includes(p.pay_type || 'salary') && String(p.pay_date || '').slice(0, 7) === month)
  const sum = (k) => paid.reduce((s, p) => s + (Number(p[k]) || 0), 0)
  // ลดหย่อนประกันสังคมได้ไม่เกินเงินสมทบตามเพดานกฎหมาย แม้หักจริงมากกว่า
  const monthlySso = Math.min(round2(sum('ssf_employee') + sso), round2(ssoWageCeiling(payDate) * SSO_RATE))
  const full = monthlyPitWithholding({ monthlyIncome: round2(sum('gross_pay') + income), monthlySso })
  return Math.max(0, round2(full - sum('wht_amount')))
}

/** รายการโบนัสรายคน รวมเป็นรอบ: รหัสรอบ + วันที่จ่าย ตรงกับที่ cancel_payroll_run ยกเลิก แยกรอบที่ยกเลิกออกจากรอบที่จ่ายใหม่ */
export function groupBonusRuns(payrollHistory = []) {
  const runs = new Map()
  for (const p of payrollHistory) {
    if (p.pay_type !== 'bonus') continue
    const cancelled = p.status === 'cancelled'
    const key = `${p.run_code}|${p.pay_date}|${cancelled}`
    if (!runs.has(key)) {
      runs.set(key, { key, cancelled, runCode: p.run_code, payDate: p.pay_date, periodStart: p.pay_period_start, periodEnd: p.pay_period_end, people: [], bonus: 0, wht: 0, net: 0 })
    }
    const run = runs.get(key)
    run.people.push(p)
    run.bonus = round2(run.bonus + Number(p.bonus || 0))
    run.wht = round2(run.wht + Number(p.wht_amount || 0))
    run.net = round2(run.net + Number(p.net_pay || 0))
  }
  return [...runs.values()]
}

/** กรองรอบโบนัส: ปีที่จ่าย (ค.ศ.), สถานะ paid / cancelled, ชื่อพนักงานหรือรหัสรอบ */
export function filterBonusRuns(runs, { year = 'all', status = 'all', query = '' } = {}) {
  const q = query.trim().toLowerCase()
  return runs.filter((r) =>
    (year === 'all' || String(r.payDate).slice(0, 4) === year) &&
    (status === 'all' || (status === 'cancelled') === r.cancelled) &&
    (!q || [r.runCode, ...r.people.map((p) => p.emp_name)].some((v) => String(v || '').toLowerCase().includes(q))))
}
