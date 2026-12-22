import { useEffect, useState, useMemo, useCallback, Fragment } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { can, STOCK_APPROVER_ROLES } from '../../lib/permissions'
import { baht } from '../../lib/projects'
import { fmtDateTime, formatDateTimeParts } from '../../lib/purchasing'
import { formatIntQty, toIntQty } from '../../lib/store'
import Pagination from '../../components/Pagination'
import TableSortFilter from '../../components/TableSortFilter'
import IssueDetailModal from './IssueDetailModal'
import { confirmDialog, promptDialog } from '../../lib/confirmDialog'
import { toast } from '../../lib/toast'
import { rpcErrorText } from '../../lib/rpcErrors'
import {
  History,
  ArrowUpFromLine,
  ArrowDownToLine,
  RotateCcw,
  Briefcase,
  User,
  Calendar,
  Layers,
  FileText,
  Boxes,
  Building2,
  MapPin,
  ArrowLeft,
  Search,
  Filter,
  CheckCircle2,
  TrendingDown,
  TrendingUp,
  X,
  List,
  Grid,
  Clock,
  Eye,
  ChevronDown,
  ChevronRight,
  Package,
  Users,
  Check,
  XCircle,
} from 'lucide-react'
import SearchableSelect from '../../components/SearchableSelect'

const ISSUE_SORT_OPTIONS = [
  { value: 'date_desc', label: ' วันที่และเวลาล่าสุด (ใหม่  เก่า)' },
  { value: 'date_asc', label: ' วันที่ (เก่า  ใหม่)' },
  { value: 'code_desc', label: 'เลขที่เอกสาร (มาก  น้อย)' },
  { value: 'code_asc', label: 'เลขที่เอกสาร (น้อย  มาก)' },
  { value: 'amount_desc', label: 'มูลค่ารายการ (มาก  น้อย)' },
  { value: 'amount_asc', label: 'มูลค่ารายการ (น้อย  มาก)' },
]

