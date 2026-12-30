import test from 'node:test'
import assert from 'node:assert/strict'
import {
  monthlyPitWithholding,
  ssoContribution,
  ssoWageCeiling,
  leaveDaysBetween,
  filterEmployees,
  calculateLeaveBalances,
  computeHrExecutiveKpis,
  buildPayrollBankCsvRows,
  getActiveEmployees,
  generateEmpCodeForDepartment,
  validateLeaveRequestQuota,
  findOverlappingLeave,
  findDuplicatePayrollEmployees,
  findEmployeeHeldAssets,
  findInactiveEmployeesWithHeldAssets,
  getTodayAttendanceStatus,
  findPendingCheckouts,
  computeAbsentDeduction,
  sumPayrollOtHours,
} from '../src/lib/hrUtils.js'
import { computePayrollTotals } from '../src/lib/payroll.js'

test('filterEmployees filters by search query and department', () => {
  const emps = [
    { id: '1', emp_code: 'EMP-01', full_name: 'สมชาย ใจดี', department: 'วิศวกรรม', position: 'วิศวกร' },
    { id: '2', emp_code: 'EMP-02', full_name: 'มานี มีสุข', department: 'บัญชี', position: 'สมุห์บัญชี' },
  ]
  assert.equal(filterEmployees(emps, 'สมชาย').length, 1)
  assert.equal(filterEmployees(emps, '', 'บัญชี').length, 1)
  assert.equal(filterEmployees(emps, 'EMP-02', 'วิศวกรรม').length, 0)
})

test('calculateLeaveBalances deducts only approved leaves for the target year', () => {
  const emp = { id: 'e1', sick_leave_quota: 30, personal_leave_quota: 3, annual_leave_quota: 6 }
  const leaves = [
    { emp_id: 'e1', leave_type: 'annual', start_date: '2026-05-10', days: 2, status: 'approved' },
    { emp_id: 'e1', leave_type: 'annual', start_date: '2026-06-01', days: 1, status: 'pending' },
    { emp_id: 'e1', leave_type: 'sick', start_date: '2026-04-01', days: 1.5, status: 'approved' },
    { emp_id: 'e1', leave_type: 'personal', start_date: '2025-12-01', days: 2, status: 'approved' },
  ]
  const bal = calculateLeaveBalances(emp, leaves, 2026)
  assert.equal(bal.annual.used, 2)
  assert.equal(bal.annual.remaining, 4)
  assert.equal(bal.sick.remaining, 28.5)
  assert.equal(bal.personal.remaining, 3)
})

test('computeHrExecutiveKpis summarizes headcount, payroll, leave today, late, and monthly OT', () => {
  const kpis = computeHrExecutiveKpis({
    employees: [
      { id: 'e1', salary: 30000, status: 'active' },
      { id: 'e2', salary: 20000, status: 'active' },
      { id: 'e3', salary: 15000, status: 'inactive' },
    ],
    attendance: [
      { work_date: '2026-12-07', status: 'late', ot_hours: 2 },
      { work_date: '2026-12-05', status: 'absent', ot_hours: 0 },
      { work_date: '2026-12-01', status: 'present', ot_hours: 3.5 },
    ],
    leaves: [
      { status: 'approved', start_date: '2026-12-06', end_date: '2026-12-08', emp_name: 'สมชาย' },
      { status: 'manager_approved', start_date: '2026-12-09', end_date: '2026-12-10' },
    ],
    payrollHistory: [
      { pay_date: '2026-12-05', net_pay: 45000, status: 'paid' },
      { pay_date: '2026-11-28', net_pay: 48000, status: 'paid' },
    ],
    todayIso: '2026-12-07',
    monthPrefix: '2026-12',
  })
  assert.equal(kpis.totalEmployees, 2)
  assert.equal(kpis.monthlySalaryExpense, 50000)
  assert.equal(kpis.paidThisMonth, 45000)
  assert.equal(kpis.paidThisYear, 93000)
  assert.equal(kpis.onLeaveToday, 1)
  assert.equal(kpis.pendingLeaveCount, 1)
  assert.equal(kpis.lateToday, 1)
  assert.equal(kpis.absentMonth, 1)
  assert.equal(kpis.otHoursMonth, 5.5)
  assert.equal(kpis.otHoursYear, 5.5)
})

