import { round2 } from '../../lib/tax'
import { useEffect, useState, useMemo } from 'react'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import {
  computePayrollPlan,
  postPayrollToAccounting,
  fetchPayrollHistory,
} from '../../lib/payrollAccounting'
import { useAuth } from '../../context/AuthContext'
import { can, canViewPayroll, requireWrite, errorMessage } from '../../lib/permissions'
import { toast } from '../../lib/toast'
import StatusBadge from '../../components/common/StatusBadge'
import SkeletonTable from '../../components/common/SkeletonTable'
import { Users, Clock, Calendar, Briefcase, Wallet, AlertCircle, RefreshCw } from 'lucide-react'

// ── ค่าคงที่ ──────────────────────────────────────────────────────────────
const SSF_RATE  = 0.05   // ประกันสังคม 5% (ทั้งลูกจ้างและนายจ้าง)
const OT_MULT   = 1.5    // OT 1.5 เท่า (อัตราต่ำสุดตามกฎหมาย)

// คำนวณอัตรา OT จากเงินเดือน (เงินเดือน / 26 วัน / 8 ชม. * 1.5)
const calcOtRate = (salary) => round2(((Number(salary) || 0) / 26 / 8) * OT_MULT)

// [status group of StatusBadge, label]; ค่าที่ไม่รู้จักแสดงตามที่เก็บใน DB
const ATTENDANCE_STATUS = { normal: ['success', 'ตรงเวลา'], present: ['success', 'ตรงเวลา'], late: ['warning', 'สาย'] }
const LEAVE_STATUS = { approved: ['success', 'อนุมัติแล้ว'], pending: ['waiting_approval', 'รออนุมัติ'], rejected: ['danger', 'ไม่อนุมัติ'] }
const ASSET_STATUS = { in_use: ['success', 'ใช้งานอยู่'], disposed: ['draft', 'จำหน่ายแล้ว'], inactive: ['danger', 'ชำรุด/ตัดจำหน่าย'] }
const PAYROLL_STATUS = { paid: ['success', 'จ่ายแล้ว'], approved: ['in_progress', 'อนุมัติแล้ว'], draft: ['draft', 'ฉบับร่าง'], cancelled: ['danger', 'ยกเลิก'] }
const LEAVE_TYPE = { sick: 'ลาป่วย', personal: 'ลากิจ', vacation: 'ลาพักผ่อน', annual: 'ลาพักผ่อน' }

const badge = (map, value) => {
  const [group, label] = map[value] || ['draft', value || '-']
  return <StatusBadge status={group} label={label} />
}

const surface = 'rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
const fieldLabel = 'mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300'
const code = 'font-mono text-xs font-bold text-sky-800 dark:text-sky-400'
const strong = 'font-semibold text-slate-900 dark:text-slate-100'
const muted = 'text-slate-500 dark:text-slate-400'
const iconButton = 'rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer'

const th = (label, align = 'left') => ({ label, align })
const td = (align = 'left') =>
  `px-3.5 py-3 align-middle ${align === 'right' ? 'text-right tabular-nums' : align === 'center' ? 'text-center' : ''}`
const ALIGN = { left: 'text-left', center: 'text-center', right: 'text-right' }

