import test from 'node:test'
import assert from 'node:assert/strict'
import {
  LEAVE_TYPE_LABELS, otHourlyRate, countWorkDays, computeAbsentDeduction, validateLeaveRequestQuota, calculateLeaveBalances,
  withResignation, payrollCandidates, findResignation, findOverlappingLeave, monthlyTopUpSso, computeHrExecutiveKpis, leaveSpan,
} from '../src/lib/hrUtils.js'
import { savePayrollRun, splitPayrollEntry } from '../src/lib/payroll.js'
import { runPayslips } from '../src/lib/payrollReport.js'
import { payslipHtml } from '../src/lib/documentPrints.js'

const DEC = { payPeriodStart: '2026-12-01', payPeriodEnd: '2026-12-31' }
const NOV = { payPeriodStart: '2026-11-01', payPeriodEnd: '2026-11-30' }
const monthly = { id: 'm', salary: 30000 }
const daily = { id: 'd', salary: 480, employment_type: 'daily' }
const sick = (start_date, days, extra) => ({ emp_id: 'm', leave_type: 'sick', status: 'approved', start_date, days, ...extra })

test('OT an hour is one day of pay / 8 x 2: salary / 30 for monthly staff, the daily rate for daily staff', () => {
  assert.equal(otHourlyRate(30000), 250)
  assert.equal(otHourlyRate(480, 'daily'), 120)
})

test('work days are distinct attended dates in the period; absent days do not count', () => {
  const att = [
    { emp_id: 'd', work_date: '2026-12-01', status: 'normal' },
    { emp_id: 'd', work_date: '2026-12-01', status: 'late' },
    { emp_id: 'd', work_date: '2026-12-02', status: 'present' },
    { emp_id: 'd', work_date: '2026-12-03', status: 'absent' },
    { emp_id: 'd', work_date: '2026-11-30', status: 'present' },
    { emp_id: 'x', work_date: '2026-12-05', status: 'present' },
  ]
  assert.equal(countWorkDays({ empId: 'd', attendance: att, ...DEC }), 2)
})

test('sick leave over the quota is deducted at salary / 30, once, in the period the excess days fall in', () => {
  const leaves = [sick('2026-03-01', 28), sick('2026-11-29', 5), sick('2026-12-20', 1, { status: 'pending' })] // excess: 1, 2, 3 Dec
  assert.equal(computeAbsentDeduction({ employee: monthly, leaves, ...NOV }).deductionAmount, 0)
  const dec = computeAbsentDeduction({ employee: monthly, leaves, ...DEC })
  assert.deepEqual([dec.sickDays, dec.sickAmount, dec.deductionAmount], [3, 3000, 3000])
})

test('sick leave within 30 days, and the first 30 days of a new year, are not deducted', () => {
  assert.equal(computeAbsentDeduction({ employee: monthly, leaves: [sick('2026-12-01', 30)], ...DEC }).deductionAmount, 0)
  assert.equal(computeAbsentDeduction({ employee: monthly, leaves: [sick('2025-06-01', 30), sick('2026-12-01', 5)], ...DEC }).deductionAmount, 0)
})

test('a date both absent and over the sick quota is deducted once; turning off absence keeps the sick deduction', () => {
  const leaves = [sick('2026-06-01', 30), sick('2026-12-07', 2)]
  const attendance = [{ emp_id: 'm', work_date: '2026-12-07', status: 'absent' }]
  const on = computeAbsentDeduction({ employee: monthly, attendance, leaves, ...DEC })
  assert.deepEqual([on.absentAmount, on.sickAmount, on.deductionAmount], [1000, 1000, 2000])
  const off = computeAbsentDeduction({ employee: monthly, attendance, leaves, deductAbsent: false, ...DEC })
  assert.deepEqual([off.absentAmount, off.sickAmount], [0, 2000])
})

test('the deduction never passes the salary, and daily staff have none', () => {
  const leaves = [sick('2026-10-01', 92)]
  assert.equal(computeAbsentDeduction({ employee: monthly, leaves, ...DEC }).deductionAmount, 30000)
  const attendance = [{ emp_id: 'd', work_date: '2026-12-07', status: 'absent' }]
  assert.equal(computeAbsentDeduction({ employee: daily, attendance, ...DEC }).deductionAmount, 0)
})

test('sick leave may pass the quota and says how many days are deducted; other types are still blocked', () => {
  const over = validateLeaveRequestQuota({ employee: monthly, leaves: [sick('2026-03-01', 28)], leaveType: 'sick', days: 5, year: 2026 })
  assert.equal(over.valid, true)
  assert.equal(over.overDays, 3)
  assert.match(over.message, /3 วัน/)
  assert.equal(validateLeaveRequestQuota({ employee: monthly, leaveType: 'personal', days: 4, year: 2026 }).valid, false)
})

test('wedding / graduation leave has 7 days a year by default', () => {
  assert.equal(LEAVE_TYPE_LABELS.ceremony, 'ลาแต่งงาน / รับปริญญา')
  const leaves = [{ emp_id: 'm', leave_type: 'ceremony', status: 'approved', start_date: '2026-05-01', days: 5 }]
  assert.deepEqual(calculateLeaveBalances(monthly, leaves, 2026).ceremony, { quota: 7, used: 5, remaining: 2 })
  assert.equal(validateLeaveRequestQuota({ employee: monthly, leaves, leaveType: 'ceremony', days: 3, year: 2026 }).valid, false)
})