test('computePayrollTotals includes diligence bonus and commission', () => {
  const plan = computePayrollTotals({
    baseSalary: 25000,
    otAmount: 2000,
    diligenceBonus: 1000,
    commission: 3000,
    ssfEmployee: 750,
    whtAmount: 500,
  })
  assert.equal(plan.grossPay, 31000)
  assert.equal(plan.netPay, 29750)
})

test('buildPayrollBankCsvRows formats bank export rows cleanly', () => {
  const rows = buildPayrollBankCsvRows(
    [{ run_code: 'PAY-202612', emp_id: 'e1', emp_name: 'สมชาย', pay_date: '2026-12-28', net_pay: 29750 }],
    [{ id: 'e1', emp_code: 'EMP-01', bank_name: 'กสิกรไทย', bank_account_no: '123-4-56789-0' }]
  )
  assert.equal(rows[0]['ธนาคาร'], 'กสิกรไทย')
  assert.equal(rows[0]['ยอดโอนสุทธิ'], 29750)
})

test('getActiveEmployees excludes inactive employees', () => {
  const active = getActiveEmployees([
    { id: '1', status: 'active' },
    { id: '2', status: 'inactive' },
    { id: '3' },
  ])
  assert.equal(active.length, 2)
})

test('generateEmpCodeForDepartment increments sequence per department prefix', () => {
  const emps = [
    { emp_code: 'EMP-ENG-001' },
    { emp_code: 'EMP-ENG-002' },
    { emp_code: 'EMP-ACC-005' },
  ]
  assert.equal(generateEmpCodeForDepartment('ENG', emps), 'EMP-ENG-003')
  assert.equal(generateEmpCodeForDepartment('ACC', emps), 'EMP-ACC-006')
  assert.equal(generateEmpCodeForDepartment('HR', emps), 'EMP-HR-001')
})

test('validateLeaveRequestQuota blocks leave requests exceeding remaining balance', () => {
  const emp = { id: 'e1', annual_leave_quota: 6, sick_leave_quota: 30, personal_leave_quota: 3 }
  const leaves = [
    { emp_id: 'e1', leave_type: 'annual', start_date: '2026-02-01', days: 4, status: 'approved' },
  ]
  const ok = validateLeaveRequestQuota({ employee: emp, leaves, leaveType: 'annual', days: 2, year: 2026 })
  assert.equal(ok.valid, true)
  assert.equal(ok.remaining, 2)

  const over = validateLeaveRequestQuota({ employee: emp, leaves, leaveType: 'annual', days: 3, year: 2026 })
  assert.equal(over.valid, false)
  assert.match(over.message, /เกินสิทธิ์/)
})

test('findOverlappingLeave detects overlapping active/pending leaves and ignores rejected', () => {
  const leaves = [
    { id: 'l1', emp_id: 'e1', leave_type: 'annual', start_date: '2026-12-10', end_date: '2026-12-12', status: 'approved' },
    { id: 'l2', emp_id: 'e1', leave_type: 'sick', start_date: '2026-12-15', end_date: '2026-12-15', status: 'rejected' },
  ]
  const overlap = findOverlappingLeave({ empId: 'e1', startDate: '2026-12-11', endDate: '2026-12-13', leaves })
  assert.equal(overlap.hasOverlap, true)
  assert.equal(overlap.conflict.id, 'l1')

  const okRejected = findOverlappingLeave({ empId: 'e1', startDate: '2026-12-15', endDate: '2026-12-15', leaves })
  assert.equal(okRejected.hasOverlap, false)

  const okOther = findOverlappingLeave({ empId: 'e1', startDate: '2026-12-13', endDate: '2026-12-14', leaves })
  assert.equal(okOther.hasOverlap, false)
})