function DataTable({ title, action, head, rows, empty, renderRow, footer }) {
  return (
    <section className={`${surface} overflow-hidden`}>
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 py-3">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">{title}</h2>
        {action}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full table-auto text-xs text-slate-600 dark:text-slate-300">
          <thead className="border-b-2 border-slate-300 dark:border-slate-700 bg-slate-100/90 dark:bg-slate-800/90 text-[11px] font-bold text-slate-700 dark:text-slate-200">
            <tr>
              {head.map((h, i) => (
                <th key={i} scope="col" className={`whitespace-nowrap px-3.5 py-3 ${ALIGN[h.align]}`}>{h.label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={head.length} className={`px-4 py-10 text-center ${muted}`}>{empty}</td>
              </tr>
            ) : (
              rows.map(renderRow)
            )}
          </tbody>
          {footer}
        </table>
      </div>
    </section>
  )
}

const rowCls = 'hover:bg-emerald-50/70 dark:hover:bg-slate-800/90 transition-colors'

export default function HRDashboard() {
  const { profile } = useAuth()
  const canEdit = can(profile?.role, 'hr')
  // บัญชีเห็นเฉพาะประวัติเงินเดือน ไม่โหลดข้อมูลบุคลากรอื่น
  const [activeTab, setActiveTab] = useState(canEdit ? 'employees' : 'payroll')
  const [loadError, setLoadError] = useState('')
  const [employees, setEmployees]   = useState([])
  const [attendance, setAttendance] = useState([])
  const [leaves, setLeaves]         = useState([])
  const [assets, setAssets]         = useState([])
  const [payrollHistory, setPayrollHistory] = useState([])
  const [projects, setProjects]     = useState([])
  const [loading, setLoading]       = useState(true)

  // Payroll form state
  const [payrollForm, setPayrollForm] = useState({
    runCode:        '',
    payPeriodStart: '',
    payPeriodEnd:   '',
    payDate:        new Date().toISOString().slice(0, 10),
    projectId:      '',
    selectedEmpIds: [],   // เลือกหลายคนได้
    whtPct:         3,    // WHT ภ.ง.ด.1 (%)
    notes:          '',
  })
  const [payrollSaving, setPayrollSaving]   = useState(false)
  const [payrollError, setPayrollError]     = useState('')

  // ── โหลดข้อมูล ──────────────────────────────────────────────────────────
  useEffect(() => {
    loadAll()
    loadPayrollHistory() // การ์ดเงินเดือนต้องมีจำนวนตั้งแต่เปิดหน้า
  }, [])

  async function loadAll() {
    if (!canEdit) return setLoading(false)
    setLoading(true)
    setLoadError('')
    try {
      const [empRes, attRes, levRes, astRes, prjRes] = await Promise.all([
        supabase.from('employees').select('*').order('emp_code', { ascending: true }),
        supabase.from('attendance_records').select('*').order('work_date', { ascending: false }),
        supabase.from('leave_requests').select('*').order('start_date', { ascending: false }),
        supabase.from('company_assets').select('*').order('asset_code', { ascending: true }),
        supabase.from('projects').select('id, project_code, project_name').order('project_code'),
      ])
      const failed = [empRes, attRes, levRes, astRes, prjRes].find((r) => r.error)
      if (failed) setLoadError(errorMessage(failed.error))
      setEmployees(empRes.data || [])
      setAttendance(attRes.data || [])
      setLeaves(levRes.data || [])
      setAssets(astRes.data || [])
      setProjects(prjRes.data || [])
    } catch (err) {
      console.error(err)
      setLoadError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  async function loadPayrollHistory() {
    try {
      const rows = await fetchPayrollHistory({ limit: 200 })
      setPayrollHistory(rows)
    } catch (err) {
      console.error('fetchPayrollHistory', err)
      setLoadError(errorMessage(err))
    }
  }

  // โหลดประวัติ payroll เมื่อสลับมา tab payroll
  useEffect(() => {
    if (activeTab === 'payroll') loadPayrollHistory()
  }, [activeTab])

  // ── KPI ─────────────────────────────────────────────────────────────────
  const totalPayroll   = employees.reduce((s, e) => s + Number(e.salary || 0), 0)
  const totalOtHours   = attendance.reduce((s, a) => s + Number(a.ot_hours || 0), 0)
  const pendingLeaves  = leaves.filter((l) => l.status === 'pending').length
  const totalAssetsCount = assets.length

  // ── คำนวณตัวอย่าง payroll preview สำหรับพนักงานที่เลือก ──────────────
  const selectedEmployees = useMemo(
    () => employees.filter((e) => payrollForm.selectedEmpIds.includes(e.id)),
    [employees, payrollForm.selectedEmpIds]
  )

  const payrollPreviewRows = useMemo(() => {
    return selectedEmployees.map((e) => {
      // หา OT ชั่วโมงในงวดจาก attendance
      const otHours = attendance
        .filter(
          (a) =>
            a.emp_id === e.id &&
            (!payrollForm.payPeriodStart || a.work_date >= payrollForm.payPeriodStart) &&
            (!payrollForm.payPeriodEnd || a.work_date <= payrollForm.payPeriodEnd)
        )
        .reduce((s, a) => s + Number(a.ot_hours || 0), 0)

      const salary     = Number(e.salary || 0)
      const otRate     = calcOtRate(salary)
      const otAmount   = round2(otHours * otRate)
      const ssfEmp     = round2(Math.min(salary, 15000) * SSF_RATE)
      const ssfEmpr    = ssfEmp
      const grossPay   = round2(salary + otAmount)
      const whtAmount  = round2(grossPay * (Number(payrollForm.whtPct || 0) / 100))
      const { netPay } = computePayrollPlan({
        baseSalary: salary,
        otAmount,
        ssfEmployee: ssfEmp,
        ssfEmployer: ssfEmpr,
        whtAmount,
        projectId: payrollForm.projectId || null,
      })

      return { emp: e, salary, otHours, otRate, otAmount, ssfEmp, ssfEmpr, grossPay, whtAmount, netPay }
    })
  }, [selectedEmployees, attendance, payrollForm])

  const previewTotal = useMemo(
    () => payrollPreviewRows.reduce((s, r) => s + r.grossPay, 0),
    [payrollPreviewRows]
  )

  // ── Toggle เลือก/ยกเลิกพนักงาน ─────────────────────────────────────────
  function toggleEmp(id) {
    setPayrollForm((f) => ({
      ...f,
      selectedEmpIds: f.selectedEmpIds.includes(id)
        ? f.selectedEmpIds.filter((x) => x !== id)
        : [...f.selectedEmpIds, id],
    }))
  }

  function selectAllEmps() {
    setPayrollForm((f) => ({
      ...f,
      selectedEmpIds:
        f.selectedEmpIds.length === employees.length
          ? []
          : employees.map((e) => e.id),
    }))
  }

  // ── บันทึก payroll ──────────────────────────────────────────────────────
  async function handlePostPayroll(e) {
    e.preventDefault()
    setPayrollError('')
    if (!requireWrite(profile?.role, 'hr')) return

    if (payrollPreviewRows.length === 0) {
      return setPayrollError('กรุณาเลือกพนักงานอย่างน้อย 1 คน')
    }
    if (!payrollForm.payPeriodStart || !payrollForm.payPeriodEnd || !payrollForm.payDate) {
      return setPayrollError('กรุณาระบุงวดและวันที่จ่ายเงินเดือนให้ครบ')
    }
    const runCode =
      payrollForm.runCode.trim() ||
      `PAY-${payrollForm.payPeriodEnd.slice(0, 7).replace('-', '')}`

    setPayrollSaving(true)
    try {
      const results = []
      for (const row of payrollPreviewRows) {
        const res = await postPayrollToAccounting({
          runCode,
          payPeriodStart: payrollForm.payPeriodStart,
          payPeriodEnd:   payrollForm.payPeriodEnd,
          payDate:        payrollForm.payDate,
          empId:          row.emp.id,
          empName:        row.emp.full_name,
          department:     row.emp.department,
          projectId:      payrollForm.projectId || null,
          baseSalary:     row.salary,
          otHours:        row.otHours,
          otRate:         row.otRate,
          ssfEmployee:    row.ssfEmp,
          ssfEmployer:    row.ssfEmpr,
          whtAmount:      row.whtAmount,
          notes:          payrollForm.notes,
        })
        results.push(res)
      }
      toast(`บันทึกจ่ายเงินเดือนแล้ว ${results.length} คน รวม ${baht(previewTotal)} บาท`, 'success')
      setPayrollForm((f) => ({ ...f, selectedEmpIds: [] }))
      await loadPayrollHistory()
    } catch (err) {
      console.error('postPayrollToAccounting error:', err)
      setPayrollError(errorMessage(err) || 'บันทึกเงินเดือนไม่สำเร็จ')
    } finally {
      setPayrollSaving(false)
    }
  }

  // ── Render ───────────────────────────────────────────────────────────────
  const tabs = [
    { key: 'employees', label: 'พนักงาน', icon: Users, value: employees.length, unit: 'คน', note: `เงินเดือนรวม ฿${baht(totalPayroll)} ต่อเดือน` },
    { key: 'attendance', label: 'ลงเวลาและ OT', icon: Clock, value: totalOtHours, unit: 'ชม. OT', note: `${attendance.length} รายการลงเวลา` },
    { key: 'leaves', label: 'การลา', icon: Calendar, value: pendingLeaves, unit: 'รออนุมัติ', note: `ทั้งหมด ${leaves.length} คำขอ` },
    { key: 'assets', label: 'ทรัพย์สินบริษัท', icon: Briefcase, value: totalAssetsCount, unit: 'รายการ', note: 'ที่พนักงานถือครอง' },
    { key: 'payroll', label: 'เงินเดือน', icon: Wallet, value: payrollHistory.length, unit: 'รายการจ่าย', note: canEdit ? 'จ่ายเงินเดือนและลงบัญชี' : 'ดูประวัติการจ่าย' },
  ].filter((t) => canEdit || t.key === 'payroll')

  const total = (key) => payrollPreviewRows.reduce((s, r) => s + r[key], 0)
  const refresh = (onClick) => (
    <button type="button" onClick={onClick} className={iconButton} aria-label="โหลดข้อมูลใหม่" title="โหลดข้อมูลใหม่">
      <RefreshCw className="h-3.5 w-3.5" />
    </button>
  )

  if (!canViewPayroll(profile?.role)) return null

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">บุคลากร</h1>
        <p className={`text-xs ${muted}`}>
          {canEdit ? 'ทะเบียนพนักงาน ลงเวลา การลา ทรัพย์สิน และเงินเดือน' : 'ประวัติการจ่ายเงินเดือน (ดูอย่างเดียว)'}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {tabs.map(({ key, label, icon: Icon, value, unit, note }) => {
          const active = activeTab === key
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => setActiveTab(key)}
              className={`cursor-pointer rounded-2xl border p-4 text-left transition-all ${
                active
                  ? 'border-emerald-500 bg-emerald-50/70 shadow-sm dark:border-amber-500 dark:bg-slate-800'
                  : 'border-slate-200 bg-white hover:border-emerald-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-600'
              }`}
            >
              <span className={`flex items-center gap-1.5 text-xs font-semibold ${muted}`}>
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </span>
              <span className="mt-2 flex items-baseline gap-1.5 text-2xl font-black tabular-nums tracking-tight text-slate-900 dark:text-slate-100">
                {value}
                <span className={`text-sm font-semibold ${muted}`}>{unit}</span>
              </span>
              <span className={`mt-1.5 block text-[11px] tabular-nums ${muted}`}>{note}</span>
            </button>
          )
        })}
      </div>

      {loadError && <p role="alert" className="text-sm text-rose-600">โหลดข้อมูลไม่สำเร็จ: {loadError}</p>}

      {loading ? (
        <div className={surface}><SkeletonTable rows={5} cols={6} /></div>
      ) : activeTab === 'employees' ? (
        <DataTable
          title="รายชื่อพนักงาน"
          action={refresh(loadAll)}
          head={[th('รหัส'), th('ชื่อ-สกุล'), th('แผนก'), th('ตำแหน่ง'), th('เงินเดือนฐาน', 'right'), th('อัตรา OT ต่อชม.', 'right'), th('เบอร์ติดต่อ'), th('วันเริ่มงาน')]}
          rows={employees}
          empty="ยังไม่มีข้อมูลพนักงาน"
          renderRow={(e) => (
            <tr key={e.id} className={rowCls}>
              <td className={`${td()} ${code}`}>{e.emp_code}</td>
              <td className={`${td()} ${strong}`}>{e.full_name}</td>
              <td className={td()}>{e.department}</td>
              <td className={td()}>{e.position}</td>
              <td className={`${td('right')} ${strong}`}>{baht(e.salary)}</td>
              <td className={td('right')}>{baht(calcOtRate(e.salary))}</td>
              <td className={`${td()} tabular-nums`}>{e.phone || '-'}</td>
              <td className={`${td()} tabular-nums`}>{e.start_date || '-'}</td>
            </tr>
          )}
        />
      ) : activeTab === 'attendance' ? (
        <DataTable
          title="การลงเวลาและพิกัดหน้างาน"
          action={refresh(loadAll)}
          head={[th('วันที่'), th('พนักงาน'), th('เวลาเข้า', 'center'), th('เวลาออก', 'center'), th('พิกัด GPS'), th('OT (ชม.)', 'right'), th('ค่า OT', 'right'), th('สถานะ', 'center')]}
          rows={attendance}
          empty="ยังไม่มีการลงเวลา"
          renderRow={(a) => {
            const emp = employees.find((e) => e.id === a.emp_id)
            const otAmt = round2(Number(a.ot_hours || 0) * calcOtRate(emp?.salary ?? 0))
            return (
              <tr key={a.id} className={rowCls}>
                <td className={`${td()} tabular-nums`}>{a.work_date}</td>
                <td className={`${td()} ${strong}`}>{a.emp_name}</td>
                <td className={`${td('center')} tabular-nums`}>{a.check_in_time}</td>
                <td className={`${td('center')} tabular-nums`}>{a.check_out_time}</td>
                <td className={`${td()} ${muted}`}>{a.gps_location}</td>
                <td className={td('right')}>{Number(a.ot_hours) > 0 ? a.ot_hours : '-'}</td>
                <td className={td('right')}>{otAmt > 0 ? baht(otAmt) : '-'}</td>
                <td className={td('center')}>{badge(ATTENDANCE_STATUS, a.status)}</td>
              </tr>
            )
          }}
        />
      ) : activeTab === 'leaves' ? (
        <DataTable
          title="คำขอลา"
          action={refresh(loadAll)}
          head={[th('พนักงาน'), th('ประเภท'), th('ช่วงวันที่'), th('จำนวนวัน', 'right'), th('เหตุผล'), th('ผู้อนุมัติ'), th('สถานะ', 'center')]}
          rows={leaves}
          empty="ยังไม่มีคำขอลา"
          renderRow={(l) => (
            <tr key={l.id} className={rowCls}>
              <td className={`${td()} ${strong}`}>{l.emp_name}</td>
              <td className={td()}>{LEAVE_TYPE[l.leave_type] || l.leave_type}</td>
              <td className={`${td()} whitespace-nowrap tabular-nums`}>{l.start_date} ถึง {l.end_date}</td>
              <td className={td('right')}>{l.days}</td>
              <td className={`${td()} ${muted}`}>{l.reason}</td>
              <td className={td()}>{l.approver || '-'}</td>
              <td className={td('center')}>{badge(LEAVE_STATUS, l.status)}</td>
            </tr>
          )}
        />
      ) : activeTab === 'assets' ? (
        <DataTable
          title="ทรัพย์สินและอุปกรณ์ประจำตัวพนักงาน"
          action={refresh(loadAll)}
          head={[th('รหัสทรัพย์สิน'), th('ชื่อทรัพย์สิน'), th('หมวดหมู่'), th('Serial No.'), th('ผู้ถือครอง'), th('มูลค่าซื้อ', 'right'), th('สถานะ', 'center')]}
          rows={assets}
          empty="ยังไม่มีทรัพย์สิน"
          renderRow={(ast) => (
            <tr key={ast.id} className={rowCls}>
              <td className={`${td()} ${code}`}>{ast.asset_code}</td>
              <td className={`${td()} ${strong}`}>{ast.asset_name}</td>
              <td className={td()}>{ast.category}</td>
              <td className={`${td()} font-mono ${muted}`}>{ast.serial_no || '-'}</td>
              <td className={td()}>{ast.assigned_to}</td>
              <td className={`${td('right')} ${strong}`}>{baht(ast.purchase_cost)}</td>
              <td className={td('center')}>{badge(ASSET_STATUS, ast.status)}</td>
            </tr>
          )}
        />
      ) : activeTab === 'payroll' ? (
        <div className="space-y-4">
          {canEdit && (
            <form onSubmit={handlePostPayroll} className={`${surface} space-y-4 p-4`}>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">จ่ายเงินเดือน</h2>
                <p className={`text-xs ${muted}`}>เลือกพนักงานและงวด เมื่อบันทึก ระบบสร้างรายการค่าใช้จ่ายและลงบัญชีให้</p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label>
                  <span className={fieldLabel}>รหัสรอบจ่าย</span>
                  <input type="text" placeholder="เช่น PAY-202611" value={payrollForm.runCode}
                    onChange={(e) => setPayrollForm(f => ({ ...f, runCode: e.target.value }))} className="input font-mono" />
                </label>
                <label>
                  <span className={fieldLabel}>ต้นงวด *</span>
                  <input type="date" required value={payrollForm.payPeriodStart}
                    onChange={(e) => setPayrollForm(f => ({ ...f, payPeriodStart: e.target.value }))} className="input" />
                </label>
                <label>
                  <span className={fieldLabel}>สิ้นงวด *</span>
                  <input type="date" required value={payrollForm.payPeriodEnd}
                    onChange={(e) => setPayrollForm(f => ({ ...f, payPeriodEnd: e.target.value }))} className="input" />
                </label>
                <label>
                  <span className={fieldLabel}>วันที่จ่าย *</span>
                  <input type="date" required value={payrollForm.payDate}
                    onChange={(e) => setPayrollForm(f => ({ ...f, payDate: e.target.value }))} className="input" />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label>
                  <span className={fieldLabel}>โครงการ (ถ้าเป็นค่าแรงหน้างาน)</span>
                  <select value={payrollForm.projectId}
                    onChange={(e) => setPayrollForm(f => ({ ...f, projectId: e.target.value }))} className="input">
                    <option value="">ไม่ระบุโครงการ (เงินเดือนทั่วไป)</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>{p.project_code} {p.project_name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className={fieldLabel}>อัตรา WHT ภ.ง.ด.1 (%)</span>
                  <input type="number" min="0" max="40" step="0.1" value={payrollForm.whtPct}
                    onChange={(e) => setPayrollForm(f => ({ ...f, whtPct: e.target.value }))} className="input" />
                </label>
                <label>
                  <span className={fieldLabel}>หมายเหตุ</span>
                  <input type="text" value={payrollForm.notes} placeholder="งวดประจำเดือน..."
                    onChange={(e) => setPayrollForm(f => ({ ...f, notes: e.target.value }))} className="input" />
                </label>
              </div>

              <DataTable
                title={`เลือกพนักงาน ${payrollForm.selectedEmpIds.length} จาก ${employees.length} คน`}
                head={[
                  th(
                    <input type="checkbox" aria-label="เลือกพนักงานทั้งหมด" className="h-3.5 w-3.5 rounded accent-emerald-600"
                      checked={payrollForm.selectedEmpIds.length === employees.length && employees.length > 0}
                      onChange={selectAllEmps} />
                  ),
                  th('พนักงาน'), th('แผนก'), th('เงินเดือน', 'right'), th('OT (ชม.)', 'right'), th('ค่า OT', 'right'),
                  th('ประกันสังคม', 'right'), th('WHT', 'right'), th('ยอดโอนสุทธิ', 'right'),
                ]}
                rows={employees}
                empty="ยังไม่มีข้อมูลพนักงาน"
                renderRow={(e) => {
                  const isSelected = payrollForm.selectedEmpIds.includes(e.id)
                  const preview = payrollPreviewRows.find((r) => r.emp.id === e.id)
                  return (
                    <tr key={e.id} onClick={() => toggleEmp(e.id)}
                      className={`cursor-pointer ${isSelected ? 'bg-emerald-50 dark:bg-slate-800' : rowCls}`}>
                      <td className={td()}>
                        <input type="checkbox" aria-label={`เลือก ${e.full_name}`} className="h-3.5 w-3.5 rounded accent-emerald-600"
                          checked={isSelected} onClick={(ev) => ev.stopPropagation()} onChange={() => toggleEmp(e.id)} />
                      </td>
                      <td className={td()}>
                        <span className={`block ${strong}`}>{e.full_name}</span>
                        <span className={code}>{e.emp_code}</span>
                      </td>
                      <td className={td()}>{e.department}</td>
                      <td className={td('right')}>{baht(e.salary)}</td>
                      <td className={td('right')}>{preview ? preview.otHours : '-'}</td>
                      <td className={td('right')}>{preview ? baht(preview.otAmount) : '-'}</td>
                      <td className={td('right')}>{preview ? baht(preview.ssfEmp) : '-'}</td>
                      <td className={td('right')}>{preview ? baht(preview.whtAmount) : '-'}</td>
                      <td className={`${td('right')} ${strong}`}>{preview ? baht(preview.netPay) : '-'}</td>
                    </tr>
                  )
                }}
                footer={selectedEmployees.length > 0 && (
                  <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
                    <tr>
                      <td colSpan="3" className={td()}>รวม {selectedEmployees.length} คน</td>
                      <td className={td('right')}>{baht(total('salary'))}</td>
                      <td className={td('right')}>{total('otHours').toFixed(1)}</td>
                      <td className={td('right')}>{baht(total('otAmount'))}</td>
                      <td className={td('right')}>{baht(total('ssfEmp'))}</td>
                      <td className={td('right')}>{baht(total('whtAmount'))}</td>
                      <td className={td('right')}>{baht(total('netPay'))}</td>
                    </tr>
                  </tfoot>
                )}
              />

              {selectedEmployees.length > 0 && (
                <dl className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs tabular-nums text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  <dt className="mb-1 font-bold">รายการบัญชีที่จะสร้าง</dt>
                  <dd>Dr. {payrollForm.projectId ? '5121 ต้นทุนค่าแรงโครงการ' : '5200-01 ค่าใช้จ่ายเงินเดือน'} {baht(previewTotal)}</dd>
                  <dd>Cr. 2130-01 เงินเดือนค้างจ่าย {baht(previewTotal)}</dd>
                </dl>
              )}

              {payrollError && (
                <p role="alert" className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />{payrollError}
                </p>
              )}

              <div className="flex justify-end">
                <button type="submit" disabled={payrollSaving || selectedEmployees.length === 0} className="btn-primary gap-2">
                  {payrollSaving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Wallet className="h-4 w-4" />}
                  {payrollSaving ? 'กำลังบันทึก...' : 'บันทึกจ่ายเงินเดือน'}
                </button>
              </div>
            </form>
          )}

          <DataTable
            title="ประวัติการจ่ายเงินเดือน"
            action={refresh(loadPayrollHistory)}
            head={[th('รหัสรอบ'), th('พนักงาน'), th('แผนก'), th('งวด'), th('วันที่จ่าย'), th('โครงการ'), th('เงินเดือน', 'right'), th('OT', 'right'), th('รวมก่อนหัก', 'right'), th('ยอดโอนสุทธิ', 'right'), th('สถานะ', 'center')]}
            rows={payrollHistory}
            empty={canEdit ? 'ยังไม่มีการจ่ายเงินเดือน เลือกพนักงานด้านบนเพื่อเริ่มรอบแรก' : 'ยังไม่มีการจ่ายเงินเดือน'}
            renderRow={(p) => (
              <tr key={p.id} className={rowCls}>
                <td className={`${td()} ${code}`}>{p.run_code}</td>
                <td className={`${td()} ${strong}`}>{p.emp_name}</td>
                <td className={td()}>{p.department}</td>
                <td className={`${td()} whitespace-nowrap tabular-nums`}>{p.pay_period_start} ถึง {p.pay_period_end}</td>
                <td className={`${td()} tabular-nums`}>{p.pay_date}</td>
                <td className={td()}>{p.projects?.project_code || '-'}</td>
                <td className={td('right')}>{baht(p.base_salary)}</td>
                <td className={td('right')}>{baht(p.ot_amount)}</td>
                <td className={td('right')}>{baht(p.gross_pay)}</td>
                <td className={`${td('right')} ${strong}`}>{baht(p.net_pay)}</td>
                <td className={td('center')}>{badge(PAYROLL_STATUS, p.status)}</td>
              </tr>
            )}
          />
        </div>
      ) : null}
    </div>
  )
}
