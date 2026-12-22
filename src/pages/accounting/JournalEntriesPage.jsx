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
  Eye, X, Printer, ExternalLink, Calculator, Tag, MessageSquare, Layers, Scale, Receipt, RotateCcw
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { requireWrite } from '../../lib/permissions'
import { promptDialog } from '../../lib/confirmDialog'
import { rpcErrorText } from '../../lib/rpcErrors'
import { canReverseJournal, reversedJournalIds } from '../../lib/journalGuards'
import Modal from '../../components/common/Modal'
import PageHeader from '../../components/common/PageHeader'
import Button from '../../components/common/Button'
import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import { localToday } from '../../lib/dates'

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
        supabase.from('contacts').select('id, company_name, contact_type').order('created_at', { ascending: false }),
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

  // Action: Reverse an approved manual entry (migration 164 reverse_journal_entry: new approved mirrored JV dated today)
  const handleReverseEntry = async (entry) => {
    if (!requireWrite(profile?.role, 'accounting')) return
    const reason = await promptDialog(
      'กลับรายการ {subject}?\nระบบจะสร้างสมุดรายวันใหม่ที่สลับเดบิต/เครดิต ลงวันที่วันนี้ และอนุมัติทันที รายการเดิมไม่ถูกแก้ไข',
      { title: 'กลับรายการสมุดรายวัน', confirmLabel: 'กลับรายการ', cancelLabel: 'ปิด', danger: true, placeholder: 'เหตุผลการกลับรายการ (บังคับ)', subject: entry.entry_no }
    )
    if (!reason?.trim()) return
    setActionLoading(entry.id)
    setToastMsg({ text: '', type: '' })
    try {
      const { error } = await supabase.rpc('reverse_journal_entry', { p_entry_id: entry.id, p_reason: reason.trim() })
      if (error) throw error
      setToastMsg({ text: `กลับรายการ ${entry.entry_no} เรียบร้อยแล้ว`, type: 'success' })
      loadData()
    } catch (err) {
      console.error('Error reversing entry:', err)
      setToastMsg({ text: `กลับรายการไม่สำเร็จ: ${rpcErrorText(err)}`, type: 'error' })
    } finally {
      setActionLoading(null)
    }
  }

  const reversedIds = useMemo(() => reversedJournalIds(entries), [entries])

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
    <div className="space-y-3">
      <PageHeader
        icon={BookOpen}
        title="สมุดรายวัน"
        subtitle="ตรวจสอบรายการบัญชีคู่และอนุมัติลงบัญชี"
        actions={
          <Button
            icon={<Plus className="h-4 w-4" />}
            onClick={() => requireWrite(profile?.role, 'accounting') && setShowManualModal(true)}
          >
            สร้าง JV
          </Button>
        }
      />

      {toastMsg.text && (
        <div
          className={`p-3 rounded-lg text-sm font-semibold flex items-center justify-between animate-in fade-in ${toastMsg.type === 'success'
            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
            : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
        >
          <span>{toastMsg.text}</span>
          <button onClick={() => setToastMsg({ text: '', type: '' })} className="text-sm"></button>
        </div>
      )}

      {/* KPI Cards: บรรทัดเดียว ไอคอน + ชื่อ (ซ้าย) · ตัวเลข (ขวา) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white rounded-xl border border-slate-200 shadow-sm dark:bg-slate-900 dark:border-slate-700">
          <span className="flex min-w-0 items-center gap-2 text-xs text-slate-500 font-medium dark:text-slate-400">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              <Layers className="h-4 w-4" />
            </span>
            <span className="truncate">รายการทั้งหมด</span>
          </span>
          <span className="text-base font-bold text-slate-900 font-mono whitespace-nowrap dark:text-slate-100">{entries.length} รายการ</span>
        </div>
        <div className="flex items-center justify-between gap-2 px-3 py-2 bg-amber-50 rounded-xl border border-amber-200 shadow-sm">
          <span className="flex min-w-0 items-center gap-2 text-xs text-amber-700 font-medium">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
              <AlertCircle className="h-4 w-4" />
            </span>
            <span className="truncate">รอตรวจสอบ</span>
          </span>
          <span className="text-base font-bold text-amber-800 font-mono whitespace-nowrap">{totalPending} รายการ</span>
        </div>
        <div className="flex items-center justify-between gap-2 px-3 py-2 bg-emerald-50 rounded-xl border border-emerald-200 shadow-sm">
          <span className="flex min-w-0 items-center gap-2 text-xs text-emerald-700 font-medium">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
              <Lock className="h-4 w-4" />
            </span>
            <span className="truncate">อนุมัติแล้ว</span>
          </span>
          <span className="text-base font-bold text-emerald-800 font-mono whitespace-nowrap">{totalApproved} รายการ</span>
        </div>
        <div className="flex items-center justify-between gap-2 px-3 py-2 bg-sky-50 rounded-xl border border-sky-200 shadow-sm">
          <span className="flex min-w-0 items-center gap-2 text-xs text-sky-700 font-medium">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
              <Scale className="h-4 w-4" />
            </span>
            <span className="truncate">ยอดเดบิตรวม</span>
          </span>
          <span className="text-base font-bold text-sky-800 font-sans tabular-nums whitespace-nowrap">{formatBaht(grandDebit)}</span>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          {/* Search */}
          <div className="relative min-w-[220px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
            <input
              type="text"
              placeholder="ค้นหาเลขที่ JV, คำอธิบาย, โครงการ..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="erp-field pl-9"
            />
          </div>

          {/* Status Filter Buttons with Independent Frames and Active State Colors */}
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <button
              onClick={() => setStatusFilter('ALL')}
              className={`px-3 py-1.5 rounded-lg border transition shadow-2xs ${
                statusFilter === 'ALL'
                  ? 'border-[var(--primary)] bg-[var(--primary)] text-white shadow-sm font-semibold ring-2 ring-sky-500/20'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:border-sky-400 hover:text-sky-800'
              }`}
            >
              ทั้งหมด
            </button>
            <button
              onClick={() => setStatusFilter('รอดำเนินการ')}
              className={`px-3 py-1.5 rounded-lg border transition shadow-2xs ${
                statusFilter === 'รอดำเนินการ'
                  ? 'border-[var(--primary)] bg-[var(--primary)] text-white shadow-sm font-semibold ring-2 ring-amber-500/20'
                  : 'border-amber-300/80 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100'
              }`}
            >
              รอดำเนินการ ({totalPending})
            </button>
            <button
              onClick={() => setStatusFilter('อนุมัติแล้ว')}
              className={`px-3 py-1.5 rounded-lg border transition shadow-2xs ${
                statusFilter === 'อนุมัติแล้ว'
                  ? 'border-[var(--primary)] bg-[var(--primary)] text-white shadow-sm font-semibold ring-2 ring-emerald-500/20'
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

        <Button
          variant="ghost"
          onClick={loadData}
          disabled={loading}
          tooltip="รีเฟรชข้อมูล"
          icon={<RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />}
        >
          รีเฟรช
        </Button>
      </div>

      {/* Date / Month / Year Filter */}
      <AccountingDateFilter
        value={dateFilter}
        onChange={setDateFilter}
        dateLabel="วันที่ลงบัญชี"
      />

      {/* Main Journal Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-400">
            <thead className="erp-thead">
              <tr>
                <th className="w-8 px-3 py-2 text-center"></th>
                <th className="px-3 py-2 whitespace-nowrap">เลขที่ JV</th>
                <th className="px-3 py-2 whitespace-nowrap">วันที่เอกสาร</th>
                <th className="px-3 py-2 text-center whitespace-nowrap">ประเภท</th>
                <th className="px-3 py-2 whitespace-nowrap">โครงการ</th>
                <th className="px-3 py-2 min-w-[180px]">คำอธิบายรายการ</th>
                <th className="px-3 py-2 text-right whitespace-nowrap" title="ผลรวมเดบิตทุกบรรทัดของ JV (เท่ากับผลรวมเครดิตเมื่อสมดุล) ไม่ใช่ยอดของเอกสารต้นทาง เช่น JV ที่มีหลายบรรทัดเดบิตจะสูงกว่ายอด INV">เดบิต</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">เครดิต</th>
                <th className="px-3 py-2 text-center whitespace-nowrap">สถานะ</th>
                <th className="px-3 py-2 text-center whitespace-nowrap">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan="10" className="erp-empty">
                    กำลังโหลดข้อมูลสมุดรายวัน...
                  </td>
                </tr>
              ) : filteredEntries.length === 0 ? (
                <tr>
                  <td colSpan="10" className="erp-empty">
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

                  return (
                    <Fragment key={entry.id}>
                      <tr
                        onClick={() => setSelectedEntryDetail(entry)}
                        className={`hover:bg-sky-50/50 dark:hover:bg-slate-800/80 transition cursor-pointer group ${isExpanded ? 'bg-slate-50/70 dark:bg-slate-800/60' : ''}`}
                        title="คลิกเพื่อดูรายละเอียดใบสำคัญรายวันทั้งหมด"
                      >
                        <td className="px-3 py-1.5 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setExpandedId(isExpanded ? null : entry.id)
                            }}
                            className="p-1 text-slate-400 hover:text-sky-700 transition cursor-pointer dark:text-slate-500"
                          >
                            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </button>
                        </td>
                        <td className="px-3 py-1.5 font-mono font-bold text-sky-800 whitespace-nowrap">
                          {entry.entry_no}
                        </td>
                        <td className="px-3 py-1.5 text-slate-700 whitespace-nowrap dark:text-slate-300">
                          {formatThaiDate(entry.entry_date)}
                        </td>
                        <td className="px-3 py-1.5 text-center whitespace-nowrap">
                          <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">
                            {entry.reference_type}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 whitespace-nowrap">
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
                            <span className="text-slate-400 dark:text-slate-500">ส่วนกลางบริษัท</span>
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-slate-900 min-w-[180px] max-w-xs truncate dark:text-slate-100" title={entry.description}>
                          {entry.description}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap tabular-nums dark:text-slate-100">
                          {formatBaht(totalDr)}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap tabular-nums dark:text-slate-100">
                          {formatBaht(totalCr)}
                        </td>
                        <td className="px-3 py-1.5 text-center whitespace-nowrap">
                          {isApproved ? (
                            <span className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 text-xs px-2.5 py-0.5 rounded-md font-bold">
                              <Lock className="h-3 w-3" /> อนุมัติแล้ว
                            </span>
                          ) : isCancelled ? (
                            <span className="inline-flex items-center gap-1 bg-rose-100 text-rose-800 text-xs px-2.5 py-0.5 rounded-md font-bold">
                              ยกเลิก
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 bg-amber-100 text-amber-800 text-xs px-2.5 py-0.5 rounded-md font-bold">
                              <AlertCircle className="h-3 w-3" /> รอดำเนินการ
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-center whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setSelectedEntryDetail(entry)
                              }}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-700 hover:text-sky-600 hover:border-sky-200 transition cursor-pointer"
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
                              className="text-slate-600 hover:text-sky-900 font-semibold text-xs underline cursor-pointer dark:text-slate-400"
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
                                className="inline-flex items-center gap-1 px-2.5 py-1 bg-[var(--primary)] text-white rounded-lg text-xs font-semibold hover:bg-[var(--primary-hover)] disabled:opacity-40 transition shadow-xs cursor-pointer"
                              >
                                <Check className="h-3 w-3" />
                                {actionLoading === entry.id ? 'กำลังบันทึก...' : 'อนุมัติ'}
                              </button>
                            )}
                            {canReverseJournal(entry, reversedIds) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleReverseEntry(entry)
                                }}
                                disabled={actionLoading === entry.id}
                                title="กลับรายการ: สร้าง JV ใหม่ที่สลับเดบิต/เครดิต (รายการเดิมไม่ถูกแก้ไข)"
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 text-xs font-semibold hover:bg-rose-50 disabled:opacity-40 transition cursor-pointer"
                              >
                                <RotateCcw className="h-3 w-3" />
                                {actionLoading === entry.id ? 'กำลังบันทึก...' : 'กลับรายการ'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Expandable Line-by-Line Double Entry Details */}
                      {isExpanded && (
                        <tr className="bg-slate-50/70 dark:bg-slate-800/60">
                          <td colSpan="10" className="p-4">
                            <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm space-y-2 dark:bg-slate-900 dark:border-slate-700">
                              <div className="flex items-center justify-between border-b border-slate-100 pb-2 text-sm font-bold dark:border-slate-700">
                                <span className="text-slate-800 flex items-center gap-1.5 dark:text-slate-200">
                                  <FileText className="h-3.5 w-3.5 text-sky-700" />
                                  รายการคู่บัญชี
                                </span>
                                <span className={isBalanced ? 'text-emerald-700 flex items-center gap-1 text-xs' : 'text-rose-700 font-bold text-xs'}>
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

                              <table className="table-auto w-full text-left text-sm">
                                <thead className="erp-thead">
                                  <tr>
                                    <th className="py-2 px-2 whitespace-nowrap">รหัสบัญชี</th>
                                    <th className="py-2 px-2 min-w-[160px]">ชื่อบัญชี</th>
                                    <th className="py-2 px-2 whitespace-nowrap">คู่ค้า / ลูกค้า</th>
                                    <th className="py-2 px-2 min-w-[140px]">คำอธิบายบรรทัด</th>
                                    <th className="py-2 px-2 text-right whitespace-nowrap">เดบิต</th>
                                    <th className="py-2 px-2 text-right whitespace-nowrap">เครดิต</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                  {lines.map((l) => (
                                    <tr key={l.id} className="hover:bg-slate-50 transition">
                                      <td className="py-2 px-2 font-mono font-bold text-sky-800 whitespace-nowrap">
                                        {l.chart_of_accounts?.account_code}
                                      </td>
                                      <td className="py-2 px-2 text-slate-800 font-semibold dark:text-slate-200">
                                        {l.chart_of_accounts?.account_name_th || l.chart_of_accounts?.account_name || l.chart_of_accounts?.account_name_en || '-'}
                                      </td>
                                      <td className="py-2 px-2 text-slate-600 text-xs whitespace-nowrap dark:text-slate-400">
                                        {l.contacts?.company_name || '-'}
                                      </td>
                                      <td className="py-2 px-2 text-slate-500 text-xs dark:text-slate-400">
                                        {l.line_description || '-'}
                                      </td>
                                      <td className="py-2 px-2 text-right font-mono font-bold text-slate-900 whitespace-nowrap tabular-nums dark:text-slate-100">
                                        {Number(l.debit) > 0 ? formatBaht(l.debit) : '-'}
                                      </td>
                                      <td className="py-2 px-2 text-right font-mono font-bold text-slate-900 whitespace-nowrap tabular-nums dark:text-slate-100">
                                        {Number(l.credit) > 0 ? formatBaht(l.credit) : '-'}
                                      </td>
                                    </tr>
                                  ))}
                                  <tr className="font-bold border-t-2 border-slate-200 bg-slate-50/60 dark:bg-slate-800/60 dark:border-slate-700">
                                    <td colSpan="4" className="py-2.5 px-2 text-right text-slate-700 dark:text-slate-300">
                                      ยอดรวมทั้งสิ้น (Total):
                                    </td>
                                    <td className="py-2.5 px-2 text-right font-mono text-slate-900 whitespace-nowrap tabular-nums dark:text-slate-100">
                                      {formatBaht(totalDr)}
                                    </td>
                                    <td className="py-2.5 px-2 text-right font-mono text-slate-900 whitespace-nowrap tabular-nums dark:text-slate-100">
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
          <div className="border-t border-slate-200 bg-white px-4 py-3 dark:bg-slate-900 dark:border-slate-700">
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
          <Modal onClose={() => setSelectedEntryDetail(null)} size="md" className="overflow-hidden p-6 space-y-5 max-h-[90vh] overflow-y-auto">
              {/* Header */}
              <div className="flex items-start justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-100 dark:bg-sky-950/80 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                    <BookOpen className="h-6 w-6" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">
                        ใบสำคัญรายวันทั่วไป (Journal Voucher)
                      </h3>
                      <span className="font-mono text-sm font-semibold text-sky-800 dark:text-sky-300">
                        {entry.entry_no}
                      </span>
                      <span className="font-mono text-sm font-semibold text-slate-700 dark:text-slate-300">
                        {entry.reference_type}
                      </span>
                    </div>
                    <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                      <Calendar className="h-3 w-3 text-slate-400 dark:text-slate-500" />
                      <span>วันที่เอกสาร: {formatThaiDate(entry.entry_date)}</span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedEntryDetail(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer dark:text-slate-500"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* 2x2 Layout Meta Info according to modern-erp-design */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-sm">
                {/* Box 1: Document Info */}
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-1.5">
                  <span className="text-xs font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-sky-600" />
                    <span>ข้อมูลเอกสาร (Document Info)</span>
                  </span>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-slate-500 dark:text-slate-400">เลขที่เอกสาร:</span>
                    <span className="font-mono font-bold text-sky-800 dark:text-sky-400">{entry.entry_no}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">วันที่ผ่านรายการ:</span>
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{formatThaiDate(entry.entry_date)}</span>
                  </div>
                </div>

                {/* Box 2: Type & Status */}
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-1.5">
                  <span className="text-xs font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-sky-600" />
                    <span>ประเภท &amp; สถานะ (Type &amp; Status)</span>
                  </span>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-slate-500 dark:text-slate-400">ประเภทสมุดรายวัน:</span>
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 text-xs">
                      {entry.reference_type || 'MANUAL'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">สถานะการลงบัญชี:</span>
                    <div>
                      {isApproved ? (
                        <span className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 text-xs px-2.5 py-0.5 rounded-md font-bold border border-emerald-300">
                          <Lock className="h-3 w-3" /> อนุมัติแล้ว
                        </span>
                      ) : isCancelled ? (
                        <span className="inline-flex items-center gap-1 bg-rose-100 text-rose-800 text-xs px-2.5 py-0.5 rounded-md font-bold border border-rose-300">
                          ยกเลิก
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 bg-amber-100 text-amber-800 text-xs px-2.5 py-0.5 rounded-md font-bold border border-amber-300">
                          <AlertCircle className="h-3 w-3" /> รอดำเนินการ
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Box 3: Cost Center & Entity */}
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-1.5">
                  <span className="text-xs font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5">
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
                  <div className="text-xs text-slate-400 dark:text-slate-500">
                    แหล่งที่มา: <span className="font-mono">{entry.source_module || 'manual'}</span>
                  </div>
                </div>

                {/* Box 4: Balance & Audit */}
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-1.5">
                  <span className="text-xs font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5">
                    <Scale className="w-3.5 h-3.5 text-sky-600" />
                    <span>ดุลบัญชีแยกประเภท (Double-Entry Balance)</span>
                  </span>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-slate-500 dark:text-slate-400">ยอดรวมเดบิต / เครดิต:</span>
                    <div className="text-right">
                      <span className="font-sans tabular-nums font-bold text-slate-900 dark:text-white block">{formatBaht(totalDr)}</span>
                      {totalDr > 0 && (
                        <span className="text-xs text-sky-700 dark:text-sky-400 font-bold block">
                          {getThaiDigitScale(totalDr).scaleName}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">สถานะความสมดุล:</span>
                    <span className={`text-xs font-bold px-2 py-0.5 rounded ${isBalanced ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}`}>
                      {isBalanced ? '✓ Dr = Cr สมดุล' : '✗ ไม่สมดุล'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Narration Box */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 p-3.5 text-sm">
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400 block mb-1">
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
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-2xs">
                <table className="w-full text-sm text-left">
                  <thead className="erp-thead">
                    <tr>
                      <th className="py-2.5 px-3 w-12 text-center">ลำดับ</th>
                      <th className="py-2.5 px-3 w-28 whitespace-nowrap">รหัสบัญชี</th>
                      <th className="py-2.5 px-3 min-w-[180px]">ชื่อบัญชีแยกประเภท</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">คู่ค้า / แผนก</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap w-28">เดบิต (Dr.)</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap w-28">เครดิต (Cr.)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {lines.map((l, idx) => (
                      <tr key={l.id || idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                        <td className="py-2.5 px-3 text-center text-slate-400 font-mono dark:text-slate-500">{idx + 1}</td>
                        <td className="py-2.5 px-3 font-mono font-bold text-sky-800 dark:text-sky-400 whitespace-nowrap">
                          {l.chart_of_accounts?.account_code || l.account_code || '-'}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">
                          <div>{l.chart_of_accounts?.account_name_th || l.chart_of_accounts?.account_name || l.chart_of_accounts?.account_name_en || '-'}</div>
                          {l.line_description && (
                            <div className="text-xs text-slate-400 dark:text-slate-500">{l.line_description}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400 text-xs whitespace-nowrap">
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
                  <tfoot className="bg-slate-50/80 dark:bg-slate-800 font-bold border-t-2 border-slate-200 dark:border-slate-700">
                    <tr>
                      <td colSpan="4" className="py-2.5 px-3 text-right text-slate-700 dark:text-slate-300">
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
                      <tr className="bg-sky-50/70 dark:bg-sky-950/40 text-xs text-sky-900 dark:text-sky-300 border-t border-sky-100 dark:border-sky-900/50">
                        <td colSpan="6" className="py-2 px-3 text-right font-semibold">
                          จำนวนเงินตัวอักษร: <span className="font-bold underline">{thaiBahtText(totalDr)}</span> ({getThaiDigitScale(totalDr).scaleName})
                        </td>
                      </tr>
                    )}
                  </tfoot>
                </table>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-4">
                <div className="text-sm text-slate-400 dark:text-slate-500">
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
                      className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white font-semibold px-4 py-2 text-sm transition flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>อนุมัติลงบัญชี</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedEntryDetail(null)}
                    className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-950 font-semibold px-4 py-2 text-sm transition cursor-pointer shadow-2xs"
                  >
                    ปิดหน้าต่าง
                  </button>
                </div>
              </div>
          </Modal>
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

  const today = localToday()
  const defaultJvNo = `JV${today.replace(/-/g, '').slice(0, 6)}${Math.floor(1000 + Math.random() * 9000)}`

  const [entryNo, setEntryNo] = useState(defaultJvNo)
  const [entryDate, setEntryDate] = useState(today)
  const [referenceType, setReferenceType] = useState('JV') // 'JV' | 'RV' | 'PV' | 'AP' | 'AR'
  const [projectId, setProjectId] = useState('')
  const [contactId, setContactId] = useState('')
  const [description, setDescription] = useState('')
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
    <Modal onClose={onClose} size="lg" className="my-6 flex flex-col max-h-[92vh] overflow-hidden">
        {/* Header Bar */}
        <div className="px-6 py-4 bg-gradient-to-r from-slate-900 via-sky-950 to-slate-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-sky-300 dark:bg-slate-900">
              <BookOpen className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-white">
                  สร้างใบสำคัญรายวันทั่วไป
                </h3>
                <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-sky-500/30 text-sky-300 border border-sky-400/30">
                  {referenceType}
                </span>
              </div>
              <p className="text-sm text-slate-300">
                บันทึกรายการปรับปรุงบัญชี รายการเปิดงวด หรือโอนปิดบัญชีตามมาตรฐานบัญชีคู่
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer dark:text-slate-500"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body Form */}
        <form onSubmit={handleSubmit} className="p-6 pb-40 overflow-y-auto space-y-4 text-sm text-slate-700 dark:text-slate-300">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Section 1: 2x2 Grid Layout according to modern-erp-design */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* Box 1 (Top Left): Document Info */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-3 shadow-2xs">
              <div className="text-xs font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5 border-b border-slate-200/60 dark:border-slate-700 pb-1.5">
                <FileText className="w-3.5 h-3.5 text-sky-600" />
                <span>1. เลขที่และวันที่เอกสาร</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    เลขที่สมุดรายวัน (JV No.) *
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      required
                      value={entryNo}
                      onChange={(e) => setEntryNo(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg font-mono font-bold text-slate-900 dark:text-white bg-white dark:bg-slate-800 focus:ring-1 focus:ring-sky-500"
                    />
                    <button
                      type="button"
                      onClick={handleRefreshJvNo}
                      title="สุ่มเลขที่ใหม่"
                      className="absolute right-2 top-2 text-slate-400 hover:text-sky-600 cursor-pointer dark:text-slate-500"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    วันที่ผ่านรายการ *
                  </label>
                  <input
                    type="date"
                    required
                    value={entryDate}
                    onChange={(e) => setEntryDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white bg-white dark:bg-slate-800 focus:ring-1 focus:ring-sky-500"
                  />
                </div>
              </div>
            </div>

            {/* Box 2 (Top Right): Type & Status */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-3 shadow-2xs">
              <div className="text-xs font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5 border-b border-slate-200/60 dark:border-slate-700 pb-1.5">
                <Layers className="w-3.5 h-3.5 text-sky-600" />
                <span>2. ประเภทสมุดรายวัน &amp; สถานะ (Type &amp; Status)</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    ประเภทสมุดรายวัน
                  </label>
                  <select
                    value={referenceType}
                    onChange={(e) => setReferenceType(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg font-bold text-slate-900 dark:text-white bg-white dark:bg-slate-800 focus:ring-1 focus:ring-sky-500"
                  >
                    <option value="JV">JV - สมุดรายวันทั่วไป (General)</option>
                    <option value="PV">PV - สมุดรายวันจ่าย (Payment)</option>
                    <option value="RV">RV - สมุดรายวันรับ (Receipt)</option>
                    <option value="AP">AP - สมุดรายวันซื้อ/เจ้าหนี้</option>
                    <option value="AR">AR - สมุดรายวันขาย/ลูกหนี้</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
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
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-3 shadow-2xs">
              <div className="text-xs font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5 border-b border-slate-200/60 dark:border-slate-700 pb-1.5">
                <Building2 className="w-3.5 h-3.5 text-sky-600" />
                <span>3. ศูนย์ต้นทุน &amp; คู่ค้าหลัก (Cost Center &amp; Entity)</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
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
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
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
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2 shadow-2xs">
              <div className="text-xs font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wider flex items-center gap-1.5 border-b border-slate-200/60 dark:border-slate-700 pb-1.5">
                <Scale className="w-3.5 h-3.5 text-sky-600" />
                <span>4. ตรวจสอบดุลบัญชี</span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-center pt-0.5">
                <div className="p-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-2xs">
                  <span className="text-xs text-slate-500 block dark:text-slate-400">รวมเดบิต (Dr.)</span>
                  <span className="font-mono font-bold text-sky-800 dark:text-sky-300 text-sm tabular-nums block">
                    {formatBaht(totalDr)}
                  </span>
                  {totalDr > 0 && (
                    <span className="text-[9px] text-sky-700 dark:text-sky-400 font-bold block truncate mt-0.5" title={thaiBahtText(totalDr)}>
                      {getThaiDigitScale(totalDr).scaleName} · {thaiBahtText(totalDr)}
                    </span>
                  )}
                </div>
                <div className="p-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-2xs">
                  <span className="text-xs text-slate-500 block dark:text-slate-400">รวมเครดิต (Cr.)</span>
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
                  <div className="p-1.5 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-bold text-xs text-center border border-emerald-300 dark:border-emerald-800 flex items-center justify-center gap-1.5 shadow-2xs">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>ดุลบัญชีสมดุลเรียบร้อย ({getThaiDigitScale(totalDr).scaleName} · {thaiBahtText(totalDr)})</span>
                  </div>
                ) : (
                  <div className="p-1.5 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 font-bold text-xs text-center border border-rose-300 dark:border-rose-800 flex flex-col items-center justify-center gap-0.5 shadow-2xs">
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
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 space-y-2 shadow-2xs">
            <div className="flex items-center justify-between">
              <label className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-sky-600" />
                <span>คำอธิบายรายการ *</span>
              </label>
            </div>
            <input
              type="text"
              required
              placeholder="ระบุวัตถุประสงค์ เช่น บันทึกปรับปรุงค่าใช้จ่ายค้างจ่ายสิ้นงวด, บันทึกดอกเบี้ยรับ, ปรับปรุงสต็อก..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white bg-white dark:bg-slate-800 focus:ring-1 focus:ring-sky-500 font-medium"
            />

            <CollapsibleDetailField
              value={extendedMemo}
              onChange={setExtendedMemo}
              addLabel="เพิ่มหมายเหตุภายใน"
              editLabel="หมายเหตุภายใน"
              placeholder="บันทึกเพิ่มเติม ข้อมูลการอนุมัติ หรือคำชี้แจงสำหรับผู้ตรวจสอบบัญชี..."
              rows={2}
            />
          </div>

          {/* Section 3: Double-Entry Lines Table with Quantity, Unit & Expandable Line Notes */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-visible bg-white dark:bg-slate-800 shadow-2xs space-y-2 p-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-700">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-900 dark:text-white text-sm">
                  รายการคู่บัญชี
                </span>
                <span className="text-xs text-sky-800 dark:text-sky-300 font-mono font-semibold">
                  {lines.length} แถว
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowUnitsMode(!showUnitsMode)}
                  className={`flex items-center gap-1 px-2.5 py-1 text-sm rounded-lg font-semibold border transition cursor-pointer ${
                    showUnitsMode
                      ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-2xs'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Calculator className="w-3.5 h-3.5" />
                  <span>{showUnitsMode ? 'ซ่อนคอลัมน์หน่วย' : '+ แสดงช่องระบุหน่วย & ราคา/หน่วย'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleAddLine}
                  className="flex items-center gap-1 px-3 py-1 text-sm rounded-lg font-semibold bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-300 dark:border-sky-800 hover:bg-sky-100 transition cursor-pointer"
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
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 shadow-2xs space-y-3"
                >
                  {/* บรรทัดที่ 1 (แถวบน): ผังบัญชีแยกประเภทเต็มตา และคู่ค้า/แผนก ไม่โดนตัด ... */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                    {/* Account Code & Name (พื้นที่กว้าง 7 คอลัมน์) */}
                    <div className="md:col-span-7">
                      <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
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
                      <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                        คู่ค้า / แผนก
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
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start pt-2 border-t border-slate-100 dark:border-slate-700/60">
                    {/* Quantity & Unit (When Units Mode Active) */}
                    {showUnitsMode ? (
                      <>
                        <div className="md:col-span-5 grid grid-cols-3 gap-2">
                          <div>
                            <label className="text-xs font-bold text-slate-500 block mb-1 dark:text-slate-400">
                              จำนวน
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              placeholder="0"
                              value={line.qty}
                              onChange={(e) => handleLineChange(idx, 'qty', e.target.value)}
                              className="w-full px-2 py-1.5 text-sm border border-slate-300 dark:border-slate-600 rounded-lg text-center font-mono font-bold text-slate-900 dark:text-white bg-white dark:bg-slate-800"
                            />
                          </div>
                          <div>
                            <label className="text-xs font-bold text-slate-500 block mb-1 dark:text-slate-400">
                              หน่วย
                            </label>
                            <input
                              type="text"
                              placeholder="ชิ้น/ชุด"
                              value={line.unit}
                              onChange={(e) => handleLineChange(idx, 'unit', e.target.value)}
                              className="w-full px-2 py-1.5 text-sm border border-slate-300 dark:border-slate-600 rounded-lg text-center font-medium text-slate-900 dark:text-white bg-white dark:bg-slate-800"
                            />
                          </div>
                          <div>
                            <label className="text-xs font-bold text-slate-500 block mb-1 dark:text-slate-400">
                              ราคา/หน่วย
                            </label>
                            <CurrencyInput
                              value={line.unit_price}
                              onChange={(val) => handleLineChange(idx, 'unit_price', val)}
                              color="slate"
                              placeholder="0.00"
                              className="text-slate-900 dark:text-white"
                            />
                          </div>
                        </div>

                        {/* Debit Dr. */}
                        <div className="md:col-span-3">
                          <label className="text-xs font-bold text-sky-800 dark:text-sky-300 block mb-1 text-right">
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
                          <label className="text-xs font-bold text-emerald-800 dark:text-emerald-300 block mb-1 text-right">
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
                        <div className="md:col-span-1 flex justify-end md:pt-5">
                          {lines.length > 2 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveLine(idx)}
                              className="text-slate-400 hover:text-rose-600 p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer dark:text-slate-500"
                              title="ลบแถวนี้"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="md:col-span-4 text-xs text-slate-500 dark:text-slate-400 font-semibold flex items-center gap-1.5 md:pt-6">
                          <span className="w-6 h-6 rounded-full bg-slate-100 dark:bg-slate-700 flex items-center justify-center text-sm font-mono font-bold text-slate-700 dark:text-slate-300">
                            {idx + 1}
                          </span>
                          <span>รายการคู่บัญชีที่ {idx + 1}</span>
                        </div>

                        {/* Debit Dr. */}
                        <div className="md:col-span-3">
                          <label className="text-xs font-bold text-sky-800 dark:text-sky-300 block mb-1 text-right">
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
                          <label className="text-xs font-bold text-emerald-800 dark:text-emerald-300 block mb-1 text-right">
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
                        <div className="md:col-span-1 flex justify-end md:pt-5">
                          {lines.length > 2 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveLine(idx)}
                              className="text-slate-400 hover:text-rose-600 p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer dark:text-slate-500"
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
                  <div className="flex items-center justify-between text-xs pt-1">
                    <button
                      type="button"
                      onClick={() => handleLineChange(idx, 'show_desc', !line.show_desc)}
                      className="text-slate-500 dark:text-slate-400 hover:text-sky-700 flex items-center gap-1 cursor-pointer font-medium"
                    >
                      <Plus className="w-3 h-3 text-sky-600" />
                      <span>{line.show_desc ? 'ซ่อนคำอธิบายย่อย' : '+ เพิ่มคำอธิบายเฉพาะบรรทัดนี้'}</span>
                      {line.line_description && <span className="text-sky-700 font-bold">({line.line_description})</span>}
                    </button>

                    {showUnitsMode && line.qty && line.unit_price && (
                      <div className="flex items-center gap-2">
                        <span className="text-slate-500 font-mono text-xs dark:text-slate-400">
                          คำนวณได้: {(Number(line.qty) * Number(line.unit_price)).toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.
                        </span>
                        <button
                          type="button"
                          onClick={() => handleApplyCalc(idx, 'debit')}
                          className="text-xs px-1.5 py-0.5 rounded-lg bg-sky-100 text-sky-800 font-semibold hover:bg-sky-200 transition"
                        >
                          ใส่ Dr.
                        </button>
                        <button
                          type="button"
                          onClick={() => handleApplyCalc(idx, 'credit')}
                          className="text-xs px-1.5 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 font-semibold hover:bg-emerald-200 transition"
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
                        className="w-full px-2.5 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white bg-white dark:bg-slate-800"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Action Footer */}
          <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="text-sm text-slate-500 dark:text-slate-400">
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
                className="px-4 py-2 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold transition cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={saving || !isBalanced}
                className="px-5 py-2 bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white rounded-lg font-semibold shadow-md flex items-center gap-1.5 disabled:opacity-50 transition cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>{saving ? 'กำลังบันทึก...' : 'บันทึกสมุดรายวันทั่วไป'}</span>
              </button>
            </div>
          </div>
        </form>
    </Modal>
  )
}