test('findDuplicatePayrollEmployees detects employees already paid in overlapping period and ignores cancelled', () => {
  const selectedEmployees = [
    { id: 'e1', full_name: 'สมชาย' },
    { id: 'e2', full_name: 'มานี' },
  ]
  const payrollHistory = [
    { emp_id: 'e1', emp_name: 'สมชาย', run_code: 'PAY-202612', pay_period_start: '2026-12-01', pay_period_end: '2026-12-31', status: 'paid' },
    { emp_id: 'e2', emp_name: 'มานี', run_code: 'PAY-202612-OLD', pay_period_start: '2026-12-01', pay_period_end: '2026-12-31', status: 'cancelled' },
  ]
  const dup = findDuplicatePayrollEmployees({
    selectedEmployees,
    payrollHistory,
    payPeriodStart: '2026-12-01',
    payPeriodEnd: '2026-12-31',
  })
  assert.equal(dup.hasDuplicates, true)
  assert.equal(dup.duplicates.length, 1)
  assert.equal(dup.duplicates[0].empId, 'e1')

  const okNextMonth = findDuplicatePayrollEmployees({
    selectedEmployees,
    payrollHistory,
    payPeriodStart: '2027-01-01',
    payPeriodEnd: '2027-01-31',
  })
  assert.equal(okNextMonth.hasDuplicates, false)
})

test('findEmployeeHeldAssets & findInactiveEmployeesWithHeldAssets detect unreturned assets for inactive staff', () => {
  const employees = [
    { id: 'e1', emp_code: 'EMP-001', full_name: 'สมชาย ใจดี', status: 'inactive' },
    { id: 'e2', emp_code: 'EMP-002', full_name: 'มานี มีสุข', status: 'active' },
  ]
  const assets = [
    { id: 'a1', asset_code: 'AST-01', asset_name: 'MacBook Pro', assigned_to: 'สมชาย ใจดี', status: 'in_use' },
    { id: 'a2', asset_code: 'AST-02', asset_name: 'iPhone', assigned_to: 'สมชาย ใจดี', status: 'returned' },
    { id: 'a3', asset_code: 'AST-03', asset_name: 'Dell', assigned_to: 'มานี มีสุข', status: 'in_use' },
  ]
  const heldE1 = findEmployeeHeldAssets(employees[0], assets)
  assert.equal(heldE1.length, 1)
  assert.equal(heldE1[0].asset_code, 'AST-01')

  const alerts = findInactiveEmployeesWithHeldAssets(employees, assets)
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0].employee.id, 'e1')
  assert.equal(alerts[0].heldAssets.length, 1)
})

test('getTodayAttendanceStatus & findPendingCheckouts detect duplicate check-in and missing check-out', () => {
  const att = [
    { id: 'a1', emp_id: 'e1', work_date: '2026-12-07', status: 'present', check_in_at: '2026-12-07T08:30:00Z', check_out_at: null },
    { id: 'a2', emp_id: 'e2', work_date: '2026-12-07', status: 'present', check_in_at: '2026-12-07T08:30:00Z', check_out_at: '2026-12-07T17:30:00Z' },
  ]
  const st1 = getTodayAttendanceStatus('e1', att, '2026-12-07')
  assert.equal(st1.hasCheckedIn, true)
  assert.equal(st1.hasCheckedOut, false)
  assert.equal(st1.pendingCheckout, true)

  const st2 = getTodayAttendanceStatus('e2', att, '2026-12-07')
  assert.equal(st2.hasCheckedIn, true)
  assert.equal(st2.hasCheckedOut, true)
  assert.equal(st2.pendingCheckout, false)

  const st3 = getTodayAttendanceStatus('e3', att, '2026-12-07')
  assert.equal(st3.hasCheckedIn, false)

  const pending = findPendingCheckouts(att)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].id, 'a1')
})

test('computeAbsentDeduction counts absent days in period and calculates daily deduction', () => {
  const emp = { id: 'e1', salary: 30000 } // one day = salary / 30
  const att = [
    { emp_id: 'e1', work_date: '2026-12-03', status: 'absent' },
    { emp_id: 'e1', work_date: '2026-12-10', status: 'absent' },
    { emp_id: 'e1', work_date: '2026-11-28', status: 'absent' },
    { emp_id: 'e1', work_date: '2026-12-04', status: 'present' },
  ]
  const res = computeAbsentDeduction({
    employee: emp,
    attendance: att,
    payPeriodStart: '2026-12-01',
    payPeriodEnd: '2026-12-31',
  })
  assert.equal(res.absentDays, 2)
  assert.equal(res.dailyRate, 1000)
  assert.equal(res.deductionAmount, 2000)
})

