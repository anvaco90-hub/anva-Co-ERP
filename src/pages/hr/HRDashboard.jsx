import { ASSET_STATUS } from '../../lib/assetManagementUtils'
import { useCompanyProfile } from '../../components/useCompanyProfile'
import { round2 } from '../../lib/tax'
import { useEffect, useState, useMemo, useCallback } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import LoadError from '../../components/common/LoadError'
import { rowClick } from '../../lib/rowClick'
import { useAuth } from '../../context/AuthContext'
import { baht } from '../../lib/projects'
import { exportToCSV, formatThaiDate } from '../../lib/accounting'
import { getFileUrl, uploadFile } from '../../lib/files'
import { can, requireWrite, errorMessage } from '../../lib/permissions'
import { toast } from '../../lib/toast'
import { confirmDanger, promptDialog } from '../../lib/confirmDialog'
import { callAdminUsers } from '../../lib/userAccounts'
import UserAccounts from './UserAccounts'
import R2Image, { FileLink } from '../../components/R2Image'
import { staffRosterHtml } from '../../lib/documentPrints'
import { printDoc } from '../../lib/printDoc'
import {
  computePayrollTotals,
  savePayrollRun,
  splitPayrollEntry,
  deptReportDeduction,
  DEPT_REPORT_RATE,
  payrollDeleteBlock,
  fetchPayrollHistory,
  cancelPayrollRun,
} from '../../lib/payroll'
import {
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
  sumPayrollOtHours,
  ssoContribution,
  SSO_RATE,
  monthlyTopUpWithholding,
  capWht,
  leaveDaysBetween,
  leaveSpan,
  otHourlyRate,
  countWorkDays,
  isDailyWage,
  wageUnit,
  withResignation,
  payrollCandidates,
  findResignation,
  monthlyTopUpSso,
} from '../../lib/hrUtils'
import LeaveTypeCard from './LeaveTypeCard'
import { LEAVE_TYPES, LEAVE_TYPE_OPTIONS, leaveTypeMeta } from './leaveTypes'
import EmployeeDetailModal from './EmployeeDetailModal'
import AttendanceCheckInModal from './AttendanceCheckInModal'
import PayslipModal from './PayslipModal'
import BonusPanel from './BonusPanel'
import PayPeriodPicker from './PayPeriodPicker'
import { NAV_ITEMS } from '../../lib/roles'
import { payrollPeriod, payPeriodLabel, runPayslips } from '../../lib/payrollReport'
import PayrollPreviewList from './PayrollPreviewList'
import PayrollReportModal from './PayrollReportModal'
import HrAssetModal from './HrAssetModal'
import LeaveDetailModal from './LeaveDetailModal'
import AttendanceDetailModal from './AttendanceDetailModal'
import Pagination from '../../components/Pagination'
import SearchableSelect from '../../components/SearchableSelect'
import ModuleTabsBar from '../../components/common/ModuleTabsBar'
import PageHeader from '../../components/common/PageHeader'
import StatusTabs from '../../components/common/StatusTabs'
import StatusBadge from '../../components/common/StatusBadge'
import StatCards from '../../components/common/StatCards'
import AlertBanner from '../../components/common/AlertBanner'
import FilterBar from '../../components/common/FilterBar'
import TableState from '../../components/common/TableState'
import Button from '../../components/common/Button'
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
  ShieldCheck,
  Printer,
  Download,
  UserCheck,
  Laptop,
  Receipt,
  Sparkles,
  User,
  Camera,
  ExternalLink,
  Building2,
  Eye,
  Trash2,
  KeyRound,
  Gift,
  Pencil,
} from 'lucide-react'
import Modal from '../../components/common/Modal'
import { localToday } from '../../lib/dates'

const PAY_TYPE_LABEL = { salary: 'เงินเดือน', ot: 'OT', bonus: 'โบนัส' }
const SEARCH_INPUT = 'h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800'
const ASSET_CATEGORIES = [
  { key: 'ALL', label: 'ทั้งหมด' },
  { key: 'โทรศัพท์', label: 'โทรศัพท์' },
  { key: 'คอมพิวเตอร์', label: 'โน้ตบุ๊ก / ไอที' },
  { key: 'ยานพาหนะ', label: 'รถบริษัท' },
]
const LEAVE_TABS = [
  { key: 'ALL', label: 'ทุกสถานะ' },
  { key: 'pending', label: 'รออนุมัติ', tone: 'warning' },
  { key: 'approved', label: 'อนุมัติแล้ว', tone: 'success' },
  { key: 'rejected', label: 'ไม่อนุมัติ', tone: 'danger' },
]
// an old leave its manager had passed is still waiting for HR
const leaveTab = (l) => (l.status === 'manager_approved' ? 'pending' : l.status)

// page names come from the menu, so the sidebar, tabs and breadcrumb stay the same
const HR_PAGES = NAV_ITEMS.find((i) => i.path === '/hr').children

