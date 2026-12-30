import { useEffect, useState, useMemo, useCallback } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import { useAuth } from '../../context/AuthContext'
import { can, STOCK_APPROVER_ROLES } from '../../lib/permissions'
import { baht } from '../../lib/projects'
import { createDefaultAccountingDateFilter } from '../../lib/accountingDateFilter'
import { localToday } from '../../lib/dates'
import { fetchLoans, loanView } from '../../lib/stockLoans'
import { HISTORY_SORTS, ISSUE_COLUMNS, adjustmentRecord, filterHistory, historyTotals, issueRecord, loanRecords, ofKind } from '../../lib/storeHistory'
import IssueDetailModal from './IssueDetailModal'
import HistoryTable from './HistoryTable'
import { confirmDialog, promptDialog } from '../../lib/confirmDialog'
import { toast } from '../../lib/toast'
import { rpcErrorText } from '../../lib/rpcErrors'
import { ArrowUpFromLine, Check, History, Printer, RotateCcw, Search, X } from 'lucide-react'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import SearchableSelect from '../../components/SearchableSelect'
import PageHeader from '../../components/common/PageHeader'
import Button from '../../components/common/Button'
import Select from '../../components/common/Select'
import StoreHistoryPrintModal from '../../components/reports/StoreHistoryPrintModal'

const KINDS = [
  { key: 'all', label: 'ทุกรายการ' },
  { key: 'pending', label: 'รออนุมัติเบิก' },
  { key: 'issue', label: 'เบิกของ' },
  { key: 'return', label: 'คืนของ' },
  { key: 'adjust', label: 'ตัดชำรุด / ปรับยอด' },
  { key: 'loan', label: 'ยืม-คืน' },
]

