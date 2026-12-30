/**
 * เงินเดือนพนักงาน: เก็บใน payroll_entries ของ HR เท่านั้น
 * ไม่สร้าง expenses หรือ journal_entries (ฝ่ายบัญชีแยกรายการของตัวเอง)
 */
import { round2 } from './tax.js'
import { supabase, fetchAll } from './supabase.js'

/** ยอดก่อนหักและยอดโอนสุทธิของพนักงาน 1 คน */
export function computePayrollTotals({
  baseSalary = 0,
  otAmount = 0,
  diligenceBonus = 0,
  commission = 0,
  bonus = 0,
  ssfEmployee = 0,
  whtAmount = 0,
  deptReport = 0,
  salaryDeduction = 0,
}) {
  const grossPay = round2(baseSalary + otAmount + diligenceBonus + commission + bonus)
  const netPay = round2(grossPay - ssfEmployee - whtAmount - deptReport - salaryDeduction)
  return { grossPay, netPay }
}

/** หักกรมรายงาน 0.025% ของเงินเดือน (เฉพาะรายการเงินเดือน) */
export const DEPT_REPORT_RATE = 0.00025
export const deptReportDeduction = (baseSalary, rate = DEPT_REPORT_RATE) => round2((Number(baseSalary) || 0) * rate)

const OT_ZERO = { otHours: 0, otRate: 0 }
const SALARY_ZERO = { baseSalary: 0, diligenceBonus: 0, commission: 0, bonus: 0, ssfEmployee: 0, ssfEmployer: 0, deptReport: 0, salaryDeduction: 0, workDays: undefined }

/**
 * แยกแถวพรีวิวของพนักงาน 1 คนเป็นรายการตามประเภทการจ่าย
 * mode: 'salary' | 'ot' | 'salary_ot' (วันเดียวกัน). ไม่สร้างรายการ OT ยอด 0
 * whtAmount = ภาษีของรายการเงินเดือน, otWhtAmount = ภาษีของรายการ OT
 */
export function splitPayrollEntry(entry, mode) {
  const { otWhtAmount = 0, otNotes = entry.notes, ...e } = entry
  const out = []
  if (mode === 'salary' || mode === 'salary_ot') out.push({ ...e, ...OT_ZERO, payType: 'salary' })
  if ((mode === 'ot' || mode === 'salary_ot') && round2((e.otHours || 0) * (e.otRate || 0)) > 0) {
    out.push({ ...e, ...SALARY_ZERO, whtAmount: otWhtAmount, notes: otNotes, payType: 'ot' })
  }
  return out
}

const toRow = (e) => {
  const otHours = e.otHours || 0
  const otRate = e.otRate || 0
  const { grossPay, netPay } = computePayrollTotals({ ...e, otAmount: round2(otHours * otRate) })
  return {
    pay_type: e.payType || 'salary',
    run_code: e.runCode,
    pay_period_start: e.payPeriodStart,
    pay_period_end: e.payPeriodEnd,
    pay_date: e.payDate,
    emp_id: e.empId || null,
    emp_name: e.empName || '',
    department: e.department || '',
    project_id: e.projectId || null,
    base_salary: e.baseSalary,
    ot_hours: otHours,
    ot_rate: otRate,
    diligence_bonus: e.diligenceBonus || 0,
    commission: e.commission || 0,
    bonus: e.bonus || 0,
    dept_report_deduction: e.deptReport || 0,
    ssf_employee: e.ssfEmployee || 0,
    ssf_employer: e.ssfEmployer || 0,
    wht_amount: e.whtAmount || 0,
    gross_pay: grossPay,
    net_pay: netPay,
    status: 'paid',
    notes: e.notes || '',
    // ส่งเฉพาะพนักงานรายวัน ฐานข้อมูลที่ยังไม่ได้รัน 234 จึงบันทึกคนรายเดือนได้ตามปกติ
    ...(e.workDays != null && { work_days: e.workDays }),
    // ส่งเฉพาะคนที่ถูกหัก ฐานข้อมูลที่ยังไม่ได้รัน 239 จึงบันทึกคนอื่นได้ตามปกติ
    ...(e.salaryDeduction > 0 && { salary_deduction: e.salaryDeduction }),
  }
}