export default function HRDashboard() {
  const company = useCompanyProfile()
  const { profile } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const canEdit = can(profile?.role, 'hr')
  const [accounts, setAccounts] = useState([])
  const [accountsError, setAccountsError] = useState('')

  const urlTab = searchParams.get('tab')
  const activeTab = urlTab || 'employees'
  const selectHrTab = useCallback((tabKey) => {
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
  const [loadError, setLoadError] = useState('')
  const [payrollLoadError, setPayrollLoadError] = useState('')
  const [payrollHistoryReady, setPayrollHistoryReady] = useState(false)

  // Search & Filters
  const [empSearch, setEmpSearch] = useState('')
  const [empDept, setEmpDept] = useState('ALL')
  const [attFilter, setAttFilter] = useState('all') // 'all' | 'late' | 'absent' | 'ot'
  const [attSearch, setAttSearch] = useState('')
  const [leaveSearch, setLeaveSearch] = useState('')
  const [leaveStatusFilter, setLeaveStatusFilter] = useState('ALL')
  const [leaveTypeFilter, setLeaveTypeFilter] = useState('ALL')
  const [payrollSearch, setPayrollSearch] = useState('')
  const [payrollTypeFilter, setPayrollTypeFilter] = useState('ALL')
  const [assetCatFilter, setAssetCatFilter] = useState('ALL')
  const [assetSearch, setAssetSearch] = useState('')
  const [pageSize, setPageSize] = useState(10)
  const [pageByTab, setPageByTab] = useState({})
  const [dateFilter, setDateFilter] = useState(createDefaultAccountingDateFilter)
  const getPage = (tab) => pageByTab[tab] || 1
  const setPage = (tab, p) => setPageByTab((prev) => ({ ...prev, [tab]: p }))

  // Modals
  const [editingEmp, setEditingEmp] = useState(null) // null | {} (new) | emp row
  const [empModalTab, setEmpModalTab] = useState('info') // แท็บแรกที่หน้าต่างพนักงานเปิด
  const [editingAsset, setEditingAsset] = useState(null) // null | {} (new) | asset row
  const [selectedLeave, setSelectedLeave] = useState(null)
  const [selectedAttendance, setSelectedAttendance] = useState(null)
  const [showCheckInModal, setShowCheckInModal] = useState(false)
  const [payslipEntry, setPayslipEntry] = useState(null)
  const [showPayrollReport, setShowPayrollReport] = useState(false)
  const [showLeaveModal, setShowLeaveModal] = useState(false)
  const [leaveForm, setLeaveForm] = useState({
    emp_id: '',
    leave_type: 'annual',
    start_date: localToday(),
    end_date: localToday(),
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

  // Payroll form state
  const thisMonth = payrollPeriod({ mode: 'month', year: Number(localToday().slice(0, 4)), month: Number(localToday().slice(5, 7)) })
  const [payrollForm, setPayrollForm] = useState({
    runCode: '',
    payPeriodStart: thisMonth.from,
    payPeriodEnd: thisMonth.to,
    payDate: localToday(),
    projectId: '',
    selectedEmpIds: [],
    deductAbsent: true,
    payMode: 'salary_ot', // 'salary' | 'ot' | 'salary_ot' (วันเดียวกัน)
    notes: '',
  })
  // Per-employee bonus & commission overrides: { [empId]: { diligenceBonus: number, commission: number } }
  const [empExtras, setEmpExtras] = useState({})
  const [payEditId, setPayEditId] = useState(null) // พนักงานที่เปิดหน้าต่างแก้ยอดอยู่
  const [payrollSubTab, setPayrollSubTab] = useState('run') // 'run' | 'history'
  const [payrollSaving, setPayrollSaving] = useState(false)
  const [payrollError, setPayrollError] = useState('')
  const [payrollSuccess, setPayrollSuccess] = useState('')
  const [lastRun, setLastRun] = useState(null) // { runCode, payDate, empIds } ของรอบที่เพิ่งจ่าย ใช้พิมพ์สลิปรายคนต่อทันที

  // A failure stays inside the accounts tab, so the rest of HR works before the function is deployed.
  async function loadAccounts() {
    if (!canEdit) return
    try {
      setAccounts(await callAdminUsers(supabase, 'list'))
      setAccountsError('')
    } catch (err) {
      setAccountsError(err.message)
    }
  }

  const loadAll = useCallback(async () => {
    if (!canEdit) return setLoading(false)
    setLoading(true)
    try {
      const [empRes, attRes, levRes, astRes, prjRes, deptRes] = await Promise.all([
        supabase.from('employees').select('*').order('emp_code', { ascending: true }),
        fetchAll(() => supabase.from('attendance_records').select('*').order('work_date', { ascending: false })),
        fetchAll(() => supabase
          .from('leave_requests')
          .select('*')
          .order('created_at', { ascending: false })
          .order('start_date', { ascending: false })),
        supabase.from('company_assets').select('*').order('asset_code', { ascending: true }),
        supabase.from('projects').select('id, project_code, project_name').order('project_code'),
        supabase
          .from('hr_departments')
          .select('*')
          .order('dept_code', { ascending: true })
          .then((r) => (r.error ? { data: [] } : r)),
      ])
      const failed = [empRes, attRes, levRes, astRes, prjRes].find((r) => r.error)
      if (failed) toast(errorMessage(failed.error), 'error')
      setLoadError(failed ? errorMessage(failed.error) : '')
      const empList = empRes.data || []
      // lambda: map ส่ง index เป็นอาร์กิวเมนต์ที่ 2 ซึ่งเป็นวันที่
      setEmployees(empList.map((e) => withResignation(e)))
      if ((deptRes.data || []).length > 0) setDepartmentsList(deptRes.data)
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
  }, [canEdit])

  const loadPayrollHistory = useCallback(async () => {
    try {
      const rows = await fetchPayrollHistory()
      setPayrollHistory(rows)
      setPayrollLoadError('')
      setPayrollHistoryReady(true)
    } catch (err) {
      console.error('fetchPayrollHistory', err)
      setPayrollLoadError(errorMessage(err))
      setPayrollHistoryReady(false)
    }
  }, [])

  useEffect(() => {
    loadAll()
    loadPayrollHistory()
    loadAccounts()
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
  // คอลัมน์ของ migration 234 มีหรือยัง: ยังไม่มี = ซ่อนพนักงานรายวันและลาออก ไม่ให้บันทึกแล้วพังหรืออนุมัติแล้วไม่มีผล
  const wageReady = employees.some((e) => 'resign_date' in e)
  const payrollEmployees = useMemo(() => payrollCandidates(employees, payrollForm.payPeriodStart), [employees, payrollForm.payPeriodStart])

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

  const filteredLeaves = useMemo(() => {
    const q = leaveSearch.trim().toLowerCase()
    return leaves.filter((l) => {
      if (!matchesAccountingDateFilter(l.start_date, dateFilter)) return false
      if (leaveStatusFilter !== 'ALL' && leaveTab(l) !== leaveStatusFilter) return false
      if (leaveTypeFilter !== 'ALL' && l.leave_type !== leaveTypeFilter) return false
      if (!q) return true
      return [l.emp_name, l.reason, l.start_date].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))
    })
  }, [leaves, leaveSearch, leaveStatusFilter, leaveTypeFilter, dateFilter])

  const filteredPayrollHistory = useMemo(() => {
    const q = payrollSearch.trim().toLowerCase()
    return payrollHistory.filter((p) => {
      if (payrollTypeFilter !== 'ALL' && (p.pay_type || 'salary') !== payrollTypeFilter) return false
      if (!matchesAccountingDateFilter(p.pay_date, dateFilter)) return false
      if (!q) return true
      return [p.run_code, p.emp_name, p.pay_date, p.department].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))
    })
  }, [payrollHistory, payrollSearch, payrollTypeFilter, dateFilter])

  const lastRunSlips = useMemo(() => (lastRun ? runPayslips(payrollHistory, lastRun) : []), [payrollHistory, lastRun])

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
      const url = uploaded.r2Key
      if (url) setLeaveForm((f) => ({ ...f, attachment_url: url }))
    } catch (err) {
      toast(err.message, 'error')
    } finally {
      setUploadingLeavePhoto(false)
      e.target.value = ''
    }
  }

  const handlePrintEmployeeReport = () => {
    const withPhotos = Promise.all(filteredEmployees.map(async (e) => ({ ...e, photo: await getFileUrl(e.avatar_url).catch(() => null) })))
    printDoc(withPhotos.then((employees) => staffRosterHtml({ company, employees, showSalary: canEdit, today: localToday() })))
  }

  const addDaysIso = (iso, deltaDays) => {
    const base = new Date(`${iso || localToday()}T00:00:00`)
    if (Number.isNaN(base.getTime())) return iso
    base.setDate(base.getDate() + deltaDays)
    const y = base.getFullYear()
    const m = String(base.getMonth() + 1).padStart(2, '0')
    const d = String(base.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }

  const openLeaveModal = (defaultEmpId = '') => {
    const today = localToday()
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
      days: leaveDaysBetween(leaveForm.start_date, leaveForm.end_date),
      year,
    })
  }, [employees, leaves, leaveForm.emp_id, leaveForm.leave_type, leaveForm.start_date, leaveForm.end_date])

  const isResign = leaveForm.leave_type === 'resign'
  const existingResign = isResign ? findResignation({ empId: leaveForm.emp_id, date: leaveForm.start_date, leaves }) : null
  const resignTaken = existingResign && `ปี ${Number(existingResign.start_date.slice(0, 4)) + 543} มีคำขอลาออกแล้ว (${leaveSpan(existingResign, formatThaiDate)}) ลาออกได้ปีละ 1 ครั้ง`

  const leaveOverlapCheck = useMemo(() => {
    if (leaveForm.leave_type === 'resign') return { hasOverlap: false, message: '' }
    return findOverlappingLeave({
      empId: leaveForm.emp_id,
      startDate: leaveForm.start_date,
      endDate: leaveForm.end_date,
      leaves,
    })
  }, [leaveForm.emp_id, leaveForm.leave_type, leaveForm.start_date, leaveForm.end_date, leaves])

  // Leave submit, then one approval: HR's is final
  async function handleSubmitLeave(e) {
    e.preventDefault()
    if (!leaveForm.emp_id) return toast('กรุณาเลือกพนักงาน', 'error')
    if (!leaveForm.leave_type) return toast('กรุณาเลือกประเภทการลา', 'error')
    // วันลานับจากช่วงวันที่เสมอ (ช่องจำนวนวันเป็นแค่ทางลัดที่เลื่อนวันสิ้นสุด) กันโควตาถูกหักไม่ตรงกับวันที่ลาจริง
    const intDays = isResign ? 0 : leaveDaysBetween(leaveForm.start_date, leaveForm.end_date)
    if (isResign && !leaveForm.start_date) return toast('กรุณาระบุวันที่ลาออกมีผล', 'error')
    if (existingResign) return toast(resignTaken, 'error')
    if (!isResign && !intDays) return toast('ช่วงวันที่ลาไม่ถูกต้อง (วันสิ้นสุดต้องไม่ก่อนวันเริ่ม)', 'error')
    if (!leaveQuotaCheck.valid) return toast(leaveQuotaCheck.message, 'error')
    if (leaveOverlapCheck.hasOverlap) return toast(leaveOverlapCheck.message, 'error')
    setLeaveSaving(true)
    try {
      const emp = employees.find((x) => x.id === leaveForm.emp_id)
      const baseRow = {
        emp_id: leaveForm.emp_id,
        emp_name: emp?.full_name || '',
        leave_type: leaveForm.leave_type,
        start_date: leaveForm.start_date,
        end_date: isResign ? leaveForm.start_date : leaveForm.end_date,
        days: intDays,
        reason: leaveForm.reason.trim() || '-',
        status: 'pending',
      }
      const row = leaveForm.attachment_url
        ? { ...baseRow, attachment_url: leaveForm.attachment_url }
        : baseRow

      const res = await supabase.from('leave_requests').insert(row)
      if (res.error) throw res.error
      setShowLeaveModal(false)
      setLeaveForm((f) => ({ ...f, emp_id: '', leave_type: '', reason: '', attachment_url: '' }))
      await loadAll()
      window.dispatchEvent(new Event('hr-leaves-updated'))
    } catch (err) {
      toast(err?.message || 'ส่งคำขอลาไม่สำเร็จ', 'error')
    } finally {
      setLeaveSaving(false)
    }
  }

  async function handleLeaveAction(leave, nextStatus, reasonText = '') {
    if (leave.leave_type === 'resign' && nextStatus === 'approved') {
      const ok = await confirmDanger(`อนุมัติให้ ${leave.emp_name} ลาออก มีผลวันที่ ${formatThaiDate(leave.start_date)}? ตั้งแต่วันนั้นสถานะจะเป็น "พ้นสภาพ"`, {
        title: 'อนุมัติลาออก', confirmLabel: 'อนุมัติลาออก', cancelLabel: 'ปิด',
      })
      if (!ok) return
    }
    const actor = profile?.full_name || 'HR Admin'
    const baseUpd = { status: nextStatus, approver: actor }
    const extUpd =
      nextStatus === 'approved'
        ? { ...baseUpd, approved_by: actor, approved_at: new Date().toISOString() }
        : nextStatus === 'rejected'
          ? { ...baseUpd, reject_reason: reasonText.trim() || null }
          : baseUpd

    // only a request still waiting can be decided: a stale tab must not overwrite someone else's approve/reject (H9)
    const pendingOnly = (q) => q.eq('id', leave.id).in('status', ['pending', 'manager_approved']).select('id')
    const res = await pendingOnly(supabase.from('leave_requests').update(extUpd))
    if (res.error) toast(errorMessage(res.error), 'error')
    else if (!res.data?.length) {
      toast('คำขอลานี้ถูกดำเนินการไปแล้ว รีเฟรชรายการแล้ว', 'error')
      await loadAll()
    } else {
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

    // only OT still 'pending' can be decided (H9)
    const pendingOnly = (q) => q.eq('id', att.id).eq('ot_status', 'pending').select('id')
    const res = await pendingOnly(supabase.from('attendance_records').update(extUpd))
    if (res.error) toast(errorMessage(res.error), 'error')
    else {
      if (!res.data?.length) toast('OT รายการนี้ถูกดำเนินการไปแล้ว รีเฟรชรายการแล้ว', 'error')
      await loadAll()
    }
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
      const blocked = await payrollDeleteBlock(targetId)
      if (blocked) throw new Error(blocked)
      // the foreign keys unlink older payroll (087) and reports (084), only if the delete goes through
      const { error: delErr } = await supabase.from('employees').delete().eq('id', targetId)
      if (delErr) throw delErr

      if (editingEmp?.id === targetId) setEditingEmp(null)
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
    () => payrollEmployees.filter((e) => payrollForm.selectedEmpIds.includes(e.id)),
    [payrollEmployees, payrollForm.selectedEmpIds]
  )

  const payrollPreviewRows = useMemo(() => {
    return selectedEmployees.map((e) => {
      // only approved OT is paid (audit H1); unapproved hours are shown, not paid
      const { approvedHours: otHours, unapprovedHours: otUnapprovedHours } = sumPayrollOtHours({
        empId: e.id,
        attendance,
        payPeriodStart: payrollForm.payPeriodStart,
        payPeriodEnd: payrollForm.payPeriodEnd,
      })

      // salaryManual: HR พิมพ์เงินเดือนเองแทนฐานเงินเดือนในทะเบียน
      const x = empExtras[e.id] || {}
      const typed = (v) => v !== undefined && v !== ''
      const daily = isDailyWage(e)
      const wageRate = Number(e.salary || 0)
      // รายวัน: วันทำงานนับจากการลงเวลา HR พิมพ์ทับได้
      const autoWorkDays = daily ? countWorkDays({ empId: e.id, attendance, payPeriodStart: payrollForm.payPeriodStart, payPeriodEnd: payrollForm.payPeriodEnd }) : null
      const workDays = daily && typed(x.workDays) ? Math.max(0, Number(x.workDays) || 0) : autoWorkDays
      const salary = daily
        ? round2(workDays * wageRate)
        : x.salaryManual ? Math.max(0, round2(Number(x.salary || 0))) : wageRate
      const absentInfo = computeAbsentDeduction({
        employee: e,
        attendance,
        leaves,
        payPeriodStart: payrollForm.payPeriodStart,
        payPeriodEnd: payrollForm.payPeriodEnd,
        deductAbsent: payrollForm.deductAbsent,
      })
      // เงินเดือนที่พิมพ์เองอาจน้อยกว่ายอดหัก
      const absentDeduction = Math.min(salary, absentInfo.absentAmount)
      const sickDeduction = Math.min(round2(salary - absentDeduction), absentInfo.sickAmount)
      const effectiveBaseSalary = round2(salary - absentDeduction - sickDeduction)
      // ประเภทที่จ่ายรอบนี้: ส่วนที่ไม่จ่ายเป็น 0 ในยอดพรีวิว
      const paySalary = payrollForm.payMode !== 'ot'
      const payOt = payrollForm.payMode !== 'salary'
      const otHoursPaid = typed(x.otHours) ? Math.max(0, Number(x.otHours) || 0) : otHours
      const otRate = typed(x.otRate) ? Math.max(0, round2(Number(x.otRate) || 0)) : otHourlyRate(daily ? wageRate : salary, e.employment_type)
      const otAmount = payOt ? round2(otHoursPaid * otRate) : 0
      const diligenceBonus = paySalary ? round2(Number(x.diligenceBonus || 0)) : 0
      const commission = paySalary ? round2(Number(x.commission || 0)) : 0
      const salaryPaid = paySalary ? effectiveBaseSalary : 0
      // อัตรา % แก้รายคนได้เฉพาะรอบนี้ ว่าง = ค่าเริ่มต้น
      const pct = (v, rate) => (typed(v) ? Math.min(100, Math.max(0, Number(v) || 0)) : Number((rate * 100).toFixed(4)))
      const ssfPct = pct(x.ssfPct, SSO_RATE)
      const deptReportPct = pct(x.deptReportPct, DEPT_REPORT_RATE)
      // รายวันอาจจ่ายหลายงวดในเดือนเดียว จึงคิดประกันสังคมและภาษีสะสมทั้งเดือน
      const autoSsf = !paySalary ? 0 : daily
        ? monthlyTopUpSso({ empId: e.id, wage: effectiveBaseSalary, payDate: payrollForm.payDate, payrollHistory, rate: ssfPct / 100 })
        : ssoContribution({ wage: effectiveBaseSalary, rate: ssfPct / 100 })
      const ssfEmp = paySalary && typed(x.ssfEmployee) ? Math.max(0, round2(Number(x.ssfEmployee) || 0)) : autoSsf
      const ssfEmpr = autoSsf
      const autoDeptReport = paySalary ? deptReportDeduction(effectiveBaseSalary, deptReportPct / 100) : 0
      const deptReport = paySalary && typed(x.deptReport) ? Math.max(0, round2(Number(x.deptReport) || 0)) : autoDeptReport
      // หักจากยอดโอนเท่านั้น ฐานประกันสังคมและภาษีไม่เปลี่ยน
      const salaryDeduction = paySalary ? Math.max(0, round2(Number(x.salaryDeduction) || 0)) : 0
      const grossBeforeTax = round2(salaryPaid + otAmount + diligenceBonus + commission)
      // ภ.ง.ด.1 อัตราก้าวหน้า (ประมาณทั้งปี) แก้รายคนได้ในตาราง
      // แยกจ่ายคนละวัน: คิดภาษีจากรายได้ทั้งเดือน ลบภาษีที่หักไปแล้ว (รอบเงินเดือนนับเฉพาะ OT ที่จ่ายไปก่อน)
      const autoWht = monthlyTopUpWithholding({
        empId: e.id,
        income: grossBeforeTax,
        sso: ssfEmp,
        payDate: payrollForm.payDate,
        payrollHistory,
        payTypes: paySalary && !daily ? ['ot'] : ['salary', 'ot'],
      })
      const whtAmount = capWht(typed(x.whtAmount) ? x.whtAmount : autoWht, grossBeforeTax)
      const { grossPay, netPay } = computePayrollTotals({
        baseSalary: salaryPaid,
        otAmount,
        diligenceBonus,
        commission,
        ssfEmployee: ssfEmp,
        whtAmount,
        deptReport,
        salaryDeduction,
      })

      return {
        emp: e,
        salary,
        absentDays: absentInfo.absentDays,
        absentDeduction,
        sickDays: absentInfo.sickDays,
        sickDeduction,
        daily,
        workDays,
        wageRate,
        effectiveBaseSalary,
        otHours: otHoursPaid,
        otUnapprovedHours,
        otRate,
        otAmount,
        diligenceBonus,
        commission,
        ssfEmp,
        ssfEmpr,
        ssfPct,
        deptReport,
        deptReportPct,
        salaryDeduction,
        grossPay,
        whtAmount,
        autoWht,
        netPay,
      }
    })
  }, [selectedEmployees, attendance, leaves, payrollForm, empExtras, payrollHistory])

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

  // คลิกชื่อ = เลือกเข้ารอบ (ถ้ายังไม่เลือก) แล้วเปิดช่องกรอกยอดทันที
  function editEmpPay(id) {
    if (!payrollForm.selectedEmpIds.includes(id)) toggleEmp(id)
    setPayEditId(id)
  }

  function selectAllEmps() {
    setPayrollForm((f) => ({
      ...f,
      selectedEmpIds: selectedEmployees.length === payrollEmployees.length ? [] : payrollEmployees.map((e) => e.id),
    }))
  }

  async function handleSaveDepartment(e) {
    e.preventDefault()
    const code = deptForm.dept_code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
    const name = deptForm.dept_name.trim()
    if (!code || !name) return toast('กรุณากรอกรหัสแผนก (ภาษาอังกฤษ) และชื่อแผนก', 'error')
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
      toast(err?.message || 'บันทึกแผนกไม่สำเร็จ', 'error')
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
      payTypes: payrollForm.payMode === 'salary_ot' ? ['salary', 'ot'] : [payrollForm.payMode],
    })
  }, [selectedEmployees, payrollHistory, payrollForm.payPeriodStart, payrollForm.payPeriodEnd, payrollForm.payMode])

  async function handleCancelPayrollRun(p) {
    const count = payrollHistory.filter((x) => x.run_code === p.run_code && x.pay_date === p.pay_date && (x.pay_type || 'salary') === (p.pay_type || 'salary') && x.status !== 'cancelled').length
    const typeLabel = PAY_TYPE_LABEL[p.pay_type] || PAY_TYPE_LABEL.salary
    const reason = await promptDialog(`ยกเลิกการจ่าย ${typeLabel} รอบ ${p.run_code} จ่ายวันที่ ${formatThaiDate(p.pay_date)} ทั้งรอบ ${count} คน?`, {
      title: `ยกเลิกการจ่าย ${typeLabel}`, confirmLabel: 'ยกเลิกรอบนี้', cancelLabel: 'ปิด', danger: true, placeholder: 'เหตุผลที่ยกเลิก',
    })
    if (reason === null) return
    try {
      const done = await cancelPayrollRun({ runCode: p.run_code, payDate: p.pay_date, reason, payType: p.pay_type || 'salary' })
      toast(`ยกเลิกการจ่าย ${typeLabel} รอบ ${p.run_code} แล้ว ${done} รายการ`)
      await loadPayrollHistory()
    } catch (err) {
      toast(`ยกเลิกไม่สำเร็จ: ${errorMessage(err)}`, 'error')
    }
  }


  async function handlePostPayroll(e) {
    e.preventDefault()
    setPayrollError('')
    setPayrollSuccess('')
    setLastRun(null)
    if (!requireWrite(profile?.role, 'hr')) return
    // the duplicate-pay check reads the history: an unloaded history would let a period be paid twice
    if (!payrollHistoryReady) return setPayrollError('ยังตรวจการจ่ายซ้ำไม่ได้ เพราะประวัติเงินเดือนยังโหลดไม่สำเร็จ กด "ลองใหม่" ที่แถบด้านบนก่อน')
    // absence deductions, OT and salaries come from this load
    if (loading || loadError) return setPayrollError('ยังคำนวณเงินเดือนไม่ได้ เพราะข้อมูลพนักงานและเวลาทำงานยังโหลดไม่สำเร็จ กด "ลองใหม่" ที่แถบด้านบนก่อน')
    if (payrollPreviewRows.length === 0) return setPayrollError('กรุณาเลือกพนักงานอย่างน้อย 1 คน')
    if (!payrollForm.payPeriodStart || !payrollForm.payPeriodEnd || !payrollForm.payDate) {
      return setPayrollError('กรุณาระบุงวดและวันที่จ่ายเงินเดือนให้ครบ')
    }
    if (payrollForm.payPeriodEnd < payrollForm.payPeriodStart) return setPayrollError('งวดไม่ถูกต้อง: "ถึงวันที่" อยู่ก่อน "ตั้งแต่วันที่"')
    if (payrollDuplicateCheck.hasDuplicates) {
      return setPayrollError(payrollDuplicateCheck.message)
    }
    const noDays = payrollForm.payMode === 'ot' ? [] : payrollPreviewRows.filter((r) => r.daily && !(r.workDays > 0))
    if (noDays.length > 0) {
      return setPayrollError(`พนักงานรายวันยังไม่มีวันทำงานในงวดนี้: ${noDays.map((r) => r.emp.full_name).join(', ')} กด "แก้ยอด" เพื่อใส่จำนวนวัน หรือเอาออกจากรอบ`)
    }
    // OT บันทึกเป็นอีกรายการ ยอดหักจึงต้องไม่เกินยอดของรายการเงินเดือน
    const overDeducted = payrollPreviewRows.filter((r) => r.salaryDeduction > 0 && round2(r.netPay - r.otAmount) < 0)
    if (overDeducted.length > 0) {
      return setPayrollError(`หักเงินเดือนเกินยอดที่จะได้รับ (ไม่รวม OT): ${overDeducted.map((r) => r.emp.full_name).join(', ')} กด "แก้ยอด" เพื่อลดยอดหัก`)
    }
    const runCode = payrollForm.runCode.trim() || `PAY-${payrollForm.payPeriodEnd.slice(0, 7).replace('-', '')}`

    setPayrollSaving(true)
    try {
      const mode = payrollForm.payMode
      const entries = payrollPreviewRows.flatMap((row) => splitPayrollEntry({
          runCode,
          payPeriodStart: payrollForm.payPeriodStart,
          payPeriodEnd: payrollForm.payPeriodEnd,
          payDate: payrollForm.payDate,
          empId: row.emp.id,
          empName: row.emp.full_name,
          department: row.emp.department,
          projectId: payrollForm.projectId || null,
          baseSalary: row.effectiveBaseSalary,
          workDays: row.daily ? row.workDays : undefined,
          otHours: row.otHours,
          otRate: row.otRate,
          diligenceBonus: row.diligenceBonus,
          commission: row.commission,
          ssfEmployee: row.ssfEmp,
          ssfEmployer: row.ssfEmpr,
          deptReport: row.deptReport,
          salaryDeduction: row.salaryDeduction,
          // ภาษีทั้งก้อนอยู่กับรายการเงินเดือน ยกเว้นจ่าย OT อย่างเดียว
          whtAmount: mode === 'ot' ? 0 : row.whtAmount,
          otWhtAmount: mode === 'ot' ? row.whtAmount : 0,
          otNotes: payrollForm.notes,
          notes: [
            payrollForm.notes,
            row.daily && `รายวัน ${row.workDays} วัน วันละ ${baht(row.wageRate)} บ.`,
            row.absentDeduction > 0 && `หักขาดงาน ${row.absentDays} วัน (${baht(row.absentDeduction)} บ.)`,
            row.sickDeduction > 0 && `หักลาป่วยเกินสิทธิ์ ${row.sickDays} วัน (${baht(row.sickDeduction)} บ.)`,
          ].filter(Boolean).join(' · '),
        }, mode))
      if (entries.length === 0) return setPayrollError('ไม่มียอดที่จะจ่าย (OT ของพนักงานที่เลือกเป็น 0)')
      await savePayrollRun(entries)
      setPayrollSuccess(`บันทึกรอบจ่าย ${runCode} จำนวน ${payrollPreviewRows.length} คน (${entries.length} รายการ) สำเร็จ`)
      setLastRun({ runCode, payDate: payrollForm.payDate, empIds: payrollPreviewRows.map((row) => row.emp.id) })
      setPayrollForm((f) => ({ ...f, selectedEmpIds: [], runCode: '', notes: '' }))
      setEmpExtras({})
      await loadPayrollHistory()
    } catch (err) {
      setPayrollError(errorMessage(err) || 'เกิดข้อผิดพลาดในการบันทึกเงินเดือน')
    } finally {
      setPayrollSaving(false)
    }
  }

  const handleExportBankFile = () => {
    const rows = buildPayrollBankCsvRows(filteredPayrollHistory, employees) // only what the table is filtered to
    exportToCSV(`Payroll_Bank_Transfer_${localToday()}`, rows)
  }

  const canManageBonus = ['management', 'admin'].includes(profile?.role)
  const visibleTabs = [
    { key: 'employees', Icon: Users, subtitle: 'ทะเบียนพนักงาน เอกสาร และเงินเดือน' },
    { key: 'attendance', Icon: Clock, subtitle: 'เวลาเข้า-ออก พิกัด รูปยืนยัน และชั่วโมง OT' },
    { key: 'leaves', Icon: FileText, badge: pendingLeaveItems.length, subtitle: 'พนักงานยื่น → HR อนุมัติ' },
    { key: 'approvals', Icon: ShieldCheck, badge: totalPendingApprovals, subtitle: 'คำขอลาและ OT ที่รออนุมัติ' },
    { key: 'payroll', Icon: DollarSign, subtitle: 'ทำรอบจ่าย ประวัติจ่าย และสลิป PDF' },
    ...(canManageBonus ? [{ key: 'bonus', Icon: Gift, subtitle: 'ผู้จัดการจ่ายและยกเลิกโบนัส' }] : []),
    { key: 'assets', Icon: Briefcase, subtitle: 'ทรัพย์สินและอุปกรณ์ที่พนักงานถือครอง' },
    { key: 'accounts', Icon: KeyRound, subtitle: 'บัญชีเข้าระบบและสิทธิ์ตามฝ่าย' },
  ].map((t) => ({ ...t, label: HR_PAGES.find((p) => p.path === `/hr?tab=${t.key}`).label }))
  const currentTab = visibleTabs.find((t) => t.key === activeTab) || visibleTabs[0]
  // ?tab=bonus by a user without the right (or before the profile loads): fall back to a visible tab
  useEffect(() => {
    if (profile && !visibleTabs.some((t) => t.key === activeTab)) selectHrTab(visibleTabs[0].key)
  }, [profile, activeTab, visibleTabs, selectHrTab])

  // ใช้ในแท็บพนักงานและทรัพย์สิน
  const heldAssetAlert = inactiveAssetAlerts.length > 0 && (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-amber-900">
      <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
      <span className="min-w-0 flex-1">
        พบพนักงานพ้นสภาพที่ยังมีทรัพย์สินบริษัทค้างส่งคืน:{' '}
        <strong>
          {inactiveAssetAlerts
            .map((item) => `${item.employee.full_name} (${item.heldAssets.length} รายการ)`)
            .join(', ')}
        </strong>
      </span>
      {activeTab !== 'assets' && (
        <button type="button" onClick={() => selectHrTab('assets')} className="text-xs font-semibold text-amber-800 hover:underline cursor-pointer">
          ตรวจสอบทรัพย์สิน →
        </button>
      )}
    </div>
  )

  if (!canEdit) return null

  return (
    <div className="space-y-3 pb-12 text-slate-900 dark:text-slate-100">
      <ModuleTabsBar
        attached
        activeKey={activeTab}
        onSelect={selectHrTab}
        items={visibleTabs.map(({ key, label, Icon, badge }) => ({
          key,
          label,
          icon: Icon,
          badge,
          badgeHighlight: key === 'approvals',
        }))}
      />

      <PageHeader
        icon={currentTab.Icon}
        title={currentTab.label}
        subtitle={currentTab.subtitle}
        actions={
          <>
            {activeTab === 'employees' && (
              <>
                <Button size="sm" variant="secondary" icon={<Printer className="h-3.5 w-3.5" />} tooltip="พิมพ์รายงานพนักงาน (มีรูป)" onClick={handlePrintEmployeeReport}>
                  พิมพ์รายงาน
                </Button>
                <Button size="sm" variant="secondary" icon={<Building2 className="h-3.5 w-3.5" />} onClick={() => setShowDeptModal(true)}>
                  จัดการแผนก ({departmentsList.length})
                </Button>
              </>
            )}
            {activeTab === 'payroll' && (
              <Button size="sm" variant="secondary" icon={<Printer className="h-3.5 w-3.5" />} tooltip="เลือกช่วงเวลา ดูรายการจ่ายทั้งหมด และพิมพ์ A4" onClick={() => setShowPayrollReport(true)}>
                รายงานจ่ายเงินเดือน
              </Button>
            )}
            {activeTab === 'payroll' && (
              <Button as={Link} to="/accounting/daily-labor" size="sm" variant="secondary" icon={<ExternalLink className="h-3.5 w-3.5" />}>
                จ่ายค่าแรงรายวัน / รายชั่วโมง
              </Button>
            )}
            {activeTab === 'payroll' && payrollSubTab === 'history' && (
              <Button size="sm" variant="secondary" icon={<Download className="h-3.5 w-3.5" />} tooltip="ส่งออกเฉพาะรายการที่กรองอยู่ในตาราง" onClick={handleExportBankFile}>
                ส่งออกไฟล์โอนธนาคาร (CSV)
              </Button>
            )}
            {activeTab === 'assets' && (
              <Button as={Link} to="/expenses/assets" size="sm" variant="secondary" icon={<ExternalLink className="h-3.5 w-3.5" />}>
                จัดการค่าเสื่อมราคา
              </Button>
            )}
            <Button size="sm" variant={activeTab === 'attendance' ? 'primary' : 'secondary'} icon={<MapPin className="h-3.5 w-3.5" />} tooltip="Check-in / Check-out" onClick={() => setShowCheckInModal(true)}>
              ลงเวลา GPS
            </Button>
            {activeTab === 'employees' && (
              <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setEditingEmp({})}>เพิ่มพนักงาน</Button>
            )}
            {activeTab === 'leaves' && (
              <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => openLeaveModal('')}>ยื่นใบลา</Button>
            )}
            {activeTab === 'assets' && (
              <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setEditingAsset({})}>เพิ่มทรัพย์สิน</Button>
            )}
            <Button
              size="sm"
              variant="icon"
              tooltip="รีเฟรช"
              aria-label="รีเฟรช"
              icon={<RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />}
              onClick={() => {
                loadAll()
                loadPayrollHistory()
              }}
            />
          </>
        }
      />

      <StatCards
        className="grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
        items={[
          {
            key: 'employees', label: 'พนักงาน', value: kpis.totalEmployees, unit: 'คน', icon: Users, tone: 'sky',
            hint: `ณ ${kpiDateLabel}`,
            active: activeTab === 'employees', onClick: () => selectHrTab('employees'),
          },
          {
            key: 'payroll', label: `เงินเดือน ${kpiMonthLabel}`, icon: DollarSign, tone: 'emerald',
            value: baht(kpis.paidThisMonth > 0 ? kpis.paidThisMonth : kpis.monthlySalaryExpense),
            hint: `${kpis.paidThisMonth > 0 ? '' : 'ยังไม่จ่าย · '}ปีนี้ ${baht(kpis.paidThisYear)}`,
            active: activeTab === 'payroll', onClick: () => selectHrTab('payroll'),
          },
          {
            key: 'leaves', label: 'ลาวันนี้', value: kpis.onLeaveToday, unit: 'คน', icon: Calendar, tone: 'purple',
            hint: kpis.onLeaveTodayNames.join(', ') || kpiDateLabel,
            active: activeTab === 'leaves', onClick: () => selectHrTab('leaves'),
          },
          {
            key: 'late', label: 'มาสายวันนี้', value: kpis.lateToday, unit: 'คน', icon: AlertCircle, tone: 'rose',
            hint: `เดือนนี้ ${kpis.lateMonth} ครั้ง`,
            active: activeTab === 'attendance' && attFilter === 'late',
            onClick: () => { selectHrTab('attendance'); setAttFilter('late'); setPage('attendance', 1) },
          },
          {
            key: 'ot', label: `OT ${kpiMonthLabel}`, value: kpis.otHoursMonth, unit: 'ชม.', icon: Clock, tone: 'amber',
            hint: `ปี ${kpiYearBe}: ${kpis.otHoursYear} ชม.`,
            active: activeTab === 'attendance' && attFilter === 'ot',
            onClick: () => { selectHrTab('attendance'); setAttFilter('ot'); setPage('attendance', 1) },
          },
        ]}
      />

      {activeTab !== 'leaves' && <LoadError error={loadError || payrollLoadError} onRetry={() => { loadAll(); loadPayrollHistory() }} loading={loading} />}

      {/* แจ้งเตือนใบลารออนุมัติ (ในศูนย์อนุมัติเห็นรายการอยู่แล้ว) */}
      {activeTab !== 'approvals' && pendingLeaveItems.length > 0 && (
        <AlertBanner
          title={`ใบลารออนุมัติ ${pendingLeaveItems.length} รายการ`}
          actionLabel="ไปอนุมัติ"
          onClick={() => selectHrTab('approvals')}
        />
      )}

      {(activeTab === 'employees' || activeTab === 'assets') && heldAssetAlert}

      {/* TAB 1: Employee Management */}
      {activeTab === 'employees' && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-visible">
          <div className="p-2 border-b border-slate-200 flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-80">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={empSearch}
                  onChange={(e) => { setEmpSearch(e.target.value); setPage('employees', 1) }}
                  placeholder="ค้นหารหัส, ชื่อ, ตำแหน่ง, แผนก..."
                  className={SEARCH_INPUT}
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
              <span className="ml-auto text-sm text-slate-500 dark:text-slate-400">พบ {filteredEmployees.length} คน</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full table-auto text-left text-sm text-slate-600">
              <thead className="erp-thead whitespace-nowrap">
                <tr>
                  <th className="px-3 py-2 text-center w-14">รูป</th>
                  <th className="px-3 py-2">รหัส</th>
                  <th className="px-3 py-2">ชื่อ - นามสกุล</th>
                  <th className="px-3 py-2">แผนก / ตำแหน่ง</th>
                  <th className="px-3 py-2">วันเริ่มงาน</th>
                  <th className="px-3 py-2">เบอร์ติดต่อ</th>
                  <th className="px-3 py-2 text-right">ค่าจ้าง</th>
                  <th className="px-3 py-2 text-center">สถานะ</th>
                  <th className="px-3 py-2 text-center">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEmployees.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-3 py-3 text-center text-slate-400 space-y-2">
                      <div>ไม่พบข้อมูลพนักงานตามเงื่อนไขที่เลือก</div>
                      {(empSearch || empDept !== 'ALL') && (
                        <button
                          type="button"
                          onClick={() => {
                            setEmpSearch('')
                            setEmpDept('ALL')
                            setPage('employees', 1)
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-sm font-semibold text-sky-700 cursor-pointer"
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
                    {...rowClick(() => { setEmpModalTab('info'); setEditingEmp(emp) })}
                    className={`hover:bg-slate-50 cursor-pointer transition ${emp.status === 'inactive' ? 'opacity-60 bg-slate-50/50' : ''}`}
                    title="คลิกเพื่อดูข้อมูลพนักงานและเอกสาร"
                  >
                    <td className="px-3 py-1.5 text-center">
                      {emp.avatar_url ? (
                        <R2Image fileKey={emp.avatar_url} alt={emp.full_name} className="h-8 w-8 rounded-lg object-cover border border-slate-200 mx-auto" />
                      ) : (
                        <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-400 mx-auto">
                          <User className="h-4 w-4" />
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-1.5 font-mono font-bold text-sky-700 whitespace-nowrap">{emp.emp_code}</td>
                    <td className="px-3 py-1.5 font-semibold text-slate-900">{emp.full_name}</td>
                    <td className="px-3 py-1.5">
                      <span className="font-semibold text-slate-700">{emp.department}</span>
                      <span className="text-slate-400"> · {emp.position}</span>
                    </td>
                    <td className="px-3 py-1.5 whitespace-nowrap">{formatThaiDate(emp.start_date)}</td>
                    <td className="px-3 py-1.5 whitespace-nowrap">{emp.phone || '-'}</td>
                    <td className="px-3 py-1.5 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {canEdit ? <>{baht(emp.salary)} <span className="text-xs font-normal text-slate-500">{wageUnit(emp)}</span></> : '***'}
                    </td>
                    <td className="px-3 py-1.5 text-center whitespace-nowrap">
                      <div className="inline-flex flex-col items-center gap-1">
                        <StatusBadge group={emp.status === 'inactive' ? 'danger' : 'success'} label={emp.status === 'inactive' ? 'พ้นสภาพ' : 'ปฏิบัติงาน'} />
                        {emp.resign_date && <span className="text-xs text-slate-500">ลาออกมีผล {formatThaiDate(emp.resign_date)}</span>}
                        {emp.status === 'inactive' && inactiveHeldAssetMap.get(emp.id) > 0 && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800">
                            ค้างคืนทรัพย์สิน {inactiveHeldAssetMap.get(emp.id)} ชิ้น
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-center whitespace-nowrap">
                      <div className="inline-flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setEmpModalTab('salary')
                            setEditingEmp(emp)
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 hover:border-sky-600 px-2.5 py-1 font-semibold text-sky-700 cursor-pointer"
                        >
                          <Receipt className="h-3.5 w-3.5" />
                          <span>ประวัติการจ่าย</span>
                        </button>
                        {canEdit && (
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
            className="px-3"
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
            <div className="rounded-xl border border-sky-200 bg-sky-50/80 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-sm text-sky-900">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-sky-700 shrink-0" />
                <span>
                  มีรายการลงเวลาเข้างานที่ยังไม่ได้ Check-out จำนวน <strong>{pendingCheckouts.length}</strong> รายการ
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowCheckInModal(true)}
                className="rounded-lg border border-sky-300 bg-white hover:bg-sky-100 px-3 py-1 text-xs font-semibold text-sky-700 cursor-pointer"
              >
                ลงเวลา Check-out
              </button>
            </div>
          )}
          <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <StatusTabs
                value={attFilter}
                onChange={(key) => { setAttFilter(key); setPage('attendance', 1) }}
                items={[
                  { key: 'all', label: 'ทั้งหมด', count: attendance.length },
                  { key: 'late', label: 'มาสายเดือนนี้', count: kpis.lateMonth, tone: 'danger' },
                  { key: 'absent', label: 'ขาดงานเดือนนี้', count: kpis.absentMonth, tone: 'danger' },
                  { key: 'ot', label: 'OT เดือนนี้ (ชม.)', count: kpis.otHoursMonth, tone: 'warning' },
                ]}
              />
              <div className="relative w-full sm:w-72 sm:ml-auto">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={attSearch}
                  onChange={(e) => { setAttSearch(e.target.value); setPage('attendance', 1) }}
                  placeholder="ค้นหาชื่อพนักงาน, พิกัด, วันที่..."
                  className={SEARCH_INPUT}
                />
              </div>
            </div>
            <AccountingDateFilter
              value={dateFilter}
              onChange={(f) => { setDateFilter(f); setPage('attendance', 1) }}
              dateLabel="ช่วงเวลาลงเวลา"
            />
          </div>

          <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full table-auto text-left text-sm text-slate-600">
                <thead className="erp-thead whitespace-nowrap">
                  <tr>
                    <th className="px-3 py-2">วันที่</th>
                    <th className="px-3 py-2">พนักงาน</th>
                    <th className="px-3 py-2">เข้า / ออกงาน</th>
                    <th className="px-3 py-2">พิกัด GPS</th>
                    <th className="px-3 py-2 text-center">รูปยืนยัน</th>
                    <th className="px-3 py-2 text-right">OT (ชม.)</th>
                    <th className="px-3 py-2 text-center">สถานะ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAttendance.length === 0 && <tr><td colSpan={7} className="erp-empty">ไม่พบรายการลงเวลาตามเงื่อนไขที่เลือก</td></tr>}
                  {paginate(filteredAttendance, 'attendance').map((a) => (
                    <tr
                      key={a.id}
                      {...rowClick(() => setSelectedAttendance(a))}
                      className="hover:bg-slate-50 cursor-pointer transition"
                      title="คลิกเพื่อดูรายละเอียดการลงเวลาและประวัติ"
                    >
                      <td className="px-3 py-1.5 whitespace-nowrap">{formatThaiDate(a.work_date)}</td>
                      <td className="px-3 py-1.5 font-semibold text-slate-900">{a.emp_name}</td>
                      <td className="px-3 py-1.5 font-mono whitespace-nowrap">
                        {a.check_in_at ? new Date(a.check_in_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '-'}
                        {' / '}
                        {a.check_out_at ? new Date(a.check_out_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '-'}
                      </td>
                      <td className="px-3 py-1.5 text-slate-500">{a.gps_location || '-'}</td>
                      <td className="px-3 py-1.5 text-center">
                        {a.photo_url ? (
                          <FileLink fileKey={a.photo_url} onClick={(e) => e.stopPropagation()} className="inline-block">
                            <R2Image fileKey={a.photo_url} alt="Proof" className="h-7 w-7 rounded object-cover border border-slate-200 mx-auto" />
                          </FileLink>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono font-semibold text-amber-700 tabular-nums whitespace-nowrap">
                        {Number(a.ot_hours || 0) > 0 ? `${a.ot_hours} ชม.` : '-'}
                      </td>
                      <td className="px-3 py-1.5 text-center whitespace-nowrap">
                        <StatusBadge
                          group={a.status === 'late' ? 'danger' : a.status === 'absent' ? 'draft' : 'success'}
                          label={a.status === 'late' ? 'มาสาย' : a.status === 'absent' ? 'ขาดงาน' : 'ตรงเวลา'}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              className="px-3"
              currentPage={getPage('attendance')}
              totalItems={filteredAttendance.length}
              pageSize={pageSize}
              onPageChange={(p) => setPage('attendance', p)}
              onPageSizeChange={(sz) => { setPageSize(sz); setPage('attendance', 1) }}
            />
          </div>
        </div>
      )}

      {/* TAB 3: Leave Requests */}
      {activeTab === 'leaves' && (
        <section aria-labelledby="leave-rules-title" className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
          <h2 id="leave-rules-title" className="text-sm font-bold text-slate-900">สิทธิ์ลาต่อคนต่อปี</h2>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
            {LEAVE_TYPES.map((type) => <LeaveTypeCard key={type} type={type} />)}
          </div>
        </section>
      )}

      {activeTab === 'leaves' && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <FilterBar
            search={leaveSearch}
            onSearch={(v) => { setLeaveSearch(v); setPage('leaves', 1) }}
            placeholder="ค้นหาชื่อพนักงาน, เหตุผล, วันที่..."
            tabs={(
              <StatusTabs
                value={leaveStatusFilter}
                onChange={(key) => { setLeaveStatusFilter(key); setPage('leaves', 1) }}
                items={LEAVE_TABS.map((t) => ({ ...t, count: t.key === 'ALL' ? leaves.length : leaves.filter((l) => leaveTab(l) === t.key).length }))}
              />
            )}
            dateFilter={(
              <AccountingDateFilter
                value={dateFilter}
                onChange={(f) => { setDateFilter(f); setPage('leaves', 1) }}
                dateLabel="ช่วงวันที่ลา"
              />
            )}
          >
            <div className="w-48">
              <SearchableSelect
                size="sm"
                icon={Calendar}
                value={leaveTypeFilter}
                onChange={(v) => { setLeaveTypeFilter(v || 'ALL'); setPage('leaves', 1) }}
                options={[
                  { value: 'ALL', label: 'ทุกประเภทการลา', icon: FileText },
                  ...LEAVE_TYPE_OPTIONS,
                ]}
              />
            </div>
          </FilterBar>
          <div className="overflow-x-auto">
            <table className="w-full table-auto text-left text-sm text-slate-600">
              <thead className="erp-thead whitespace-nowrap">
                <tr>
                  <th className="px-3 py-2">พนักงาน</th>
                  <th className="px-3 py-2">ประเภท</th>
                  <th className="px-3 py-2">ช่วงวันที่ลา</th>
                  <th className="px-3 py-2 text-center">จำนวนวัน</th>
                  <th className="px-3 py-2">เหตุผลการลา</th>
                  <th className="px-3 py-2 text-center">สถานะ Workflow</th>
                  <th className="px-3 py-2 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <TableState cols={7} loading={loading} error={loadError} onRetry={loadAll} isEmpty={filteredLeaves.length === 0} emptyText="ไม่พบใบลาตามเงื่อนไขที่เลือก">
                {paginate(filteredLeaves, 'leaves').map((l) => {
                  const meta = LEAVE_STATUS_META[l.status] || { label: l.status, tone: 'slate' }
                  const type = leaveTypeMeta(l.leave_type)
                  return (
                    <tr
                      key={l.id}
                      {...rowClick(() => setSelectedLeave(l))}
                      className="hover:bg-slate-50 cursor-pointer transition"
                      title="คลิกเพื่อดูรายละเอียดเอกสารใบลาและประวัติการอนุมัติ"
                    >
                      <td className="px-3 py-1.5 font-semibold text-slate-900">{l.emp_name}</td>
                      <td className="px-3 py-1.5 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1 font-semibold ${type.tone}`}>
                          <type.icon className="h-3 w-3" />
                          <span>{type.label}</span>
                        </span>
                      </td>
                      <td className="px-3 py-1.5 font-mono whitespace-nowrap">{leaveSpan(l)}</td>
                      <td className="px-3 py-1.5 text-center font-bold whitespace-nowrap">{l.leave_type === 'resign' ? '' : `${l.days} วัน`}</td>
                      <td className="px-3 py-1.5 max-w-[260px]">
                        <div className="line-clamp-2" title={l.reason || ''}>{l.reason || '-'}</div>
                        {l.status === 'rejected' && l.reject_reason && (
                          <div className="truncate text-xs text-rose-600" title={l.reject_reason}>ไม่อนุมัติ: {l.reject_reason}</div>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-center whitespace-nowrap">
                        <StatusBadge group={{ emerald: 'success', sky: 'progress', rose: 'danger' }[meta.tone] || 'warning'} label={meta.label} />
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap space-x-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setSelectedLeave(l)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 hover:border-sky-600 px-2 py-1 align-middle text-xs font-semibold text-sky-700 cursor-pointer"
                          title="ดูรายละเอียดเหตุผลและรูปแนบ"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        {canEdit && (l.status === 'pending' || l.status === 'manager_approved') && (
                          <button
                            type="button"
                            onClick={() => handleLeaveAction(l, 'approved')}
                            className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-2.5 py-1 text-xs font-semibold text-white cursor-pointer"
                          >
                            อนุมัติ
                          </button>
                        )}
                        {canEdit && (l.status === 'pending' || l.status === 'manager_approved') && (
                          <button
                            type="button"
                            onClick={() => openRejectModal('leave', l)}
                            className="rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 px-2 py-1 text-xs font-semibold cursor-pointer"
                          >
                            ปฏิเสธ
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
                </TableState>
              </tbody>
            </table>
          </div>
          <Pagination
            className="px-3"
            currentPage={getPage('leaves')}
            totalItems={filteredLeaves.length}
            pageSize={pageSize}
            onPageChange={(p) => setPage('leaves', p)}
            onPageSizeChange={(sz) => { setPageSize(sz); setPage('leaves', 1) }}
          />
        </div>
      )}

      {/* TAB 4: Approval Center (Leave + OT) */}
      {activeTab === 'approvals' && canEdit && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {/* 1. Leave Approvals */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm p-3 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-purple-600" />
                <span>อนุมัติการลา ({pendingLeaveItems.length})</span>
              </h3>
            </div>
            {pendingLeaveItems.length === 0 ? (
              <div className="text-sm text-slate-400 py-3 text-center">ไม่มีคำขอลาค้างอนุมัติ</div>
            ) : (
              <div className="space-y-2 text-sm">
                {pendingLeaveItems.map((l) => (
                  <div key={l.id} className="rounded-xl border border-slate-200 p-2.5 space-y-1.5">
                    <div className="flex justify-between font-bold text-slate-800">
                      <span>{l.emp_name}</span>
                      <span className="text-purple-700">{leaveTypeMeta(l.leave_type).label}{l.leave_type !== 'resign' && ` (${l.days} วัน)`}</span>
                    </div>
                    <div className="text-xs text-slate-500">{leaveSpan(l)}</div>
                    {/* เหตุผลแยกบรรทัด อ่านได้ครบก่อนกดอนุมัติ; ฟอร์มยื่นลาบันทึก '-' เมื่อไม่กรอก */}
                    <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-sm leading-relaxed text-slate-700 whitespace-pre-line break-words">
                      <span className="text-xs font-semibold text-slate-500">เหตุผล: </span>
                      {l.reason && l.reason.trim() !== '-' ? l.reason : <span className="text-slate-400">ไม่ได้ระบุเหตุผล</span>}
                    </div>
                    {l.attachment_url && (
                      <FileLink fileKey={l.attachment_url} className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 hover:underline">
                        <ExternalLink className="h-3 w-3" />
                        <span>ดูรูปภาพหลักฐานแนบ</span>
                      </FileLink>
                    )}
                    <div className="flex gap-1.5">
                      {canEdit && (
                        <button type="button" onClick={() => handleLeaveAction(l, 'approved')} className="flex-1 rounded-lg bg-[var(--primary)] text-white py-1 font-semibold cursor-pointer">
                          อนุมัติ
                        </button>
                      )}
                      <button type="button" onClick={() => openRejectModal('leave', l)} className="rounded-lg border border-rose-200 text-rose-600 px-2.5 py-1 font-semibold cursor-pointer">
                        ปฏิเสธ
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedLeave(l)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                        title="ดูรายละเอียดใบลา รูปแนบ และประวัติการลา"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>รายละเอียด</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 2. OT Approvals */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm p-3 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Clock className="h-4 w-4 text-amber-600" />
                <span>อนุมัติ OT ({pendingOtRecords.length})</span>
              </h3>
            </div>
            {pendingOtRecords.length === 0 ? (
              <div className="text-sm text-slate-400 py-3 text-center">ไม่มีรายการ OT รออนุมัติ</div>
            ) : (
              <div className="space-y-2 text-sm">
                {pendingOtRecords.map((a) => (
                  <div key={a.id} className="rounded-xl border border-slate-200 p-2.5 space-y-1.5">
                    <div className="flex justify-between font-bold text-slate-800">
                      <span>{a.emp_name}</span>
                      <span className="text-amber-700 font-mono">{a.ot_hours} ชม.</span>
                    </div>
                    <div className="text-xs text-slate-500">วันที่ {formatThaiDate(a.work_date)} · {a.gps_location || '-'}</div>
                    <div className="flex gap-1.5">
                      <button type="button" onClick={() => handleOtApproval(a, 'approved')} className="flex-1 rounded-lg bg-[var(--primary)] text-white py-1 font-semibold cursor-pointer">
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

      {activeTab === 'bonus' && canManageBonus && (
        <BonusPanel employees={employees} payrollHistory={payrollHistory} historyReady={payrollHistoryReady} onSaved={loadPayrollHistory} />
      )}

      {/* TAB 5: Payroll (Simplified 2-SubTab Layout) */}
      {activeTab === 'payroll' && (
        <div className="space-y-3">
          <StatusTabs
            value={payrollSubTab}
            onChange={setPayrollSubTab}
            items={[
              { key: 'run', label: 'ทำรอบจ่ายใหม่' },
              { key: 'history', label: 'ประวัติจ่าย & สลิป PDF', count: payrollHistory.length },
            ]}
          />

          {payrollSubTab === 'run' ? (
            <form onSubmit={handlePostPayroll} className="space-y-3 text-sm">
              {payrollError && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-rose-700 font-semibold">{payrollError}</div>}
              {payrollSuccess && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-emerald-700 font-semibold">{payrollSuccess}</div>}
              {lastRun && lastRunSlips.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="font-bold text-slate-900 dark:text-slate-100">พิมพ์สลิปรายคนของรอบ {lastRun.runCode}</h3>
                  <p className="text-xs text-slate-500">1 คน 1 ใบ รวมเงินเดือนกับ OT พิมพ์ภายหลังได้ที่แท็บ ประวัติจ่าย & สลิป PDF</p>
                  <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
                    {lastRunSlips.map((slip) => (
                      <li key={slip.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                        <span className="min-w-0 flex-1 font-semibold text-slate-900 dark:text-slate-100">{slip.emp_name}</span>
                        <span className="tabular-nums text-slate-700 dark:text-slate-300">{baht(slip.net_pay)} บาท</span>
                        <Button size="sm" variant="secondary" icon={<Printer className="h-3.5 w-3.5" />} onClick={() => setPayslipEntry(slip)}>พิมพ์สลิป</Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Step 1: Period */}
              <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm space-y-2">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="font-bold text-slate-900 text-sm">ขั้นที่ 1: จ่ายของเดือนไหน</span>
                  <span className="text-xs text-slate-400">ระบบคำนวณ OT, ประกันสังคม 5% และภาษี ภ.ง.ด.1 อัตราก้าวหน้าให้อัตโนมัติ (แก้ภาษีรายคนได้)</span>
                </div>
                <PayPeriodPicker
                  form={payrollForm}
                  onChange={(patch) => {
                    setPayrollForm((f) => ({ ...f, ...patch }))
                    // วันทำงาน ชั่วโมง OT และยอดที่พิมพ์ไว้เป็นของงวดเดิม
                    if ('payPeriodStart' in patch || 'payPeriodEnd' in patch) setEmpExtras({})
                  }}
                  monthLabel="จ่ายของเดือน"
                  autoCode={`PAY-${payrollForm.payPeriodEnd.slice(0, 7).replace('-', '')}`}
                >
                  <div>
                    <span className="block font-semibold text-slate-700 mb-1">คิดเป็นค่าแรงของโครงการ</span>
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
                </PayPeriodPicker>
              </div>

              {/* Step 2: Select Employees (Active only) */}
              <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm space-y-2">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="font-bold text-slate-900 text-sm">
                    ขั้นที่ 2: เลือกพนักงานที่จะจ่าย ({selectedEmployees.length}/{payrollEmployees.length} คน)
                  </span>
                  <button type="button" onClick={selectAllEmps} className="text-sky-700 font-semibold hover:underline cursor-pointer">
                    {selectedEmployees.length === payrollEmployees.length ? 'ยกเลิกทั้งหมด' : 'เลือกทุกคน'}
                  </button>
                </div>
                <p className="text-xs text-slate-500">คลิกชื่อเพื่อกรอกยอดของคนนั้นได้ทันที ติ๊กช่องหน้าชื่อเพื่อเลือกหรือเอาออกจากรอบ</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {payrollEmployees.map((e) => {
                    const checked = payrollForm.selectedEmpIds.includes(e.id)
                    return (
                      <div key={e.id} className={`flex items-center gap-2 rounded-lg border px-2.5 transition ${checked ? 'border-sky-600 bg-sky-50 ring-1 ring-sky-600/30' : 'border-slate-200 hover:bg-slate-50'}`}>
                        <input type="checkbox" className="cursor-pointer" aria-label={`จ่ายให้ ${e.full_name}`} checked={checked} onChange={() => toggleEmp(e.id)} />
                        <button type="button" onClick={() => editEmpPay(e.id)} title={`กรอก / แก้ยอดของ ${e.full_name}`} className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left cursor-pointer">
                          <span className="min-w-0 flex-1 font-semibold text-slate-900 truncate">{e.full_name}</span>
                          <span className="text-xs text-slate-500 tabular-nums">{baht(e.salary)}{isDailyWage(e) && ' /วัน'}</span>
                          <Pencil className="h-3.5 w-3.5 shrink-0 text-sky-700" />
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Step 3: Calculation & Submit */}
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                <div className="p-3 border-b border-slate-100 space-y-2.5">
                  <h3 className="font-bold text-slate-900 text-sm">ขั้นที่ 3: ตรวจสอบยอดของงวด {payPeriodLabel(payrollForm.payPeriodStart, payrollForm.payPeriodEnd) || 'ที่เลือก'}</h3>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm text-slate-600">รอบนี้จ่าย</span>
                      <StatusTabs
                        ariaLabel="ประเภทการจ่าย"
                        value={payrollForm.payMode}
                        onChange={(v) => setPayrollForm((f) => ({ ...f, payMode: v }))}
                        items={[
                          { key: 'salary_ot', label: 'เงินเดือน + OT' },
                          { key: 'salary', label: 'เงินเดือนอย่างเดียว' },
                          { key: 'ot', label: 'OT อย่างเดียว' },
                        ]}
                      />
                    </div>
                    {payrollForm.payMode !== 'ot' && (
                      <label className="inline-flex items-center gap-1.5 text-sm text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={payrollForm.deductAbsent}
                          onChange={(e) => setPayrollForm((f) => ({ ...f, deductAbsent: e.target.checked }))}
                        />
                        <span>หักขาดงานอัตโนมัติ (วันละ เงินเดือน/30)</span>
                      </label>
                    )}
                  </div>
                </div>
                {payrollPreviewRows.length === 0 ? (
                  <div className="p-4 text-center text-slate-400">กรุณาติ๊กเลือกพนักงานในขั้นที่ 2 เพื่อดูรายละเอียดการคำนวณ</div>
                ) : (
                  <PayrollPreviewList rows={payrollPreviewRows} extras={empExtras} setExtras={setEmpExtras} payMode={payrollForm.payMode} total={previewTotal} editId={payEditId} setEditId={setPayEditId} />
                )}
                {payrollDuplicateCheck.hasDuplicates && (
                  <div className="mx-4 mb-3 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-sm font-semibold text-rose-700 flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{payrollDuplicateCheck.message}</span>
                  </div>
                )}
                <div className="p-3 border-t border-slate-100 bg-slate-50/60 flex flex-wrap items-center justify-end gap-3">
                  {payrollLoadError && <span className="text-sm font-semibold text-rose-700">ประวัติเงินเดือนโหลดไม่สำเร็จ ยังตรวจการจ่ายซ้ำไม่ได้</span>}
                  <button type="submit" disabled={payrollSaving || !payrollHistoryReady || payrollPreviewRows.length === 0 || payrollDuplicateCheck.hasDuplicates} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-5 py-2 font-semibold text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>{payrollSaving ? 'กำลังบันทึก...' : 'ยืนยันจ่ายเงินเดือน'}</span>
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              <div className="p-2 border-b border-slate-200 space-y-2 text-sm">
                <div className="relative w-full sm:w-80">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={payrollSearch}
                    onChange={(e) => { setPayrollSearch(e.target.value); setPage('payroll', 1) }}
                    placeholder="ค้นหารหัสรอบ, ชื่อพนักงาน, วันที่..."
                    className={SEARCH_INPUT}
                  />
                </div>
                <StatusTabs
                  ariaLabel="กรองตามประเภทการจ่าย"
                  value={payrollTypeFilter}
                  onChange={(v) => { setPayrollTypeFilter(v); setPage('payroll', 1) }}
                  items={[{ key: 'ALL', label: 'ทุกประเภท' }, ...Object.entries(PAY_TYPE_LABEL).map(([key, label]) => ({ key, label }))]}
                />
                <AccountingDateFilter
                  value={dateFilter}
                  onChange={(f) => { setDateFilter(f); setPage('payroll', 1) }}
                  dateLabel="ช่วงวันที่จ่าย"
                />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full table-auto text-left text-sm text-slate-600">
                  <thead className="erp-thead whitespace-nowrap">
                    <tr>
                      <th className="px-3 py-2">รอบจ่าย</th>
                      <th className="px-3 py-2">วันที่จ่าย</th>
                      <th className="px-3 py-2">พนักงาน</th>
                      <th className="px-3 py-2 text-right">รายได้รวม</th>
                      <th className="px-3 py-2 text-right">โอนสุทธิ</th>
                      <th className="px-3 py-2 text-center">สลิปเงินเดือน</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPayrollHistory.length === 0 && <tr><td colSpan={6} className="erp-empty">ไม่พบประวัติจ่ายเงินเดือนตามเงื่อนไขที่เลือก</td></tr>}
                    {paginate(filteredPayrollHistory, 'payroll').map((p) => (
                      <tr
                        key={p.id}
                        {...(p.status === 'cancelled' ? {} : rowClick(() => setPayslipEntry(p)))}
                        className={p.status === 'cancelled' ? 'text-slate-400' : 'hover:bg-slate-50 cursor-pointer transition'}
                        title={p.status === 'cancelled' ? `ยกเลิกแล้ว: ${p.cancel_reason || ''}` : 'คลิกเพื่อดูและพิมพ์สลิปเงินเดือน PDF'}
                      >
                        <td className="px-3 py-1.5 font-mono font-bold text-sky-700 whitespace-nowrap">
                          {p.run_code}
                          <span className="ml-1.5 font-sans text-xs font-medium text-slate-600">{PAY_TYPE_LABEL[p.pay_type] || PAY_TYPE_LABEL.salary}</span>
                          <div className="font-sans text-xs font-normal text-slate-500">งวด {payPeriodLabel(p.pay_period_start, p.pay_period_end)}</div>
                        </td>
                        <td className="px-3 py-1.5 whitespace-nowrap">{formatThaiDate(p.pay_date)}</td>
                        <td className="px-3 py-1.5 font-semibold text-slate-900">{p.emp_name}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums font-mono whitespace-nowrap">{baht(p.gross_pay)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums font-mono font-bold text-emerald-700 whitespace-nowrap">{baht(p.net_pay)}</td>
                        <td className="px-3 py-1.5 text-center whitespace-nowrap">
                          {p.status === 'cancelled' ? <StatusBadge group="danger" label="ยกเลิกแล้ว" /> : (<>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setPayslipEntry(p)
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 hover:border-sky-600 px-2.5 py-1 text-xs font-semibold text-sky-700 cursor-pointer"
                          >
                            <Printer className="h-3 w-3" />
                            <span>สลิป PDF</span>
                          </button>
                          {canEdit && p.pay_type !== 'bonus' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                handleCancelPayrollRun(p)
                              }}
                              className="ml-1.5 inline-flex items-center rounded-lg border border-rose-200 hover:border-rose-500 px-2.5 py-1 text-xs font-semibold text-rose-700 cursor-pointer"
                            >
                              ยกเลิกรอบ
                            </button>
                          )}
                          </>)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                className="px-3"
                currentPage={getPage('payroll')}
                totalItems={filteredPayrollHistory.length}
                pageSize={pageSize}
                onPageChange={(p) => setPage('payroll', p)}
                onPageSizeChange={(sz) => { setPageSize(sz); setPage('payroll', 1) }}
              />
            </div>
          )}
        </div>
      )}

      {/* TAB 6: Asset Management (Phone / Laptop / Vehicle) */}
      {activeTab === 'assets' && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="p-2 border-b border-slate-200 flex flex-wrap items-center gap-2 text-sm">
            <StatusTabs
              value={assetCatFilter}
              onChange={(key) => { setAssetCatFilter(key); setPage('assets', 1) }}
              items={ASSET_CATEGORIES.map((c) => ({ ...c, count: c.key === 'ALL' ? assets.length : assets.filter((a) => String(a.category || '').includes(c.key)).length }))}
            />
            <div className="relative w-full sm:w-72 sm:ml-auto">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={assetSearch}
                onChange={(e) => { setAssetSearch(e.target.value); setPage('assets', 1) }}
                placeholder="ค้นหารหัส, ชื่อทรัพย์สิน, ผู้ถือครอง..."
                className={SEARCH_INPUT}
              />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full table-auto text-left text-sm text-slate-600">
              <thead className="erp-thead whitespace-nowrap">
                <tr>
                  <th className="px-3 py-2 text-center w-14">รูป</th>
                  <th className="px-3 py-2">รหัสทรัพย์สิน</th>
                  <th className="px-3 py-2">ชื่อทรัพย์สิน</th>
                  <th className="px-3 py-2">หมวดหมู่</th>
                  <th className="px-3 py-2">Serial No.</th>
                  <th className="px-3 py-2">ผู้ถือครอง</th>
                  <th className="px-3 py-2 text-right">มูลค่าซื้อ</th>
                  <th className="px-3 py-2 text-center">สถานะ</th>
                  {canEdit && <th className="px-3 py-2 text-right">จัดการ</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAssets.length === 0 && <tr><td colSpan={9} className="erp-empty">ไม่พบทรัพย์สินตามเงื่อนไขที่เลือก</td></tr>}
                {paginate(filteredAssets, 'assets').map((ast) => (
                  <tr
                    key={ast.id}
                    {...rowClick(canEdit && (() => setEditingAsset(ast)))}
                    className={`hover:bg-slate-50 transition ${canEdit ? 'cursor-pointer' : ''}`}
                    title={canEdit ? 'คลิกเพื่อแก้ไขข้อมูลทรัพย์สิน' : undefined}
                  >
                    <td className="px-3 py-1.5 text-center">
                      {ast.image_url ? (
                        <R2Image fileKey={ast.image_url} alt={ast.asset_name} className="h-8 w-8 rounded-lg object-cover border border-slate-200 mx-auto" />
                      ) : (
                        <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-400 mx-auto">
                          <Briefcase className="h-4 w-4" />
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-1.5 font-mono font-bold text-sky-700 whitespace-nowrap">{ast.asset_code}</td>
                    <td className="px-3 py-1.5 font-semibold text-slate-900">{ast.asset_name}</td>
                    <td className="px-3 py-1.5 whitespace-nowrap">{ast.category}</td>
                    <td className="px-3 py-1.5 font-mono text-slate-400 whitespace-nowrap">{ast.serial_no || '-'}</td>
                    <td className="px-3 py-1.5 font-medium whitespace-nowrap">{ast.assigned_to || '-'}</td>
                    <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap">{baht(ast.purchase_cost)}</td>
                    <td className="px-3 py-1.5 text-center whitespace-nowrap">
                      <StatusBadge status={(ASSET_STATUS[ast.status] || ASSET_STATUS.in_use).tone} label={(ASSET_STATUS[ast.status] || ASSET_STATUS.in_use).label} />
                    </td>
                    {canEdit && (
                      <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setEditingAsset(ast)}
                          className="text-sky-700 hover:underline font-semibold cursor-pointer"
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
            className="px-3"
            currentPage={getPage('assets')}
            totalItems={filteredAssets.length}
            pageSize={pageSize}
            onPageChange={(p) => setPage('assets', p)}
            onPageSizeChange={(sz) => { setPageSize(sz); setPage('assets', 1) }}
          />
        </div>
      )}

      {/* TAB 7: User accounts */}
      {activeTab === 'accounts' && (
        <UserAccounts accounts={accounts} error={accountsError} reload={loadAccounts} callerId={profile?.id} callerRole={profile?.role} />
      )}

      {/* Leave Request Modal */}
      {showLeaveModal && (
        <Modal size="sm" className="overflow-hidden text-sm">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
              <h3 className="text-sm font-bold text-slate-900">ยื่นคำขอลา (ส่ง HR อนุมัติ)</h3>
              <button type="button" onClick={() => setShowLeaveModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer"><XCircle className="h-4 w-4" /></button>
            </div>
            <form onSubmit={handleSubmitLeave} className="p-4 space-y-3">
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
                <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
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
                      ...LEAVE_TYPE_OPTIONS.filter((o) => o.value !== 'resign' || wageReady),
                    ]}
                  />
                </div>
                {isResign ? (
                  <div>
                    <label htmlFor="resign-date" className="block font-semibold text-slate-700 mb-1">วันที่ลาออกมีผล *</label>
                    <input id="resign-date" type="date" value={leaveForm.start_date} onChange={(e) => handleLeaveStartChange(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2" />
                  </div>
                ) : (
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
                )}
              </div>
              {isResign && (
                <div className={`rounded-xl border px-3 py-2 text-xs font-semibold ${existingResign ? 'border-rose-300 bg-rose-50 text-rose-700' : 'border-amber-300 bg-amber-50 text-amber-800'}`}>
                  {existingResign
                    ? resignTaken
                    : 'เมื่อ HR อนุมัติ พนักงานจะพ้นสภาพตั้งแต่วันที่มีผล'}
                </div>
              )}
              {leaveQuotaCheck.remaining !== null && (
                <div className={`rounded-xl border px-3 py-2 text-xs font-semibold flex items-center justify-between ${
                  !leaveQuotaCheck.valid
                    ? 'border-rose-300 bg-rose-50 text-rose-700'
                    : leaveQuotaCheck.overDays
                      ? 'border-amber-300 bg-amber-50 text-amber-800'
                      : 'border-sky-200 bg-sky-50/70 text-sky-800'
                }`}>
                  <span>
                    {leaveQuotaCheck.message
                      || `สิทธิ์คงเหลือ (${leaveTypeMeta(leaveForm.leave_type).label}): ${leaveQuotaCheck.remaining} วัน (จากโควตา ${leaveQuotaCheck.quota} วัน)`}
                  </span>
                </div>
              )}
              {leaveOverlapCheck.hasOverlap && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {leaveOverlapCheck.message}
                </div>
              )}
              <div className={isResign ? 'hidden' : 'grid grid-cols-2 gap-3'}>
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
                  className="inline-flex items-center gap-1.5 text-sky-700 hover:underline font-semibold cursor-pointer"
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
                        <Camera className="h-3.5 w-3.5 text-sky-700" />
                        <span>{uploadingLeavePhoto ? 'กำลังอัปโหลด...' : 'แนบรูปภาพ'}</span>
                        <input type="file" accept="image/*" className="hidden" onChange={handleLeaveAttachment} disabled={uploadingLeavePhoto} />
                      </label>
                      {leaveForm.attachment_url && (
                        <R2Image fileKey={leaveForm.attachment_url} alt="Leave proof" className="h-10 w-10 rounded-lg object-cover border border-slate-200" />
                      )}
                    </div>
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setShowLeaveModal(false)} className="rounded-lg border border-slate-200 px-4 py-2 font-semibold text-slate-600 cursor-pointer">ยกเลิก</button>
                <button type="submit" disabled={leaveSaving || (isResign ? !leaveForm.start_date || Boolean(existingResign) : !(Number(leaveForm.days) >= 1)) || !leaveQuotaCheck.valid || leaveOverlapCheck.hasOverlap} className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-4 py-2 font-semibold text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
                  {leaveSaving ? 'กำลังส่ง...' : 'ส่งคำขอลา'}
                </button>
              </div>
            </form>
        </Modal>
      )}

      {/* Department Manager Modal */}
      {showDeptModal && (
        <Modal size="sm" className="overflow-hidden text-sm">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
              <div className="flex items-center gap-2">
                <Building2 className="h-5 w-5 text-sky-700" />
                <h3 className="text-sm font-bold text-slate-900">จัดการหมวดหมู่แผนก &amp; รหัสพนักงานอัตโนมัติ</h3>
              </div>
              <button type="button" onClick={() => setShowDeptModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer"><XCircle className="h-4 w-4" /></button>
            </div>
            <div className="p-4 space-y-3">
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
                <button type="submit" disabled={deptSaving} className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-3 py-2 font-semibold text-white cursor-pointer">
                  {deptSaving ? 'กำลังบันทึก...' : '+ เพิ่ม / อัปเดตแผนก'}
                </button>
              </form>

              <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto border border-slate-200 rounded-xl">
                {departmentsList.map((d) => (
                  <div key={d.dept_code} className="px-3.5 py-2.5 flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono font-semibold text-sky-700">{d.dept_code}</span>
                      <span className="font-semibold text-slate-800">{d.dept_name}</span>
                    </div>
                    <span className="text-xs font-mono text-slate-400">EMP-{d.dept_code}-XXX</span>
                  </div>
                ))}
              </div>
            </div>
        </Modal>
      )}

      {/* Modals */}
      {editingEmp !== null && (
        <EmployeeDetailModal
          employee={editingEmp}
          employees={employees}
          departmentsList={departmentsList}
          leaves={leaves}
          assets={assets}
          attendance={attendance}
          payrollHistory={payrollHistory}
          payrollReady={payrollHistoryReady}
          initialTab={empModalTab}
          onOpenPayslip={setPayslipEntry}
          canEdit={canEdit}
          wageReady={wageReady}
          onClose={() => setEditingEmp(null)}
          onSaved={loadAll}
          onRequestDelete={(emp) => {
            setDeleteEmpError('')
            setConfirmDeleteEmp(emp)
          }}
        />
      )}

      {confirmDeleteEmp && (
        <Modal size="sm" stacked className="overflow-hidden text-sm">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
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
            <div className="p-4 space-y-3">
              {deleteEmpError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700 font-medium">
                  {deleteEmpError}
                </div>
              )}
              <p className="text-slate-700 leading-relaxed">
                คุณต้องการลบข้อมูลพนักงาน{' '}
                <span className="font-bold text-slate-900">{confirmDeleteEmp.full_name}</span>{' '}
                <span className="font-mono text-sky-700">({confirmDeleteEmp.emp_code})</span>{' '}
                ออกจากระบบใช่หรือไม่?
              </p>
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-800 space-y-1">
                <p className="font-semibold">หมายเหตุ:</p>
                <p>• ประวัติการลงเวลา คำขอลา และเอกสารแนบของพนักงานรายนี้จะถูกลบออกด้วย</p>
                <p>• รายการจ่ายเงินเดือนย้อนหลัง (Payroll) จะยังคงถูกเก็บรักษาไว้ในประวัติเงินเดือน</p>
                <p>• พนักงานที่มีเงินเดือนจ่ายในปีนี้หรือปีก่อนลบไม่ได้ ให้เปลี่ยนสถานะเป็น "พ้นสภาพ"</p>
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={deletingEmp}
                  onClick={() => setConfirmDeleteEmp(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  disabled={deletingEmp}
                  onClick={handleDeleteEmployee}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 px-4 py-2 font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{deletingEmp ? 'กำลังลบ...' : 'ยืนยันลบพนักงาน'}</span>
                </button>
              </div>
            </div>
        </Modal>
      )}

      {editingAsset !== null && (
        <HrAssetModal
          asset={editingAsset}
          assets={assets}
          employees={employees}
          onClose={() => setEditingAsset(null)}
          onSaved={loadAll}
        />
      )}

      {showCheckInModal && (
        <AttendanceCheckInModal
          employees={activeEmployees}
          attendance={attendance}
          onClose={() => setShowCheckInModal(false)}
          onSaved={loadAll}
        />
      )}

      {showPayrollReport && (
        <PayrollReportModal employees={employees} preparedBy={profile?.full_name} onClose={() => setShowPayrollReport(false)} />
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
          canApprove={canEdit}
          onAction={handleLeaveAction}
          onRequestReject={(l) => openRejectModal('leave', l)}
          onClose={() => setSelectedLeave(null)}
        />
      )}

      {rejectTarget && (
        <Modal size="sm" stacked className="overflow-hidden text-sm">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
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
            <form onSubmit={handleConfirmReject} className="p-4 space-y-3">
              {rejectError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700 font-medium">
                  {rejectError}
                </div>
              )}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-slate-700">
                <div className="font-bold text-slate-900">{rejectTarget.item?.emp_name}</div>
                {rejectTarget.type === 'leave' ? (
                  <div className="text-xs text-slate-500 mt-0.5">
                    {leaveTypeMeta(rejectTarget.item?.leave_type).label} · {leaveSpan(rejectTarget.item)}{rejectTarget.item?.leave_type !== 'resign' && ` (${rejectTarget.item?.days} วัน)`}
                  </div>
                ) : (
                  <div className="text-xs text-slate-500 mt-0.5">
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
                      className="rounded-full border border-slate-200 bg-slate-50 hover:bg-slate-100 px-2.5 py-0.5 text-xs text-slate-600 cursor-pointer"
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
                  className="rounded-lg border border-slate-200 px-4 py-2 font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={rejectSaving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 px-4 py-2 font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  <span>{rejectSaving ? 'กำลังบันทึก...' : 'ยืนยันไม่อนุมัติ'}</span>
                </button>
              </div>
            </form>
        </Modal>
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