export default function IssueList() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { profile } = useAuth()
  const canApprove = STOCK_APPROVER_ROLES.includes(profile?.role)
  // 181: a requester cannot approve their own issue, except admin (the DB refuses it too)
  const isOwnIssue = (r) => Boolean(r?.requestedBy) && r.requestedBy === profile?.id && profile?.role !== 'admin'
  const canIssue = can(profile?.role, 'stock_issue')
  const canManage = can(profile?.role, 'stock_master')
  const [approvingId, setApprovingId] = useState(null)
  const [issues, setIssues] = useState([])
  const [adjustments, setAdjustments] = useState([])
  const [loans, setLoans] = useState([])
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  // ประเภทอยู่ใน URL: ลิงก์จากหน้าอื่นเปิดมาตรงประเภท (?tab=pending)
  const kind = KINDS.some((k) => k.key === searchParams.get('tab')) ? searchParams.get('tab') : 'all'
  const setKind = (key) => setSearchParams((prev) => {
    const next = new URLSearchParams(prev)
    if (key === 'all') next.delete('tab')
    else next.set('tab', key)
    return next
  }, { replace: true })

  // Filters
  const [dateFilter, setDateFilter] = useState(createDefaultAccountingDateFilter)
  const [projectId, setProjectId] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('date_desc')
  const [selectedRecord, setSelectedRecord] = useState(null)
  const [printing, setPrinting] = useState(false)

  const loadData = useCallback(async () => {
    setLoading(true)

    // 1. Load Projects
    const pPromise = supabase
      .from('projects')
      .select('id, project_code, project_name')
      .order('project_code')

    // 2. Load Stock Issues (Latest first: created_at desc)
    const issPromise = fetchAll(() => supabase
      .from('stock_issues')
      .select(ISSUE_COLUMNS)
      .order('created_at', { ascending: false }))

    // 3. Load Stock Adjustments & Returns (Latest first: created_at desc)
    const adjPromise = fetchAll(() => supabase
      .from('stock_adjustments')
      .select(
        'id, adj_no, qty_before, qty_after, unit_cost, reason, created_at, source_project_id, item_id, inventory_items(id, item_code, item_name, unit), projects:source_project_id(id, project_code, project_name)'
      )
      .order('created_at', { ascending: false }))

    const [pRes, issRes, adjRes, loanRes] = await Promise.all([pPromise, issPromise, adjPromise, fetchLoans()])

    setProjects(pRes.data ?? [])
    setLoans(loanRes.data ?? [])
    let failed = loadErrorOf(pRes, loanRes)

    // Fallback for stock_issues if schema differs
    if (issRes.error) {
      console.warn('Stock issues primary query warning, fallback query:', issRes.error)
      const fbIss = await fetchAll(() => supabase
        .from('stock_issues')
        .select(
          'id, issue_no, issue_date, notes, created_at, projects(id, project_code, project_name), stock_issue_items(quantity, unit_cost, inventory_items(id, item_name, unit, item_code))'
        )
        .order('created_at', { ascending: false }))
      setIssues(fbIss.data ?? [])
      failed ||= loadErrorOf(fbIss)
    } else {
      setIssues(issRes.data ?? [])
    }

    if (adjRes.error) {
      const fbAdj = await fetchAll(() => supabase
        .from('stock_adjustments')
        .select(
          'id, adj_no, qty_before, qty_after, unit_cost, reason, created_at, source_project_id, item_id, inventory_items(id, item_code, item_name, unit)'
        )
        .order('created_at', { ascending: false }))
      setAdjustments(fbAdj.data ?? [])
      failed ||= loadErrorOf(fbAdj)
    } else {
      setAdjustments(adjRes.data ?? [])
    }
    setLoadError(failed)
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

  const records = useMemo(() => [
    ...issues.map(issueRecord),
    ...adjustments.map(adjustmentRecord),
    ...loanRecords(loans.map((l) => loanView(l, localToday()))),
  ], [issues, adjustments, loans])
  const shown = useMemo(
    () => filterHistory(records, { kind, projectId, date: dateFilter, search, sort }),
    [records, kind, projectId, dateFilter, search, sort]
  )
  const totals = historyTotals(shown)
  const pendingCount = ofKind(records, 'pending').length
  const hasFilters = kind !== 'all' || dateFilter.mode !== 'all' || Boolean(projectId) || Boolean(search.trim())
  const clearFilters = () => {
    setKind('all')
    setDateFilter(createDefaultAccountingDateFilter())
    setProjectId('')
    setSearch('')
  }
  // ใบยืมมีหน้าต่างของตัวเอง (รับของ คืนของ พิมพ์ใบลงนาม) จึงเปิดที่หน้ายืม-คืน
  const openRecord = (r) => (r.kind === 'loan' ? navigate(`/store/loans?tab=all&q=${encodeURIComponent(r.code)}`) : setSelectedRecord(r))

  return (
    <div className="w-full space-y-3 font-sans text-slate-900 dark:text-slate-100 pb-10">
      <PageHeader
        icon={History}
        title="ประวัติเบิก-คืน"
        subtitle="เบิก คืน ตัดชำรุด และยืม-คืน รวมในหน้าเดียว"
        actions={
          <>
            <Button size="sm" variant="secondary" icon={<Printer className="h-4 w-4" />} disabled={loading || Boolean(loadError) || records.length === 0} onClick={() => setPrinting(true)}>พิมพ์</Button>
            {canManage && (
              <Button as={Link} to="/store/adjust" size="sm" variant="secondary" icon={<RotateCcw className="h-4 w-4" />}>คืนของ</Button>
            )}
            {canIssue && (
              <Button as={Link} to="/store/issue/new" size="sm" icon={<ArrowUpFromLine className="h-4 w-4" />}>เบิกของ</Button>
            )}
          </>
        }
      />

      <LoadError error={loadError} onRetry={loadData} loading={loading} />

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3 text-sm dark:border-slate-800">
          <div className="relative w-full sm:min-w-[200px] sm:max-w-xs sm:flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="erp-field pl-9" aria-label="ค้นหา" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ค้นหาเลขที่ วัสดุ โครงการ ชื่อคนยืม" />
          </div>
          <Select hideIcon className="erp-field w-full sm:w-52" aria-label="ประเภท" value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map((k) => <option key={k.key} value={k.key}>{`${k.label} (${ofKind(records, k.key).length})`}</option>)}
          </Select>
          <AccountingDateFilter bare compact value={dateFilter} onChange={setDateFilter} dateLabel="วันที่" />
          <SearchableSelect
            className="sm:!w-56"
            value={projectId}
            onChange={(v) => setProjectId(v || '')}
            placeholder="ทุกโครงการ"
            options={projects.map((p) => ({ value: p.id, badge: p.project_code, label: p.project_name || p.project_code, keywords: `${p.project_code} ${p.project_name || ''}` }))}
          />
          <Select hideIcon className="erp-field w-full sm:w-48" aria-label="เรียงลำดับ" value={sort} onChange={(e) => setSort(e.target.value)}>
            {HISTORY_SORTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
          {hasFilters && (
            <button type="button" onClick={clearFilters} className="cursor-pointer px-1 font-semibold text-rose-700 hover:underline dark:text-rose-400">ล้างตัวกรอง</button>
          )}
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-slate-200 px-4 py-2 text-sm tabular-nums text-slate-600 dark:border-slate-800 dark:text-slate-300">
          <span><b className="text-slate-900 dark:text-slate-100">{shown.length}</b> รายการ</span>
          {pendingCount > 0 && kind !== 'pending' && <button type="button" onClick={() => setKind('pending')} className="cursor-pointer font-semibold text-amber-700 hover:underline dark:text-amber-400">รออนุมัติ {pendingCount} ใบ</button>}
          {[['มูลค่าเบิก', totals.issue], ['มูลค่าคืน', totals.return], ['ตัดชำรุด', totals.adjust]].filter(([, v]) => v > 0).map(([label, v]) => (
            <span key={label}>{label} <b className="text-slate-900 dark:text-slate-100">{baht(v)}</b> บาท</span>
          ))}
        </div>
        <HistoryTable
          records={shown}
          loading={loading}
          emptyText={loadError ? 'โหลดประวัติไม่สำเร็จ' : 'ไม่พบรายการตามตัวกรอง'}
          resetKey={JSON.stringify([kind, projectId, dateFilter, search, sort])}
          onOpen={openRecord}
          renderActions={canApprove ? (r) => r.kind === 'issue' && r.approvalStatus === 'รออนุมัติ' && (
            <div className="inline-flex items-center gap-2">
              <Button size="sm" icon={<Check className="h-4 w-4" />} disabled={Boolean(approvingId) || isOwnIssue(r)} tooltip={isOwnIssue(r) ? 'ใบเบิกของคุณเอง ต้องให้ผู้มีอำนาจคนอื่นอนุมัติ' : 'อนุมัติและตัดสต็อก'} onClick={() => handleApproveIssue(r)}>อนุมัติ</Button>
              <Button size="sm" variant="secondary" icon={<X className="h-4 w-4" />} disabled={Boolean(approvingId)} onClick={() => handleRejectIssue(r)}>ไม่อนุมัติ</Button>
            </div>
          ) : null}
        />
      </div>

      {printing && (
        <StoreHistoryPrintModal records={records} initial={{ kind, projectId, date: dateFilter, search, sort }} onClose={() => setPrinting(false)} />
      )}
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