/** บันทึกทั้งรอบด้วย insert เดียว: เข้าครบทุกคนหรือไม่เข้าเลย */
export async function savePayrollRun(entries, db = supabase) {
  const { error } = await db.from('payroll_entries').insert(entries.map(toRow))
  // 23P01 = payroll_entries_no_overlap (169): another save paid one of these employees for an overlapping period
  if (error?.code === '23P01') {
    throw new Error('มีการบันทึกจ่ายเงินเดือนงวดที่ทับซ้อนของพนักงานบางคนไปแล้ว (อาจบันทึกจากอีกหน้าจอ) รอบนี้ไม่ถูกบันทึก กรุณาโหลดประวัติใหม่แล้วตรวจสอบ')
  }
  if (error) throw error
}

/** ยกเลิกทั้งรอบ (run_code + วันที่จ่าย + ประเภท) ผ่าน RPC 227: แถวเปลี่ยนเป็น cancelled ไม่ถูกลบ */
export async function cancelPayrollRun({ runCode, payDate, reason, payType = 'salary' }, db = supabase) {
  const why = String(reason || '').trim()
  if (!why) throw new Error('กรุณาระบุเหตุผลที่ยกเลิก')
  const { data, error } = await db.rpc('cancel_payroll_run', { p_run_code: runCode, p_pay_date: payDate, p_reason: why, p_pay_type: payType })
  if (error) throw new Error(error.message)
  return data
}

/**
 * โหลดประวัติ payroll_entries ทั้งหมด หรือเฉพาะโครงการ / ช่วงวันที่จ่าย / สถานะ
 * @param {{ projectId?: string, from?: string, to?: string, status?: string }} opts
 * @returns {Promise<Array>}
 */
export async function fetchPayrollHistory({ projectId, from, to, status } = {}, db = supabase) {
  // every row: the duplicate-pay check, the yearly totals and the report are wrong on a cut-off list
  const { data, error } = await fetchAll(() => {
    let q = db
      .from('payroll_entries')
      .select('*, projects(project_code, project_name)')
      .order('pay_date', { ascending: false })
    if (projectId) q = q.eq('project_id', projectId)
    if (from) q = q.gte('pay_date', from)
    if (to) q = q.lte('pay_date', to)
    if (status) q = q.eq('status', status)
    return q
  })
  if (error) throw new Error(`fetchPayrollHistory failed: ${error.message}`)
  return data || []
}

/** Paid payroll tax lines of a year. One ภ.ง.ด.1ก passes PostgREST's 1000 rows at about 84 monthly employees. */
export const fetchPayrollTaxRows = (year, db = supabase) => fetchAll(
  // ordered down to the amounts so pages neither overlap nor skip; rows equal in all four are interchangeable
  () => db.rpc('payroll_tax_rows', { p_year: year }).order('pay_date').order('emp_id').order('gross_pay').order('wht_amount'),
  1000,
  null,
)

/**
 * Why an employee may not be deleted, or ''. Deleting unlinks their payroll, and ภ.ง.ด.1 / 1ก then lose
 * the id card number and address. Throws when payroll cannot be read, so nothing is deleted unchecked.
 */
export async function payrollDeleteBlock(empId, db = supabase, today = new Date()) {
  const { data, error } = await db.from('payroll_entries').select('id')
    .eq('emp_id', empId).eq('status', 'paid').gte('pay_date', `${today.getFullYear() - 1}-01-01`).limit(1)
  if (error) throw error
  return data?.length ? 'พนักงานมีเงินเดือนที่จ่ายในปีนี้หรือปีก่อน ลบไม่ได้ ให้เปลี่ยนสถานะเป็น "พ้นสภาพ" แทน' : ''
}
