import { round2 } from '../../lib/tax'
import { useEffect, useState, useMemo, useCallback } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { baht } from '../../lib/projects'
import { exportToCSV, formatThaiDate } from '../../lib/accounting'
import { uploadFile } from '../../lib/files'
import { escHtml } from '../../lib/printElement'
import {
  computePayrollPlan,
  postPayrollToAccounting,
  fetchPayrollHistory,
} from '../../lib/payrollAccounting'
import {
  LEAVE_TYPE_LABELS,
  LEAVE_STATUS_META,
  DEFAULT_HR_DEPARTMENTS,
  getActiveEmployees,
  filterEmployees,
  calculateLeaveBalances,
  validateLeaveRequestQuota,
  computeHrExecutiveKpis,
  buildPayrollBankCsvRows,
  findOverlappingLeave,
  findDuplicatePayrollEmployees,
  findInactiveEmployeesWithHeldAssets,
  findPendingCheckouts,
  computeAbsentDeduction,
} from '../../lib/hrUtils'
import EmployeeDetailModal from './EmployeeDetailModal'
import AttendanceCheckInModal from './AttendanceCheckInModal'
import PayslipModal from './PayslipModal'
import HrAssetModal from './HrAssetModal'
import LeaveDetailModal from './LeaveDetailModal'
import AttendanceDetailModal from './AttendanceDetailModal'
import Pagination from '../../components/Pagination'
import SearchableSelect from '../../components/SearchableSelect'
import CurrencyInput from '../../components/CurrencyInput'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import {
  createDefaultAccountingDateFilter,
  matchesAccountingDateFilter,
} from '../../lib/accountingDateFilter'
import {
  Users,
  Clock,
  Calendar,
  Briefcase,
  DollarSign,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Plus,
  RefreshCw,
  Search,
  MapPin,
  FileText,
  HeartPulse,
  ShieldCheck,
  Printer,
  Download,
  UserCheck,
  Smartphone,
  Laptop,
  Car,
  Receipt,
  Sparkles,
  User,
  Camera,
  ExternalLink,
  Building2,
  BellRing,
  ArrowRight,
  Eye,
  Trash2,
} from 'lucide-react'

const SSF_RATE = 0.05
const OT_MULT = 1.5
const calcOtRate = (salary) => round2(((Number(salary) || 0) / 26 / 8) * OT_MULT)