test('sumPayrollOtHours pays only approved OT in the period and reports the rest as unapproved', () => {
  const attendance = [
    { emp_id: 'e1', work_date: '2026-12-02', ot_hours: 3, ot_status: 'approved' },
    { emp_id: 'e1', work_date: '2026-12-03', ot_hours: 10, ot_status: 'pending' },
    { emp_id: 'e1', work_date: '2026-12-04', ot_hours: 2, ot_status: 'none' },
    { emp_id: 'e1', work_date: '2026-12-05', ot_hours: 4, ot_status: 'rejected' },
    { emp_id: 'e1', work_date: '2026-11-30', ot_hours: 5, ot_status: 'approved' },
    { emp_id: 'e2', work_date: '2026-12-02', ot_hours: 7, ot_status: 'approved' },
  ]
  assert.deepEqual(
    sumPayrollOtHours({ empId: 'e1', attendance, payPeriodStart: '2026-12-01', payPeriodEnd: '2026-12-31' }),
    { approvedHours: 3, unapprovedHours: 12 }
  )
})

test('monthlyPitWithholding: progressive annualized PIT', () => {
  assert.equal(monthlyPitWithholding({ monthlyIncome: 15000, monthlySso: 750 }), 0)
  // 360,000 - 100,000 - 60,000 - 9,000 = 191,000 -> 41,000 x 5% = 2,050 / 12
  assert.equal(monthlyPitWithholding({ monthlyIncome: 30000, monthlySso: 750 }), 170.83)
  // 1,031,000 taxable -> 7,500 + 20,000 + 37,500 + 50,000 + 7,750 = 122,750 / 12
  assert.equal(monthlyPitWithholding({ monthlyIncome: 100000, monthlySso: 750 }), 10229.17)
})

test('ssoContribution: 5% of the own salary, no ceiling or floor, whole baht', () => {
  assert.equal(ssoContribution({ wage: 25000 }), 1250)
  assert.equal(ssoContribution({ wage: 12000 }), 600)
  assert.equal(ssoContribution({ wage: 1000 }), 50)
  assert.equal(ssoContribution({ wage: 0 }), 0)
  // Social Security Act s.46: 50 satang and up counts as 1 baht, less is dropped
  assert.equal(ssoContribution({ wage: 12345 }), 617) // 617.25
  assert.equal(ssoContribution({ wage: 12330 }), 617) // 616.50
  assert.equal(ssoContribution({ wage: 30000, rate: 0.03 }), 900)
  assert.equal(ssoContribution({ wage: 30000, rate: 0 }), 0)
})

test('ssoWageCeiling: follows the pay date', () => {
  assert.deepEqual(['2025-12-31', '2026-12-25', '2029-01-01', ''].map(ssoWageCeiling), [15000, 17500, 20000, 15000])
})

test('tax relief for social security stops at the legal ceiling even when more is deducted', () => {
  const tax = (sso) => monthlyTopUpWithholding({ empId: 'e1', income: 60000, sso, payDate: '2026-12-31' })
  assert.equal(tax(3000), tax(875))
  assert.ok(tax(500) > tax(875))
})

test('leaveDaysBetween: inclusive calendar days from the date range, 0 when the range is unusable', () => {
  assert.equal(leaveDaysBetween('2026-12-01', '2026-12-01'), 1)
  assert.equal(leaveDaysBetween('2026-12-01', '2026-12-05'), 5)
  assert.equal(leaveDaysBetween('2026-12-30', '2027-01-02'), 4)
  assert.equal(leaveDaysBetween('2026-12-05', '2026-12-01'), 0)
  assert.equal(leaveDaysBetween('2026-12-01', ''), 0)
  assert.equal(leaveDaysBetween('', '2026-12-01'), 0)
})

