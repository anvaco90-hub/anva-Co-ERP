import { useState, useEffect, useMemo, Fragment } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import { formatBaht, formatThaiDate, thaiBahtText, getThaiDigitScale } from '../../lib/accounting'
import { createDefaultAccountingDateFilter, matchesAccountingDateFilter } from '../../lib/accountingDateFilter'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import SourceItemsBreakdown from '../../components/accounting/SourceItemsBreakdown'
import Pagination from '../../components/Pagination'
import SearchableSelect from '../../components/SearchableSelect'
import CurrencyInput from '../../components/CurrencyInput'
import {
  BookOpen, Plus, CheckCircle2, Lock, AlertCircle, ChevronDown, ChevronRight,
  Search, Filter, RefreshCw, FileText, Check, Trash2, Calendar, Building2,
  Eye, X, Printer, ExternalLink, Calculator, Tag, MessageSquare, Layers, Scale, Receipt
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { requireWrite } from '../../lib/permissions'

export default function JournalEntriesPage() {
  const { profile } = useAuth()
  const outletCtx = useOutletContext() || {}
  const [localDateFilter, setLocalDateFilter] = useState(createDefaultAccountingDateFilter)
  const dateFilter = outletCtx.dateFilter || localDateFilter
  const setDateFilter = outletCtx.setDateFilter || setLocalDateFilter

  const [entries, setEntries] = useState([])
  const [coaList, setCoaList] = useState([])
  const [projects, setProjects] = useState([])
  const [contacts, setContacts] = useState([])
  const [loading, setLoading] = useState(true)
  const [expandedId, setExpandedId] = useState(null)
  const [selectedEntryDetail, setSelectedEntryDetail] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL') // 'ALL' | 'รอดำเนินการ' | 'อนุมัติแล้ว'
  const [refTypeFilter, setRefTypeFilter] = useState('ALL')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(15) // 10 | 15 | 30 | 50
  const [showManualModal, setShowManualModal] = useState(false)
  const [actionLoading, setActionLoading] = useState(null)
  const [toastMsg, setToastMsg] = useState({ text: '', type: '' })

  const loadData = async () => {
    setLoading(true)
    try {
      const [jvRes, coaRes, prjRes, cntRes] = await Promise.all([
        fetchAll(() => supabase
          .from('journal_entries')
          .select(`
            *,
            projects(id, project_code, project_name),
            journal_entry_lines(
              id, account_id, contact_id, debit, credit, line_description,
              chart_of_accounts(account_code, account_name, account_name_th, account_name_en, account_category)
            )
          `)
          .order('entry_date', { ascending: false })
          .order('created_at', { ascending: false })
          .order('entry_no', { ascending: false })),
        supabase.from('chart_of_accounts').select('*').eq('is_active', true).order('account_code'),
        supabase.from('projects').select('id, project_code, project_name').order('project_code'),
        supabase.from('contacts').select('id, company_name, contact_type').order('company_name'),
      ])

      const cntMap = new Map((cntRes.data || []).map((c) => [c.id, c]))
      const enrichedEntries = (jvRes.data || []).map((e) => ({
        ...e,
        journal_entry_lines: (e.journal_entry_lines || []).map((l) => ({
          ...l,
          contacts: l.contact_id ? cntMap.get(l.contact_id) || null : null,
        })),
      }))

      setEntries(enrichedEntries)
      setCoaList(coaRes.data || [])
      setProjects(prjRes.data || [])
      setContacts(cntRes.data || [])
    } catch (err) {
      console.error('Error loading Journal Entries:', err)
      setToastMsg({ text: 'ไม่สามารถโหลดข้อมูลสมุดรายวันได้', type: 'error' })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  // Action: Approve Entry (Lock and Post to GL)
  const handleApproveEntry = async (entry) => {
    if (!requireWrite(profile?.role, 'accounting')) return
    setActionLoading(entry.id)
    setToastMsg({ text: '', type: '' })
    try {
      const { error } = await supabase
        .from('journal_entries')
        .update({
          accounting_status: 'อนุมัติแล้ว',
          approved_at: new Date().toISOString(),
        })
        .eq('id', entry.id)

      if (error) throw error

      setToastMsg({ text: `อนุมัติลงบัญชีรายการ ${entry.entry_no} เรียบร้อยแล้ว`, type: 'success' })
      loadData()
    } catch (err) {
      console.error('Error approving entry:', err)
      setToastMsg({
        text: err.message || 'ไม่สามารถอนุมัติได้ (ตรวจสอบความสมดุลเดบิต-เครดิต)',
        type: 'error',
      })
    } finally {
      setActionLoading(null)
    }
  }

  // Filter entries
  const dateScopedEntries = useMemo(
    () => entries.filter((e) => matchesAccountingDateFilter(e.entry_date, dateFilter)),
    [entries, dateFilter]
  )

  const filteredEntries = dateScopedEntries.filter((e) => {
    if (statusFilter !== 'ALL' && e.accounting_status !== statusFilter) return false
    if (refTypeFilter !== 'ALL' && e.reference_type !== refTypeFilter) return false
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase()
      const matchNo = (e.entry_no || '').toLowerCase().includes(q)
      const matchDesc = (e.description || '').toLowerCase().includes(q)
      const matchPrj = (e.projects?.project_code || '').toLowerCase().includes(q) ||
        (e.projects?.project_name || '').toLowerCase().includes(q)
      const matchLines = (e.journal_entry_lines || []).some((l) =>
        (l.chart_of_accounts?.account_name_th || '').toLowerCase().includes(q) ||
        (l.chart_of_accounts?.account_code || '').toLowerCase().includes(q)
      )
      return matchNo || matchDesc || matchPrj || matchLines
    }
    return true
  })

  // รีเซ็ตหน้ากลับไปหน้าที่ 1 เมื่อตัวกรองหรือคำค้นหาเปลี่ยน
  useEffect(() => {
    setCurrentPage(1)
  }, [searchQuery, statusFilter, refTypeFilter, dateFilter])

  // คำนวณรายการเฉพาะหน้าปัจจุบัน
  const paginatedEntries = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filteredEntries.slice(start, start + pageSize)
  }, [filteredEntries, currentPage, pageSize])

  // Calculations for summary stats
  const totalApproved = dateScopedEntries.filter((e) => e.accounting_status === 'อนุมัติแล้ว').length
  const totalPending = dateScopedEntries.filter((e) => e.accounting_status === 'รอดำเนินการ').length
  // cancelled JVs keep their lines for history but must not count toward the debit total
  const grandDebit = filteredEntries.reduce((sum, e) => {
    if (e.accounting_status === 'ยกเลิก') return sum
    const lines = e.journal_entry_lines || []
    return sum + lines.reduce((s, l) => s + Number(l.debit || 0), 0)
  }, 0)

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-xl border border-steel-200 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
              <BookOpen className="h-4 w-4" />
            </span>
            <h1 className="text-xl font-bold text-ink">
              สมุดรายวันและตรวจสอบเอกสารบัญชี (Journal Entries & Accounting Approval)
            </h1>
          </div>
          <p className="text-xs text-steel-500 mt-1">
            ศูนย์ตรวจสอบความถูกต้องของรายการบัญชีคู่ (Double-Entry Bookkeeping) และอนุมัติผ่านรายการทั่วไป
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => requireWrite(profile?.role, 'accounting') && setShowManualModal(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-sky-700 text-white rounded-lg text-xs font-bold hover:bg-sky-800 shadow transition"
          >
            <Plus className="h-4 w-4" />
            สร้างสมุดรายวันทั่วไป (Manual JV)
          </button>
        </div>
      </div>

      {toastMsg.text && (
        <div
          className={`p-3 rounded-lg text-xs font-semibold flex items-center justify-between animate-in fade-in ${toastMsg.type === 'success'
            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
            : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
        >
          <span>{toastMsg.text}</span>
          <button onClick={() => setToastMsg({ text: '', type: '' })} className="text-xs"></button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <div className="p-3.5 bg-white rounded-xl border border-steel-200 shadow-sm">
          <div className="text-[11px] text-steel-500 font-medium">รายการทั้งหมดในระบบ</div>
          <div className="text-lg font-bold text-ink font-mono mt-0.5">{entries.length} รายการ</div>
        </div>
        <div className="p-3.5 bg-amber-50 rounded-xl border border-amber-200 shadow-sm">
          <div className="text-[11px] text-amber-700 font-medium">รอดำเนินการตรวจสอบ (Pending)</div>
          <div className="text-lg font-bold text-amber-800 font-mono mt-0.5">{totalPending} รายการ</div>
        </div>
        <div className="p-3.5 bg-emerald-50 rounded-xl border border-emerald-200 shadow-sm">
          <div className="text-[11px] text-emerald-700 font-medium">อนุมัติลงบัญชีแล้ว (Posted)</div>
          <div className="text-lg font-bold text-emerald-800 font-mono mt-0.5">{totalApproved} รายการ</div>
        </div>
        <div className="p-3.5 bg-sky-50 rounded-xl border border-sky-200 shadow-sm">
          <div className="text-[11px] text-sky-700 font-medium">ยอดเดบิตรวมในมุมมองนี้</div>
          <div className="text-lg font-bold text-sky-800 font-sans tabular-nums mt-0.5">{formatBaht(grandDebit)}</div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-xl border border-steel-200 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          {/* Search */}
          <div className="relative min-w-[240px]">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-steel-400" />
            <input
              type="text"
              placeholder="ค้นหาเลขที่ JV, คำอธิบาย, โครงการ..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-steel-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-sky-500"
            />
          </div>

          {/* Status Filter Buttons with Independent Frames and Active State Colors */}
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <button
              onClick={() => setStatusFilter('ALL')}
              className={`px-3 py-1.5 rounded-xl border transition shadow-2xs ${
                statusFilter === 'ALL'
                  ? 'border-sky-800 bg-sky-700 text-white shadow-sm font-bold ring-2 ring-sky-500/20'
                  : 'border-steel-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-steel-700 dark:text-slate-300 hover:border-sky-400 hover:text-sky-800'
              }`}
            >
              ทั้งหมด
            </button>
            <button
              onClick={() => setStatusFilter('รอดำเนินการ')}
              className={`px-3 py-1.5 rounded-xl border transition shadow-2xs ${
                statusFilter === 'รอดำเนินการ'
                  ? 'border-amber-600 bg-amber-500 text-white shadow-sm font-bold ring-2 ring-amber-500/20'
                  : 'border-amber-300/80 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100'
              }`}
            >
              รอดำเนินการ ({totalPending})
            </button>
            <button
              onClick={() => setStatusFilter('อนุมัติแล้ว')}
              className={`px-3 py-1.5 rounded-xl border transition shadow-2xs ${
                statusFilter === 'อนุมัติแล้ว'
                  ? 'border-emerald-700 bg-emerald-600 text-white shadow-sm font-bold ring-2 ring-emerald-500/20'
                  : 'border-emerald-300/80 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100'
              }`}
            >
              อนุมัติแล้ว ({totalApproved})
            </button>
          </div>

          {/* Type Filter */}
          <div className="min-w-[220px]">
            <SearchableSelect
              value={refTypeFilter}
              onChange={(val) => setRefTypeFilter(val)}
              size="sm"
              options={[
                { value: 'ALL', label: 'ประเภทเอกสาร: ทั้งหมด' },
                { value: 'INV', label: 'INV - ขายและลูกหนี้', badge: 'INV' },
                { value: 'RI', label: 'RI - รับวัสดุเข้าสโตร์', badge: 'RI' },
                { value: 'ISS', label: 'ISS - เบิกวัสดุเข้าโครงการ/หน้างาน', badge: 'ISS' },
                { value: 'ADJ', label: 'ADJ - คืนวัสดุ/ปรับปรุงสต็อก', badge: 'ADJ' },
                { value: 'EXP', label: 'EXP - ค่าใช้จ่าย', badge: 'EXP' },
                { value: 'RC', label: 'RC - รับชำระเงิน', badge: 'RC' },
                { value: 'PAY', label: 'PAY - จ่ายชำระเงิน', badge: 'PAY' },
                { value: 'MANUAL', label: 'MANUAL - ปรับปรุงทั่วไป', badge: 'MANUAL' },
              ]}
            />
          </div>
        </div>

        <button
          onClick={loadData}
          disabled={loading}
          className="p-1.5 text-steel-500 hover:text-sky-700 rounded-lg border border-steel-200 hover:bg-steel-50 transition"
          title="รีเฟรชข้อมูล"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Date / Month / Year Filter */}
      <AccountingDateFilter
        value={dateFilter}
        onChange={setDateFilter}
        dateLabel="วันที่ลงบัญชี"
      />

      {/* Main Journal Table */}
      <div className="rounded-xl border border-steel-200 bg-white shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="table-auto w-full text-left text-xs text-steel-600">
            <thead className="bg-steel-50/80 text-steel-700 border-b border-steel-200 font-bold text-[11px]">
              <tr>
                <th className="w-8 px-3 py-2.5 text-center"></th>
                <th className="px-3 py-2.5 whitespace-nowrap">เลขที่ JV</th>
                <th className="px-3 py-2.5 whitespace-nowrap">วันที่เอกสาร</th>
                <th className="px-3 py-2.5 text-center whitespace-nowrap">ประเภท</th>
                <th className="px-3 py-2.5 whitespace-nowrap">เอกสารอ้างอิง</th>
                <th className="px-3 py-2.5 whitespace-nowrap">โครงการ (Cost Center)</th>
                <th className="px-3 py-2.5 min-w-[180px]">คำอธิบายรายการ</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap" title="ผลรวมเดบิตทุกบรรทัดของ JV (เท่ากับผลรวมเครดิตเมื่อสมดุล) ไม่ใช่ยอดของเอกสารต้นทาง เช่น JV ที่มีหลายบรรทัดเดบิตจะสูงกว่ายอด INV">เดบิต (Dr.)</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">เครดิต (Cr.)</th>
                <th className="px-3 py-2.5 text-center whitespace-nowrap">สถานะบัญชี</th>
                <th className="px-3 py-2.5 text-center whitespace-nowrap">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-steel-100">
              {loading ? (
                <tr>
                  <td colSpan="11" className="text-center py-12 text-steel-400">
                    กำลังโหลดข้อมูลสมุดรายวัน...
                  </td>
                </tr>
              ) : filteredEntries.length === 0 ? (
                <tr>
                  <td colSpan="11" className="text-center py-12 text-steel-400">
                    ไม่พบรายการสมุดรายวันตามเงื่อนไขที่เลือก
                  </td>
                </tr>
              ) : (
                paginatedEntries.map((entry) => {
                  const lines = entry.journal_entry_lines || []
                  const totalDr = lines.reduce((sum, l) => sum + Number(l.debit || 0), 0)
                  const totalCr = lines.reduce((sum, l) => sum + Number(l.credit || 0), 0)
                  const isBalanced = Math.abs(totalDr - totalCr) < 0.01 && totalDr > 0
                  const isExpanded = expandedId === entry.id
                  const isApproved = entry.accounting_status === 'อนุมัติแล้ว'
                  const isCancelled = entry.accounting_status === 'ยกเลิก'

                  // Extract reference doc from description or reference_id if available
                  const refDocDisplay = entry.reference_type === 'MANUAL'
                    ? '-'
                    : entry.reference_type

                  return (
                    <Fragment key={entry.id}>
                      <tr
                        onClick={() => setSelectedEntryDetail(entry)}
                        className={`hover:bg-sky-50/50 dark:hover:bg-slate-800/80 transition cursor-pointer group ${isExpanded ? 'bg-steel-50/70' : ''}`}
                        title="คลิกเพื่อดูรายละเอียดใบสำคัญรายวันทั้งหมด"
                      >
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setExpandedId(isExpanded ? null : entry.id)
                            }}
                            className="p-1 text-steel-400 hover:text-sky-700 transition cursor-pointer"
                          >
                            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 font-mono font-bold text-sky-800 whitespace-nowrap">
                          {entry.entry_no}
                        </td>
                        <td className="px-3 py-2.5 text-steel-700 whitespace-nowrap">
                          {formatThaiDate(entry.entry_date)}
                        </td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-steel-100 text-steel-700">
                            {entry.reference_type}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-steel-600 whitespace-nowrap">
                          {refDocDisplay}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {entry.projects?.project_code ? (
                            <Link
                              to={`/projects/${entry.project_id || entry.projects.id}`}
                              onClick={(e) => e.stopPropagation()}
                              className="text-sky-700 hover:text-sky-900 hover:underline font-semibold inline-flex items-center gap-1"
                              title={`[${entry.projects.project_code}] ${entry.projects.project_name || ''}`}
                            >
                              <Building2 className="h-3 w-3 text-sky-500 shrink-0" />
                              <span>[{entry.projects.project_code}]</span>
                            </Link>
                          ) : (
                            <span className="text-steel-400">ส่วนกลางบริษัท</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-ink min-w-[180px] max-w-xs truncate" title={entry.description}>
                          {entry.description}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold text-ink whitespace-nowrap tabular-nums">
                          {formatBaht(totalDr)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold text-ink whitespace-nowrap tabular-nums">
                          {formatBaht(totalCr)}
                        </td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          {isApproved ? (
                            <span className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 text-[10px] px-2.5 py-0.5 rounded-full font-bold">
                              <Lock className="h-3 w-3" /> อนุมัติแล้ว
                            </span>
                          ) : isCancelled ? (
                            <span className="inline-flex items-center gap-1 bg-rose-100 text-rose-800 text-[10px] px-2.5 py-0.5 rounded-full font-bold">
                              ยกเลิก
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 bg-amber-100 text-amber-800 text-[10px] px-2.5 py-0.5 rounded-full font-bold">
                              <AlertCircle className="h-3 w-3" /> รอดำเนินการ
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setSelectedEntryDetail(entry)
                              }}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-700 hover:text-sky-600 hover:border-sky-200 transition cursor-pointer"
                              title="ดูรายละเอียดใบสำคัญรายวันทั้งหมด"
                              aria-label="ดูรายละเอียดใบสำคัญรายวันทั้งหมด"
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setExpandedId(isExpanded ? null : entry.id)
                              }}
                              className="text-steel-600 hover:text-sky-900 font-semibold text-[11px] underline cursor-pointer"
                            >
                              {isExpanded ? 'ย่อ' : 'ผัง'}
                            </button>
                            {!isApproved && !isCancelled && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleApproveEntry(entry)
                                }}
                                disabled={actionLoading === entry.id || !isBalanced}
                                title={isBalanced ? 'อนุมัติลงบัญชีและล็อกรายการ' : 'ยอดเดบิตและเครดิตไม่สมดุล'}
                                className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-600 text-white rounded text-[11px] font-bold hover:bg-emerald-700 disabled:opacity-40 transition shadow-xs cursor-pointer"
                              >
                                <Check className="h-3 w-3" />
                                {actionLoading === entry.id ? 'กำลังบันทึก...' : 'อนุมัติ'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Expandable Line-by-Line Double Entry Details */}
                      {isExpanded && (
                        <tr className="bg-steel-50/70">
                          <td colSpan="11" className="p-4">
                            <div className="bg-white rounded-xl border border-steel-200 p-3.5 shadow-sm space-y-2">
                              <div className="flex items-center justify-between border-b border-steel-100 pb-2 text-xs font-bold">
                                <span className="text-steel-800 flex items-center gap-1.5">
                                  <FileText className="h-3.5 w-3.5 text-sky-700" />
                                  คู่บัญชีแยกประเภท (Double-Entry Line Items)
                                </span>
                                <span className={isBalanced ? 'text-emerald-700 flex items-center gap-1 text-[11px]' : 'text-rose-700 font-bold text-[11px]'}>
                                  {isBalanced ? (
                                    <>
                                      <CheckCircle2 className="h-3.5 w-3.5" />
                                      เดบิตและเครดิตสมดุลสมบูรณ์ (Balanced)
                                    </>
                                  ) : (
                                    'ยอดเดบิตและเครดิตไม่สมดุล (Unbalanced)'
                                  )}
                                </span>
                              </div>

                              <table className="table-auto w-full text-left text-xs">
                                <thead>
                                  <tr className="text-steel-600 border-b border-steel-200 text-[11px] font-bold">
                                    <th className="py-2 px-2 whitespace-nowrap">รหัสบัญชี</th>
                                    <th className="py-2 px-2 min-w-[160px]">ชื่อบัญชี (Account Name)</th>
                                    <th className="py-2 px-2 whitespace-nowrap">คู่ค้า / ลูกค้า</th>
                                    <th className="py-2 px-2 min-w-[140px]">คำอธิบายบรรทัด</th>
                                    <th className="py-2 px-2 text-right whitespace-nowrap">เดบิต (Dr.)</th>
                                    <th className="py-2 px-2 text-right whitespace-nowrap">เครดิต (Cr.)</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-steel-100">
                                  {lines.map((l) => (
                                    <tr key={l.id} className="hover:bg-steel-50/60 transition">
                                      <td className="py-2 px-2 font-mono font-bold text-sky-800 whitespace-nowrap">
                                        {l.chart_of_accounts?.account_code}
                                      </td>
                                      <td className="py-2 px-2 text-steel-800 font-semibold">
                                        {l.chart_of_accounts?.account_name_th || l.chart_of_accounts?.account_name || l.chart_of_accounts?.account_name_en || '-'}
                                      </td>
                                      <td className="py-2 px-2 text-steel-600 text-[11px] whitespace-nowrap">
                                        {l.contacts?.company_name || '-'}
                                      </td>
                                      <td className="py-2 px-2 text-steel-500 text-[11px]">
                                        {l.line_description || '-'}
                                      </td>
                                      <td className="py-2 px-2 text-right font-mono font-bold text-ink whitespace-nowrap tabular-nums">
                                        {Number(l.debit) > 0 ? formatBaht(l.debit) : '-'}
                                      </td>
                                      <td className="py-2 px-2 text-right font-mono font-bold text-ink whitespace-nowrap tabular-nums">
                                        {Number(l.credit) > 0 ? formatBaht(l.credit) : '-'}
                                      </td>
                                    </tr>
                                  ))}
                                  <tr className="font-bold border-t-2 border-steel-200 bg-steel-50/60">
                                    <td colSpan="4" className="py-2.5 px-2 text-right text-steel-700">
                                      ยอดรวมทั้งสิ้น (Total):
                                    </td>
                                    <td className="py-2.5 px-2 text-right font-mono text-ink whitespace-nowrap tabular-nums">
                                      {formatBaht(totalDr)}
                                    </td>
                                    <td className="py-2.5 px-2 text-right font-mono text-ink whitespace-nowrap tabular-nums">
                                      {formatBaht(totalCr)}
                                    </td>
                                  </tr>
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {/* แถบเปลี่ยนหน้า (Pagination < 1 2 3 4 5 6 >) */}
        {!loading && filteredEntries.length > 0 && (
          <div className="border-t border-steel-200 bg-white px-4 py-3">
            <Pagination
              currentPage={currentPage}
              totalItems={filteredEntries.length}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(newSize) => {
                setPageSize(newSize)
                setCurrentPage(1)
              }}
              pageSizeOptions={[10, 15, 30, 50]}
            />
          </div>
        )}
      </div>

      {/* Modal: View Full Journal Entry Detail */}
      {selectedEntryDetail && (() => {
        const entry = selectedEntryDetail
        const lines = entry.journal_entry_lines || []
        const totalDr = lines.reduce((sum, l) => sum + Number(l.debit || 0), 0)
        const totalCr = lines.reduce((sum, l) => sum + Number(l.credit || 0), 0)
        const isBalanced = Math.abs(totalDr - totalCr) < 0.01 && totalDr > 0
        const isApproved = entry.accounting_status === 'อนุมัติแล้ว'
        const isCancelled = entry.accounting_status === 'ยกเลิก'

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
            <div className="w-full max-w-3xl rounded-2xl bg-white dark:bg-slate-900 border border-steel-200 dark:border-slate-800 shadow-2xl overflow-hidden p-6 space-y-5 animate-in zoom-in-95 max-h-[90vh] overflow-y-auto">
              {/* Header */}
              <div className="flex items-start justify-between border-b border-steel-100 dark:border-slate-800 pb-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-100 dark:bg-sky-950/80 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                    <BookOpen className="h-6 w-6" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-bold text-base text-steel-900 dark:text-slate-100">
                        ใบสำคัญรายวันทั่วไป (Journal Voucher)
                      </h3>
                      <span className="font-mono text-xs font-bold bg-sky-50 dark:bg-sky-950 border border-sky-300 dark:border-sky-700 text-sky-800 dark:text-sky-300 px-2.5 py-0.5 rounded-lg">
                        {entry.entry_no}
                      </span>
                      <span className="font-mono text-xs font-bold bg-steel-100 dark:bg-slate-800 text-steel-700 dark:text-slate-300 px-2 py-0.5 rounded-lg">
                        {entry.reference_type}
                      </span>
                    </div>
                    <p className="text-xs text-steel-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                      <Calendar className="h-3 w-3 text-steel-400" />
                      <span>วันที่เอกสาร: {formatThaiDate(entry.entry_date)}</span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedEntryDetail(null)}
                  className="rounded-lg p-1.5 text-steel-400 hover:text-steel-600 dark:hover:text-slate-200 hover:bg-steel-100 dark:hover:bg-slate-800 transition cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* 2x2 Layout Meta Info according to modern-erp-design */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
                {/* Box 1: Document Info */}
                <div className="p-3.5 rounded-xl border border-steel-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-1.5">
                  <span className="text-[10px] font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-sky-600" />
                    <span>ข้อมูลเอกสาร (Document Info)</span>
                  </span>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-slate-500">เลขที่เอกสาร:</span>
                    <span className="font-mono font-bold text-sky-800 dark:text-sky-400">{entry.entry_no}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">วันที่ผ่านรายการ:</span>
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{formatThaiDate(entry.entry_date)}</span>
                  </div>
                </div>

                {/* Box 2: Type & Status */}
                <div className="p-3.5 rounded-xl border border-steel-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-1.5">
                  <span className="text-[10px] font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-sky-600" />
                    <span>ประเภท &amp; สถานะ (Type &amp; Status)</span>
                  </span>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-slate-500">ประเภทสมุดรายวัน:</span>
                    <span className="font-mono font-bold text-slate-800 dark:text-slate-200 bg-steel-200/60 dark:bg-slate-700 px-2 py-0.5 rounded text-[11px]">
                      {entry.reference_type || 'MANUAL'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">สถานะการลงบัญชี:</span>
                    <div>
                      {isApproved ? (
                        <span className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 text-[11px] px-2.5 py-0.5 rounded-full font-bold border border-emerald-300">
                          <Lock className="h-3 w-3" /> อนุมัติแล้ว
                        </span>
                      ) : isCancelled ? (
                        <span className="inline-flex items-center gap-1 bg-rose-100 text-rose-800 text-[11px] px-2.5 py-0.5 rounded-full font-bold border border-rose-300">
                          ยกเลิก
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 bg-amber-100 text-amber-800 text-[11px] px-2.5 py-0.5 rounded-full font-bold border border-amber-300">
                          <AlertCircle className="h-3 w-3" /> รอดำเนินการ
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Box 3: Cost Center & Entity */}
                <div className="p-3.5 rounded-xl border border-steel-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-1.5">
                  <span className="text-[10px] font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-sky-600" />
                    <span>โครงการ &amp; ศูนย์ต้นทุน (Cost Center)</span>
                  </span>
                  <div className="pt-1">
                    {entry.projects ? (
                      <Link
                        to={`/projects/${entry.project_id || entry.projects.id}`}
                        className="font-bold text-sky-700 dark:text-sky-400 hover:underline inline-flex items-center gap-1"
                      >
                        <Building2 className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                        <span>[{entry.projects.project_code}] {entry.projects.project_name}</span>
                      </Link>
                    ) : (
                      <span className="text-slate-600 dark:text-slate-300 font-semibold">ส่วนกลางบริษัท (Overhead)</span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    แหล่งที่มา: <span className="font-mono">{entry.source_module || 'manual'}</span>
                  </div>
                </div>

                {/* Box 4: Balance & Audit */}
                <div className="p-3.5 rounded-xl border border-steel-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-1.5">
                  <span className="text-[10px] font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5">
                    <Scale className="w-3.5 h-3.5 text-sky-600" />
                    <span>ดุลบัญชีแยกประเภท (Double-Entry Balance)</span>
                  </span>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-slate-500">ยอดรวมเดบิต / เครดิต:</span>
                    <div className="text-right">
                      <span className="font-sans tabular-nums font-bold text-ink dark:text-white block">{formatBaht(totalDr)}</span>
                      {totalDr > 0 && (
                        <span className="text-[10px] text-sky-700 dark:text-sky-400 font-bold block">
                          {getThaiDigitScale(totalDr).scaleName}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">สถานะความสมดุล:</span>
                    <span className={`text-[11px] font-bold px-2 py-0.5 rounded ${isBalanced ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}`}>
                      {isBalanced ? '✓ Dr = Cr สมดุล' : '✗ ไม่สมดุล'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Narration Box */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 p-3.5 text-xs">
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
                  คำอธิบายรายการ (Description / Narration):
                </span>
                <div className="font-semibold text-slate-900 dark:text-slate-100 text-sm">
                  {entry.description || '-'}
                </div>
              </div>

              {/* Source Document Items Breakdown */}
              <SourceItemsBreakdown
                sourceType={entry.reference_type}
                sourceId={entry.reference_id}
                title="ที่มาของยอดเงิน (รายการสินค้า / ค่าใช้จ่ายต้นทาง)"
              />

              {/* Double Entry Lines Table */}
              <div className="rounded-xl border border-steel-200 dark:border-slate-800 overflow-hidden shadow-2xs">
                <table className="w-full text-xs text-left">
                  <thead className="bg-steel-50/90 dark:bg-slate-800 text-steel-700 dark:text-slate-200 font-bold border-b border-steel-200 dark:border-slate-700">
                    <tr>
                      <th className="py-2.5 px-3 w-12 text-center">ลำดับ</th>
                      <th className="py-2.5 px-3 w-28 whitespace-nowrap">รหัสบัญชี</th>
                      <th className="py-2.5 px-3 min-w-[180px]">ชื่อบัญชีแยกประเภท</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">คู่ค้า / แผนก</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap w-28">เดบิต (Dr.)</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap w-28">เครดิต (Cr.)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-steel-100 dark:divide-slate-800">
                    {lines.map((l, idx) => (
                      <tr key={l.id || idx} className="hover:bg-steel-50/50 dark:hover:bg-slate-800/50">
                        <td className="py-2.5 px-3 text-center text-steel-400 font-mono">{idx + 1}</td>
                        <td className="py-2.5 px-3 font-mono font-bold text-sky-800 dark:text-sky-400 whitespace-nowrap">
                          {l.chart_of_accounts?.account_code || l.account_code || '-'}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">
                          <div>{l.chart_of_accounts?.account_name_th || l.chart_of_accounts?.account_name || l.chart_of_accounts?.account_name_en || '-'}</div>
                          {l.line_description && (
                            <div className="text-[11px] text-slate-400">{l.line_description}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400 text-[11px] whitespace-nowrap">
                          {l.contacts?.company_name || '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                          {Number(l.debit) > 0 ? formatBaht(l.debit) : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                          {Number(l.credit) > 0 ? formatBaht(l.credit) : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-steel-50/80 dark:bg-slate-800 font-bold border-t-2 border-steel-200 dark:border-slate-700">
                    <tr>
                      <td colSpan="4" className="py-2.5 px-3 text-right text-steel-700 dark:text-slate-300">
                        ยอดรวมทั้งสิ้น (Total):
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-emerald-800 dark:text-emerald-400 whitespace-nowrap tabular-nums text-sm">
                        {formatBaht(totalDr)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-emerald-800 dark:text-emerald-400 whitespace-nowrap tabular-nums text-sm">
                        {formatBaht(totalCr)}
                      </td>
                    </tr>
                    {totalDr > 0 && (
                      <tr className="bg-sky-50/70 dark:bg-sky-950/40 text-[11px] text-sky-900 dark:text-sky-300 border-t border-sky-100 dark:border-sky-900/50">
                        <td colSpan="6" className="py-2 px-3 text-right font-semibold">
                          จำนวนเงินตัวอักษร: <span className="font-bold underline">{thaiBahtText(totalDr)}</span> ({getThaiDigitScale(totalDr).scaleName})
                        </td>
                      </tr>
                    )}
                  </tfoot>
                </table>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-between border-t border-steel-100 dark:border-slate-800 pt-4">
                <div className="text-xs text-slate-400">
                  รหัสอ้างอิง: <span className="font-mono font-bold text-slate-600 dark:text-slate-300">{entry.id?.slice(0, 8)}</span>
                </div>
                <div className="flex items-center gap-2">
                  {!isApproved && !isCancelled && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = entry
                        setSelectedEntryDetail(null)
                        handleApproveEntry(target)
                      }}
                      disabled={actionLoading === entry.id || !isBalanced}
                      className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-4 py-2 text-xs transition flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>อนุมัติลงบัญชี</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedEntryDetail(null)}
                    className="rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-950 font-bold px-4 py-2 text-xs transition cursor-pointer shadow-2xs"
                  >
                    ปิดหน้าต่าง
                  </button>
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {/* Modal: Create Manual JV */}
      {showManualModal && (
        <ManualJVModal
          isOpen={showManualModal}
          onClose={() => setShowManualModal(false)}
          onSuccess={() => {
            setShowManualModal(false)
            loadData()
            setToastMsg({ text: 'บันทึกสมุดรายวันทั่วไปสำเร็จ', type: 'success' })
          }}
          coaList={coaList}
          projects={projects}
          contacts={contacts}
        />
      )}
    </div>
  )
}

/**
 * Modal for Creating Manual Journal Entry (JV) with 2x2 Grid Layout and Unit/Quantity Breakdown
 */
function ManualJVModal({ isOpen, onClose, onSuccess, coaList = [], projects = [], contacts = [] }) {
  if (!isOpen) return null

  const today = new Date().toISOString().slice(0, 10)
  const defaultJvNo = `JV${today.replace(/-/g, '').slice(0, 6)}${Math.floor(1000 + Math.random() * 9000)}`

  const [entryNo, setEntryNo] = useState(defaultJvNo)
  const [entryDate, setEntryDate] = useState(today)
  const [referenceType, setReferenceType] = useState('JV') // 'JV' | 'RV' | 'PV' | 'AP' | 'AR'
  const [projectId, setProjectId] = useState('')
  const [contactId, setContactId] = useState('')
  const [description, setDescription] = useState('')
  const [showExtendedMemo, setShowExtendedMemo] = useState(false)
  const [extendedMemo, setExtendedMemo] = useState('')
  const [showUnitsMode, setShowUnitsMode] = useState(false)

  const [lines, setLines] = useState([
    {
      account_id: coaList[0]?.id || '',
      contact_id: '',
      qty: '',
      unit: 'ชิ้น',
      unit_price: '',
      debit: '',
      credit: '',
      show_desc: false,
      line_description: '',
    },
    {
      account_id: coaList[1]?.id || '',
      contact_id: '',
      qty: '',
      unit: 'ชิ้น',
      unit_price: '',
      debit: '',
      credit: '',
      show_desc: false,
      line_description: '',
    },
  ])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const handleRefreshJvNo = () => {
    const ym = entryDate.replace(/-/g, '').slice(0, 6)
    const rand = Math.floor(1000 + Math.random() * 9000)
    setEntryNo(`${referenceType}${ym}${rand}`)
  }

  const handleAddLine = () => {
    setLines([
      ...lines,
      {
        account_id: coaList[0]?.id || '',
        contact_id: '',
        qty: '',
        unit: 'ชิ้น',
        unit_price: '',
        debit: '',
        credit: '',
        show_desc: false,
        line_description: '',
      },
    ])
  }

  const handleRemoveLine = (idx) => {
    if (lines.length <= 2) return
    setLines(lines.filter((_, i) => i !== idx))
  }

  const handleLineChange = (idx, field, val) => {
    const updated = [...lines]
    updated[idx][field] = val

    // Exclusive Debit / Credit check
    if (field === 'debit' && val !== '') {
      updated[idx].credit = ''
    } else if (field === 'credit' && val !== '') {
      updated[idx].debit = ''
    }

    // Auto-calculate from Qty * Unit Price if entered
    if ((field === 'qty' || field === 'unit_price') && updated[idx].qty && updated[idx].unit_price) {
      const calcTotal = (Number(updated[idx].qty) || 0) * (Number(updated[idx].unit_price) || 0)
      if (calcTotal > 0) {
        if (Number(updated[idx].debit) > 0 || (!updated[idx].debit && !updated[idx].credit)) {
          updated[idx].debit = calcTotal.toFixed(2)
          updated[idx].credit = ''
        } else if (Number(updated[idx].credit) > 0) {
          updated[idx].credit = calcTotal.toFixed(2)
          updated[idx].debit = ''
        }
      }
    }

    setLines(updated)
  }

  const handleApplyCalc = (idx, targetSide) => {
    const updated = [...lines]
    const q = Number(updated[idx].qty) || 0
    const p = Number(updated[idx].unit_price) || 0
    const amt = (q * p).toFixed(2)
    if (targetSide === 'debit') {
      updated[idx].debit = amt
      updated[idx].credit = ''
    } else {
      updated[idx].credit = amt
      updated[idx].debit = ''
    }
    setLines(updated)
  }

  const totalDr = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0)
  const totalCr = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0)
  const diff = Math.round(Math.abs(totalDr - totalCr) * 100) / 100
  const isBalanced = diff === 0 && totalDr > 0

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')

    if (!description.trim()) {
      return setError('กรุณาระบุคำอธิบายรายการสมุดรายวัน')
    }
    if (!isBalanced) {
      return setError(`ยอดเดบิตและเครดิตไม่สมดุล (ผลต่าง ${formatBaht(diff)})`)
    }

    setSaving(true)
    try {
      // 1. Insert header
      const fullDescription = extendedMemo.trim()
        ? `${description.trim()} | บันทึกเพิ่มเติม: ${extendedMemo.trim()}`
        : description.trim()

      const { data: header, error: headerErr } = await supabase
        .from('journal_entries')
        .insert({
          entry_no: entryNo.trim(),
          entry_date: entryDate,
          reference_type: referenceType,
          project_id: projectId || null,
          description: fullDescription,
          accounting_status: 'รอดำเนินการ',
          source_module: 'manual',
        })
        .select()
        .single()

      if (headerErr) throw headerErr

      // 2. Insert lines
      const lineRows = lines
        .filter((l) => (Number(l.debit) || 0) > 0 || (Number(l.credit) || 0) > 0)
        .map((l) => {
          let lineDesc = l.line_description ? l.line_description.trim() : description.trim()
          if (l.qty && l.unit_price) {
            const unitTag = `[${l.qty} ${l.unit || 'หน่วย'} @ ${Number(l.unit_price).toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.]`
            lineDesc = `${unitTag} ${lineDesc}`
          }

          return {
            journal_entry_id: header.id,
            account_id: l.account_id,
            contact_id: l.contact_id || contactId || null,
            debit: Number(l.debit) || 0,
            credit: Number(l.credit) || 0,
            line_description: lineDesc,
          }
        })

      const { error: linesErr } = await supabase.from('journal_entry_lines').insert(lineRows)
      if (linesErr) throw linesErr

      onSuccess()
    } catch (err) {
      console.error('Error creating Manual JV:', err)
      setError(err.message || 'บันทึกสมุดรายวันไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto animate-in fade-in">
      <div className="w-full max-w-5xl rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-steel-200 dark:border-slate-800 my-6 flex flex-col max-h-[92vh] overflow-hidden">
        {/* Header Bar */}
        <div className="px-6 py-4 bg-gradient-to-r from-slate-900 via-sky-950 to-slate-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-sky-300">
              <BookOpen className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-white">
                  สร้างใบสำคัญรายวันทั่วไป (General Journal Voucher)
                </h3>
                <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-sky-500/30 text-sky-300 border border-sky-400/30">
                  {referenceType}
                </span>
              </div>
              <p className="text-xs text-steel-300">
                บันทึกรายการปรับปรุงบัญชี รายการเปิดงวด หรือโอนปิดบัญชีตามมาตรฐานบัญชีคู่
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-steel-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body Form */}
        <form onSubmit={handleSubmit} className="p-6 pb-40 overflow-y-auto space-y-4 text-xs text-steel-700 dark:text-slate-300">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Section 1: 2x2 Grid Layout according to modern-erp-design */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* Box 1 (Top Left): Document Info */}
            <div className="p-4 rounded-xl border border-steel-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-3 shadow-2xs">
              <div className="text-[11px] font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5 border-b border-steel-200/60 dark:border-slate-700 pb-1.5">
                <FileText className="w-3.5 h-3.5 text-sky-600" />
                <span>1. ข้อมูลเลขที่ &amp; วันที่เอกสาร (Document Info)</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-bold text-steel-700 dark:text-slate-300 block mb-1">
                    เลขที่สมุดรายวัน (JV No.) *
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      required
                      value={entryNo}
                      onChange={(e) => setEntryNo(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-steel-300 dark:border-slate-700 rounded-lg font-mono font-bold text-ink dark:text-white bg-white dark:bg-slate-800 focus:ring-1 focus:ring-sky-500"
                    />
                    <button
                      type="button"
                      onClick={handleRefreshJvNo}
                      title="สุ่มเลขที่ใหม่"
                      className="absolute right-2 top-2 text-steel-400 hover:text-sky-600 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div>
                  <label className="font-bold text-steel-700 dark:text-slate-300 block mb-1">
                    วันที่ผ่านรายการ *
                  </label>
                  <input
                    type="date"
                    required
                    value={entryDate}
                    onChange={(e) => setEntryDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-steel-300 dark:border-slate-700 rounded-lg text-ink dark:text-white bg-white dark:bg-slate-800 focus:ring-1 focus:ring-sky-500"
                  />
                </div>
              </div>
            </div>

            {/* Box 2 (Top Right): Type & Status */}
            <div className="p-4 rounded-xl border border-steel-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-3 shadow-2xs">
              <div className="text-[11px] font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5 border-b border-steel-200/60 dark:border-slate-700 pb-1.5">
                <Layers className="w-3.5 h-3.5 text-sky-600" />
                <span>2. ประเภทสมุดรายวัน &amp; สถานะ (Type &amp; Status)</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-bold text-steel-700 dark:text-slate-300 block mb-1">
                    ประเภทสมุดรายวัน
                  </label>
                  <select
                    value={referenceType}
                    onChange={(e) => setReferenceType(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-steel-300 dark:border-slate-700 rounded-lg font-bold text-ink dark:text-white bg-white dark:bg-slate-800 focus:ring-1 focus:ring-sky-500"
                  >
                    <option value="JV">JV - สมุดรายวันทั่วไป (General)</option>
                    <option value="PV">PV - สมุดรายวันจ่าย (Payment)</option>
                    <option value="RV">RV - สมุดรายวันรับ (Receipt)</option>
                    <option value="AP">AP - สมุดรายวันซื้อ/เจ้าหนี้</option>
                    <option value="AR">AR - สมุดรายวันขาย/ลูกหนี้</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-steel-700 dark:text-slate-300 block mb-1">
                    สถานะการผ่านรายการ
                  </label>
                  <div className="pt-0.5">
                    <span className="inline-flex items-center gap-1 bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 px-2.5 py-1.5 rounded-lg font-bold border border-amber-300 dark:border-amber-800 w-full justify-center">
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>รอดำเนินการ (Draft)</span>
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Box 3 (Bottom Left): Project & Contact */}
            <div className="p-4 rounded-xl border border-steel-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-3 shadow-2xs">
              <div className="text-[11px] font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5 border-b border-steel-200/60 dark:border-slate-700 pb-1.5">
                <Building2 className="w-3.5 h-3.5 text-sky-600" />
                <span>3. ศูนย์ต้นทุน &amp; คู่ค้าหลัก (Cost Center &amp; Entity)</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-bold text-steel-700 dark:text-slate-300 block mb-1">
                    โครงการ (Project)
                  </label>
                  <SearchableSelect
                    value={projectId}
                    onChange={(val) => setProjectId(val)}
                    options={[
                      { value: '', label: 'ส่วนกลางบริษัท (Overhead)', badge: 'HQ' },
                      ...projects.map((p) => ({
                        value: p.id,
                        label: p.project_name,
                        badge: p.project_code,
                        keywords: `${p.project_code} ${p.project_name}`,
                      })),
                    ]}
                    placeholder="พิมพ์ค้นหาโครงการ..."
                    size="sm"
                  />
                </div>
                <div>
                  <label className="font-bold text-steel-700 dark:text-slate-300 block mb-1">
                    คู่ค้า / ผู้ติดต่อหลัก
                  </label>
                  <SearchableSelect
                    value={contactId}
                    onChange={(val) => setContactId(val)}
                    options={[
                      { value: '', label: '(ไม่ระบุคู่ค้าหลัก)' },
                      ...contacts.map((c) => ({
                        value: c.id,
                        label: c.company_name,
                        subLabel: c.contact_type || '',
                        keywords: `${c.company_name} ${c.contact_type || ''}`,
                      })),
                    ]}
                    placeholder="พิมพ์ค้นหาคู่ค้า..."
                    size="sm"
                  />
                </div>
              </div>
            </div>

            {/* Box 4 (Bottom Right): Balance Status & Totals */}
            <div className="p-4 rounded-xl border border-steel-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2 shadow-2xs">
              <div className="text-[11px] font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5 border-b border-steel-200/60 dark:border-slate-700 pb-1.5">
                <Scale className="w-3.5 h-3.5 text-sky-600" />
                <span>4. ตรวจสอบดุลบัญชี (Double-Entry Balance)</span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-center pt-0.5">
                <div className="p-2 rounded-lg bg-white dark:bg-slate-800 border border-steel-200 dark:border-slate-700 shadow-2xs">
                  <span className="text-[10px] text-steel-500 block">รวมเดบิต (Dr.)</span>
                  <span className="font-mono font-bold text-sky-800 dark:text-sky-300 text-sm tabular-nums block">
                    {formatBaht(totalDr)}
                  </span>
                  {totalDr > 0 && (
                    <span className="text-[9px] text-sky-700 dark:text-sky-400 font-bold block truncate mt-0.5" title={thaiBahtText(totalDr)}>
                      {getThaiDigitScale(totalDr).scaleName} · {thaiBahtText(totalDr)}
                    </span>
                  )}
                </div>
                <div className="p-2 rounded-lg bg-white dark:bg-slate-800 border border-steel-200 dark:border-slate-700 shadow-2xs">
                  <span className="text-[10px] text-steel-500 block">รวมเครดิต (Cr.)</span>
                  <span className="font-mono font-bold text-emerald-800 dark:text-emerald-300 text-sm tabular-nums block">
                    {formatBaht(totalCr)}
                  </span>
                  {totalCr > 0 && (
                    <span className="text-[9px] text-emerald-700 dark:text-emerald-400 font-bold block truncate mt-0.5" title={thaiBahtText(totalCr)}>
                      {getThaiDigitScale(totalCr).scaleName} · {thaiBahtText(totalCr)}
                    </span>
                  )}
                </div>
              </div>
              <div className="pt-0.5">
                {isBalanced ? (
                  <div className="p-1.5 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-bold text-[11px] text-center border border-emerald-300 dark:border-emerald-800 flex items-center justify-center gap-1.5 shadow-2xs">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>ดุลบัญชีสมดุลเรียบร้อย ({getThaiDigitScale(totalDr).scaleName} · {thaiBahtText(totalDr)})</span>
                  </div>
                ) : (
                  <div className="p-1.5 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 font-bold text-[11px] text-center border border-rose-300 dark:border-rose-800 flex flex-col items-center justify-center gap-0.5 shadow-2xs">
                    <div className="flex items-center gap-1">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>ผลต่าง: {formatBaht(diff)} บาท ({getThaiDigitScale(diff).scaleName})</span>
                    </div>
                    {diff > 0 && (
                      <span className="text-[9px] font-normal text-rose-700 dark:text-rose-400 truncate max-w-full">
                        {thaiBahtText(diff)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Section 2: Main Description with Expandable Sub-notes */}
          <div className="p-3.5 rounded-xl border border-steel-200 dark:border-slate-700 bg-white dark:bg-slate-800 space-y-2 shadow-2xs">
            <div className="flex items-center justify-between">
              <label className="font-bold text-steel-800 dark:text-slate-200 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-sky-600" />
                <span>คำอธิบายรายการ (Description / Narration) *</span>
              </label>
              <button
                type="button"
                onClick={() => setShowExtendedMemo(!showExtendedMemo)}
                className="text-[11px] font-bold text-sky-700 dark:text-sky-400 hover:underline flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>{showExtendedMemo ? 'ซ่อนหมายเหตุเพิ่มเติม' : '+ เขียนหมายเหตุเพิ่มเติม / บันทึกภายใน'}</span>
              </button>
            </div>
            <input
              type="text"
              required
              placeholder="ระบุวัตถุประสงค์ เช่น บันทึกปรับปรุงค่าใช้จ่ายค้างจ่ายสิ้นงวด, บันทึกดอกเบี้ยรับ, ปรับปรุงสต็อก..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 border border-steel-300 dark:border-slate-700 rounded-lg text-ink dark:text-white bg-white dark:bg-slate-800 focus:ring-1 focus:ring-sky-500 font-medium"
            />

            {showExtendedMemo && (
              <div className="pt-2 animate-in fade-in space-y-1">
                <label className="text-[11px] font-bold text-steel-500 dark:text-slate-400">
                  หมายเหตุภายใน / บันทึกผู้ตรวจสอบ (Internal Audit Notes):
                </label>
                <textarea
                  rows="2"
                  placeholder="เขียนรายละเอียดบันทึกเพิ่มเติม ข้อมูลการอนุมัติ หรือคำชี้แจงสำหรับผู้ตรวจสอบบัญชี..."
                  value={extendedMemo}
                  onChange={(e) => setExtendedMemo(e.target.value)}
                  className="w-full px-3 py-2 border border-steel-300 dark:border-slate-700 rounded-lg text-ink dark:text-white bg-steel-50/60 dark:bg-slate-900/60 focus:ring-1 focus:ring-sky-500 text-xs"
                />
              </div>
            )}
          </div>

          {/* Section 3: Double-Entry Lines Table with Quantity, Unit & Expandable Line Notes */}
          <div className="rounded-xl border border-steel-200 dark:border-slate-700 overflow-visible bg-white dark:bg-slate-800 shadow-2xs space-y-2 p-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-steel-100 dark:border-slate-700">
              <div className="flex items-center gap-2">
                <span className="font-bold text-steel-900 dark:text-white text-xs">
                  รายการคู่บัญชีแยกประเภท (Double-Entry Ledger Lines)
                </span>
                <span className="text-[10px] bg-sky-100 dark:bg-sky-950 text-sky-800 dark:text-sky-300 px-2 py-0.5 rounded font-mono font-bold">
                  {lines.length} แถว
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowUnitsMode(!showUnitsMode)}
                  className={`flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg font-bold border transition cursor-pointer ${
                    showUnitsMode
                      ? 'bg-amber-500 text-white border-amber-600 shadow-2xs'
                      : 'bg-white dark:bg-slate-800 text-steel-700 dark:text-slate-300 border-steel-300 dark:border-slate-600 hover:bg-steel-50'
                  }`}
                >
                  <Calculator className="w-3.5 h-3.5" />
                  <span>{showUnitsMode ? 'ซ่อนคอลัมน์หน่วย' : '+ แสดงช่องระบุหน่วย & ราคา/หน่วย'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleAddLine}
                  className="flex items-center gap-1 px-3 py-1 text-xs rounded-lg font-bold bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-300 dark:border-sky-800 hover:bg-sky-100 transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>เพิ่มคู่บัญชี</span>
                </button>
              </div>
            </div>

            <div className="space-y-2.5 pt-1">
              {lines.map((line, idx) => (
                <div
                  key={idx}
                  className="p-3.5 rounded-xl border border-steel-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 shadow-2xs space-y-3"
                >
                  {/* บรรทัดที่ 1 (แถวบน): ผังบัญชีแยกประเภทเต็มตา และคู่ค้า/แผนก ไม่โดนตัด ... */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                    {/* Account Code & Name (พื้นที่กว้าง 7 คอลัมน์) */}
                    <div className="md:col-span-7">
                      <label className="text-[11px] font-bold text-steel-700 dark:text-slate-300 block mb-1">
                        ผังบัญชีแยกประเภท *
                      </label>
                      <SearchableSelect
                        value={line.account_id}
                        onChange={(val) => handleLineChange(idx, 'account_id', val)}
                        options={coaList.map((acc) => {
                          const name = [acc.account_name_th, acc.account_name, acc.account_name_en]
                            .map((v) => (v && String(v).trim().toLowerCase() !== 'null' ? String(v).trim() : ''))
                            .find(Boolean) || ''
                          const category = (acc.account_category && String(acc.account_category).toLowerCase() !== 'null')
                            ? acc.account_category
                            : (acc.account_type && String(acc.account_type).toLowerCase() !== 'null' ? acc.account_type : '')
                          return {
                            value: acc.id,
                            label: name || acc.account_code,
                            badge: acc.account_code,
                            subLabel: category,
                            keywords: `${acc.account_code} ${name} ${category}`,
                          }
                        })}
                        placeholder="พิมพ์รหัส หรือค้นหาชื่อผังบัญชี..."
                        size="md"
                        placement="auto"
                      />
                    </div>

                    {/* Contact (พื้นที่กว้าง 5 คอลัมน์) */}
                    <div className="md:col-span-5">
                      <label className="text-[11px] font-bold text-steel-700 dark:text-slate-300 block mb-1">
                        คู่ค้า / แผนก (Entity / Sub-contact)
                      </label>
                      <SearchableSelect
                        value={line.contact_id}
                        onChange={(val) => handleLineChange(idx, 'contact_id', val)}
                        options={[
                          { value: '', label: '(ไม่ระบุคู่ค้า/แผนก)' },
                          ...contacts.map((c) => ({
                            value: c.id,
                            label: c.company_name,
                            subLabel: c.contact_type || '',
                            keywords: `${c.company_name} ${c.contact_type || ''}`,
                          })),
                        ]}
                        placeholder="พิมพ์ค้นหาคู่ค้า หรือแผนก..."
                        size="md"
                        placement="auto"
                      />
                    </div>
                  </div>

                  {/* บรรทัดที่ 2 (แถวล่าง): ยอดเงินเดบิต/เครดิต และจำนวน/หน่วย ไม่ทับซ้อนกับตัวเลือกด้านบน */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-2 border-t border-steel-100 dark:border-slate-700/60">
                    {/* Quantity & Unit (When Units Mode Active) */}
                    {showUnitsMode ? (
                      <>
                        <div className="md:col-span-5 grid grid-cols-3 gap-2">
                          <div>
                            <label className="text-[10px] font-bold text-steel-500 block mb-1">
                              จำนวน
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              placeholder="0"
                              value={line.qty}
                              onChange={(e) => handleLineChange(idx, 'qty', e.target.value)}
                              className="w-full px-2 py-1.5 text-xs border border-steel-300 dark:border-slate-600 rounded-lg text-center font-mono font-bold text-ink dark:text-white bg-white dark:bg-slate-800"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-bold text-steel-500 block mb-1">
                              หน่วย
                            </label>
                            <input
                              type="text"
                              placeholder="ชิ้น/ชุด"
                              value={line.unit}
                              onChange={(e) => handleLineChange(idx, 'unit', e.target.value)}
                              className="w-full px-2 py-1.5 text-xs border border-steel-300 dark:border-slate-600 rounded-lg text-center font-medium text-ink dark:text-white bg-white dark:bg-slate-800"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-bold text-steel-500 block mb-1">
                              ราคา/หน่วย
                            </label>
                            <CurrencyInput
                              value={line.unit_price}
                              onChange={(val) => handleLineChange(idx, 'unit_price', val)}
                              color="slate"
                              placeholder="0.00"
                              className="text-ink dark:text-white"
                            />
                          </div>
                        </div>

                        {/* Debit Dr. */}
                        <div className="md:col-span-3">
                          <label className="text-[11px] font-bold text-sky-800 dark:text-sky-300 block mb-1 text-right">
                            เดบิต (Dr.)
                          </label>
                          <CurrencyInput
                            value={line.debit}
                            onChange={(val) => handleLineChange(idx, 'debit', val)}
                            color="sky"
                            placeholder="0.00"
                            className="text-sky-900 dark:text-sky-300 text-sm font-bold"
                          />
                        </div>

                        {/* Credit Cr. */}
                        <div className="md:col-span-3">
                          <label className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300 block mb-1 text-right">
                            เครดิต (Cr.)
                          </label>
                          <CurrencyInput
                            value={line.credit}
                            onChange={(val) => handleLineChange(idx, 'credit', val)}
                            color="emerald"
                            placeholder="0.00"
                            className="text-emerald-900 dark:text-emerald-300 text-sm font-bold"
                          />
                        </div>

                        {/* ลบแถว */}
                        <div className="md:col-span-1 flex justify-end pb-1">
                          {lines.length > 2 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveLine(idx)}
                              className="text-steel-400 hover:text-rose-600 p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer"
                              title="ลบแถวนี้"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="md:col-span-4 text-[11px] text-steel-500 dark:text-slate-400 font-semibold flex items-center gap-1.5 pb-2">
                          <span className="w-6 h-6 rounded-full bg-steel-100 dark:bg-slate-700 flex items-center justify-center text-xs font-mono font-bold text-steel-700 dark:text-slate-300">
                            {idx + 1}
                          </span>
                          <span>รายการคู่บัญชีที่ {idx + 1}</span>
                        </div>

                        {/* Debit Dr. */}
                        <div className="md:col-span-3">
                          <label className="text-[11px] font-bold text-sky-800 dark:text-sky-300 block mb-1 text-right">
                            เดบิต (Dr.)
                          </label>
                          <CurrencyInput
                            value={line.debit}
                            onChange={(val) => handleLineChange(idx, 'debit', val)}
                            color="sky"
                            placeholder="0.00"
                            className="text-sky-900 dark:text-sky-300 text-sm font-bold"
                          />
                        </div>

                        {/* Credit Cr. */}
                        <div className="md:col-span-4">
                          <label className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300 block mb-1 text-right">
                            เครดิต (Cr.)
                          </label>
                          <CurrencyInput
                            value={line.credit}
                            onChange={(val) => handleLineChange(idx, 'credit', val)}
                            color="emerald"
                            placeholder="0.00"
                            className="text-emerald-900 dark:text-emerald-300 text-sm font-bold"
                          />
                        </div>

                        {/* ลบแถว */}
                        <div className="md:col-span-1 flex justify-end pb-1">
                          {lines.length > 2 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveLine(idx)}
                              className="text-steel-400 hover:text-rose-600 p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer"
                              title="ลบแถวนี้"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Expandable Line Description */}
                  <div className="flex items-center justify-between text-[11px] pt-1">
                    <button
                      type="button"
                      onClick={() => handleLineChange(idx, 'show_desc', !line.show_desc)}
                      className="text-steel-500 dark:text-slate-400 hover:text-sky-700 flex items-center gap-1 cursor-pointer font-medium"
                    >
                      <Plus className="w-3 h-3 text-sky-600" />
                      <span>{line.show_desc ? 'ซ่อนคำอธิบายย่อย' : '+ เพิ่มคำอธิบายเฉพาะบรรทัดนี้'}</span>
                      {line.line_description && <span className="text-sky-700 font-bold">({line.line_description})</span>}
                    </button>

                    {showUnitsMode && line.qty && line.unit_price && (
                      <div className="flex items-center gap-2">
                        <span className="text-steel-500 font-mono text-[10px]">
                          คำนวณได้: {(Number(line.qty) * Number(line.unit_price)).toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.
                        </span>
                        <button
                          type="button"
                          onClick={() => handleApplyCalc(idx, 'debit')}
                          className="text-[10px] px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 font-bold hover:bg-sky-200 transition"
                        >
                          ใส่ Dr.
                        </button>
                        <button
                          type="button"
                          onClick={() => handleApplyCalc(idx, 'credit')}
                          className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold hover:bg-emerald-200 transition"
                        >
                          ใส่ Cr.
                        </button>
                      </div>
                    )}
                  </div>

                  {line.show_desc && (
                    <div className="pt-1 animate-in fade-in">
                      <input
                        type="text"
                        placeholder="ระบุคำอธิบายเฉพาะบรรทัด เช่น ค่าส่งมอบงวดที่ 1, ค่าขนส่งแผ่น Solar..."
                        value={line.line_description}
                        onChange={(e) => handleLineChange(idx, 'line_description', e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs border border-steel-200 dark:border-slate-700 rounded-lg text-ink dark:text-white bg-white dark:bg-slate-800"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Action Footer */}
          <div className="flex items-center justify-between pt-3 border-t border-steel-200 dark:border-slate-800">
            <div className="text-xs text-steel-500">
              {isBalanced ? (
                <span className="text-emerald-700 font-bold flex items-center gap-1">
                  <CheckCircle2 className="w-4 h-4" /> พร้อมบันทึกสมุดรายวัน
                </span>
              ) : (
                <span className="text-rose-700 font-bold flex items-center gap-1">
                  <AlertCircle className="w-4 h-4" /> ยอดเดบิตและเครดิตต้องเท่ากัน
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 border border-steel-300 dark:border-slate-700 text-steel-700 dark:text-slate-300 rounded-lg hover:bg-steel-50 dark:hover:bg-slate-800 font-bold transition cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={saving || !isBalanced}
                className="px-5 py-2 bg-sky-700 hover:bg-sky-800 text-white rounded-lg font-bold shadow-md flex items-center gap-1.5 disabled:opacity-50 transition cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>{saving ? 'กำลังบันทึก...' : 'บันทึกสมุดรายวันทั่วไป'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}