test('a resigned person is inactive from the effective date, not before', () => {
  const e = { id: 'r', status: 'active', resign_date: '2026-12-20' }
  assert.equal(withResignation(e, '2026-12-19').status, 'active')
  assert.equal(withResignation(e, '2026-12-20').status, 'inactive')
  assert.equal(withResignation(monthly, '2026-12-20'), monthly)
})

test('a person who left during the period can still be paid for it, but not for later periods', () => {
  const list = [{ id: 'a', status: 'active' }, { id: 'r', status: 'inactive', resign_date: '2026-12-20' }, { id: 'z', status: 'inactive' }]
  assert.deepEqual(payrollCandidates(list, '2026-12-01').map((e) => e.id), ['a', 'r'])
  assert.deepEqual(payrollCandidates(list, '2026-12-20').map((e) => e.id), ['a'])
})

test('one resignation a year: open or approved blocks another, a rejected one does not', () => {
  const r = { id: '1', emp_id: 'm', leave_type: 'resign', start_date: '2026-06-30', end_date: '2026-06-30', status: 'pending' }
  assert.equal(findResignation({ empId: 'm', date: '2026-12-31', leaves: [r] }), r)
  assert.equal(findResignation({ empId: 'm', date: '2027-01-31', leaves: [r] }), null)
  assert.equal(findResignation({ empId: 'm', date: '2026-12-31', leaves: [{ ...r, status: 'rejected' }] }), null)
})

test('a resignation is not leave: no overlap, not on leave today, shown by its date', () => {
  const r = { id: '1', emp_id: 'm', emp_name: 'ก', leave_type: 'resign', start_date: '2026-12-28', end_date: '2026-12-28', days: 0, status: 'approved' }
  assert.equal(findOverlappingLeave({ empId: 'm', startDate: '2026-12-28', endDate: '2026-12-28', leaves: [r] }).hasOverlap, false)
  assert.equal(computeHrExecutiveKpis({ leaves: [r], todayIso: '2026-12-28' }).onLeaveToday, 0)
  assert.equal(leaveSpan(r), 'มีผล 2026-12-28')
  assert.equal(leaveSpan({ leave_type: 'sick', start_date: '2026-12-01', end_date: '2026-12-02' }), '2026-12-01 ถึง 2026-12-02')
})

test('the monthly salary total leaves out daily rates', () => {
  assert.equal(computeHrExecutiveKpis({ employees: [monthly, daily] }).monthlySalaryExpense, 30000)
})

test('social security of daily staff paid several times a month is worked out on the whole month', () => {
  const paid = { emp_id: 'd', pay_type: 'salary', status: 'paid', pay_date: '2026-12-15', base_salary: 12000, ssf_employee: 600 }
  const top = (payrollHistory) => monthlyTopUpSso({ empId: 'd', wage: 12000, payDate: '2026-12-31', payrollHistory })
  assert.equal(top([]), 600)
  assert.equal(top([paid]), 600) // 24,000 x 5% - 600
  assert.equal(top([{ ...paid, status: 'cancelled' }]), 600)
  assert.equal(monthlyTopUpSso({ empId: 'd', wage: 12000, payDate: '2026-12-31', payrollHistory: [{ ...paid, ssf_employee: 360 }], rate: 0.03 }), 360) // 720 - 360
})

test('work days are stored on the salary row only, and the column is not sent when nobody is paid by the day', async () => {
  const save = async (entries) => { let rows; await savePayrollRun(entries, { from: () => ({ insert: async (r) => { rows = r; return {} } }) }); return rows }
  const entry = { empId: 'd', baseSalary: 9600, otHours: 2, otRate: 120, workDays: 20 }
  const [salary, ot] = await save(splitPayrollEntry(entry, 'salary_ot'))
  assert.equal(salary.work_days, 20)
  assert.equal('work_days' in ot, false)
  const [plain] = await save(splitPayrollEntry({ ...entry, workDays: undefined }, 'salary'))
  assert.equal('work_days' in plain, false)
})

test('a payslip of a daily employee shows the days paid, whichever row comes first', () => {
  const base = { run_code: 'P', pay_date: '2026-12-31', emp_id: 'd', emp_name: 'ก', status: 'paid' }
  const salary = { ...base, id: 's', pay_type: 'salary', base_salary: 9600, gross_pay: 9600, net_pay: 9600, work_days: 20 }
  const ot = { ...base, id: 'o', pay_type: 'ot', ot_hours: 2, ot_amount: 240, gross_pay: 240, net_pay: 240, work_days: null }
  for (const rows of [[salary, ot], [ot, salary]]) {
    const [slip] = runPayslips(rows, { runCode: 'P', payDate: '2026-12-31', empIds: ['d'] })
    assert.match(payslipHtml({ company: {}, entry: slip, today: '2026-12-31' }), /ค่าจ้างรายวัน \(20 วัน\)/)
  }
  assert.match(payslipHtml({ company: {}, entry: { ...salary, work_days: null }, today: '2026-12-31' }), /เงินเดือนประจำ/)
})

test('every employee gets the company leave days, whatever number is stored on their record', () => {
  const e = { id: 'm', salary: 30000, sick_leave_quota: 0, personal_leave_quota: 0, annual_leave_quota: 7, ceremony_leave_quota: 1 }
  const b = calculateLeaveBalances(e, [], 2026)
  assert.deepEqual([b.personal.quota, b.annual.quota, b.sick.quota, b.ceremony.quota], [3, 6, 30, 7])
  assert.equal(computeAbsentDeduction({ employee: e, leaves: [sick('2026-12-07', 3)], ...DEC }).deductionAmount, 0)
})