test('paying OT after the salary of the same period is not a duplicate, paying OT twice is', () => {
  const selectedEmployees = [{ id: 'e1', full_name: 'สมชาย' }]
  const period = { payPeriodStart: '2026-12-01', payPeriodEnd: '2026-12-31' }
  const salaryPaid = [{ emp_id: 'e1', pay_type: 'salary', pay_period_start: '2026-12-01', pay_period_end: '2026-12-31', status: 'paid' }]
  assert.equal(findDuplicatePayrollEmployees({ selectedEmployees, payrollHistory: salaryPaid, ...period, payTypes: ['ot'] }).hasDuplicates, false)
  assert.equal(findDuplicatePayrollEmployees({ selectedEmployees, payrollHistory: salaryPaid, ...period, payTypes: ['salary', 'ot'] }).hasDuplicates, true)
  const otPaid = [{ ...salaryPaid[0], pay_type: 'ot' }]
  assert.equal(findDuplicatePayrollEmployees({ selectedEmployees, payrollHistory: otPaid, ...period, payTypes: ['ot'] }).hasDuplicates, true)
  // a row saved before pay types existed counts as salary
  const oldRow = [{ emp_id: 'e1', pay_period_start: '2026-12-01', pay_period_end: '2026-12-31', status: 'paid' }]
  assert.equal(findDuplicatePayrollEmployees({ selectedEmployees, payrollHistory: oldRow, ...period, payTypes: ['ot'] }).hasDuplicates, false)
})

import { buildPayrollBankCsvRows as bankRows, monthlyTopUpWithholding, monthlyPitWithholding as pit, capWht } from '../src/lib/hrUtils.js'

test('salary and OT paid on the same date and run are one bank transfer per person', () => {
  const rows = bankRows([
    { run_code: 'PAY-1', pay_date: '2026-12-31', emp_id: 'e1', emp_name: 'ก', pay_type: 'salary', net_pay: 29000, status: 'paid' },
    { run_code: 'PAY-1', pay_date: '2026-12-31', emp_id: 'e1', emp_name: 'ก', pay_type: 'ot', net_pay: 500, status: 'paid' },
    { run_code: 'PAY-1', pay_date: '2026-12-31', emp_id: 'e2', emp_name: 'ข', net_pay: 100, status: 'paid' },
  ])
  assert.equal(rows.length, 2)
  assert.equal(rows[0].ยอดโอนสุทธิ, 29500)
  assert.equal(rows[1].ยอดโอนสุทธิ, 100)
})

test('OT paid on its own is taxed on the month total minus tax already withheld', () => {
  const paid = [{ emp_id: 'e1', pay_date: '2026-12-01', status: 'paid', gross_pay: 60000, ssf_employee: 875, wht_amount: 3000 }]
  const full = pit({ monthlyIncome: 65000, monthlySso: 875 })
  assert.equal(monthlyTopUpWithholding({ empId: 'e1', income: 5000, payDate: '2026-12-15', payrollHistory: paid }), Math.max(0, Math.round((full - 3000) * 100) / 100))
  // cancelled rows and other months do not count
  const noise = [{ ...paid[0], status: 'cancelled' }, { ...paid[0], pay_date: '2026-11-30' }]
  assert.equal(monthlyTopUpWithholding({ empId: 'e1', income: 5000, payDate: '2026-12-15', payrollHistory: noise }), pit({ monthlyIncome: 5000, monthlySso: 0 }))
})

test('tax is never more than the amount paid', () => {
  assert.equal(capWht(1500, 1000), 1000)
  assert.equal(capWht(-5, 1000), 0)
  assert.equal(capWht(50, 1000), 50)
})

test('salary paid after OT of the same month is taxed on both, minus the tax of the OT row', () => {
  const ot = [{ emp_id: 'e1', pay_type: 'ot', pay_date: '2026-12-10', status: 'paid', gross_pay: 5000, wht_amount: 20 }]
  const got = monthlyTopUpWithholding({ empId: 'e1', income: 60000, sso: 875, payDate: '2026-12-31', payrollHistory: ot, payTypes: ['ot'] })
  assert.equal(got, Math.round((pit({ monthlyIncome: 65000, monthlySso: 875 }) - 20) * 100) / 100)
  assert.ok(got > pit({ monthlyIncome: 60000, monthlySso: 875 }))
})

test('a bonus of the month is not annualised into the OT tax', () => {
  const bonus = [{ emp_id: 'e1', pay_type: 'bonus', pay_date: '2026-12-10', status: 'paid', gross_pay: 200000, wht_amount: 0 }]
  assert.equal(monthlyTopUpWithholding({ empId: 'e1', income: 5000, payDate: '2026-12-15', payrollHistory: bonus }), pit({ monthlyIncome: 5000, monthlySso: 0 }))
})