export default function IssueList() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { profile } = useAuth()
  const canApprove = STOCK_APPROVER_ROLES.includes(profile?.role)
  const canIssue = can(profile?.role, 'stock_issue')
  const canManage = can(profile?.role, 'stock_master')
  const [approvingId, setApprovingId] = useState(null)
  const [issues, setIssues] = useState([])
  const [adjustments, setAdjustments] = useState([])
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)

  // Sub-tabs: 'all' | 'pending' | 'issue' | 'return' | 'adjust'
  const [activeTab, setActiveTab] = useState(() => {
    const t = searchParams.get('tab')
    return ['all', 'pending', 'issue', 'return', 'adjust'].includes(t) ? t : 'all'
  })

  useEffect(() => {
    const t = searchParams.get('tab')
    if (t && ['all', 'pending', 'issue', 'return', 'adjust'].includes(t)) {
      setActiveTab(t)
    }
  }, [searchParams])

  // Filters
  const [periodPreset, setPeriodPreset] = useState('all') // all | today | 7days | 30days | thisMonth | thisYear
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [selectedProjectId, setSelectedProjectId] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [sortBy, setSortBy] = useState('date_desc')
  const [viewMode, setViewMode] = useState('table') // 'table' | 'cards'
  const [selectedRecord, setSelectedRecord] = useState(null)
  const [expandedRowIds, setExpandedRowIds] = useState(new Set())

  const toggleExpandRow = (id) => {
    setExpandedRowIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // Pagination
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(10) // 10 | 20 | 50

  const loadData = useCallback(async () => {
    setLoading(true)

    // 1. Load Projects
    const pPromise = supabase
      .from('projects')
      .select('id, project_code, project_name')
      .order('project_code')

    // 2. Load Stock Issues (Latest first: created_at desc)
    const issPromise = supabase
      .from('stock_issues')
      .select(
        'id, issue_no, issue_date, notes, created_at, issue_target, issue_reason, target_location, approval_status, approved_at, reject_reason, projects(id, project_code, project_name), issuer:profiles!issued_by(full_name), approver:profiles!approved_by(full_name), stock_issue_items(quantity, unit_cost, inventory_items(id, item_name, unit, item_code, avg_unit_cost))'
      )
      .order('created_at', { ascending: false })
      .limit(200)

    // 3. Load Stock Adjustments & Returns (Latest first: created_at desc)
    const adjPromise = supabase
      .from('stock_adjustments')
      .select(
        'id, adj_no, qty_before, qty_after, unit_cost, reason, created_at, source_project_id, item_id, inventory_items(id, item_code, item_name, unit, avg_unit_cost), projects:source_project_id(id, project_code, project_name)'
      )
      .order('created_at', { ascending: false })
      .limit(200)

    const [pRes, issRes, adjRes] = await Promise.all([pPromise, issPromise, adjPromise])

    setProjects(pRes.data ?? [])

    // Fallback for stock_issues if schema differs
    if (issRes.error) {
      console.warn('Stock issues primary query warning, fallback query:', issRes.error)
      const fbIss = await supabase
        .from('stock_issues')
        .select(
          'id, issue_no, issue_date, notes, created_at, projects(id, project_code, project_name), stock_issue_items(quantity, unit_cost, inventory_items(id, item_name, unit, item_code, avg_unit_cost))'
        )
        .order('created_at', { ascending: false })
        .limit(200)
      setIssues(fbIss.data ?? [])
    } else {
      setIssues(issRes.data ?? [])
    }

    if (adjRes.error) {
      const fbAdj = await supabase
        .from('stock_adjustments')
        .select(
          'id, adj_no, qty_before, qty_after, unit_cost, reason, created_at, source_project_id, item_id, inventory_items(id, item_code, item_name, unit, avg_unit_cost)'
        )
        .order('created_at', { ascending: false })
        .limit(200)
      setAdjustments(fbAdj.data ?? [])
    } else {
      setAdjustments(adjRes.data ?? [])
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const handleApproveIssue = async (rec) => {
    if (!rec?.rawId || approvingId) return
    const ok = await confirmDialog(
      `ยืนยันอนุมัติใบเบิก ${rec.code}?\nระบบจะตัดยอดสต็อกและบันทึกต้นทุนทันที`,
      { title: 'อนุมัติใบเบิก', confirmLabel: 'อนุมัติ' }
    )
    if (!ok) return
    setApprovingId(rec.rawId)
    try {
      const { error: appErr } = await supabase.rpc('approve_stock_issue', { p_issue_id: rec.rawId })
      if (appErr) throw appErr
      setSelectedRecord(null)
      await loadData()
      window.dispatchEvent(new Event('store-issues-updated'))
      toast(`อนุมัติใบเบิก ${rec.code} เรียบร้อยแล้ว`, 'success')
    } catch (err) {
      toast(err?.message || 'อนุมัติใบเบิกไม่สำเร็จ', 'error')
    } finally {
      setApprovingId(null)
    }
  }

  const handleRejectIssue = async (rec) => {
    if (!rec?.rawId || approvingId) return
    const reason = await promptDialog(`ระบุเหตุผลที่ไม่อนุมัติใบเบิก ${rec.code} (ถ้ามี)`, {
      title: 'ไม่อนุมัติใบเบิก',
      confirmLabel: 'ไม่อนุมัติ',
      danger: true,
      placeholder: 'เหตุผล (ไม่บังคับ)',
    })
    if (reason === null) return
    setApprovingId(rec.rawId)
    try {
      const { error: rejErr } = await supabase.rpc('reject_stock_issue', {
        p_issue_id: rec.rawId,
        p_reason: reason.trim() || null,
      })
      if (rejErr) throw rejErr
      setSelectedRecord(null)
      await loadData()
      window.dispatchEvent(new Event('store-issues-updated'))
    } catch (err) {
      toast(err?.message || 'ปฏิเสธใบเบิกไม่สำเร็จ', 'error')
    } finally {
      setApprovingId(null)
    }
  }

  // ยกเลิกใบเบิกที่อนุมัติแล้ว: คืนสต็อก + กลับรายการบัญชีใน cancel_stock_issue (migration 162)
  const handleCancelIssue = async (rec) => {
    if (!rec?.rawId || approvingId) return
    const reason = await promptDialog(
      'ยกเลิกใบเบิก {subject}?\nระบบจะคืนจำนวนเข้าสต็อกและกลับรายการบัญชีต้นทุน เอกสารยังอยู่ในสถานะยกเลิก',
      { title: 'ยกเลิกใบเบิก', confirmLabel: 'ยกเลิกใบเบิก', cancelLabel: 'ปิด', danger: true, placeholder: 'เหตุผลการยกเลิก (บังคับ)', subject: rec.code }
    )
    if (!reason?.trim()) return
    setApprovingId(rec.rawId)
    try {
      const { error: cErr } = await supabase.rpc('cancel_stock_issue', { p_issue_id: rec.rawId, p_reason: reason.trim() })
      if (cErr) throw cErr
      setSelectedRecord(null)
      await loadData()
      window.dispatchEvent(new Event('store-issues-updated'))
      toast(`ยกเลิกใบเบิก ${rec.code} เรียบร้อยแล้ว`, 'success')
    } catch (err) {
      toast('ยกเลิกใบเบิกไม่สำเร็จ: ' + rpcErrorText(err), 'error')
    } finally {
      setApprovingId(null)
    }
  }

  // Normalize into unified stream of movement records
  const unifiedRecords = useMemo(() => {
    const list = []

    // Map Issues
    for (const r of issues) {
      const itemsList = r.stock_issue_items || []
      const resolveLineCost = (i) =>
        Number(i.unit_cost) > 0 ? Number(i.unit_cost) : Number(i.inventory_items?.avg_unit_cost || 0)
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

      list.push({
        id: `iss-${r.id}`,
        rawId: r.id,
        kind: 'issue',
        code: r.issue_no || 'ISSUE',
        approvalStatus: r.approval_status || 'อนุมัติแล้ว',
        approverName: r.approver?.full_name || null,
        approvedAt: r.approved_at || null,
        rejectReason: r.reject_reason || null,
        createdAt: new Date(r.created_at || r.issue_date || Date.now()),
        dateStr: (r.issue_date || r.created_at || '').slice(0, 10),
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
            quantity: toIntQty(i.quantity || 0),
            unitCost: uc,
            totalCost: Number(i.quantity || 0) * uc,
          }
        }),
        totalAmount,
      })
    }

    // Map Adjustments (Returns vs Decrements)
    for (const a of adjustments) {
      const isReturn = Number(a.qty_after) > Number(a.qty_before) || (a.reason && a.reason.includes('คืนของ'))
      const diffQty = Math.abs(Number(a.qty_after || 0) - Number(a.qty_before || 0))
      const unitCost =
        Number(a.unit_cost) > 0 ? Number(a.unit_cost) : Number(a.inventory_items?.avg_unit_cost || 0)
      const totalAmount = diffQty * unitCost

      // Detect origin from reason string or project
      let targetType = 'project'
      if (a.projects) targetType = 'project'
      else if (a.reason && a.reason.includes('ออฟฟิศ')) targetType = 'office'
      else if (a.reason && a.reason.includes('หน้างาน')) targetType = 'site'

      list.push({
        id: `adj-${a.id}`,
        kind: isReturn ? 'return' : 'adjust',
        code: a.adj_no || 'ADJ',
        createdAt: new Date(a.created_at || Date.now()),
        dateStr: (a.created_at || '').slice(0, 10),
        dateTimeStr: a.created_at ? fmtDateTime(a.created_at) : '-',
        projectId: a.projects?.id || null,
        projectCode: a.projects?.project_code || '',
        projectName: a.projects?.project_name || '',
        targetType,
        targetLocation: '',
        reason: a.reason || '',
        notes: a.reason || '',
        userName: a.creator?.full_name || 'เจ้าหน้าที่สโตร์',
        qtyBefore: toIntQty(a.qty_before || 0),
        qtyAfter: toIntQty(a.qty_after || 0),
        diffQty: toIntQty(diffQty),
        unitCost,
        items: a.inventory_items ? [
          {
            id: a.inventory_items.id,
            name: a.inventory_items.item_name || 'พัสดุ',
            code: a.inventory_items.item_code || '',
            unit: a.inventory_items.unit || '',
            quantity: toIntQty(diffQty),
            unitCost,
            totalCost: totalAmount,
          }
        ] : [],
        totalAmount,
      })
    }

    // Sort strictly LATEST FIRST (created_at descending)
    list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())

    return list
  }, [issues, adjustments])

  // Filter computation
  const filteredRecords = useMemo(() => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    const nowTime = today.getTime()

    const filtered = unifiedRecords.filter((rec) => {
      // 1. Filter by Tab (kind / approval)
      if (activeTab === 'pending' && !(rec.kind === 'issue' && rec.approvalStatus === 'รออนุมัติ')) return false
      if (activeTab === 'issue' && rec.kind !== 'issue') return false
      if (activeTab === 'return' && rec.kind !== 'return') return false
      if (activeTab === 'adjust' && rec.kind !== 'adjust') return false

      // 2. Filter by Project
      if (selectedProjectId !== 'all' && rec.projectId !== selectedProjectId) {
        return false
      }

      // 3. Filter by Time Presets
      const recDate = new Date(rec.createdAt)
      recDate.setHours(0, 0, 0, 0)
      const recTime = recDate.getTime()

      if (periodPreset === 'today') {
        if (recTime !== nowTime) return false
      } else if (periodPreset === '7days') {
        const diffDays = (nowTime - recTime) / (1000 * 60 * 60 * 24)
        if (diffDays < 0 || diffDays > 7) return false
      } else if (periodPreset === '30days') {
        const diffDays = (nowTime - recTime) / (1000 * 60 * 60 * 24)
        if (diffDays < 0 || diffDays > 30) return false
      } else if (periodPreset === 'thisMonth') {
        if (
          rec.createdAt.getMonth() !== today.getMonth() ||
          rec.createdAt.getFullYear() !== today.getFullYear()
        ) {
          return false
        }
      } else if (periodPreset === 'thisYear') {
        if (rec.createdAt.getFullYear() !== today.getFullYear()) return false
      }

      // Custom date range
      if (startDate) {
        if (rec.dateStr < startDate) return false
      }
      if (endDate) {
        if (rec.dateStr > endDate) return false
      }

      // 4. Search Query (Material, code, document no, project, notes)
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim()
        const matchCode = rec.code.toLowerCase().includes(q)
        const matchProj = (rec.projectCode + ' ' + rec.projectName).toLowerCase().includes(q)
        const matchNotes = (rec.notes + ' ' + rec.reason).toLowerCase().includes(q)
        const matchItem = rec.items.some(
          (i) =>
            i.name.toLowerCase().includes(q) ||
            i.code.toLowerCase().includes(q)
        )

        if (!matchCode && !matchProj && !matchNotes && !matchItem) {
          return false
        }
      }

      return true
    })

    return filtered.sort((a, b) => {
      const timeA = new Date(a.createdAt || 0).getTime()
      const timeB = new Date(b.createdAt || 0).getTime()
      if (sortBy === 'date_desc') return timeB - timeA
      if (sortBy === 'date_asc') return timeA - timeB
      if (sortBy === 'code_desc') return (b.code || '').localeCompare(a.code || '', undefined, { numeric: true })
      if (sortBy === 'code_asc') return (a.code || '').localeCompare(b.code || '', undefined, { numeric: true })
      if (sortBy === 'amount_desc') return Number(b.totalAmount || 0) - Number(a.totalAmount || 0)
      if (sortBy === 'amount_asc') return Number(a.totalAmount || 0) - Number(b.totalAmount || 0)
      return timeB - timeA
    })
  }, [unifiedRecords, activeTab, selectedProjectId, periodPreset, startDate, endDate, searchQuery, sortBy])

  // Summary Metrics of filtered data
  const metrics = useMemo(() => {
    let issueTotal = 0
    let returnTotal = 0
    let issueCount = 0
    let returnCount = 0

    for (const r of filteredRecords) {
      if (r.kind === 'issue') {
        // ใบที่ไม่อนุมัติไม่ได้ตัดสต็อกจริง จึงไม่นับในมูลค่าเบิกรวม
        // ใบที่ยกเลิก (162) คืนสต็อกและกลับรายการแล้ว ก็ไม่นับเช่นกัน
        if (r.approvalStatus === 'ไม่อนุมัติ' || r.approvalStatus === 'ยกเลิก') continue
        issueTotal += r.totalAmount
        issueCount++
      } else if (r.kind === 'return') {
        returnTotal += r.totalAmount
        returnCount++
      }
    }

    return {
      totalCount: filteredRecords.length,
      issueTotal,
      returnTotal,
      issueCount,
      returnCount,
    }
  }, [filteredRecords])

  // Pagination slice
  const paginatedRows = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filteredRecords.slice(start, start + pageSize)
  }, [filteredRecords, currentPage, pageSize])

  // Reset page when filter changes
  useEffect(() => {
    setCurrentPage(1)
  }, [activeTab, periodPreset, selectedProjectId, searchQuery, startDate, endDate])

  if (loading) {
    return (
      <div className="flex h-56 flex-col items-center justify-center space-y-3 font-sans">
        <div className="h-9 w-9 animate-spin rounded-full border-4 border-slate-900 border-t-hivis dark:border-slate-800 dark:border-t-amber-400" />
        <span className="text-sm font-semibold text-slate-500 dark:text-slate-400">
          กำลังโหลดประวัติการเบิก-คืนพัสดุ...
        </span>
      </div>
    )
  }

  return (
    <div className="w-full space-y-6 font-sans text-slate-900 dark:text-slate-100 pb-12">
      {/* 1. Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-amber-500 text-slate-950 font-black px-2 py-0.5 text-xs uppercase tracking-wider">
              MATERIAL LOGS
            </span>
            <span className="text-sm text-slate-500 dark:text-slate-400">
              ระบบติดตามการเบิกจ่ายและรับคืนพัสดุวิศวกรรม (จำนวนเต็ม int)
            </span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight mt-1">
            ประวัติการเบิก-คืนพัสดุ (Material Requisitions & Returns)
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            ตรวจสอบรายการเบิกของออกไปใช้ และรายการนำของเหลือกลับเข้าสโตร์ (เรียงล่าสุดอยู่บนสุดเสมอ)
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canIssue && (
            <Link
              to="/store/issue/new"
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold px-3.5 py-1.5 text-sm shadow-xs transition"
            >
              <ArrowUpFromLine className="h-3.5 w-3.5" />
              <span>+ เบิกของ</span>
            </Link>
          )}

          {canManage && (
            <Link
              to="/store/adjust"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white font-semibold px-3.5 py-1.5 text-sm shadow-xs transition"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>คืนของ</span>
            </Link>
          )}
        </div>
      </div>

      {/* 2. Sub-Tabs & Filter Card (จัดเลย์เอาต์มาตรฐานเหมือนทั้งโมดูล) */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs space-y-4">
        {/* แถวบน: หมวดหมู่แท็บแยกกรอบสีอิสระ (ซ้าย) + ค้นหาด่วน & เรียงลำดับมาตรฐาน & สลับมุมมอง (ขวา) */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* แท็บ 1: ทั้งหมด (Slate) */}
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`rounded-xl px-3.5 py-1.5 text-sm font-semibold transition-all cursor-pointer flex items-center gap-2 border shadow-2xs ${
                activeTab === 'all'
                  ? 'bg-[var(--primary)] text-white border-[var(--primary)] dark:bg-slate-100 dark:text-slate-950 dark:border-white ring-2 ring-slate-800/20 shadow-sm'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <span>ทั้งหมด</span>
              <span className={`rounded-full px-1.5 py-0.5 text-xs font-bold ${
                activeTab === 'all' ? 'bg-white/20 text-white dark:bg-black/20 dark:text-slate-950' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
              }`}>
                {unifiedRecords.length}
              </span>
            </button>

            {/* แท็บ 2: รออนุมัติเบิก */}
            {(() => {
              const pendingCount = issues.filter((i) => i.approval_status === 'รออนุมัติ').length
              return (
                <button
                  type="button"
                  onClick={() => setActiveTab('pending')}
                  className={`rounded-xl px-3.5 py-1.5 text-sm font-semibold transition-all cursor-pointer flex items-center gap-2 border shadow-2xs ${
                    activeTab === 'pending'
                      ? 'bg-[var(--primary)] text-white border-[var(--primary)] ring-2 ring-sky-400/30 shadow-sm font-semibold'
                      : 'bg-sky-50/70 dark:bg-sky-950/30 text-sky-900 dark:text-sky-300 border-sky-300 dark:border-sky-800 hover:border-sky-500 hover:bg-sky-100/80'
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  <span>รออนุมัติเบิก</span>
                  <span className={`rounded-full px-1.5 py-0.5 text-xs font-bold ${
                    activeTab === 'pending' ? 'bg-white/20 text-white dark:bg-slate-900' : 'bg-white dark:bg-slate-900 text-sky-900 dark:text-sky-300 border border-sky-300 dark:border-sky-700'
                  }`}>
                    {pendingCount}
                  </span>
                </button>
              )
            })()}

            {/* แท็บ 3: ประวัติการเบิก (Amber) */}
            <button
              type="button"
              onClick={() => setActiveTab('issue')}
              className={`rounded-xl px-3.5 py-1.5 text-sm font-semibold transition-all cursor-pointer flex items-center gap-2 border shadow-2xs ${
                activeTab === 'issue'
                  ? 'bg-amber-500 text-slate-950 border-amber-600 ring-2 ring-amber-400/30 shadow-sm font-semibold'
                  : 'bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-300 border-amber-300 dark:border-amber-800 hover:border-amber-500 hover:bg-amber-100/80 dark:hover:bg-amber-950/60'
              }`}
            >
              <ArrowUpFromLine className="h-3.5 w-3.5 text-amber-700 dark:text-amber-400" />
              <span>ประวัติการเบิก</span>
              <span className={`rounded-full px-1.5 py-0.5 text-xs font-bold ${
                activeTab === 'issue' ? 'bg-black/15 text-slate-950' : 'bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-700'
              }`}>
                {issues.length}
              </span>
            </button>

            {/* แท็บ 3: ประวัติการคืน (Emerald) */}
            <button
              type="button"
              onClick={() => setActiveTab('return')}
              className={`rounded-xl px-3.5 py-1.5 text-sm font-semibold transition-all cursor-pointer flex items-center gap-2 border shadow-2xs ${
                activeTab === 'return'
                  ? 'bg-[var(--primary)] text-white border-[var(--primary)] ring-2 ring-emerald-400/30 shadow-sm font-semibold'
                  : 'bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800 hover:border-emerald-500 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
              <span>ประวัติการคืน</span>
              <span className={`rounded-full px-1.5 py-0.5 text-xs font-bold ${
                activeTab === 'return' ? 'bg-white/20 text-white dark:bg-slate-900' : 'bg-white dark:bg-slate-900 text-emerald-900 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700'
              }`}>
                {adjustments.filter((a) => Number(a.qty_after) > Number(a.qty_before) || (a.reason && a.reason.includes('คืนของ'))).length}
              </span>
            </button>

            {/* แท็บ 4: ตัดชำรุด/ปรับยอด (Rose) */}
            <button
              type="button"
              onClick={() => setActiveTab('adjust')}
              className={`rounded-xl px-3.5 py-1.5 text-sm font-semibold transition-all cursor-pointer flex items-center gap-2 border shadow-2xs ${
                activeTab === 'adjust'
                  ? 'bg-rose-600 text-white border-rose-700 ring-2 ring-rose-400/30 shadow-sm font-semibold'
                  : 'bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-300 border-rose-300 dark:border-rose-800 hover:border-rose-500 hover:bg-rose-100/80 dark:hover:bg-rose-950/60'
              }`}
            >
              <TrendingDown className="h-3.5 w-3.5 text-rose-700 dark:text-rose-400" />
              <span>ตัดชำรุด/ปรับยอด</span>
              <span className={`rounded-full px-1.5 py-0.5 text-xs font-bold ${
                activeTab === 'adjust' ? 'bg-white/20 text-white dark:bg-slate-900' : 'bg-white dark:bg-slate-900 text-rose-900 dark:text-rose-300 border border-rose-300 dark:border-rose-700'
              }`}>
                {adjustments.filter((a) => !(Number(a.qty_after) > Number(a.qty_before) || (a.reason && a.reason.includes('คืนของ')))).length}
              </span>
            </button>
          </div>

          {/* ช่องค้นหาด่วน + เรียงลำดับมาตรฐาน + ปุ่มสลับมุมมอง */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
              <input
                type="text"
                placeholder="ค้นหารหัส, ชื่อพัสดุ, เลขที่..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-48 sm:w-60 h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 pl-8 pr-7 text-sm font-semibold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 dark:text-slate-500"
                >
                  
                </button>
              )}
            </div>

            <TableSortFilter
              value={sortBy}
              onChange={setSortBy}
              options={ISSUE_SORT_OPTIONS}
            />

            {/* View Mode Toggle: ตาราง vs การ์ด */}
            <div className="flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`px-2.5 py-1 text-sm font-semibold rounded-lg transition flex items-center gap-1 cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-amber-400 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
                title="มุมมองตาราง"
              >
                <List className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">ตาราง</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                className={`px-2.5 py-1 text-sm font-semibold rounded-lg transition flex items-center gap-1 cursor-pointer ${
                  viewMode === 'cards'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-amber-400 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
                title="มุมมองการ์ด"
              >
                <Grid className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">การ์ด</span>
              </button>
            </div>
          </div>
        </div>

        {/* แถวล่าง: ตัวกรองโครงการ + ช่วงเวลาดูย้อนหลัง + ปฏิทินกำหนดเอง */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            {/* โครงการ & ช่วงเวลา */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-64">
                <SearchableSelect
                  size="sm"
                  icon={Briefcase}
                  // ล้างค่า (X) = กลับไปดูทุกโครงการ
                  value={selectedProjectId === 'all' ? '' : selectedProjectId}
                  onChange={(v) => setSelectedProjectId(v || 'all')}
                  placeholder="ทุกโครงการ (หรือของกลาง)"
                  options={projects.map((p) => ({ value: p.id, badge: p.project_code, label: p.project_name || p.project_code, keywords: `${p.project_code} ${p.project_name || ''}` }))}
                />
              </div>

              {/* ช่วงเวลา presets */}
              <div className="flex flex-wrap items-center gap-1">
                <span className="font-bold text-slate-600 dark:text-slate-300 mr-1 flex items-center gap-1">
                  <Calendar className="h-3.5 w-3.5" /> ช่วงเวลา:
                </span>
                {[
                  { id: 'all', label: 'ทั้งหมด' },
                  { id: 'today', label: 'วันนี้' },
                  { id: '7days', label: '7 วันล่าสุด' },
                  { id: '30days', label: '30 วันล่าสุด' },
                  { id: 'thisMonth', label: 'เดือนนี้' },
                  { id: 'thisYear', label: `ปีนี้ (${new Date().getFullYear() + 543})` },
                ].map((p) => {
                  const active = periodPreset === p.id && !startDate && !endDate
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setPeriodPreset(p.id)
                        setStartDate('')
                        setEndDate('')
                      }}
                      className={`px-2.5 py-1 rounded-lg text-sm font-semibold transition cursor-pointer border ${
                        active
                          ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-2xs font-semibold'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      {p.label}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Custom Date Inputs */}
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500 dark:text-slate-400 text-sm">ตั้งแต่:</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value)
                  setPeriodPreset('custom')
                }}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500"
              />
              <span className="text-slate-400 text-sm dark:text-slate-500">ถึง:</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value)
                  setPeriodPreset('custom')
                }}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>
        </div>
      </div>

      {/* 3. Results Section (สรุปผลและสลับมุมมอง) */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm px-1 text-slate-600 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-3">
          <span>
            มูลค่าเบิกรวม (ที่แสดง): <b className="font-mono text-amber-900 dark:text-amber-400 font-bold">{baht(metrics.issueTotal)} บาท</b>
          </span>
          <span className="text-slate-300 dark:text-slate-600">·</span>
          <span>
            มูลค่าคืนรวม (ที่แสดง): <b className="font-mono text-emerald-900 dark:text-emerald-400 font-bold">{baht(metrics.returnTotal)} บาท</b>
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span>
            แสดง <b>{filteredRecords.length}</b> รายการ
          </span>
          {(searchQuery || selectedProjectId !== 'all' || periodPreset !== 'all' || startDate || endDate) && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('')
                setSelectedProjectId('all')
                setPeriodPreset('all')
                setStartDate('')
                setEndDate('')
              }}
              className="text-amber-700 dark:text-amber-400 hover:underline flex items-center gap-1 font-semibold cursor-pointer"
            >
              <X className="h-3 w-3" />
              <span>ล้างตัวกรองทั้งหมด</span>
            </button>
          )}
        </div>
      </div>

      {/* 4. การแสดงผลข้อมูล: โหมดตาราง (Table View) และ โหมดการ์ด (Cards View) */}
      {filteredRecords.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center space-y-3">
          <Boxes className="mx-auto h-12 w-12 text-slate-300 dark:text-slate-600" />
          <h3 className="text-base font-bold text-slate-700 dark:text-slate-200">
            ไม่พบรายการตามเงื่อนไขที่ค้นหา
          </h3>
          <p className="text-sm text-slate-400 dark:text-slate-400">
            ลองปรับเปลี่ยนคำค้นหา หรือเลือกตัวกรองช่วงเวลา/โครงการใหม่
          </p>
        </div>
      ) : viewMode === 'table' ? (
        /* โหมดตารางมาตรฐานระดับสากล เหมือน ReceiptsList และ ItemsMaster */
        <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
          <table className="w-full text-sm divide-y divide-slate-200 dark:divide-slate-800">
            <thead className="erp-thead">
              <tr>
                <th className="py-3 pl-3 pr-1 w-9 text-center"></th>
                <th className="py-3 px-3 text-center whitespace-nowrap w-auto">เอกสาร / วันที่</th>
                <th className="py-3 px-3 text-center whitespace-nowrap w-auto">ประเภท</th>
                <th className="py-3 px-3 text-left w-auto">โครงการ / ปลายทาง</th>
                <th className="py-3 px-3 text-left">รายการพัสดุ</th>
                <th className="py-3 px-3 text-center whitespace-nowrap w-auto">จำนวน / ปริมาณ</th>
                <th className="py-3 px-3 text-center whitespace-nowrap w-auto">มูลค่ารวม (บาท)</th>
                <th className="py-3 px-2 text-center w-12 whitespace-nowrap">ดูข้อมูล</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginatedRows.map((r) => {
                const { date, time } = formatDateTimeParts(r.createdAt)
                const isIssue = r.kind === 'issue'
                const isReturn = r.kind === 'return'
                const isExpanded = expandedRowIds.has(r.id)
                const maxVisible = 2
                const visibleItems = r.items.slice(0, maxVisible)
                const remaining = r.items.length - maxVisible

                return (
                  <Fragment key={r.id}>
                    <tr
                      onClick={(e) => {
                        if (e.target.closest('button, a, input, select')) return
                        setSelectedRecord(r)
                      }}
                      className={`cursor-pointer hover:bg-slate-50/80 dark:hover:bg-slate-800/60 transition text-sm [&>td]:align-middle ${isExpanded ? 'bg-slate-50/50 dark:bg-slate-800/40' : ''}`}
                    >
                      {/* 0. ปุ่ม Expand Dropdown Detail */}
                      <td className="py-3 pl-3 pr-1 text-center">
                        <button
                          type="button"
                          onClick={() => toggleExpandRow(r.id)}
                          className={`rounded-lg p-1.5 transition cursor-pointer ${
                            isExpanded
                              ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/80 dark:text-amber-300'
                              : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 dark:text-slate-500'
                          }`}
                          title={isExpanded ? 'ย่อรายละเอียด' : 'ดูรายละเอียดพัสดุในแถวนี้ (Dropdown Detail)'}
                        >
                          {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                      </td>

                      {/* 1. เลขที่เอกสาร & วันที่ */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <div className="flex flex-col items-center justify-center leading-tight">
                          <button
                            type="button"
                            onClick={() => setSelectedRecord(r)}
                            className="font-mono font-semibold text-sky-700 dark:text-amber-400 hover:underline cursor-pointer text-sm flex items-center gap-1"
                            title="คลิกเพื่อเปิดป๊อปอัปดูรายละเอียดเต็มรูปแบบ"
                          >
                            <FileText className="h-3 w-3 text-sky-500" />
                            <span>{r.code}</span>
                          </button>
                          <span className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                            {date} {time ? `· ${time}` : ''}
                          </span>
                        </div>
                      </td>

                      {/* 2. ประเภท & สถานะอนุมัติ */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        {isIssue ? (
                          <div className="inline-flex flex-col items-center gap-1">
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-sm font-bold bg-amber-100 dark:bg-amber-950/80 text-amber-900 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                              <ArrowUpFromLine className="h-3 w-3" />
                              <span>เบิกของ</span>
                            </span>
                            {r.approvalStatus === 'รออนุมัติ' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                <Clock className="h-2.5 w-2.5" /> รออนุมัติ
                              </span>
                            ) : r.approvalStatus === 'ไม่อนุมัติ' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                <XCircle className="h-2.5 w-2.5" /> ไม่อนุมัติ
                              </span>
                            ) : r.approvalStatus === 'ยกเลิก' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-bold bg-slate-100 text-slate-600 border border-slate-300 line-through decoration-slate-400" title={r.rejectReason ? `เหตุผล: ${r.rejectReason}` : undefined}>
                                <XCircle className="h-2.5 w-2.5" /> ยกเลิก
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <CheckCircle2 className="h-2.5 w-2.5" /> อนุมัติแล้ว
                              </span>
                            )}
                          </div>
                        ) : isReturn ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-sm font-bold bg-emerald-100 dark:bg-emerald-950/80 text-emerald-900 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                            <RotateCcw className="h-3 w-3" />
                            <span>คืนของเข้าสโตร์</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-sm font-bold bg-rose-100 dark:bg-rose-950/80 text-rose-900 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                            <TrendingDown className="h-3 w-3" />
                            <span>ตัดชำรุด/ปรับยอด</span>
                          </span>
                        )}
                      </td>

                      {/* 3. โครงการ / ปลายทาง พร้อมลิงก์ไปยังหน้ารายละเอียดโครงการได้ทันที */}
                      <td className="py-3 px-3">
                        {r.projectName ? (
                          <div className="flex flex-col text-sm leading-snug">
                            {r.projectId ? (
                              <Link
                                to={`/projects/${r.projectId}`}
                                onClick={(e) => e.stopPropagation()}
                                className="font-mono font-bold text-sky-700 dark:text-sky-400 hover:underline text-xs inline-flex items-center gap-1"
                                title="คลิกเปิดดูรายละเอียดโครงการนี้"
                              >
                                <Building2 className="h-3 w-3 text-sky-500" />
                                <span>[{r.projectCode}]</span>
                              </Link>
                            ) : (
                              <span className="font-mono font-bold text-sky-700 dark:text-sky-400 text-xs">
                                [{r.projectCode}]
                              </span>
                            )}
                            <span className="text-slate-800 dark:text-slate-200 font-medium line-clamp-1" title={r.projectName}>
                              {r.projectName}
                            </span>
                          </div>
                        ) : r.targetType === 'customer' ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-semibold text-sm whitespace-nowrap">
                            <Users className="h-3 w-3 text-emerald-600" />
                            <span>งานขายลูกค้า {r.targetLocation ? `(${r.targetLocation})` : ''}</span>
                          </span>
                        ) : r.targetType === 'office' ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800 font-semibold text-sm whitespace-nowrap">
                            <Building2 className="h-3 w-3 text-blue-600" />
                            <span>ออฟฟิศส่วนกลาง</span>
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500 text-sm whitespace-nowrap">ของกลางบริษัท</span>
                        )}
                      </td>

                      {/* 4. รายการพัสดุ */}
                      <td className="py-3 px-3">
                        {r.items.length <= 1 ? (
                          <div className="font-semibold text-slate-900 dark:text-slate-100 min-h-[24px] flex items-center gap-1.5">
                            {r.items[0]?.name ? (
                              <>
                                <Package className="h-3.5 w-3.5 text-amber-600/80 shrink-0" />
                                <span className="line-clamp-1" title={r.items[0].name}>{r.items[0].name}</span>
                              </>
                            ) : '-'}
                          </div>
                        ) : (
                          <div className="space-y-1">
                            {visibleItems.map((it, idx) => (
                              <div key={idx} className="font-semibold text-slate-900 dark:text-slate-100 min-h-[24px] flex items-center gap-1.5 leading-snug">
                                <span className="h-1.5 w-1.5 rounded-full bg-amber-500/70 shrink-0" />
                                <span className="truncate max-w-[200px]" title={it.name}>{it.name}</span>
                              </div>
                            ))}
                            {remaining > 0 && (
                              <button
                                type="button"
                                onClick={() => toggleExpandRow(r.id)}
                                className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer pt-0.5"
                                title="คลิกดูรายละเอียดพัสดุทั้งหมด"
                              >
                                <span>(+อีก {remaining} รายการ / รวม {r.items.length} รายการ)</span>
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      {/* 5. จำนวน / ปริมาณ (กึ่งกลางช่อง และบรรทัดตรงกับชื่อพัสดุเป๊ะๆ) */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        {r.items.length <= 1 ? (
                          <div className="min-h-[24px] flex items-center justify-center font-mono font-bold text-slate-800 dark:text-slate-200 text-sm">
                            {r.items[0] ? (
                              <span>
                                {formatIntQty(r.items[0].quantity)}{' '}
                                <span className="text-slate-500 dark:text-slate-400 font-normal">{r.items[0].unit || 'ชิ้น'}</span>
                              </span>
                            ) : '-'}
                          </div>
                        ) : (
                          <div className="space-y-1 font-mono text-sm">
                            {visibleItems.map((it, idx) => (
                              <div key={idx} className="min-h-[24px] flex items-center justify-center font-bold text-slate-800 dark:text-slate-200 leading-snug">
                                <span>{formatIntQty(it.quantity)}</span>{' '}
                                <span className="text-slate-500 dark:text-slate-400 font-normal ml-1">{it.unit || 'ชิ้น'}</span>
                              </div>
                            ))}
                            {remaining > 0 && (
                              <div className="min-h-[18px] flex items-center justify-center text-xs text-slate-400 dark:text-slate-500 font-sans">
                                <span>(รวม {r.items.length} รายการ)</span>
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      {/* 6. มูลค่ารวม */}
                      <td className="py-3 px-3 text-center font-mono font-bold whitespace-nowrap">
                        <span className={`text-sm ${isReturn ? 'text-emerald-700 dark:text-emerald-400' : isIssue ? 'text-amber-800 dark:text-amber-400' : 'text-rose-700 dark:text-rose-400'}`}>
                          {baht(r.totalAmount)} บ.
                        </span>
                      </td>

                      {/* 7. คอลัมน์ปุ่มอนุมัติ / เปิด Modal ดูรายละเอียด */}
                      <td className="py-3 px-2 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {isIssue && r.approvalStatus === 'รออนุมัติ' && canApprove && (
                            <>
                              <button
                                type="button"
                                disabled={approvingId === r.rawId}
                                onClick={() => handleApproveIssue(r)}
                                className="inline-flex items-center justify-center h-7 w-7 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white transition cursor-pointer shadow-2xs disabled:opacity-50"
                                title="อนุมัติใบเบิก (ตัดสต็อกและลงต้นทุน)"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={approvingId === r.rawId}
                                onClick={() => handleRejectIssue(r)}
                                className="inline-flex items-center justify-center h-7 w-7 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 transition cursor-pointer shadow-2xs disabled:opacity-50"
                                title="ไม่อนุมัติใบเบิก"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                          {isIssue && r.approvalStatus === 'อนุมัติแล้ว' && canApprove && (
                            <button
                              type="button"
                              disabled={approvingId === r.rawId}
                              onClick={() => handleCancelIssue(r)}
                              className="inline-flex items-center justify-center h-7 w-7 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 transition cursor-pointer shadow-2xs disabled:opacity-50"
                              title="ยกเลิกใบเบิก (คืนสต็อกและกลับรายการบัญชี)"
                              aria-label="ยกเลิกใบเบิก"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedRecord(r)}
                            className="inline-flex items-center justify-center h-7 w-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-slate-700 hover:border-sky-300 text-slate-600 dark:text-slate-300 hover:text-sky-600 dark:hover:text-sky-400 transition cursor-pointer shadow-2xs"
                            title="เปิดป๊อปอัปดูรายละเอียดเต็มรูปแบบ"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>

                    {/* Dropdown Detail Row: แถบขยายดูรายละเอียดพัสดุในตาราง (เต็มความกว้าง อ่านง่าย ชัดเจน 100%) */}
                    {isExpanded && (
                      <tr className="bg-slate-50/70 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 animate-in fade-in">
                        <td colSpan={8} className="p-4 sm:px-6">
                          <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/95 p-4 sm:p-5 space-y-4 shadow-sm">
                            {/* แถบหัวเรื่อง Dropdown: ข้อมูลเอกสาร & ปุ่มดูป๊อปอัป */}
                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-700/80 pb-3">
                              <div className="flex items-center gap-2.5 flex-wrap">
                                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
                                  <Package className="h-4 w-4" />
                                </div>
                                <span className="font-bold text-sm text-slate-900 dark:text-white">
                                  รายละเอียดพัสดุในเอกสาร <strong className="font-mono text-sky-600 dark:text-amber-400">{r.code}</strong>
                                </span>
                                <span className="rounded-md bg-slate-100 dark:bg-slate-700 px-2.5 py-0.5 text-sm font-bold text-slate-700 dark:text-slate-300">
                                  {r.items.length} รายการ
                                </span>
                                {isIssue ? (
                                  <span className="rounded-md bg-amber-100 dark:bg-amber-950/80 px-2.5 py-0.5 text-sm font-bold text-amber-900 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                                    เบิกของ
                                  </span>
                                ) : isReturn ? (
                                  <span className="rounded-md bg-emerald-100 dark:bg-emerald-950/80 px-2.5 py-0.5 text-sm font-bold text-emerald-900 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                    คืนของเข้าสโตร์
                                  </span>
                                ) : (
                                  <span className="rounded-md bg-rose-100 dark:bg-rose-950/80 px-2.5 py-0.5 text-sm font-bold text-rose-900 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                                    ตัดชำรุด/ปรับยอด
                                  </span>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() => setSelectedRecord(r)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/60 text-sky-700 dark:text-sky-300 px-3 py-1.5 text-sm font-semibold transition cursor-pointer shadow-2xs"
                                title="เปิดดูแบบป๊อปอัปสไตล์ทะเบียนคู่ค้า"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                <span>เปิดดูแบบป๊อปอัปเต็มจอ</span>
                              </button>
                            </div>

                            {/* กล่องแสดงหมายเหตุและวัตถุประสงค์ (แสดงเต็มความกว้าง ไม่อัดย่อ ไม่ตัดคำ ... อ่านเข้าใจง่าย 100%) */}
                            {(r.notes || r.reason) && (
                              <div className="rounded-xl border border-amber-300/80 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                                <div className="flex items-start gap-2">
                                  <span className="font-bold text-amber-800 dark:text-amber-400 shrink-0 inline-flex items-center gap-1">
                                    <FileText className="h-3.5 w-3.5" />
                                    <span>วัตถุประสงค์ &amp; หมายเหตุ:</span>
                                  </span>
                                  <span className="font-medium whitespace-pre-line break-words flex-1">
                                    {r.notes || r.reason}
                                  </span>
                                </div>
                              </div>
                            )}

                            {/* ตารางพัสดุย่อยใน dropdown detail (เต็มความกว้าง 100% สัดส่วนสมดุล) */}
                            <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
                              <table className="w-full text-sm text-left divide-y divide-slate-200 dark:divide-slate-700">
                                <thead className="erp-thead">
                                  <tr>
                                    <th className="py-2.5 px-3 w-10 text-center">#</th>
                                    <th className="py-2.5 px-3 w-32 font-mono">รหัสพัสดุ</th>
                                    <th className="py-2.5 px-3">ชื่อรายการพัสดุ</th>
                                    <th className="py-2.5 px-3 text-right w-24">จำนวน</th>
                                    <th className="py-2.5 px-3 text-center w-20">หน่วย</th>
                                    <th className="py-2.5 px-3 text-right w-28">ราคา/หน่วย</th>
                                    <th className="py-2.5 pl-3 pr-4 text-right w-36">มูลค่ารวม</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 bg-white dark:bg-slate-800">
                                  {r.items.map((it, idx) => (
                                    <tr key={it.id || idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                                      <td className="py-2 px-3 text-center font-mono text-slate-400 text-xs dark:text-slate-500">{idx + 1}</td>
                                      <td className="py-2 px-3 font-mono font-bold text-slate-700 dark:text-amber-400">{it.code || '-'}</td>
                                      <td className="py-2 px-3 font-semibold text-slate-900 dark:text-slate-100">{it.name}</td>
                                      <td className="py-2 px-3 text-right font-mono font-bold">{formatIntQty(it.quantity)}</td>
                                      <td className="py-2 px-3 text-center text-slate-500 dark:text-slate-400">{it.unit || 'ชิ้น'}</td>
                                      <td className="py-2 px-3 text-right font-mono text-slate-600 dark:text-slate-400">{baht(it.unitCost)}</td>
                                      <td className="py-2 pl-3 pr-4 text-right font-mono font-bold text-slate-900 dark:text-white">{baht(it.totalCost)} บ.</td>
                                    </tr>
                                  ))}
                                </tbody>
                                <tfoot className="bg-slate-50/80 dark:bg-slate-700/60 font-bold border-t border-slate-200 dark:border-slate-700 text-sm">
                                  <tr>
                                    <td colSpan={5} className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-400">
                                      รวมมูลค่าทั้งสิ้น:
                                    </td>
                                    <td colSpan={2} className="py-2.5 pl-3 pr-4 text-right font-mono text-sm font-black text-sky-800 dark:text-sky-400">
                                      {baht(r.totalAmount)} บาท
                                    </td>
                                  </tr>
                                </tfoot>
                              </table>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        /* โหมดการ์ด (Cards View) */
        <div className="space-y-3.5">
          {paginatedRows.map((r) => {
            const isIssue = r.kind === 'issue'
            const isReturn = r.kind === 'return'
            const isAdjust = r.kind === 'adjust'

            return (
              <div
                key={r.id}
                className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs transition hover:border-slate-400 dark:hover:border-slate-700 hover:shadow-sm space-y-3"
              >
                {/* Header row */}
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {/* Badge ประเภทรายการ */}
                    {isIssue ? (
                      <span className="flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/60 px-2.5 py-0.5 text-sm font-black text-amber-900 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                        <ArrowUpFromLine className="h-3.5 w-3.5" />
                        <span>เบิกของ</span>
                      </span>
                    ) : isReturn ? (
                      <span className="flex items-center gap-1 rounded-md bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-0.5 text-sm font-black text-emerald-900 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>คืนของเข้าสโตร์</span>
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 rounded-md bg-rose-50 dark:bg-rose-950/60 px-2.5 py-0.5 text-sm font-black text-rose-900 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                        <TrendingDown className="h-3.5 w-3.5" />
                        <span> ตัดชำรุด/ปรับยอด</span>
                      </span>
                    )}

                    {/* เลขที่เอกสาร */}
                    <span className="text-sm font-mono font-semibold text-slate-900 dark:text-white">
                      {r.code}
                    </span>

                    {/* ป้ายโครงการ / ปลายทาง */}
                    {r.projectName ? (
                      <span
                        className="flex items-center gap-1 rounded-md bg-slate-50 dark:bg-slate-800 px-2.5 py-0.5 text-sm font-semibold text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 max-w-[260px] truncate"
                        title={`${r.projectCode} - ${r.projectName}`}
                      >
                        <Briefcase className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                        <span className="font-bold">{r.projectCode}</span>
                        <span className="text-slate-400 dark:text-slate-500">·</span>
                        <span className="truncate">{r.projectName}</span>
                      </span>
                    ) : r.targetType === 'customer' ? (
                      <span className="flex items-center gap-1 rounded-md bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-0.5 text-sm font-bold text-emerald-900 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                        <Users className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>งานขายลูกค้า</span>
                        {r.targetLocation && <span className="font-normal truncate max-w-[150px]">({r.targetLocation})</span>}
                      </span>
                    ) : r.targetType === 'office' ? (
                      <span className="flex items-center gap-1 rounded-md bg-blue-50 dark:bg-blue-950/60 px-2.5 py-0.5 text-sm font-bold text-blue-900 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                        <Building2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                        <span>ออฟฟิศส่วนกลาง</span>
                        {r.targetLocation && <span className="font-normal">({r.targetLocation})</span>}
                      </span>
                    ) : r.targetType === 'site' ? (
                      <span className="flex items-center gap-1 rounded-md bg-cyan-50 dark:bg-cyan-950/60 px-2.5 py-0.5 text-sm font-bold text-cyan-900 dark:text-cyan-300 border border-cyan-200 dark:border-cyan-800">
                        <MapPin className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                        <span>หน้างาน</span>
                        {r.targetLocation && <span className="font-normal truncate max-w-[150px]">({r.targetLocation})</span>}
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 rounded-md bg-slate-50 dark:bg-slate-800 px-2 py-0.5 text-sm text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                        ของกลางบริษัท
                      </span>
                    )}

                    {/* วันที่และเวลาที่ทำรายการ */}
                    <span className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 font-mono">
                      <Calendar className="h-3 w-3 text-slate-400 dark:text-slate-500" />
                      <span>{r.dateTimeStr}</span>
                    </span>
                  </div>

                  {/* มูลค่ารวมของเอกสาร */}
                  <div className="text-right">
                    <span className="text-xs text-slate-400 dark:text-slate-400 uppercase">
                      {isIssue ? 'มูลค่าเบิก:' : isReturn ? 'มูลค่ารับคืน:' : 'มูลค่าปรับยอด:'}
                    </span>
                    <div
                      className={`font-mono text-base font-black ${
                        isReturn
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : isIssue
                          ? 'text-amber-800 dark:text-amber-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {baht(r.totalAmount)} <span className="text-sm font-normal text-slate-400 dark:text-slate-400">บาท</span>
                    </div>
                  </div>
                </div>

                {/* Items Breakdown */}
                {isIssue ? (
                  /* รายการพัสดุในใบเบิก */
                  <div className="rounded-xl bg-slate-50/70 dark:bg-slate-800/80 p-3 space-y-1.5 border border-slate-100 dark:border-slate-700">
                    <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      รายการพัสดุที่เบิก ({r.items.length} รายการ):
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-700/60">
                      {r.items.map((i, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between py-1 text-sm text-slate-700 dark:text-slate-200"
                        >
                          <div className="flex items-center gap-1.5 min-w-0 pr-2">
                            {i.code && (
                              <span className="font-mono text-xs text-slate-800 dark:text-slate-300">
                                {i.code}
                              </span>
                            )}
                            <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {i.name}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0 font-mono text-xs">
                            <span className="text-slate-600 dark:text-slate-300">
                              <b>{formatIntQty(i.quantity)}</b> {i.unit} @ {baht(i.unitCost)} บ.
                            </span>
                            <span className="font-bold text-slate-900 dark:text-slate-100 w-24 text-right">
                              {baht(i.totalCost)} บ.
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  /* รายการการคืน / ปรับสต็อก (แสดงสมการชัดเจน) */
                  <div className="rounded-xl bg-slate-50/70 dark:bg-slate-800/80 p-3 space-y-2 border border-slate-100 dark:border-slate-700">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <div className="flex items-center gap-2">
                        {r.items[0]?.code && (
                          <span className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-300">
                            {r.items[0].code}
                          </span>
                        )}
                        <span className="font-bold text-slate-900 dark:text-slate-100">
                          {r.items[0]?.name || 'พัสดุ'}
                        </span>
                      </div>

                      {/* สมการเปลี่ยนแปลงจำนวนสต็อก */}
                      <div className="flex items-center gap-1.5 font-mono text-sm flex-wrap">
                        <span className="rounded bg-slate-100 dark:bg-slate-700 px-2 py-0.5 text-slate-700 dark:text-slate-300 font-semibold border border-slate-200 dark:border-slate-600">
                          เดิม: {formatIntQty(r.qtyBefore)} {r.items[0]?.unit}
                        </span>
                        <span className="font-bold text-slate-400 dark:text-slate-500">
                          {isReturn ? '+' : '-'}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 font-bold ${
                            isReturn
                              ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-900 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                              : 'bg-rose-100 dark:bg-rose-950/70 text-rose-900 dark:text-rose-300 border border-rose-300 dark:border-rose-800'
                          }`}
                        >
                          {isReturn ? `คืน: +${formatIntQty(r.diffQty)}` : `ลด: -${formatIntQty(r.diffQty)}`}{' '}
                          {r.items[0]?.unit}
                        </span>
                        <span className="font-bold text-slate-400 dark:text-slate-500">=</span>
                        <span className="rounded bg-slate-200 dark:bg-slate-700 px-2 py-0.5 font-bold text-slate-900 dark:text-white">
                          คงเหลือ: {formatIntQty(r.qtyAfter)} {r.items[0]?.unit}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Footer Creator & Details Button */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800 mt-1">
                  <button
                    type="button"
                    onClick={() => setSelectedRecord(r)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-slate-700 hover:border-sky-300 text-slate-800 dark:text-slate-200 hover:text-sky-600 font-semibold text-sm transition cursor-pointer shadow-2xs"
                  >
                    <Eye className="h-3.5 w-3.5 text-sky-500" />
                    <span>ดูรายละเอียดเอกสาร ({r.items.length} รายการ)</span>
                  </button>

                  <div className="flex items-center gap-1 text-slate-400 dark:text-slate-400 shrink-0">
                    <User className="h-3 w-3" />
                    <span>ผู้บันทึก: {r.userName}</span>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Pagination Bar */}
      {filteredRecords.length > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3 shadow-xs">
          <Pagination
            currentPage={currentPage}
            totalItems={filteredRecords.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={(newSize) => {
              setPageSize(newSize)
              setCurrentPage(1)
            }}
            pageSizeOptions={[5, 10, 20, 50]}
          />
        </div>
      )}

      {/* Modal ป๊อปอัปแสดงรายละเอียดเอกสารสโตร์ระดับบริหาร (เหมือนโมดัลคู่ค้า) */}
      {selectedRecord && (
        <IssueDetailModal
          record={selectedRecord}
          onClose={() => setSelectedRecord(null)}
          canApprove={canApprove}
          onApprove={handleApproveIssue}
          onReject={handleRejectIssue}
          onCancelIssue={handleCancelIssue}
          approving={approvingId === selectedRecord.rawId}
        />
      )}
    </div>
  )
}