export default function HRDashboard() {
  const { profile } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const rawRole = profile?.role || 'admin'
  const isAdminHr = rawRole === 'admin' || rawRole === 'hr'
  const isManagerRole = rawRole === 'management'
  const [roleView, setRoleView] = useState(
    rawRole === 'employee' ? 'employee' : rawRole === 'management' ? 'manager' : 'admin_hr'
  )

  const urlTab = searchParams.get('tab')
  const [activeTab, setActiveTab] = useState(
    urlTab || (rawRole === 'employee' ? 'self_service' : 'employees')
  )
  useEffect(() => {
    if (urlTab) setActiveTab(urlTab)
  }, [urlTab])
  const selectHrTab = useCallback((tabKey) => {
    setActiveTab(tabKey)
    setSearchParams({ tab: tabKey }, { replace: true })
  }, [setSearchParams])
  const [employees, setEmployees] = useState([])
  const [departmentsList, setDepartmentsList] = useState(DEFAULT_HR_DEPARTMENTS)
  const [showDeptModal, setShowDeptModal] = useState(false)
  const [deptForm, setDeptForm] = useState({ dept_code: '', dept_name: '' })
  const [deptSaving, setDeptSaving] = useState(false)
  const [attendance, setAttendance] = useState([])
  const [leaves, setLeaves] = useState([])
  const [assets, setAssets] = useState([])
  const [payrollHistory, setPayrollHistory] = useState([])
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)

  // Search & Filters
  const [empSearch, setEmpSearch] = useState('')
  const [empDept, setEmpDept] = useState('ALL')
  const [attFilter, setAttFilter] = useState('all') // 'all' | 'late' | 'absent' | 'ot'
  const [attSearch, setAttSearch] = useState('')
  const [leaveSearch, setLeaveSearch] = useState('')
  const [leaveStatusFilter, setLeaveStatusFilter] = useState('ALL')
  const [leaveTypeFilter, setLeaveTypeFilter] = useState('ALL')
  const [payrollSearch, setPayrollSearch] = useState('')
  const [assetCatFilter, setAssetCatFilter] = useState('ALL')
  const [assetSearch, setAssetSearch] = useState('')
  const [pageSize, setPageSize] = useState(10)
  const [pageByTab, setPageByTab] = useState({})
  const [dateFilter, setDateFilter] = useState(createDefaultAccountingDateFilter)
  const getPage = (tab) => pageByTab[tab] || 1
  const setPage = (tab, p) => setPageByTab((prev) => ({ ...prev, [tab]: p }))

  // Modals
  const [editingEmp, setEditingEmp] = useState(null) // null | {} (new) | emp row
  const [editingAsset, setEditingAsset] = useState(null) // null | {} (new) | asset row
  const [selectedLeave, setSelectedLeave] = useState(null)
  const [selectedAttendance, setSelectedAttendance] = useState(null)
  const [showCheckInModal, setShowCheckInModal] = useState(false)
  const [payslipEntry, setPayslipEntry] = useState(null)
  const [showLeaveModal, setShowLeaveModal] = useState(false)
  const [leaveForm, setLeaveForm] = useState({
    emp_id: '',
    leave_type: 'annual',
    start_date: new Date().toISOString().slice(0, 10),
    end_date: new Date().toISOString().slice(0, 10),
    days: '',
    reason: '',
    attachment_url: '',
  })
  const [uploadingLeavePhoto, setUploadingLeavePhoto] = useState(false)
  const [showLeaveExtras, setShowLeaveExtras] = useState(false)
  const [leaveSaving, setLeaveSaving] = useState(false)
  const [confirmDeleteEmp, setConfirmDeleteEmp] = useState(null)
  const [deletingEmp, setDeletingEmp] = useState(false)
  const [deleteEmpError, setDeleteEmpError] = useState('')
  const [rejectTarget, setRejectTarget] = useState(null) // { type: 'leave' | 'ot', item }
  const [rejectReason, setRejectReason] = useState('')
  const [rejectError, setRejectError] = useState('')
  const [rejectSaving, setRejectSaving] = useState(false)

  // Self-service employee selector
  const [selfEmpId, setSelfEmpId] = useState('')

  // Payroll form state
  const [payrollForm, setPayrollForm] = useState({
    runCode: '',
    payPeriodStart: '',
    payPeriodEnd: '',
    payDate: new Date().toISOString().slice(0, 10),
    projectId: '',
    selectedEmpIds: [],
    whtPct: 3,
    deductAbsent: true,
    notes: '',
  })
  // Per-employee bonus & commission overrides: { [empId]: { diligenceBonus: number, commission: number } }
  const [empExtras, setEmpExtras] = useState({})
  const [payrollSubTab, setPayrollSubTab] = useState('run') // 'run' | 'history'
  const [payrollSaving, setPayrollSaving] = useState(false)
  const [payrollError, setPayrollError] = useState('')
  const [payrollSuccess, setPayrollSuccess] = useState('')

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const [empRes, attRes, levRes, astRes, prjRes, deptRes] = await Promise.all([
        supabase.from('employees').select('*').order('emp_code', { ascending: true }),
        supabase.from('attendance_records').select('*').order('work_date', { ascending: false }),
        supabase
          .from('leave_requests')
          .select('*')
          .order('created_at', { ascending: false })
          .order('start_date', { ascending: false }),
        supabase.from('company_assets').select('*').order('asset_code', { ascending: true }),
        supabase.from('projects').select('id, project_code, project_name').order('project_code'),
        supabase
          .from('hr_departments')
          .select('*')
          .order('dept_code', { ascending: true })
          .then((r) => (r.error ? { data: [] } : r)),
      ])
      const empList = empRes.data || []
      setEmployees(empList)
      if ((deptRes.data || []).length > 0) setDepartmentsList(deptRes.data)
      setAttendance(attRes.data || [])
      setLeaves(levRes.data || [])
      setAssets(astRes.data || [])
      setProjects(prjRes.data || [])

      if (empList.length > 0) {
        const matched =
          empList.find((e) => e.profile_id === profile?.id || e.full_name === profile?.full_name) ||
          empList[0]
        setSelfEmpId((prev) => prev || matched.id)
      }
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }, [profile?.id, profile?.full_name])

  const loadPayrollHistory = useCallback(async () => {
    try {
      const rows = await fetchPayrollHistory({ limit: 200 })
      setPayrollHistory(rows)
    } catch (err) {
      console.error('fetchPayrollHistory', err)
    }
  }, [])

  useEffect(() => {
    loadAll()
    loadPayrollHistory()
  }, [loadAll, loadPayrollHistory])

  // KPIs
  const kpis = useMemo(
    () => computeHrExecutiveKpis({ employees, attendance, leaves, payrollHistory }),
    [employees, attendance, leaves, payrollHistory]
  )
  const kpiDateLabel = formatThaiDate(kpis.todayIso)
  const kpiMonthLabel = useMemo(() => {
    const [y, m] = String(kpis.monthPrefix || '').split('-').map(Number)
    const months = ['', 'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
    return `${months[m] || ''} ${y ? y + 543 : ''}`
  }, [kpis.monthPrefix])
  const kpiYearBe = Number(kpis.yearPrefix || new Date().getFullYear()) + 543

  const activeEmployees = useMemo(() => getActiveEmployees(employees), [employees])

  const departments = useMemo(
    () => [...new Set([...departmentsList.map((d) => d.dept_name), ...employees.map((e) => e.department)].filter(Boolean))],
    [departmentsList, employees]
  )

  const filteredEmployees = useMemo(
    () => filterEmployees(employees, empSearch, empDept),
    [employees, empSearch, empDept]
  )
  const inactiveAssetAlerts = useMemo(
    () => findInactiveEmployeesWithHeldAssets(employees, assets),
    [employees, assets]
  )
  const inactiveHeldAssetMap = useMemo(
    () => new Map(inactiveAssetAlerts.map((item) => [item.employee.id, item.heldAssets.length])),
    [inactiveAssetAlerts]
  )
  const pendingCheckouts = useMemo(() => findPendingCheckouts(attendance), [attendance])

  const filteredAttendance = useMemo(() => {
    const q = attSearch.trim().toLowerCase()
    return attendance.filter((a) => {
      if (!matchesAccountingDateFilter(a.work_date, dateFilter)) return false
      if (attFilter === 'late' && a.status !== 'late') return false
      if (attFilter === 'absent' && a.status !== 'absent') return false
      if (attFilter === 'ot' && Number(a.ot_hours || 0) <= 0) return false
      if (!q) return true
      return [a.emp_name, a.gps_location, a.work_date].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))
    })
  }, [attendance, attFilter, attSearch, dateFilter])

  const pendingOtRecords = useMemo(
    () => attendance.filter((a) => Number(a.ot_hours || 0) > 0 && a.ot_status === 'pending'),
    [attendance]
  )

  const pendingLeaveItems = useMemo(
    () => leaves.filter((l) => l.status === 'pending' || l.status === 'manager_approved'),
    [leaves]
  )

  const totalPendingApprovals = pendingLeaveItems.length + pendingOtRecords.length

  const selfEmployee = useMemo(
    () => employees.find((e) => e.id === selfEmpId) || employees[0] || null,
    [employees, selfEmpId]
  )
  const selfLeaveBalances = useMemo(
    () => (selfEmployee ? calculateLeaveBalances(selfEmployee, leaves) : null),
    [selfEmployee, leaves]
  )
  const selfPayslips = useMemo(
    () => payrollHistory.filter((p) => !selfEmployee || p.emp_id === selfEmployee.id),
    [payrollHistory, selfEmployee]
  )
  const selfAttendance = useMemo(
    () => attendance.filter((a) => !selfEmployee || a.emp_id === selfEmployee.id),
    [attendance, selfEmployee]
  )

  const filteredLeaves = useMemo(() => {
    const q = leaveSearch.trim().toLowerCase()
    return leaves.filter((l) => {
      if (!matchesAccountingDateFilter(l.start_date, dateFilter)) return false
      if (leaveStatusFilter !== 'ALL' && l.status !== leaveStatusFilter) return false
      if (leaveTypeFilter !== 'ALL' && l.leave_type !== leaveTypeFilter) return false
      if (!q) return true
      return [l.emp_name, l.reason, l.start_date].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))
    })
  }, [leaves, leaveSearch, leaveStatusFilter, leaveTypeFilter, dateFilter])

  const filteredPayrollHistory = useMemo(() => {
    const q = payrollSearch.trim().toLowerCase()
    return payrollHistory.filter((p) => {
      if (!matchesAccountingDateFilter(p.pay_date, dateFilter)) return false
      if (!q) return true
      return [p.run_code, p.emp_name, p.pay_date, p.department].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))
    })
  }, [payrollHistory, payrollSearch, dateFilter])

  const filteredAssets = useMemo(() => {
    const q = assetSearch.trim().toLowerCase()
    return assets.filter((a) => {
      if (assetCatFilter !== 'ALL' && !String(a.category || '').includes(assetCatFilter)) return false
      if (!q) return true
      return [a.asset_code, a.asset_name, a.serial_no, a.assigned_to, a.category]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    })
  }, [assets, assetCatFilter, assetSearch])

  const paginate = (list, tab) => {
    const p = getPage(tab)
    const start = (p - 1) * pageSize
    return list.slice(start, start + pageSize)
  }

  const handleLeaveAttachment = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadingLeavePhoto(true)
    try {
      const uploaded = await uploadFile(file, 'leave-attachments')
      const url = typeof uploaded === 'string' ? uploaded : uploaded?.url || uploaded?.publicUrl
      if (url) setLeaveForm((f) => ({ ...f, attachment_url: url }))
    } catch {
      const reader = new FileReader()
      reader.onload = () => setLeaveForm((f) => ({ ...f, attachment_url: String(reader.result || '') }))
      reader.readAsDataURL(file)
    } finally {
      setUploadingLeavePhoto(false)
      e.target.value = ''
    }
  }

  const handlePrintEmployeeReport = () => {
    const win = window.open('', '_blank', 'width=960,height=720')
    if (!win) return
    const rowsHtml = filteredEmployees
      .map(
        (emp) => `
      <tr>
        <td style="text-align:center">
          ${
            emp.avatar_url
              ? `<img src="${escHtml(emp.avatar_url)}" style="width:40px;height:40px;border-radius:8px;object-fit:cover;border:1px solid #cbd5e1;" />`
              : `<div style="width:40px;height:40px;border-radius:8px;background:#f1f5f9;display:inline-flex;align-items:center;justify-content:center;color:#94a3b8;font-size:11px;">ไม่มีรูป</div>`
          }
        </td>
        <td style="font-family:monospace;font-weight:bold;color:#1e88e5">${escHtml(emp.emp_code)}</td>
        <td><strong>${escHtml(emp.full_name)}</strong></td>
        <td>${escHtml(emp.department)}</td>
        <td>${escHtml(emp.position)}</td>
        <td style="font-family:monospace">${escHtml(emp.start_date || '-')}</td>
        <td>${escHtml(emp.phone || '-')}</td>
        <td style="text-align:right;font-family:monospace">${roleView === 'admin_hr' ? baht(emp.salary) : '***'}</td>
      </tr>`
      )
      .join('')
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>รายงานทะเบียนพนักงาน</title>
<style>
  body { font-family: 'Sarabun', sans-serif; color: #0f172a; padding: 24px; font-size: 12px; }
  h1 { margin: 0 0 4px; font-size: 18px; color: #1e88e5; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; vertical-align: middle; }
  th { background: #f8fafc; text-align: left; }
</style></head><body>
  <h1>รายงานทะเบียนพนักงาน (ANVA &amp; CO.)</h1>
  <div>จำนวนทั้งหมด ${filteredEmployees.length} คน · พิมพ์เมื่อ ${new Date().toLocaleString('th-TH')}</div>
  <table>
    <thead><tr><th style="width:52px;text-align:center">รูป</th><th>รหัส</th><th>ชื่อ - นามสกุล</th><th>แผนก</th><th>ตำแหน่ง</th><th>วันเริ่มงาน</th><th>เบอร์โทร</th><th style="text-align:right">เงินเดือน</th></tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body></html>`)
    win.document.close()
    win.focus()
    setTimeout(() => win.print(), 250)
  }

  const addDaysIso = (iso, deltaDays) => {
    const base = new Date(`${iso || new Date().toISOString().slice(0, 10)}T00:00:00`)
    if (Number.isNaN(base.getTime())) return iso
    base.setDate(base.getDate() + deltaDays)
    const y = base.getFullYear()
    const m = String(base.getMonth() + 1).padStart(2, '0')
    const d = String(base.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }

  const openLeaveModal = (defaultEmpId = '') => {
    const today = new Date().toISOString().slice(0, 10)
    setLeaveForm({
      emp_id: defaultEmpId,
      leave_type: '',
      start_date: today,
      end_date: today,
      days: '',
      reason: '',
      attachment_url: '',
    })
    setShowLeaveExtras(false)
    setShowLeaveModal(true)
  }

  const handleLeaveDaysChange = (val) => {
    const cleaned = String(val || '').replace(/[^0-9]/g, '')
    if (cleaned === '') {
      setLeaveForm((f) => ({ ...f, days: '' }))
      return
    }
    const intDays = Math.max(1, parseInt(cleaned, 10))
    setLeaveForm((f) => ({
      ...f,
      days: intDays,
      end_date: addDaysIso(f.start_date, intDays - 1),
    }))
  }

  const handleLeaveStartChange = (val) => {
    setLeaveForm((f) => {
      const parsed = parseInt(f.days, 10)
      const intDays = !Number.isNaN(parsed) && parsed >= 1 ? parsed : 1
      return {
        ...f,
        start_date: val,
        end_date: addDaysIso(val, intDays - 1),
      }
    })
  }

  const handleLeaveEndChange = (val) => {
    setLeaveForm((f) => {
      if (!val || !f.start_date) return { ...f, end_date: val }
      const s = new Date(`${f.start_date}T00:00:00`)
      const e = new Date(`${val}T00:00:00`)
      const diff = Math.round((e - s) / 86400000) + 1
      if (diff < 1) {
        return { ...f, end_date: f.start_date, days: 1 }
      }
      return { ...f, end_date: val, days: diff }
    })
  }

  const leaveQuotaCheck = useMemo(() => {
    const emp = employees.find((x) => x.id === leaveForm.emp_id)
    const year = leaveForm.start_date ? leaveForm.start_date.slice(0, 4) : undefined
    return validateLeaveRequestQuota({
      employee: emp,
      leaves,
      leaveType: leaveForm.leave_type,
      days: leaveForm.days,
      year,
    })
  }, [employees, leaves, leaveForm.emp_id, leaveForm.leave_type, leaveForm.days, leaveForm.start_date])

  const leaveOverlapCheck = useMemo(() => {
    return findOverlappingLeave({
      empId: leaveForm.emp_id,
      startDate: leaveForm.start_date,
      endDate: leaveForm.end_date,
      leaves,
    })
  }, [leaveForm.emp_id, leaveForm.start_date, leaveForm.end_date, leaves])

  // Leave Submit & 2-Step Approval Workflow (Employee -> Manager -> HR Approved)
  async function handleSubmitLeave(e) {
    e.preventDefault()
    if (!leaveForm.emp_id) return alert('กรุณาเลือกพนักงาน')
    if (!leaveForm.leave_type) return alert('กรุณาเลือกประเภทการลา')
    const intDays = parseInt(leaveForm.days, 10)
    if (!intDays || intDays < 1) return alert('กรุณาระบุจำนวนวันลา')
    if (!leaveQuotaCheck.valid) return alert(leaveQuotaCheck.message)
    if (leaveOverlapCheck.hasOverlap) return alert(leaveOverlapCheck.message)
    setLeaveSaving(true)
    try {
      const emp = employees.find((x) => x.id === leaveForm.emp_id)
      const baseRow = {
        emp_id: leaveForm.emp_id,
        emp_name: emp?.full_name || '',
        leave_type: leaveForm.leave_type,
        start_date: leaveForm.start_date,
        end_date: leaveForm.end_date,
        days: intDays,
        reason: leaveForm.reason.trim() || '-',
        status: 'pending',
      }
      const extRow = leaveForm.attachment_url
        ? { ...baseRow, attachment_url: leaveForm.attachment_url }
        : baseRow

      let res = await supabase.from('leave_requests').insert(extRow)
      if (res.error && /column .* does not exist/i.test(res.error.message || '')) {
        res = await supabase.from('leave_requests').insert(baseRow)
      }
      if (res.error) throw res.error
      setShowLeaveModal(false)
      setLeaveForm((f) => ({ ...f, emp_id: '', leave_type: '', reason: '', attachment_url: '' }))
      await loadAll()
      window.dispatchEvent(new Event('hr-leaves-updated'))
    } catch (err) {
      alert(err?.message || 'ส่งคำขอลาไม่สำเร็จ')
    } finally {
      setLeaveSaving(false)
    }
  }

  async function handleLeaveAction(leave, nextStatus, reasonText = '') {
    const actor = profile?.full_name || (roleView === 'manager' ? 'หัวหน้าทีม' : 'HR Admin')
    const baseUpd = { status: nextStatus, approver: actor }
    const extUpd =
      nextStatus === 'manager_approved'
        ? { ...baseUpd, manager_approved_by: actor, manager_approved_at: new Date().toISOString() }
        : nextStatus === 'approved'
          ? { ...baseUpd, approved_by: actor, approved_at: new Date().toISOString() }
          : nextStatus === 'rejected'
            ? { ...baseUpd, reject_reason: reasonText.trim() || null }
            : baseUpd

    let res = await supabase.from('leave_requests').update(extUpd).eq('id', leave.id)
    if (res.error && /column .* does not exist/i.test(res.error.message || '')) {
      res = await supabase.from('leave_requests').update(baseUpd).eq('id', leave.id)
    }
    if (!res.error) {
      await loadAll()
      window.dispatchEvent(new Event('hr-leaves-updated'))
    }
  }

  async function handleOtApproval(att, nextStatus, reasonText = '') {
    const actor = profile?.full_name || 'หัวหน้าทีม / HR'
    const baseUpd =
      nextStatus === 'rejected'
        ? { ot_status: 'rejected', ot_hours: 0, ot_approved_by: actor, ot_approved_at: new Date().toISOString() }
        : { ot_status: 'approved', ot_approved_by: actor, ot_approved_at: new Date().toISOString() }
    const extUpd =
      nextStatus === 'rejected' && reasonText.trim()
        ? { ...baseUpd, ot_reject_reason: reasonText.trim() }
        : baseUpd

    let res = await supabase.from('attendance_records').update(extUpd).eq('id', att.id)
    if (res.error && /column .* does not exist/i.test(res.error.message || '')) {
      res = await supabase.from('attendance_records').update(baseUpd).eq('id', att.id)
    }
    if (!res.error) await loadAll()
  }

  const openRejectModal = (type, item) => {
    setRejectReason('')
    setRejectError('')
    setRejectTarget({ type, item })
  }

  async function handleConfirmReject(e) {
    e.preventDefault()
    if (!rejectTarget?.item) return
    if (!rejectReason.trim()) {
      setRejectError('กรุณาระบุเหตุผลที่ไม่อนุมัติ')
      return
    }
    setRejectSaving(true)
    setRejectError('')
    try {
      if (rejectTarget.type === 'leave') {
        await handleLeaveAction(rejectTarget.item, 'rejected', rejectReason)
        if (selectedLeave?.id === rejectTarget.item.id) setSelectedLeave(null)
      } else {
        await handleOtApproval(rejectTarget.item, 'rejected', rejectReason)
      }
      setRejectTarget(null)
      setRejectReason('')
    } catch (err) {
      setRejectError(err?.message || 'ไม่สามารถบันทึกการปฏิเสธได้')
    } finally {
      setRejectSaving(false)
    }
  }

  async function handleDeleteEmployee() {
    if (!confirmDeleteEmp?.id) return
    setDeletingEmp(true)
    setDeleteEmpError('')
    try {
      const targetId = confirmDeleteEmp.id
      await supabase.from('payroll_entries').update({ emp_id: null }).eq('emp_id', targetId)
      await supabase.from('employees').update({ manager_id: null }).eq('manager_id', targetId)
      const { error: delErr } = await supabase.from('employees').delete().eq('id', targetId)
      if (delErr) throw delErr

      if (editingEmp?.id === targetId) setEditingEmp(null)
      if (selfEmpId === targetId) setSelfEmpId('')
      setConfirmDeleteEmp(null)
      await loadAll()
      window.dispatchEvent(new Event('hr-leaves-updated'))
    } catch (err) {
      setDeleteEmpError(err?.message || 'ไม่สามารถลบพนักงานได้ กรุณาลองใหม่อีกครั้ง')
    } finally {
      setDeletingEmp(false)
    }
  }

  // Payroll Preview & Posting
  const selectedEmployees = useMemo(
    () => employees.filter((e) => payrollForm.selectedEmpIds.includes(e.id)),
    [employees, payrollForm.selectedEmpIds]
  )

  const payrollPreviewRows = useMemo(() => {
    return selectedEmployees.map((e) => {
      const otHours = attendance
        .filter(
          (a) =>
            a.emp_id === e.id &&
            a.ot_status !== 'rejected' &&
            (!payrollForm.payPeriodStart || a.work_date >= payrollForm.payPeriodStart) &&
            (!payrollForm.payPeriodEnd || a.work_date <= payrollForm.payPeriodEnd)
        )
        .reduce((s, a) => s + Number(a.ot_hours || 0), 0)

      const salary = Number(e.salary || 0)
      const absentInfo = computeAbsentDeduction({
        employee: e,
        attendance,
        payPeriodStart: payrollForm.payPeriodStart,
        payPeriodEnd: payrollForm.payPeriodEnd,
      })
      const autoAbsentDed = payrollForm.deductAbsent ? absentInfo.deductionAmount : 0
      const absentDeduction =
        empExtras[e.id]?.absentDeduction !== undefined
          ? Math.min(salary, round2(Number(empExtras[e.id].absentDeduction || 0)))
          : autoAbsentDed
      const effectiveBaseSalary = Math.max(0, round2(salary - absentDeduction))
      const otRate = calcOtRate(salary)
      const otAmount = round2(otHours * otRate)
      const diligenceBonus = round2(Number(empExtras[e.id]?.diligenceBonus || 0))
      const commission = round2(Number(empExtras[e.id]?.commission || 0))
      const ssfEmp = round2(Math.min(effectiveBaseSalary, 15000) * SSF_RATE)
      const ssfEmpr = ssfEmp
      const grossBeforeTax = round2(effectiveBaseSalary + otAmount + diligenceBonus + commission)
      const whtAmount = round2(grossBeforeTax * (Number(payrollForm.whtPct || 0) / 100))
      const { grossPay, netPay } = computePayrollPlan({
        baseSalary: effectiveBaseSalary,
        otAmount,
        diligenceBonus,
        commission,
        ssfEmployee: ssfEmp,
        ssfEmployer: ssfEmpr,
        whtAmount,
        projectId: payrollForm.projectId || null,
      })

      return {
        emp: e,
        salary,
        absentDays: absentInfo.absentDays,
        absentDeduction,
        effectiveBaseSalary,
        otHours,
        otRate,
        otAmount,
        diligenceBonus,
        commission,
        ssfEmp,
        ssfEmpr,
        grossPay,
        whtAmount,
        netPay,
      }
    })
  }, [selectedEmployees, attendance, payrollForm, empExtras])

  const previewTotal = useMemo(
    () => payrollPreviewRows.reduce((s, r) => s + r.netPay, 0),
    [payrollPreviewRows]
  )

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
      selectedEmpIds: f.selectedEmpIds.length === activeEmployees.length ? [] : activeEmployees.map((e) => e.id),
    }))
  }

  async function handleSaveDepartment(e) {
    e.preventDefault()
    const code = deptForm.dept_code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
    const name = deptForm.dept_name.trim()
    if (!code || !name) return alert('กรุณากรอกรหัสแผนก (ภาษาอังกฤษ) และชื่อแผนก')
    setDeptSaving(true)
    try {
      const { error } = await supabase
        .from('hr_departments')
        .upsert({ dept_code: code, dept_name: name }, { onConflict: 'dept_code' })
      if (error && !/relation .* does not exist/i.test(error.message || '')) throw error
      setDepartmentsList((prev) => {
        const filtered = prev.filter((d) => d.dept_code !== code)
        return [...filtered, { dept_code: code, dept_name: name }].sort((a, b) => a.dept_code.localeCompare(b.dept_code))
      })
      setDeptForm({ dept_code: '', dept_name: '' })
    } catch (err) {
      alert(err?.message || 'บันทึกแผนกไม่สำเร็จ')
    } finally {
      setDeptSaving(false)
    }
  }

  const payrollDuplicateCheck = useMemo(() => {
    return findDuplicatePayrollEmployees({
      selectedEmployees,
      payrollHistory,
      payPeriodStart: payrollForm.payPeriodStart,
      payPeriodEnd: payrollForm.payPeriodEnd,
    })
  }, [selectedEmployees, payrollHistory, payrollForm.payPeriodStart, payrollForm.payPeriodEnd])

  async function handlePostPayroll(e) {
    e.preventDefault()
    setPayrollError('')
    setPayrollSuccess('')
    if (payrollPreviewRows.length === 0) return setPayrollError('กรุณาเลือกพนักงานอย่างน้อย 1 คน')
    if (!payrollForm.payPeriodStart || !payrollForm.payPeriodEnd || !payrollForm.payDate) {
      return setPayrollError('กรุณาระบุงวดและวันที่จ่ายเงินเดือนให้ครบ')
    }
    if (payrollDuplicateCheck.hasDuplicates) {
      return setPayrollError(payrollDuplicateCheck.message)
    }
    const runCode = payrollForm.runCode.trim() || `PAY-${payrollForm.payPeriodEnd.slice(0, 7).replace('-', '')}`

    setPayrollSaving(true)
    try {
      for (const row of payrollPreviewRows) {
        await postPayrollToAccounting({
          runCode,
          payPeriodStart: payrollForm.payPeriodStart,
          payPeriodEnd: payrollForm.payPeriodEnd,
          payDate: payrollForm.payDate,
          empId: row.emp.id,
          empName: row.emp.full_name,
          department: row.emp.department,
          projectId: payrollForm.projectId || null,
          baseSalary: row.effectiveBaseSalary,
          otHours: row.otHours,
          otRate: row.otRate,
          diligenceBonus: row.diligenceBonus,
          commission: row.commission,
          ssfEmployee: row.ssfEmp,
          ssfEmployer: row.ssfEmpr,
          whtAmount: row.whtAmount,
          notes:
            row.absentDeduction > 0
              ? `${payrollForm.notes ? `${payrollForm.notes} · ` : ''}หักขาดงาน ${row.absentDays} วัน (-${baht(row.absentDeduction)} บ.)`
              : payrollForm.notes,
        })
      }
      setPayrollSuccess(`บันทึกรอบจ่าย ${runCode} จำนวน ${payrollPreviewRows.length} คน และลงบัญชี GL สำเร็จ`)
      setPayrollForm((f) => ({ ...f, selectedEmpIds: [], runCode: '', notes: '' }))
      await loadPayrollHistory()
    } catch (err) {
      setPayrollError(err?.message || 'เกิดข้อผิดพลาดในการบันทึกเงินเดือน')
    } finally {
      setPayrollSaving(false)
    }
  }

  const handleExportBankFile = () => {
    const rows = buildPayrollBankCsvRows(payrollHistory, employees)
    exportToCSV(`Payroll_Bank_Transfer_${new Date().toISOString().slice(0, 10)}`, rows)
  }

  // Visible tabs by Role
  const visibleTabs = useMemo(() => {
    const all = [
      { key: 'employees', label: 'ข้อมูลพนักงาน', Icon: Users, roles: ['admin_hr', 'manager'] },
      { key: 'attendance', label: 'ลงเวลา GPS & OT', Icon: Clock, roles: ['admin_hr', 'manager', 'employee'] },
      { key: 'leaves', label: `ระบบลา${pendingLeaveItems.length > 0 ? ` (${pendingLeaveItems.length})` : ''}`, Icon: FileText, roles: ['admin_hr', 'manager', 'employee'] },
      { key: 'approvals', label: `ศูนย์อนุมัติ${totalPendingApprovals > 0 ? ` (${totalPendingApprovals})` : ''}`, Icon: ShieldCheck, roles: ['admin_hr', 'manager'] },
      { key: 'payroll', label: 'เงินเดือน → บัญชี', Icon: DollarSign, roles: ['admin_hr'] },
      { key: 'assets', label: 'ทรัพย์สินบริษัท', Icon: Briefcase, roles: ['admin_hr', 'manager'] },
      { key: 'self_service', label: 'Self-Service พนักงาน', Icon: UserCheck, roles: ['admin_hr', 'manager', 'employee'] },
    ]
    return all.filter((t) => t.roles.includes(roleView))
  }, [roleView, pendingLeaveItems.length, totalPendingApprovals])

  return (
    <div className="space-y-5 pb-12 text-slate-900 dark:text-slate-100">
      {/* Header + Role Switcher */}
      <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-0.5">
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            ระบบบริหารทรัพยากรบุคคล (HR &amp; Payroll)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            ทะเบียนพนักงาน, ลงเวลา GPS + ถ่ายรูป, ระบบลา 2 ขั้นตอน, เงินเดือน + สลิป PDF, ศูนย์อนุมัติ และ Self-Service
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {(isAdminHr || isManagerRole) && (
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs shadow-2xs">
              {[
                ...(isAdminHr ? [{ id: 'admin_hr', label: 'Admin HR' }] : []),
                { id: 'manager', label: 'Manager' },
                { id: 'employee', label: 'Employee' },
              ].map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setRoleView(r.id)
                    if (r.id === 'employee') setActiveTab('self_service')
                  }}
                  className={`rounded-lg px-3 py-1 font-semibold cursor-pointer transition ${
                    roleView === r.id ? 'bg-[#1E88E5] text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowCheckInModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#68B92E] hover:bg-[#529622] px-3.5 py-2 text-xs font-semibold text-white shadow-2xs cursor-pointer"
          >
            <MapPin className="h-4 w-4" />
            <span>ลงเวลา GPS</span>
          </button>

          <button
            type="button"
            onClick={() => {
              loadAll()
              loadPayrollHistory()
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 shadow-2xs cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#1E88E5] ${loading ? 'animate-spin' : ''}`} />
            <span>รีเฟรช</span>
          </button>
        </div>
      </div>

      {/* Executive Dashboard KPI Strip (ตามมาตรฐาน /modern-erp-design) */}
      {roleView !== 'employee' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5">
          <button
            type="button"
            onClick={() => setActiveTab('employees')}
            className={`rounded-xl border p-4 text-left transition-all cursor-pointer flex flex-col justify-between ${
              activeTab === 'employees'
                ? 'border-sky-600 bg-sky-50/80 ring-2 ring-sky-500/25 shadow-sm'
                : 'border-sky-300 bg-white hover:border-sky-400 shadow-2xs'
            }`}
          >
            <div className="text-xs font-semibold text-sky-700 flex items-center justify-between">
              <span>จำนวนพนักงาน</span>
              <Users className="h-4 w-4 text-sky-600" />
            </div>
            <div className="mt-1.5 text-2xl font-bold font-mono text-sky-800 tabular-nums">
              {kpis.totalEmployees} <span className="text-xs font-normal text-slate-500">คน</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500">ณ วันที่ {kpiDateLabel}</div>
          </button>

          <button
            type="button"
            onClick={() => roleView === 'admin_hr' && setActiveTab('payroll')}
            className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
              activeTab === 'payroll'
                ? 'border-emerald-600 bg-emerald-50/80 ring-2 ring-emerald-500/25 shadow-sm'
                : 'border-emerald-300 bg-white hover:border-emerald-400 shadow-2xs'
            }`}
          >
            <div className="text-xs font-semibold text-emerald-700 flex items-center justify-between">
              <span>ค่าใช้จ่ายเงินเดือน ({kpiMonthLabel})</span>
              <DollarSign className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="mt-1.5 text-xl font-bold font-mono text-emerald-800 tabular-nums">
              {baht(kpis.paidThisMonth > 0 ? kpis.paidThisMonth : kpis.monthlySalaryExpense)}{' '}
              <span className="text-xs font-normal text-slate-500">บ.</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-600 space-y-0.5">
              <div>จ่ายจริงเดือนนี้: <strong className="font-mono">{baht(kpis.paidThisMonth)}</strong> บ.</div>
              <div>จ่ายสะสมปี {kpiYearBe}: <strong className="font-mono">{baht(kpis.paidThisYear)}</strong> บ.</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('leaves')}
            className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
              activeTab === 'leaves'
                ? 'border-purple-600 bg-purple-50/80 ring-2 ring-purple-500/25 shadow-sm'
                : 'border-purple-300 bg-white hover:border-purple-400 shadow-2xs'
            }`}
          >
            <div className="text-xs font-semibold text-purple-700 flex items-center justify-between">
              <span>คนลาวันนี้</span>
              <Calendar className="h-4 w-4 text-purple-600" />
            </div>
            <div className="mt-1.5 text-2xl font-bold font-mono text-purple-800 tabular-nums">
              {kpis.onLeaveToday} <span className="text-xs font-normal text-slate-500">คน</span>
            </div>
            <div className="mt-1 text-[11px] text-purple-700/80 truncate" title={kpis.onLeaveTodayNames.join(', ')}>
              วันที่ {kpiDateLabel}{kpis.onLeaveTodayNames.length > 0 ? ` · ${kpis.onLeaveTodayNames.join(', ')}` : ''}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('attendance')
              setAttFilter('late')
            }}
            className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
              activeTab === 'attendance' && attFilter === 'late'
                ? 'border-rose-600 bg-rose-50/80 ring-2 ring-rose-500/25 shadow-sm'
                : 'border-rose-300 bg-white hover:border-rose-400 shadow-2xs'
            }`}
          >
            <div className="text-xs font-semibold text-rose-700 flex items-center justify-between">
              <span>คนมาสายวันนี้</span>
              <AlertCircle className="h-4 w-4 text-rose-600" />
            </div>
            <div className="mt-1.5 text-2xl font-bold font-mono text-rose-800 tabular-nums">
              {kpis.lateToday} <span className="text-xs font-normal text-slate-500">คน</span>
            </div>
            <div className="mt-1 text-[11px] text-rose-700/80">
              วันที่ {kpiDateLabel} · เดือนนี้ {kpis.lateMonth} ครั้ง
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('attendance')
              setAttFilter('ot')
            }}
            className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
              activeTab === 'attendance' && attFilter === 'ot'
                ? 'border-amber-600 bg-amber-50/80 ring-2 ring-amber-500/25 shadow-sm'
                : 'border-amber-300 bg-white hover:border-amber-400 shadow-2xs'
            }`}
          >
            <div className="text-xs font-semibold text-amber-800 flex items-center justify-between">
              <span>OT เดือนนี้ ({kpiMonthLabel})</span>
              <Clock className="h-4 w-4 text-amber-600" />
            </div>
            <div className="mt-1.5 text-2xl font-bold font-mono text-amber-800 tabular-nums">
              {kpis.otHoursMonth} <span className="text-xs font-normal text-slate-500">ชม.</span>
            </div>
            <div className="mt-1 text-[11px] text-amber-800/80">
              สะสมทั้งปี {kpiYearBe}: {kpis.otHoursYear} ชม.
            </div>
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="rounded-xl border border-slate-200 bg-white p-2 shadow-2xs flex flex-wrap items-center gap-2">
        {visibleTabs.map(({ key, label, Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => selectHrTab(key)}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-3.5 py-2 text-xs font-medium transition cursor-pointer shrink-0 ${
              activeTab === key
                ? 'bg-[#1E88E5] text-white border-[#1E88E5] font-semibold shadow-2xs'
                : 'bg-white text-slate-700 border-slate-200 hover:border-[#1E88E5]/60 hover:bg-sky-50/50'
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* Prominent Pending Leave Notification Banner */}
      {roleView !== 'employee' && pendingLeaveItems.length > 0 && (
        <div className="rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-white shadow-md ring-1 ring-purple-400/50">
          <div className="flex items-center gap-3 font-semibold">
            <span className="relative flex h-8 w-8 items-center justify-center rounded-lg bg-white/20 text-white shrink-0">
              <span className="animate-ping absolute inline-flex h-6 w-6 rounded-lg bg-white/40 opacity-75" />
              <BellRing className="relative h-4 w-4" />
            </span>
            <div className="space-y-0.5">
              <div className="text-sm font-bold tracking-tight">
                แจ้งเตือนการลา: มีพนักงานยื่นคำขอลางาน{' '}
                <span className="inline-flex items-center justify-center rounded-md bg-white px-2 py-0.5 font-mono text-sm font-extrabold text-purple-700 mx-0.5 shadow-2xs">
                  {pendingLeaveItems.length}
                </span>{' '}
                รายการ รอตรวจสอบและอนุมัติ
              </div>
              <div className="text-[11px] font-medium text-purple-100">
                ล่าสุด: {pendingLeaveItems[0]?.emp_name} ({LEAVE_TYPE_LABELS[pendingLeaveItems[0]?.leave_type] || pendingLeaveItems[0]?.leave_type} · {pendingLeaveItems[0]?.start_date})
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('approvals')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white hover:bg-purple-50 px-3.5 py-2 text-xs font-bold text-purple-700 transition shadow-sm shrink-0 cursor-pointer"
          >
            <span>ไปตรวจสอบ / อนุมัติเดี๋ยวนี้</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: Employee Management */}
      {activeTab === 'employees' && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-visible">
          <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
              <div className="relative w-full sm:w-72">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={empSearch}
                  onChange={(e) => setEmpSearch(e.target.value)}
                  placeholder="ค้นหาพนักงาน (รหัส, ชื่อ, ตำแหน่ง, แผนก)..."
                  className="w-full rounded-xl border border-slate-200 pl-9 pr-3 py-2 text-xs"
                />
              </div>
              <div className="w-full sm:w-56">
                <SearchableSelect
                  size="sm"
                  icon={Building2}
                  value={empDept}
                  onChange={(v) => { setEmpDept(v || 'ALL'); setPage('employees', 1) }}
                  options={[
                    { value: 'ALL', label: `ทุกแผนก (${employees.length})`, icon: Building2 },
                    ...departments.map((d) => ({ value: d, label: d, icon: Users })),
                  ]}
                  placeholder="เลือกแผนก..."
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handlePrintEmployeeReport}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5 text-[#1E88E5]" />
                <span>พิมพ์รายงานพนักงาน (มีรูป)</span>
              </button>
              {roleView === 'admin_hr' && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowDeptModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    <Building2 className="h-3.5 w-3.5 text-[#1E88E5]" />
                    <span>จัดการแผนก ({departmentsList.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingEmp({})}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#68B92E] hover:bg-[#529622] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    <span>เพิ่มพนักงานใหม่</span>
                  </button>
                </>
              )}
            </div>
          </div>
          {inactiveAssetAlerts.length > 0 && (
            <div className="mx-4 mt-3 rounded-xl border border-amber-300 bg-amber-50/90 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
                <span>
                  พบพนักงานพ้นสภาพที่ยังมีทรัพย์สินบริษัทค้างส่งคืน:{' '}
                  <strong>
                    {inactiveAssetAlerts
                      .map((item) => `${item.employee.full_name} (${item.heldAssets.length} รายการ)`)
                      .join(', ')}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('assets')}
                className="rounded-lg border border-amber-400 bg-white hover:bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-800 cursor-pointer"
              >
                ตรวจสอบทรัพย์สิน
              </button>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full table-auto text-left text-xs text-slate-600">
              <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700 whitespace-nowrap">
                <tr>
                  <th className="px-4 py-3 text-center w-14">รูป</th>
                  <th className="px-4 py-3">รหัส</th>
                  <th className="px-4 py-3">ชื่อ - นามสกุล</th>
                  <th className="px-4 py-3">แผนก / ตำแหน่ง</th>
                  <th className="px-4 py-3">วันเริ่มงาน</th>
                  <th className="px-4 py-3">เบอร์ติดต่อ</th>
                  <th className="px-4 py-3 text-right">เงินเดือน (บาท)</th>
                  <th className="px-4 py-3 text-center">สถานะ</th>
                  <th className="px-4 py-3 text-center">เอกสาร / รายละเอียด</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEmployees.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-400 space-y-2">
                      <div>ไม่พบข้อมูลพนักงานตามเงื่อนไขที่เลือก</div>
                      {(empSearch || empDept !== 'ALL') && (
                        <button
                          type="button"
                          onClick={() => {
                            setEmpSearch('')
                            setEmpDept('ALL')
                            setPage('employees', 1)
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#1E88E5] cursor-pointer"
                        >
                          แสดงพนักงานทั้งหมด
                        </button>
                      )}
                    </td>
                  </tr>
                ) : (
                  paginate(filteredEmployees, 'employees').map((emp) => (
                  <tr
                    key={emp.id}
                    onClick={() => setEditingEmp(emp)}
                    className={`hover:bg-sky-50/50 cursor-pointer transition ${emp.status === 'inactive' ? 'opacity-60 bg-slate-50/50' : ''}`}
                    title="คลิกเพื่อดูข้อมูลพนักงานและเอกสาร"
                  >
                    <td className="px-4 py-2.5 text-center">
                      {emp.avatar_url ? (
                        <img src={emp.avatar_url} alt={emp.full_name} className="h-9 w-9 rounded-lg object-cover border border-slate-200 mx-auto" />
                      ) : (
                        <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-400 mx-auto">
                          <User className="h-4 w-4" />
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono font-bold text-[#1E88E5] whitespace-nowrap">{emp.emp_code}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{emp.full_name}</td>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-slate-700">{emp.department}</span>
                      <span className="text-slate-400"> · {emp.position}</span>
                    </td>
                    <td className="px-4 py-3 font-mono whitespace-nowrap">{emp.start_date}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{emp.phone || '-'}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {roleView === 'admin_hr' ? baht(emp.salary) : '***'}
                    </td>
                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      <div className="inline-flex flex-col items-center gap-1">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          emp.status === 'inactive' ? 'bg-slate-200 text-slate-600' : 'bg-emerald-100 text-emerald-800'
                        }`}>
                          {emp.status === 'inactive' ? 'พ้นสภาพ' : 'ปฏิบัติงาน'}
                        </span>
                        {emp.status === 'inactive' && inactiveHeldAssetMap.get(emp.id) > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                            ค้างคืนทรัพย์สิน {inactiveHeldAssetMap.get(emp.id)} ชิ้น
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      <div className="inline-flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setEditingEmp(emp)
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 hover:border-[#1E88E5] px-2.5 py-1 font-semibold text-[#1E88E5] cursor-pointer"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          <span>ประวัติ &amp; เอกสาร</span>
                        </button>
                        {roleView === 'admin_hr' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setDeleteEmpError('')
                              setConfirmDeleteEmp(emp)
                            }}
                            title={`ลบพนักงาน ${emp.full_name}`}
                            className="inline-flex items-center justify-center rounded-lg border border-rose-200 bg-rose-50/70 hover:bg-rose-100 p-1.5 text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={getPage('employees')}
            totalItems={filteredEmployees.length}
            pageSize={pageSize}
            onPageChange={(p) => setPage('employees', p)}
            onPageSizeChange={(sz) => { setPageSize(sz); setPage('employees', 1) }}
          />
        </div>
      )}

      {/* TAB 2: Attendance */}
      {activeTab === 'attendance' && (
        <div className="space-y-3">
          {pendingCheckouts.length > 0 && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/80 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-900">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-[#1E88E5] shrink-0" />
                <span>
                  มีรายการลงเวลาเข้างานที่ยังไม่ได้ Check-out จำนวน <strong>{pendingCheckouts.length}</strong> รายการ
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowCheckInModal(true)}
                className="rounded-lg border border-sky-300 bg-white hover:bg-sky-100 px-3 py-1 text-[11px] font-semibold text-[#1E88E5] cursor-pointer"
              >
                ลงเวลา Check-out
              </button>
            </div>
          )}
          <AccountingDateFilter
            value={dateFilter}
            onChange={(f) => { setDateFilter(f); setPage('attendance', 1) }}
            dateLabel="ช่วงเวลาลงเวลา"
          />
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <div className="relative flex-1 max-w-xs">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={attSearch}
                  onChange={(e) => { setAttSearch(e.target.value); setPage('attendance', 1) }}
                  placeholder="ค้นหาชื่อพนักงาน, พิกัด, วันที่..."
                  className="w-full rounded-xl border border-slate-200 pl-9 pr-3 py-1.5 text-xs"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { key: 'all', label: `ทั้งหมด (${attendance.length})` },
                  { key: 'late', label: `มาสาย (${kpis.lateMonth})` },
                  { key: 'absent', label: `ขาดงาน (${kpis.absentMonth})` },
                  { key: 'ot', label: `มี OT (${kpis.otHoursMonth} ชม.)` },
                ].map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => { setAttFilter(f.key); setPage('attendance', 1) }}
                    className={`rounded-lg border px-3 py-1.5 font-semibold cursor-pointer transition ${
                      attFilter === f.key
                        ? 'bg-[#1E88E5] text-white border-[#1E88E5]'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowCheckInModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#68B92E] hover:bg-[#529622] px-3.5 py-1.5 font-semibold text-white cursor-pointer"
            >
              <MapPin className="h-3.5 w-3.5" />
              <span>Check-in / Check-out</span>
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full table-auto text-left text-xs text-slate-600">
                <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700 whitespace-nowrap">
                  <tr>
                    <th className="px-4 py-3">วันที่</th>
                    <th className="px-4 py-3">พนักงาน</th>
                    <th className="px-4 py-3">เข้า / ออกงาน</th>
                    <th className="px-4 py-3">พิกัด GPS</th>
                    <th className="px-4 py-3 text-center">รูปยืนยัน</th>
                    <th className="px-4 py-3 text-right">OT (ชม.)</th>
                    <th className="px-4 py-3 text-center">สถานะ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginate(filteredAttendance, 'attendance').map((a) => (
                    <tr
                      key={a.id}
                      onClick={() => setSelectedAttendance(a)}
                      className="hover:bg-sky-50/50 cursor-pointer transition"
                      title="คลิกเพื่อดูรายละเอียดการลงเวลาและประวัติ"
                    >
                      <td className="px-4 py-3 font-mono whitespace-nowrap">{a.work_date}</td>
                      <td className="px-4 py-3 font-semibold text-slate-900">{a.emp_name}</td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap">
                        {a.check_in_at ? new Date(a.check_in_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '-'}
                        {' / '}
                        {a.check_out_at ? new Date(a.check_out_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '-'}
                      </td>
                      <td className="px-4 py-3 text-slate-500">{a.gps_location || '-'}</td>
                      <td className="px-4 py-3 text-center">
                        {a.photo_url ? (
                          <a href={a.photo_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="inline-block">
                            <img src={a.photo_url} alt="Proof" className="h-7 w-7 rounded object-cover border border-slate-200 mx-auto" />
                          </a>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-amber-700 tabular-nums whitespace-nowrap">
                        {Number(a.ot_hours || 0) > 0 ? `${a.ot_hours} ชม.` : '-'}
                      </td>
                      <td className="px-4 py-3 text-center whitespace-nowrap">
                        <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-semibold ${
                          a.status === 'late'
                            ? 'bg-rose-100 text-rose-700'
                            : a.status === 'absent'
                              ? 'bg-slate-200 text-slate-700'
                              : 'bg-emerald-100 text-emerald-700'
                        }`}>
                          {a.status === 'late' ? 'มาสาย' : a.status === 'absent' ? 'ขาดงาน' : 'ตรงเวลา'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              currentPage={getPage('attendance')}
              totalItems={filteredAttendance.length}
              pageSize={pageSize}
              onPageChange={(p) => setPage('attendance', p)}
              onPageSizeChange={(sz) => { setPageSize(sz); setPage('attendance', 1) }}
            />
          </div>
        </div>
      )}

      {/* TAB 3: Leave Requests (2-Step Workflow) */}
      {activeTab === 'leaves' && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">ระบบลางานและประวัติใบลา (พนักงาน → หัวหน้า → อนุมัติ)</h3>
              <p className="text-[11px] text-slate-500">คลิกที่แถวเพื่อดูรายละเอียดเอกสารใบลา หลักฐานแนบ และประวัติการอนุมัติ</p>
            </div>
            <button
              type="button"
              onClick={() => openLeaveModal('')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#68B92E] hover:bg-[#529622] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>ยื่นใบลา</span>
            </button>
          </div>
          <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/50 space-y-2.5 text-xs">
            <AccountingDateFilter
              value={dateFilter}
              onChange={(f) => { setDateFilter(f); setPage('leaves', 1) }}
              dateLabel="ช่วงวันที่ลา"
            />
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={leaveSearch}
                  onChange={(e) => { setLeaveSearch(e.target.value); setPage('leaves', 1) }}
                  placeholder="ค้นหาชื่อพนักงาน, เหตุผล, วันที่..."
                  className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-1.5 text-xs"
                />
              </div>
              <div className="w-48">
                <SearchableSelect
                  size="sm"
                  icon={Calendar}
                  value={leaveTypeFilter}
                  onChange={(v) => { setLeaveTypeFilter(v || 'ALL'); setPage('leaves', 1) }}
                  options={[
                    { value: 'ALL', label: 'ทุกประเภทการลา', icon: FileText },
                    { value: 'annual', label: 'ลาพักร้อน', icon: Calendar },
                    { value: 'sick', label: 'ลาป่วย', icon: HeartPulse },
                    { value: 'personal', label: 'ลากิจ', icon: Clock },
                  ]}
                />
              </div>
              <div className="w-52">
                <SearchableSelect
                  size="sm"
                  icon={CheckCircle2}
                  value={leaveStatusFilter}
                  onChange={(v) => { setLeaveStatusFilter(v || 'ALL'); setPage('leaves', 1) }}
                  options={[
                    { value: 'ALL', label: `ทุกสถานะ (${leaves.length})`, icon: FileText },
                    { value: 'pending', label: 'รอหัวหน้าอนุมัติ', icon: Clock },
                    { value: 'manager_approved', label: 'หัวหน้าอนุมัติ (รอ HR)', icon: ShieldCheck },
                    { value: 'approved', label: 'อนุมัติแล้ว', icon: CheckCircle2 },
                    { value: 'rejected', label: 'ไม่อนุมัติ', icon: XCircle },
                  ]}
                />
              </div>
            </div>
          </div>
          {inactiveAssetAlerts.length > 0 && (
            <div className="mx-4 mt-3 rounded-xl border border-amber-300 bg-amber-50/90 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
                <span>
                  พบพนักงานพ้นสภาพที่ยังมีทรัพย์สินบริษัทค้างส่งคืน:{' '}
                  <strong>
                    {inactiveAssetAlerts
                      .map((item) => `${item.employee.full_name} (${item.heldAssets.length} รายการ)`)
                      .join(', ')}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('assets')}
                className="rounded-lg border border-amber-400 bg-white hover:bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-800 cursor-pointer"
              >
                ตรวจสอบทรัพย์สิน
              </button>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full table-auto text-left text-xs text-slate-600">
              <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700 whitespace-nowrap">
                <tr>
                  <th className="px-4 py-3">พนักงาน</th>
                  <th className="px-4 py-3">ประเภท</th>
                  <th className="px-4 py-3">ช่วงวันที่ลา</th>
                  <th className="px-4 py-3 text-center">จำนวนวัน</th>
                  <th className="px-4 py-3 text-center">สถานะ Workflow</th>
                  <th className="px-4 py-3 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginate(filteredLeaves, 'leaves').map((l) => {
                  const meta = LEAVE_STATUS_META[l.status] || { label: l.status, tone: 'slate' }
                  return (
                    <tr
                      key={l.id}
                      onClick={() => setSelectedLeave(l)}
                      className="hover:bg-sky-50/50 cursor-pointer transition"
                      title="คลิกเพื่อดูรายละเอียดเอกสารใบลาและประวัติการอนุมัติ"
                    >
                      <td className="px-4 py-3 font-semibold text-slate-900">{l.emp_name}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold ${
                          l.leave_type === 'sick'
                            ? 'bg-rose-100 text-rose-800'
                            : l.leave_type === 'annual'
                              ? 'bg-sky-100 text-sky-800'
                              : 'bg-amber-100 text-amber-800'
                        }`}>
                          {l.leave_type === 'sick' ? <HeartPulse className="h-3 w-3" /> : <Calendar className="h-3 w-3" />}
                          <span>{LEAVE_TYPE_LABELS[l.leave_type] || l.leave_type}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap">{l.start_date} ถึง {l.end_date}</td>
                      <td className="px-4 py-3 text-center font-bold whitespace-nowrap">{l.days} วัน</td>
                      <td className="px-4 py-3 text-center whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold ${
                          meta.tone === 'emerald'
                            ? 'bg-emerald-100 text-emerald-800'
                            : meta.tone === 'sky'
                              ? 'bg-sky-100 text-sky-800'
                              : meta.tone === 'rose'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-800'
                        }`}>
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setSelectedLeave(l)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 hover:border-[#1E88E5] px-2 py-1 text-[11px] font-semibold text-[#1E88E5] cursor-pointer"
                          title="ดูรายละเอียดเหตุผลและรูปแนบ"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        {roleView !== 'employee' && l.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => handleLeaveAction(l, 'manager_approved')}
                            className="rounded-lg bg-sky-600 hover:bg-sky-700 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                          >
                            หัวหน้าอนุมัติ
                          </button>
                        )}
                        {roleView === 'admin_hr' && (l.status === 'pending' || l.status === 'manager_approved') && (
                          <button
                            type="button"
                            onClick={() => handleLeaveAction(l, 'approved')}
                            className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                          >
                            อนุมัติขั้นสุดท้าย
                          </button>
                        )}
                        {roleView !== 'employee' && (l.status === 'pending' || l.status === 'manager_approved') && (
                          <button
                            type="button"
                            onClick={() => openRejectModal('leave', l)}
                            className="rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 px-2 py-1 text-[11px] font-semibold cursor-pointer"
                          >
                            ปฏิเสธ
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={getPage('leaves')}
            totalItems={filteredLeaves.length}
            pageSize={pageSize}
            onPageChange={(p) => setPage('leaves', p)}
            onPageSizeChange={(sz) => { setPageSize(sz); setPage('leaves', 1) }}
          />
        </div>
      )}

      {/* TAB 4: Approval Center (Leave + OT) */}
      {activeTab === 'approvals' && roleView !== 'employee' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* 1. Leave Approvals */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-purple-600" />
                <span>อนุมัติการลา ({pendingLeaveItems.length})</span>
              </h3>
            </div>
            {pendingLeaveItems.length === 0 ? (
              <div className="text-xs text-slate-400 py-6 text-center">ไม่มีคำขอลาค้างอนุมัติ</div>
            ) : (
              <div className="space-y-2 text-xs">
                {pendingLeaveItems.map((l) => (
                  <div key={l.id} className="rounded-xl border border-slate-200 p-3 space-y-2">
                    <div className="flex justify-between font-bold text-slate-800">
                      <span>{l.emp_name}</span>
                      <span className="text-purple-700">{LEAVE_TYPE_LABELS[l.leave_type] || l.leave_type} ({l.days} วัน)</span>
                    </div>
                    <div className="text-[11px] text-slate-500">{l.start_date} – {l.end_date} · {l.reason}</div>
                    {l.attachment_url && (
                      <a href={l.attachment_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#1E88E5] hover:underline">
                        <ExternalLink className="h-3 w-3" />
                        <span>ดูรูปภาพหลักฐานแนบ</span>
                      </a>
                    )}
                    <div className="flex gap-1.5">
                      {l.status === 'pending' && (
                        <button type="button" onClick={() => handleLeaveAction(l, 'manager_approved')} className="flex-1 rounded-lg bg-sky-600 text-white py-1 font-semibold cursor-pointer">
                          หัวหน้าอนุมัติ
                        </button>
                      )}
                      {roleView === 'admin_hr' && (
                        <button type="button" onClick={() => handleLeaveAction(l, 'approved')} className="flex-1 rounded-lg bg-emerald-600 text-white py-1 font-semibold cursor-pointer">
                          อนุมัติ (HR)
                        </button>
                      )}
                      <button type="button" onClick={() => openRejectModal('leave', l)} className="rounded-lg border border-rose-200 text-rose-600 px-2.5 py-1 font-semibold cursor-pointer">
                        ปฏิเสธ
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 2. OT Approvals */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Clock className="h-4 w-4 text-amber-600" />
                <span>อนุมัติ OT ({pendingOtRecords.length})</span>
              </h3>
            </div>
            {pendingOtRecords.length === 0 ? (
              <div className="text-xs text-slate-400 py-6 text-center">ไม่มีรายการ OT รออนุมัติ</div>
            ) : (
              <div className="space-y-2 text-xs">
                {pendingOtRecords.map((a) => (
                  <div key={a.id} className="rounded-xl border border-slate-200 p-3 space-y-2">
                    <div className="flex justify-between font-bold text-slate-800">
                      <span>{a.emp_name}</span>
                      <span className="text-amber-700 font-mono">{a.ot_hours} ชม.</span>
                    </div>
                    <div className="text-[11px] text-slate-500">วันที่ {a.work_date} · {a.gps_location || '-'}</div>
                    <div className="flex gap-1.5">
                      <button type="button" onClick={() => handleOtApproval(a, 'approved')} className="flex-1 rounded-lg bg-emerald-600 text-white py-1 font-semibold cursor-pointer">
                        อนุมัติ OT
                      </button>
                      <button type="button" onClick={() => openRejectModal('ot', a)} className="rounded-lg border border-rose-200 text-rose-600 px-2.5 py-1 font-semibold cursor-pointer">
                        ไม่อนุมัติ
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: Payroll (Simplified 2-SubTab Layout) */}
      {activeTab === 'payroll' && roleView === 'admin_hr' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs shadow-2xs">
              <button
                type="button"
                onClick={() => setPayrollSubTab('run')}
                className={`rounded-lg px-4 py-1.5 font-semibold cursor-pointer transition ${
                  payrollSubTab === 'run' ? 'bg-[#1E88E5] text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                1. ทำรอบจ่ายเงินเดือนใหม่
              </button>
              <button
                type="button"
                onClick={() => setPayrollSubTab('history')}
                className={`rounded-lg px-4 py-1.5 font-semibold cursor-pointer transition ${
                  payrollSubTab === 'history' ? 'bg-[#1E88E5] text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                2. ประวัติจ่าย &amp; สลิป PDF ({payrollHistory.length})
              </button>
            </div>

            {payrollSubTab === 'history' && (
              <button
                type="button"
                onClick={handleExportBankFile}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-2xs cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-[#1E88E5]" />
                <span>ส่งออกไฟล์โอนธนาคาร (CSV)</span>
              </button>
            )}
          </div>

          {payrollSubTab === 'run' ? (
            <form onSubmit={handlePostPayroll} className="space-y-4 text-xs">
              {payrollError && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-rose-700 font-semibold">{payrollError}</div>}
              {payrollSuccess && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-emerald-700 font-semibold">{payrollSuccess}</div>}

              {/* Step 1: Period */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="font-bold text-slate-900 text-sm">ขั้นที่ 1: กำหนดงวดและวันที่จ่าย</span>
                  <span className="text-[11px] text-slate-400">ระบบคำนวณ OT, ประกันสังคม 5% และภาษี ภ.ง.ด.1 ให้อัตโนมัติ</span>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">ต้นงวด *</label>
                    <input type="date" required value={payrollForm.payPeriodStart} onChange={(e) => setPayrollForm({ ...payrollForm, payPeriodStart: e.target.value })} className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">สิ้นงวด *</label>
                    <input type="date" required value={payrollForm.payPeriodEnd} onChange={(e) => setPayrollForm({ ...payrollForm, payPeriodEnd: e.target.value })} className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">วันที่จ่ายจริง *</label>
                    <input type="date" required value={payrollForm.payDate} onChange={(e) => setPayrollForm({ ...payrollForm, payDate: e.target.value })} className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">รหัสรอบ (อัตโนมัติได้)</label>
                    <input type="text" placeholder="PAY-202612" value={payrollForm.runCode} onChange={(e) => setPayrollForm({ ...payrollForm, runCode: e.target.value })} className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">ภาษี ภ.ง.ด.1 (%)</label>
                    <input type="number" step="0.5" min="0" value={payrollForm.whtPct} onChange={(e) => setPayrollForm({ ...payrollForm, whtPct: e.target.value })} className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right font-mono" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">ลงต้นทุนโครงการ</label>
                    <SearchableSelect
                      size="sm"
                      icon={Building2}
                      value={payrollForm.projectId}
                      onChange={(v) => setPayrollForm({ ...payrollForm, projectId: v })}
                      options={[
                        { value: '', label: 'สำนักงานใหญ่ (OPEX)', icon: Building2 },
                        ...projects.map((p) => ({
                          value: p.id,
                          badge: p.project_code,
                          label: p.project_name,
                          icon: Briefcase,
                        })),
                      ]}
                      placeholder="เลือกโครงการ..."
                    />
                  </div>
                </div>
              </div>

              {/* Step 2: Select Employees (Active only) */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="font-bold text-slate-900 text-sm">
                    ขั้นที่ 2: เลือกพนักงานที่จะจ่าย ({payrollForm.selectedEmpIds.length}/{activeEmployees.length} คน)
                  </span>
                  <button type="button" onClick={selectAllEmps} className="text-[#1E88E5] font-semibold hover:underline cursor-pointer">
                    {payrollForm.selectedEmpIds.length === activeEmployees.length ? 'ยกเลิกทั้งหมด' : 'เลือกทุกคน'}
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                  {activeEmployees.map((e) => {
                    const checked = payrollForm.selectedEmpIds.includes(e.id)
                    return (
                      <label key={e.id} className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 cursor-pointer transition ${checked ? 'border-[#1E88E5] bg-sky-50 ring-1 ring-[#1E88E5]/30' : 'border-slate-200 hover:bg-slate-50'}`}>
                        <input type="checkbox" checked={checked} onChange={() => toggleEmp(e.id)} />
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">{e.full_name}</div>
                          <div className="text-[11px] text-slate-400 font-mono">{baht(e.salary)} บ.</div>
                        </div>
                      </label>
                    )
                  })}
                </div>
              </div>

              {/* Step 3: Calculation & Submit */}
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-bold text-slate-900 text-sm">ขั้นที่ 3: ตรวจสอบยอดและยืนยันจ่ายเงินเดือน</span>
                    <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={payrollForm.deductAbsent}
                        onChange={(e) => setPayrollForm((f) => ({ ...f, deductAbsent: e.target.checked }))}
                      />
                      <span>หักขาดงานอัตโนมัติ (วันละ ฐาน/26)</span>
                    </label>
                  </div>
                  <span className="text-sm font-mono font-bold text-emerald-700">ยอดโอนสุทธิรวม: {baht(previewTotal)} บาท</span>
                </div>
                {payrollPreviewRows.length === 0 ? (
                  <div className="p-8 text-center text-slate-400">กรุณาติ๊กเลือกพนักงานในขั้นที่ 2 เพื่อดูรายละเอียดการคำนวณ</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full table-auto text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700 whitespace-nowrap">
                        <tr>
                          <th className="px-3 py-2.5">พนักงาน</th>
                          <th className="px-3 py-2.5 text-right">เงินเดือน</th>
                          <th className="px-3 py-2.5 text-right">หักขาดงาน</th>
                          <th className="px-3 py-2.5 text-right">OT</th>
                          <th className="px-3 py-2.5 text-right">เบี้ยขยัน</th>
                          <th className="px-3 py-2.5 text-right">คอมมิชชั่น</th>
                          <th className="px-3 py-2.5 text-right">ประกันสังคม</th>
                          <th className="px-3 py-2.5 text-right">ภาษี</th>
                          <th className="px-3 py-2.5 text-right">โอนสุทธิ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {payrollPreviewRows.map((r) => (
                          <tr key={r.emp.id} className="hover:bg-slate-50">
                            <td className="px-3 py-2 font-semibold text-slate-900">{r.emp.full_name}</td>
                            <td className="px-3 py-2 text-right font-mono">{baht(r.salary)}</td>
                            <td className="px-3 py-2 text-right font-mono">
                              <div className={r.absentDeduction > 0 ? 'text-rose-600 font-semibold' : 'text-slate-400'}>
                                {r.absentDeduction > 0 ? `-${baht(r.absentDeduction)}` : '-'}
                              </div>
                              {r.absentDays > 0 && (
                                <div className="text-[10px] text-rose-500">ขาด {r.absentDays} วัน</div>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-purple-700">{baht(r.otAmount)}</td>
                            <td className="px-3 py-2 text-right">
                              <CurrencyInput
                                value={empExtras[r.emp.id]?.diligenceBonus ?? ''}
                                onChange={(val) => setEmpExtras((prev) => ({ ...prev, [r.emp.id]: { ...prev[r.emp.id], diligenceBonus: val } }))}
                                placeholder="0"
                                color="sky"
                                className="w-28"
                              />
                            </td>
                            <td className="px-3 py-2 text-right">
                              <CurrencyInput
                                value={empExtras[r.emp.id]?.commission ?? ''}
                                onChange={(val) => setEmpExtras((prev) => ({ ...prev, [r.emp.id]: { ...prev[r.emp.id], commission: val } }))}
                                placeholder="0"
                                color="emerald"
                                className="w-28"
                              />
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-rose-700">-{baht(r.ssfEmp)}</td>
                            <td className="px-3 py-2 text-right font-mono text-rose-700">-{baht(r.whtAmount)}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700">{baht(r.netPay)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {payrollDuplicateCheck.hasDuplicates && (
                  <div className="mx-4 mb-3 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{payrollDuplicateCheck.message}</span>
                  </div>
                )}
                <div className="p-4 border-t border-slate-100 bg-slate-50/60 flex justify-end">
                  <button type="submit" disabled={payrollSaving || payrollPreviewRows.length === 0 || payrollDuplicateCheck.hasDuplicates} className="inline-flex items-center gap-1.5 rounded-xl bg-[#68B92E] hover:bg-[#529622] px-5 py-2 font-semibold text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>{payrollSaving ? 'กำลังบันทึก...' : 'ยืนยันจ่ายเงินเดือน & ลงบัญชี GL'}</span>
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              <AccountingDateFilter
                value={dateFilter}
                onChange={(f) => { setDateFilter(f); setPage('payroll', 1) }}
                dateLabel="ช่วงวันที่จ่าย"
              />
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              <div className="p-3.5 border-b border-slate-100 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="relative flex-1 min-w-[200px] max-w-xs">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={payrollSearch}
                    onChange={(e) => { setPayrollSearch(e.target.value); setPage('payroll', 1) }}
                    placeholder="ค้นหารหัสรอบ, ชื่อพนักงาน, วันที่..."
                    className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-1.5 text-xs"
                  />
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full table-auto text-left text-xs text-slate-600">
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700 whitespace-nowrap">
                    <tr>
                      <th className="px-4 py-3">รอบจ่าย</th>
                      <th className="px-4 py-3">วันที่จ่าย</th>
                      <th className="px-4 py-3">พนักงาน</th>
                      <th className="px-4 py-3 text-right">รายได้รวม</th>
                      <th className="px-4 py-3 text-right">โอนสุทธิ</th>
                      <th className="px-4 py-3 text-center">สลิปเงินเดือน</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paginate(filteredPayrollHistory, 'payroll').map((p) => (
                      <tr
                        key={p.id}
                        onClick={() => setPayslipEntry(p)}
                        className="hover:bg-sky-50/50 cursor-pointer transition"
                        title="คลิกเพื่อดูและพิมพ์สลิปเงินเดือน PDF"
                      >
                        <td className="px-4 py-3 font-mono font-bold text-[#1E88E5] whitespace-nowrap">{p.run_code}</td>
                        <td className="px-4 py-3 font-mono whitespace-nowrap">{p.pay_date}</td>
                        <td className="px-4 py-3 font-semibold text-slate-900">{p.emp_name}</td>
                        <td className="px-4 py-3 text-right font-mono whitespace-nowrap">{baht(p.gross_pay)}</td>
                        <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">{baht(p.net_pay)}</td>
                        <td className="px-4 py-3 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setPayslipEntry(p)
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 hover:border-[#1E88E5] px-2.5 py-1 text-[11px] font-semibold text-[#1E88E5] cursor-pointer"
                          >
                            <Printer className="h-3 w-3" />
                            <span>สลิป PDF</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                currentPage={getPage('payroll')}
                totalItems={filteredPayrollHistory.length}
                pageSize={pageSize}
                onPageChange={(p) => setPage('payroll', p)}
                onPageSizeChange={(sz) => { setPageSize(sz); setPage('payroll', 1) }}
              />
            </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 6: Asset Management (Phone / Laptop / Vehicle) */}
      {activeTab === 'assets' && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">ทะเบียนทรัพย์สินและอุปกรณ์ประจำตัวพนักงาน</h3>
              <p className="text-[11px] text-slate-500">เพิ่มรายการทรัพย์สินพร้อมรูปภาพ หรือเชื่อมโยงกับระบบสินทรัพย์ถาวรและค่าเสื่อมราคา</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Link
                to="/expenses/assets"
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 font-semibold text-slate-700"
              >
                <ExternalLink className="h-3.5 w-3.5 text-[#1E88E5]" />
                <span>จัดการค่าเสื่อมราคา</span>
              </Link>
              {roleView === 'admin_hr' && (
                <button
                  type="button"
                  onClick={() => setEditingAsset({})}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#68B92E] hover:bg-[#529622] px-3.5 py-1.5 font-semibold text-white cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>เพิ่มทรัพย์สิน</span>
                </button>
              )}
            </div>
          </div>
          <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={assetSearch}
                onChange={(e) => { setAssetSearch(e.target.value); setPage('assets', 1) }}
                placeholder="ค้นหารหัส, ชื่อทรัพย์สิน, ผู้ถือครอง..."
                className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-1.5 text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { key: 'ALL', label: 'ทั้งหมด', Icon: Briefcase },
                { key: 'โทรศัพท์', label: 'โทรศัพท์', Icon: Smartphone },
                { key: 'คอมพิวเตอร์', label: 'โน้ตบุ๊ก / ไอที', Icon: Laptop },
                { key: 'ยานพาหนะ', label: 'รถบริษัท', Icon: Car },
              ].map(({ key, label, Icon }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => { setAssetCatFilter(key); setPage('assets', 1) }}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-semibold cursor-pointer ${
                    assetCatFilter === key ? 'bg-[#1E88E5] text-white border-[#1E88E5]' : 'bg-white text-slate-600 border-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>
          {inactiveAssetAlerts.length > 0 && (
            <div className="mx-4 mt-3 rounded-xl border border-amber-300 bg-amber-50/90 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
                <span>
                  พบพนักงานพ้นสภาพที่ยังมีทรัพย์สินบริษัทค้างส่งคืน:{' '}
                  <strong>
                    {inactiveAssetAlerts
                      .map((item) => `${item.employee.full_name} (${item.heldAssets.length} รายการ)`)
                      .join(', ')}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('assets')}
                className="rounded-lg border border-amber-400 bg-white hover:bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-800 cursor-pointer"
              >
                ตรวจสอบทรัพย์สิน
              </button>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full table-auto text-left text-xs text-slate-600">
              <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700 whitespace-nowrap">
                <tr>
                  <th className="px-4 py-3 text-center w-14">รูป</th>
                  <th className="px-4 py-3">รหัสทรัพย์สิน</th>
                  <th className="px-4 py-3">ชื่อทรัพย์สิน</th>
                  <th className="px-4 py-3">หมวดหมู่</th>
                  <th className="px-4 py-3">Serial No.</th>
                  <th className="px-4 py-3">ผู้ถือครอง</th>
                  <th className="px-4 py-3 text-right">มูลค่าซื้อ</th>
                  <th className="px-4 py-3 text-center">สถานะ</th>
                  {roleView === 'admin_hr' && <th className="px-4 py-3 text-right">จัดการ</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginate(filteredAssets, 'assets').map((ast) => (
                  <tr
                    key={ast.id}
                    onClick={() => roleView === 'admin_hr' && setEditingAsset(ast)}
                    className={`hover:bg-sky-50/50 transition ${roleView === 'admin_hr' ? 'cursor-pointer' : ''}`}
                    title={roleView === 'admin_hr' ? 'คลิกเพื่อแก้ไขข้อมูลทรัพย์สิน' : undefined}
                  >
                    <td className="px-4 py-2.5 text-center">
                      {ast.image_url ? (
                        <img src={ast.image_url} alt={ast.asset_name} className="h-9 w-9 rounded-lg object-cover border border-slate-200 mx-auto" />
                      ) : (
                        <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-400 mx-auto">
                          <Briefcase className="h-4 w-4" />
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono font-bold text-[#1E88E5] whitespace-nowrap">{ast.asset_code}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{ast.asset_name}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{ast.category}</td>
                    <td className="px-4 py-3 font-mono text-slate-400 whitespace-nowrap">{ast.serial_no || '-'}</td>
                    <td className="px-4 py-3 font-medium whitespace-nowrap">{ast.assigned_to || '-'}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap">{baht(ast.purchase_cost)}</td>
                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      <span className="inline-flex items-center rounded-full bg-emerald-100 text-emerald-800 px-2.5 py-0.5 font-medium">ใช้งานอยู่</span>
                    </td>
                    {roleView === 'admin_hr' && (
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setEditingAsset(ast)}
                          className="text-[#1E88E5] hover:underline font-semibold cursor-pointer"
                        >
                          แก้ไข
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={getPage('assets')}
            totalItems={filteredAssets.length}
            pageSize={pageSize}
            onPageChange={(p) => setPage('assets', p)}
            onPageSizeChange={(sz) => { setPageSize(sz); setPage('assets', 1) }}
          />
        </div>
      )}

      {/* TAB 7: Employee Self-Service */}
      {activeTab === 'self_service' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Sparkles className="h-5 w-5 text-[#1E88E5]" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">Employee Self-Service</h3>
                <p className="text-[11px] text-slate-500">ดูวันลาคงเหลือ, สลิปเงินเดือน PDF และประวัติการทำงานของตนเอง</p>
              </div>
            </div>
            <div className="flex items-center gap-2 text-xs">
              {roleView !== 'employee' && (
                <div className="w-60">
                  <SearchableSelect
                    size="sm"
                    icon={User}
                    value={selfEmpId}
                    onChange={(v) => setSelfEmpId(v)}
                    options={employees.map((e) => ({
                      value: e.id,
                      badge: e.emp_code,
                      label: e.full_name,
                      icon: User,
                    }))}
                  />
                </div>
              )}
              <button type="button" onClick={() => setShowCheckInModal(true)} className="rounded-xl bg-[#1E88E5] text-white px-3 py-1.5 font-semibold cursor-pointer">
                ลงเวลาเข้า-ออกงาน
              </button>
              <button type="button" onClick={() => openLeaveModal(roleView === 'employee' ? selfEmpId : '')} className="rounded-xl bg-[#68B92E] text-white px-3 py-1.5 font-semibold cursor-pointer">
                ยื่นคำขอลา
              </button>
            </div>
          </div>

          {selfLeaveBalances && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                { key: 'annual', label: 'ลาพักร้อนคงเหลือ', color: 'sky', data: selfLeaveBalances.annual },
                { key: 'sick', label: 'ลาป่วยคงเหลือ', color: 'rose', data: selfLeaveBalances.sick },
                { key: 'personal', label: 'ลากิจคงเหลือ', color: 'amber', data: selfLeaveBalances.personal },
              ].map((b) => (
                <div key={b.key} className={`rounded-xl border border-${b.color}-300 bg-white p-4 shadow-2xs`}>
                  <div className={`text-xs font-semibold text-${b.color}-700`}>{b.label}</div>
                  <div className="mt-1 text-2xl font-bold font-mono text-slate-900">
                    {b.data.remaining} <span className="text-xs font-normal text-slate-500">/ {b.data.quota} วัน</span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">ใช้ไปแล้ว {b.data.used} วัน</div>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm p-4 space-y-2">
              <h4 className="text-xs font-bold text-slate-900 border-b border-slate-100 pb-2">สลิปเงินเดือนของฉัน ({selfPayslips.length})</h4>
              {selfPayslips.length === 0 ? (
                <div className="text-xs text-slate-400 py-6 text-center">ยังไม่มีข้อมูลสลิปเงินเดือน</div>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {selfPayslips.map((p) => (
                    <div key={p.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900">{p.run_code} · จ่าย {p.pay_date}</div>
                        <div className="text-[11px] text-slate-500">ยอดสุทธิ {baht(p.net_pay)} บาท</div>
                      </div>
                      <button type="button" onClick={() => setPayslipEntry(p)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 font-semibold text-[#1E88E5] cursor-pointer">
                        <Printer className="h-3.5 w-3.5" />
                        <span>เปิดสลิป PDF</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white shadow-sm p-4 space-y-2">
              <h4 className="text-xs font-bold text-slate-900 border-b border-slate-100 pb-2">ประวัติการทำงาน &amp; OT ล่าสุด ({selfAttendance.length})</h4>
              {selfAttendance.length === 0 ? (
                <div className="text-xs text-slate-400 py-6 text-center">ยังไม่มีประวัติลงเวลา</div>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {selfAttendance.slice(0, 10).map((a) => (
                    <div key={a.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-mono font-semibold text-slate-900">{a.work_date}</div>
                        <div className="text-[11px] text-slate-500">{a.gps_location || '-'}</div>
                      </div>
                      <div className="text-right">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${a.status === 'late' ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}`}>
                          {a.status === 'late' ? 'มาสาย' : 'ตรงเวลา'}
                        </span>
                        {Number(a.ot_hours || 0) > 0 && <div className="text-[11px] font-mono text-amber-700 mt-0.5">OT {a.ot_hours} ชม.</div>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Leave Request Modal */}
      {showLeaveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h3 className="text-sm font-bold text-slate-900">ยื่นคำขอลา (ส่งหัวหน้าอนุมัติ)</h3>
              <button type="button" onClick={() => setShowLeaveModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer"><XCircle className="h-4 w-4" /></button>
            </div>
            <form onSubmit={handleSubmitLeave} className="p-5 space-y-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">พนักงาน *</label>
                <SearchableSelect
                  size="sm"
                  icon={User}
                  value={leaveForm.emp_id}
                  placeholder="พิมพ์หรือเลือกชื่อพนักงาน..."
                  onChange={(v) => setLeaveForm({ ...leaveForm, emp_id: v })}
                  options={activeEmployees.map((e) => ({
                    value: e.id,
                    badge: e.emp_code,
                    label: e.full_name,
                    subLabel: `${e.department} · ${e.position}`,
                    icon: User,
                  }))}
                />
              </div>
              {leaveOverlapCheck.hasOverlap && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-700">
                  {leaveOverlapCheck.message}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ประเภทการลา *</label>
                  <SearchableSelect
                    size="sm"
                    icon={Calendar}
                    value={leaveForm.leave_type}
                    placeholder="เลือกประเภทการลา..."
                    onChange={(v) => setLeaveForm({ ...leaveForm, leave_type: v })}
                    options={[
                      { value: 'annual', label: 'ลาพักร้อน', icon: Calendar },
                      { value: 'sick', label: 'ลาป่วย', icon: HeartPulse },
                      { value: 'personal', label: 'ลากิจ', icon: Clock },
                    ]}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">จำนวนวัน (จำนวนเต็ม) *</label>
                  <input
                    type="number"
                    step="1"
                    min="1"
                    value={leaveForm.days}
                    onChange={(e) => handleLeaveDaysChange(e.target.value)}
                    placeholder="ระบุจำนวนวัน"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-right font-mono"
                  />
                </div>
              </div>
              {leaveQuotaCheck.remaining !== null && (
                <div className={`rounded-xl border px-3 py-2 text-[11px] font-semibold flex items-center justify-between ${
                  leaveQuotaCheck.valid
                    ? 'border-sky-200 bg-sky-50/70 text-sky-800'
                    : 'border-rose-300 bg-rose-50 text-rose-700'
                }`}>
                  <span>
                    {leaveQuotaCheck.valid
                      ? `สิทธิ์คงเหลือ (${LEAVE_TYPE_LABELS[leaveForm.leave_type]}): ${leaveQuotaCheck.remaining} วัน (จากโควตา ${leaveQuotaCheck.quota} วัน)`
                      : leaveQuotaCheck.message}
                  </span>
                </div>
              )}
              {leaveOverlapCheck.hasOverlap && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-700">
                  {leaveOverlapCheck.message}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ตั้งแต่วันที่</label>
                  <input type="date" value={leaveForm.start_date} onChange={(e) => handleLeaveStartChange(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ถึงวันที่</label>
                  <input type="date" value={leaveForm.end_date} onChange={(e) => handleLeaveEndChange(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2" />
                </div>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => setShowLeaveExtras((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-[#1E88E5] hover:underline font-semibold cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{showLeaveExtras ? 'ซ่อนเหตุผลและรูปภาพแนบ' : 'เพิ่มเหตุผล / แนบรูปภาพประกอบ'}</span>
                </button>
              </div>
              {showLeaveExtras && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">เหตุผล</label>
                    <textarea rows={2} value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2" placeholder="ระบุเหตุผลการลา..." />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">แนบรูปภาพประกอบ (เช่น ใบรับรองแพทย์ / หลักฐาน)</label>
                    <div className="flex items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-3 py-1.5 font-semibold text-slate-700 cursor-pointer">
                        <Camera className="h-3.5 w-3.5 text-[#1E88E5]" />
                        <span>{uploadingLeavePhoto ? 'กำลังอัปโหลด...' : 'แนบรูปภาพ'}</span>
                        <input type="file" accept="image/*" className="hidden" onChange={handleLeaveAttachment} disabled={uploadingLeavePhoto} />
                      </label>
                      {leaveForm.attachment_url && (
                        <img src={leaveForm.attachment_url} alt="Leave proof" className="h-10 w-10 rounded-lg object-cover border border-slate-200" />
                      )}
                    </div>
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setShowLeaveModal(false)} className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-600 cursor-pointer">ยกเลิก</button>
                <button type="submit" disabled={leaveSaving || !leaveForm.days || Number(leaveForm.days) < 1 || !leaveQuotaCheck.valid || leaveOverlapCheck.hasOverlap} className="rounded-xl bg-[#68B92E] hover:bg-[#529622] px-4 py-2 font-semibold text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
                  {leaveSaving ? 'กำลังส่ง...' : 'ส่งคำขอลา'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Department Manager Modal */}
      {showDeptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Building2 className="h-5 w-5 text-[#1E88E5]" />
                <h3 className="text-sm font-bold text-slate-900">จัดการหมวดหมู่แผนก &amp; รหัสพนักงานอัตโนมัติ</h3>
              </div>
              <button type="button" onClick={() => setShowDeptModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer"><XCircle className="h-4 w-4" /></button>
            </div>
            <div className="p-5 space-y-4">
              <form onSubmit={handleSaveDepartment} className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end bg-slate-50/70 p-3 rounded-xl border border-slate-200">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">รหัสแผนก (อังกฤษ) *</label>
                  <input
                    type="text"
                    value={deptForm.dept_code}
                    onChange={(e) => setDeptForm({ ...deptForm, dept_code: e.target.value.toUpperCase() })}
                    placeholder="เช่น ENG, ACC"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ชื่อแผนก *</label>
                  <input
                    type="text"
                    value={deptForm.dept_name}
                    onChange={(e) => setDeptForm({ ...deptForm, dept_name: e.target.value })}
                    placeholder="เช่น วิศวกรรม"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                  />
                </div>
                <button type="submit" disabled={deptSaving} className="rounded-xl bg-[#68B92E] hover:bg-[#529622] px-3 py-2 font-semibold text-white cursor-pointer">
                  {deptSaving ? 'กำลังบันทึก...' : '+ เพิ่ม / อัปเดตแผนก'}
                </button>
              </form>

              <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto border border-slate-200 rounded-xl">
                {departmentsList.map((d) => (
                  <div key={d.dept_code} className="px-3.5 py-2.5 flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono font-bold text-[#1E88E5] bg-sky-50 border border-sky-200 px-2 py-0.5 rounded">{d.dept_code}</span>
                      <span className="font-semibold text-slate-800">{d.dept_name}</span>
                    </div>
                    <span className="text-[11px] font-mono text-slate-400">EMP-{d.dept_code}-XXX</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      {editingEmp !== null && (
        <EmployeeDetailModal
          employee={editingEmp}
          employees={employees}
          departmentsList={departmentsList}
          leaves={leaves}
          assets={assets}
          canEdit={roleView === 'admin_hr'}
          onClose={() => setEditingEmp(null)}
          onSaved={loadAll}
          onRequestDelete={(emp) => {
            setDeleteEmpError('')
            setConfirmDeleteEmp(emp)
          }}
        />
      )}

      {confirmDeleteEmp && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Trash2 className="h-4 w-4 text-rose-600" />
                <h3 className="text-sm font-bold text-slate-900">ยืนยันการลบพนักงาน</h3>
              </div>
              <button
                type="button"
                disabled={deletingEmp}
                onClick={() => setConfirmDeleteEmp(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <XCircle className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              {deleteEmpError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700 font-medium">
                  {deleteEmpError}
                </div>
              )}
              <p className="text-slate-700 leading-relaxed">
                คุณต้องการลบข้อมูลพนักงาน{' '}
                <span className="font-bold text-slate-900">{confirmDeleteEmp.full_name}</span>{' '}
                <span className="font-mono text-[#1E88E5]">({confirmDeleteEmp.emp_code})</span>{' '}
                ออกจากระบบใช่หรือไม่?
              </p>
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-[11px] text-amber-800 space-y-1">
                <p className="font-semibold">หมายเหตุ:</p>
                <p>• ประวัติการลงเวลา คำขอลา และเอกสารแนบของพนักงานรายนี้จะถูกลบออกด้วย</p>
                <p>• รายการจ่ายเงินเดือนย้อนหลัง (Payroll) จะยังคงถูกเก็บรักษาไว้ในระบบบัญชี</p>
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={deletingEmp}
                  onClick={() => setConfirmDeleteEmp(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  disabled={deletingEmp}
                  onClick={handleDeleteEmployee}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 px-4 py-2 font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{deletingEmp ? 'กำลังลบ...' : 'ยืนยันลบพนักงาน'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {editingAsset !== null && (
        <HrAssetModal
          asset={editingAsset}
          employees={employees}
          onClose={() => setEditingAsset(null)}
          onSaved={loadAll}
        />
      )}

      {showCheckInModal && (
        <AttendanceCheckInModal
          employees={activeEmployees}
          attendance={attendance}
          defaultEmpId={selfEmpId}
          onClose={() => setShowCheckInModal(false)}
          onSaved={loadAll}
        />
      )}

      {payslipEntry && (
        <PayslipModal
          entry={payslipEntry}
          employee={employees.find((e) => e.id === payslipEntry.emp_id)}
          onClose={() => setPayslipEntry(null)}
        />
      )}

      {selectedLeave && (
        <LeaveDetailModal
          leave={selectedLeave}
          employee={employees.find((e) => e.id === selectedLeave.emp_id)}
          allLeaves={leaves}
          canApproveManager={roleView !== 'employee'}
          canApproveFinal={roleView === 'admin_hr'}
          onAction={handleLeaveAction}
          onRequestReject={(l) => openRejectModal('leave', l)}
          onClose={() => setSelectedLeave(null)}
        />
      )}

      {rejectTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <XCircle className="h-4 w-4 text-rose-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  {rejectTarget.type === 'leave' ? 'ระบุเหตุผลที่ไม่อนุมัติใบลา' : 'ระบุเหตุผลที่ไม่อนุมัติ OT'}
                </h3>
              </div>
              <button
                type="button"
                disabled={rejectSaving}
                onClick={() => setRejectTarget(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <XCircle className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmReject} className="p-5 space-y-3">
              {rejectError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700 font-medium">
                  {rejectError}
                </div>
              )}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-slate-700">
                <div className="font-bold text-slate-900">{rejectTarget.item?.emp_name}</div>
                {rejectTarget.type === 'leave' ? (
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {LEAVE_TYPE_LABELS[rejectTarget.item?.leave_type] || rejectTarget.item?.leave_type} · {rejectTarget.item?.start_date} ถึง {rejectTarget.item?.end_date} ({rejectTarget.item?.days} วัน)
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    วันที่ {rejectTarget.item?.work_date} · ขอทำ OT {rejectTarget.item?.ot_hours} ชม.
                  </div>
                )}
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">เหตุผลที่ไม่อนุมัติ *</label>
                <textarea
                  rows={3}
                  autoFocus
                  value={rejectReason}
                  onChange={(e) => {
                    setRejectReason(e.target.value)
                    if (rejectError) setRejectError('')
                  }}
                  placeholder="ระบุเหตุผลเพื่อให้พนักงานทราบ เช่น งานหน้างานเร่งด่วน / เอกสารไม่ครบ..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2"
                />
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {(rejectTarget.type === 'leave'
                    ? ['งานเร่งด่วน / ขาดกำลังคน', 'เอกสารหลักฐานไม่ครบ', 'ช่วงวันลาซ้ำกับทีม']
                    : ['ชั่วโมง OT ไม่ตรงเวลาจริง', 'ไม่ได้รับมอบหมายล่วงหน้า', 'หลักฐานลงเวลาไม่ชัดเจน']
                  ).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setRejectReason(preset)
                        setRejectError('')
                      }}
                      className="rounded-full border border-slate-200 bg-slate-50 hover:bg-slate-100 px-2.5 py-0.5 text-[11px] text-slate-600 cursor-pointer"
                    >
                      + {preset}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={rejectSaving}
                  onClick={() => setRejectTarget(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={rejectSaving}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 px-4 py-2 font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  <span>{rejectSaving ? 'กำลังบันทึก...' : 'ยืนยันไม่อนุมัติ'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selectedAttendance && (
        <AttendanceDetailModal
          record={selectedAttendance}
          allAttendance={attendance}
          onClose={() => setSelectedAttendance(null)}
        />
      )}
    </div>
  )
}
