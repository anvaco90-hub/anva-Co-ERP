import { getFileUrl } from '../../lib/files'
import { rowClick } from '../../lib/rowClick'
import { useCompanyProfile } from '../../components/useCompanyProfile'
import { toast } from '../../lib/toast'
import { confirmDialog, confirmDanger } from '../../lib/confirmDialog'
import { resolveWhtRow, whtRowsForOutput, whtDocKey, siblingIds } from '../../lib/whtPayee'
import { groupCertificates, build50TawiPages, wrap50Tawi } from '../../lib/wht50Tawi'
import WhtPayeeModal from './WhtPayeeModal'
import WhtDetailModal from './WhtDetailModal'
import Button from '../../components/common/Button'
import PageHeader from '../../components/common/PageHeader'
import StatusTabs from '../../components/common/StatusTabs'
import TableState from '../../components/common/TableState'
import { useState, useEffect, useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import LoadError from '../../components/common/LoadError'
import { asResult, loadErrorOf } from '../../lib/loadError'
import { fetchUnifiedVendors, buildEntityLookupMap } from '../../lib/contactsSync'
import { baht } from '../../lib/projects'
import { formatThaiDate } from '../../lib/accounting'
import { RD_FORMS, PAYROLL_FORMS, pndLines, pndSeqOf, returnRows } from '../../lib/rdFile'
import { buildPndSheetHtml } from '../../lib/pndSheet'
import { printWhenReady } from '../../lib/printFont'
import RdExportModal from './RdExportModal'
import PayrollTaxPanel from './PayrollTaxPanel'
import Pagination from '../../components/Pagination'
import RowActionMenu from '../../components/common/RowActionMenu'
import StatusPillMenu from '../../components/common/StatusPillMenu'
import { STATUS_TONES } from '../../components/common/StatusBadge'
import WithholdingTaxFormModal from './WithholdingTaxFormModal'
import {
  Percent,
  Plus,
  Printer,
  Send,
  Search,
  FileCheck2,
  Clock,
  CheckCircle2,
  Ban,
  RotateCcw,
  Lock,
  Pencil,
  FileText,
} from 'lucide-react'
import { isWhtFiled, matchesWhtFilingFilter, whtPeriodFromParams, whtFormFromParams, WHT_FORMS } from '../../lib/whtUtils'
import { BOOKS_NOTE } from '../../lib/whtEdit'
import { useAuth } from '../../context/AuthContext'
import { requireWrite } from '../../lib/permissions'
import FilterSelect from '../../components/common/FilterSelect'

const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
]

const WHT_STATUS_OPTIONS = ['รอยื่นภาษี', 'ดำเนินการแล้ว', 'ยื่นภาษีแล้ว', 'ยกเลิก']

const WHT_STATUS_META = {
  รอยื่นภาษี: {
    label: 'รอยื่นภาษี',
    tone: 'warning',
    Icon: Clock,
  },
  ดำเนินการแล้ว: {
    label: 'ดำเนินการแล้ว',
    tone: 'progress',
    Icon: FileCheck2,
  },
  ยื่นภาษีแล้ว: {
    label: 'ยื่นภาษีแล้ว',
    tone: 'success',
    Icon: CheckCircle2,
  },
  ยกเลิก: {
    label: 'ยกเลิก',
    tone: 'danger',
    Icon: Ban,
  },
}

export default function WithholdingTaxPage() {
  const company = useCompanyProfile()
  const { profile } = useAuth()
  const now = new Date()
  const [searchParams] = useSearchParams()
  const [initialPeriod] = useState(() => whtPeriodFromParams(searchParams, now))
  const [selectedYear, setSelectedYear] = useState(initialPeriod.year)
  const [selectedMonth, setSelectedMonth] = useState(initialPeriod.month)
  const [formFilter, setFormFilter] = useState(() => whtFormFromParams(searchParams)) // 'ALL' | 'WHT_3' | 'WHT_53'
  const [filingFilter, setFilingFilter] = useState('ALL') // 'ALL' | 'PENDING' | 'FILED'
  const [filedFrom, setFiledFrom] = useState('')
  const [filedTo, setFiledTo] = useState('')
  const [search, setSearch] = useState(() => searchParams.get('q') || '')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [showAllTotals, setShowAllTotals] = useState(false)
  const [selectedIds, setSelectedIds] = useState([])

  const [records, setRecords] = useState([])
  const [vendors, setVendors] = useState([])
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  // Create WT Modal
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [payeeRow, setPayeeRow] = useState(null)
  const [viewingRow, setViewingRow] = useState(null)
  const [editRows, setEditRows] = useState(null) // the lines of the document being edited
  const [rdRows, setRdRows] = useState(null) // page records offered to the upload file

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [taxRes, venRes, prjRes] = await Promise.all([
        // every year at once, so it passes PostgREST's 1000 rows
        fetchAll(() => supabase
          .from('tax_records')
          .select('*, projects(id, project_code, project_name)')
          .in('tax_type', WHT_FORMS.map((f) => f.id))
          .order('document_date', { ascending: false })
          .order('created_at', { ascending: false })),
        asResult(fetchUnifiedVendors()),
        supabase.from('projects').select('id, project_code, project_name').order('project_code'),
      ])
      const vendorMap = buildEntityLookupMap(venRes.data || [])
      // contact_id may point at a contact not flagged as vendor, which the vendor list leaves out
      const ids = [...new Set((taxRes.data || []).map((r) => r.contact_id).filter(Boolean))]
      const { data: contacts, error: contactsError } = ids.length
        ? await supabase.from('contacts').select('*').in('id', ids)
        : { data: [] }
      const contactMap = new Map((contacts || []).map((c) => [c.id, c]))
      const enriched = (taxRes.data || []).map((r) => {
        const payee = resolveWhtRow(r, contactMap.get(r.contact_id) || vendorMap.get(r.contact_id))
        return {
          ...r,
          payee,
          resolved_name: payee.name || 'ผู้รับเงินทั่วไป',
          resolved_tax_id: payee.taxId || '-',
        }
      })
      setRecords(enriched)
      setLoadError(loadErrorOf(taxRes, venRes, prjRes, { error: contactsError }))
      setVendors(venRes.data || [])
      setProjects(prjRes.data || [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  // the period and filters shown in the table
  const periodRecords = useMemo(() => {
    return records.filter((r) => {
      if (Number(r.tax_year) !== Number(selectedYear)) return false
      if (Number(r.tax_month) !== Number(selectedMonth)) return false
      if (formFilter !== 'ALL' && r.tax_type !== formFilter) return false
      return matchesWhtFilingFilter(r, filingFilter, { filedFrom, filedTo })
    })
  }, [records, selectedYear, selectedMonth, formFilter, filingFilter, filedFrom, filedTo])

  const filingCounts = useMemo(() => {
    const scope = records.filter((r) =>
      Number(r.tax_year) === Number(selectedYear)
      && Number(r.tax_month) === Number(selectedMonth)
      && (formFilter === 'ALL' || r.tax_type === formFilter))
    return Object.fromEntries(['ALL', 'PENDING', 'FILED'].map((k) => [k, scope.filter((r) => matchesWhtFilingFilter(r, k, { filedFrom, filedTo })).length]))
  }, [records, selectedYear, selectedMonth, formFilter, filedFrom, filedTo])

  // search narrows the table and totals on screen only
  const filteredRecords = useMemo(() => {
    const q = search.toLowerCase().trim()
    if (!q) return periodRecords
    return periodRecords.filter((r) => {
      return (
        r.document_no?.toLowerCase().includes(q) ||
        r.source_doc_no?.toLowerCase().includes(q) ||
        r.resolved_name?.toLowerCase().includes(q) ||
        r.resolved_tax_id?.toLowerCase().includes(q) ||
        r.income_type?.toLowerCase().includes(q) ||
        r.vendor_tax_invoice_no?.toLowerCase().includes(q)
      )
    })
  }, [periodRecords, search])

  const paginatedRecords = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filteredRecords.slice(start, start + pageSize)
  }, [filteredRecords, currentPage, pageSize])

  const summary = useMemo(() => {
    const active = filteredRecords.filter((r) => r.status !== 'ยกเลิก')
    const totalBase = active.reduce((s, r) => s + Number(r.base_amount || 0), 0)
    const totalWht = active.reduce((s, r) => s + Number(r.wht_amount || 0), 0)
    const formCounts = WHT_FORMS.map((f) => ({ ...f, count: active.filter((r) => r.tax_type === f.id).length })).filter((f) => f.count)
    const pendingCount = active.filter((r) => r.status !== 'ยื่นภาษีแล้ว').length
    return { totalBase, totalWht, formCounts, pendingCount }
  }, [filteredRecords])

  const handleStatusChange = async (row, nextStatus) => {
    if (!requireWrite(profile?.role, 'accounting')) return
    // ยื่นแล้ว = ล็อก: ทำได้แค่รีเซ็ต (ปลดล็อก) เท่านั้น DB trigger 102 บังคับซ้ำ
    if (isWhtFiled(row) && nextStatus !== '__RESET__' && nextStatus !== 'รอยื่นภาษี') {
      if (nextStatus !== 'ยื่นภาษีแล้ว') toast(`${row.document_no} ยื่นภาษีแล้ว ล็อกไว้ ต้องรีเซ็ตเป็น "รอยื่นภาษี" ก่อน`)
      return
    }
    if (isWhtFiled(row) && !(await confirmDialog(`ปลดล็อก ${row.document_no} กลับเป็น "รอยื่นภาษี"?\nวันที่ยื่นเดิมจะถูกล้าง ใช้เมื่อต้องยื่นแบบเพิ่มเติม/แก้ไขเท่านั้น`))) return
    const ids = siblingIds(records, row)
    // here and not on the menu item, so the status pill asks too
    if (nextStatus === 'ยกเลิก' && row.status !== 'ยกเลิก' && !(await confirmDanger(
      `ยกเลิกเอกสาร ${row.document_no} (${row.resolved_name}) จำนวน ${ids.length} รายการ?\nรายการที่ยกเลิกจะไม่นับในยอดภาษีและพิมพ์ 50 ทวิไม่ได้ รายการบัญชีไม่เปลี่ยนตาม`,
      { title: 'ยืนยันการยกเลิกเอกสาร', confirmLabel: 'ยกเลิกเอกสาร', cancelLabel: 'ไม่ยกเลิก' }
    ))) return
    const { error: stErr } = await supabase
      .from('tax_records')
      .update({ status: nextStatus === '__RESET__' ? 'รอยื่นภาษี' : nextStatus })
      .in('id', ids)
    if (stErr) { toast(`เปลี่ยนสถานะไม่สำเร็จ: ${stErr.message}`); return }
    await loadData()
  }

  const sheetRows = () => returnRows(records, { form: formFilter, year: selectedYear, month: selectedMonth })

  const needsOneForm = () => {
    if (RD_FORMS[formFilter]) return false
    toast('เลือกแบบก่อน: ภ.ง.ด.1, 1ก, 3, 3ก หรือ 53')
    return true
  }

  const handleOnlineFilingExport = () => {
    if (!requireWrite(profile?.role, 'accounting')) return
    if (needsOneForm()) return
    setRdRows(sheetRows())
  }

  const markFiled = async (rows) => {
    const pendingIds = whtRowsForOutput(rows).filter((r) => r.status !== 'ยื่นภาษีแล้ว').map((r) => r.id)
    if (pendingIds.length > 0 && await confirmDialog(`ส่งออกไฟล์ยื่นแบบเรียบร้อยแล้ว\nต้องการเปลี่ยนสถานะทั้ง ${pendingIds.length} รายการเป็น "ยื่นภาษีแล้ว" ด้วยหรือไม่?`)) {
      const { error: bulkErr } = await supabase.from('tax_records').update({ status: 'ยื่นภาษีแล้ว' }).in('id', pendingIds)
      if (bulkErr) { toast(`เปลี่ยนสถานะไม่สำเร็จ: ${bulkErr.message}`); return }
      await loadData()
    }
  }

  const handlePrintSheet = () => {
    if (needsOneForm()) return
    let html
    try {
      html = buildPndSheetHtml({ form: formFilter, rows: sheetRows().map((r) => r.payee), company, year: selectedYear, month: selectedMonth })
    } catch (err) {
      toast(err.message)
      return
    }
    const win = window.open('', '_blank', 'width=1200,height=850')
    if (!win) { toast('เบราว์เซอร์บล็อกหน้าต่างพิมพ์'); return }
    win.document.write(html)
    win.document.close()
    printWhenReady(win)
  }

  // the certificate's line on the attachment sheet of its own form and period
  const sheetSeq = (certificate) => {
    const first = records.find((r) => r.id === certificate.rows[0].id)
    if (!first || !RD_FORMS[first.tax_type]) return ''
    const samePeriod = returnRows(records, { form: first.tax_type, year: first.tax_year, month: first.tax_month })
    return pndSeqOf(pndLines(samePeriod.map((r) => r.payee)), certificate.rows)
  }

  const handlePrint50Tawi = async (rows, withStamp) => {
    let certificates
    const pages = (images = {}) => build50TawiPages({ payer: company, certificates, withStamp, ...images })
    try {
      certificates = groupCertificates(rows).map((c) => ({ ...c, seq: sheetSeq(c) }))
      pages() // incomplete data stops here, before a window opens
    } catch (err) {
      toast(err.message)
      return
    }
    if (certificates.length === 0) { toast('ไม่มีรายการสำหรับพิมพ์ (รายการยกเลิกพิมพ์ไม่ได้)'); return }
    // opened before any await, or the popup blocker refuses it
    const win = window.open('', '_blank', 'width=900,height=1050')
    if (!win) { toast('เบราว์เซอร์บล็อกหน้าต่างพิมพ์'); return }
    const imageFailed = () => {
      win.close()
      toast('โหลดรูปลายเซ็น/ตราประทับไม่ได้ ลองพิมพ์ใหม่ หรือเลือกพิมพ์แบบไม่ใส่ตรา')
    }
    try {
      // signed URLs expire, so ask for them at print time
      const signed = withStamp ?? certificates.some((c) => c.rows[0].includeSignature !== false)
      const [signatureUrl, stampUrl] = signed
        ? await Promise.all([getFileUrl(company.signatureKey), getFileUrl(company.stampKey)])
        : []
      win.document.write(wrap50Tawi(certificates.map((c) => c.payee.documentNo).join(', '), pages({ signatureUrl, stampUrl })))
      win.document.close()
      // signature and stamp images must be decoded before printing
      await Promise.all([...win.document.images].map((img) => img.decode()))
      await printWhenReady(win)
    } catch (err) {
      console.error('50 tawi print failed:', err)
      imageFailed()
    }
  }

  // every line of the certificates the given page rows belong to
  const certificateLines = (rows) => {
    const keys = new Set(rows.map((r) => whtDocKey(r.payee)))
    return records.filter((r) => keys.has(whtDocKey(r.payee))).map((r) => r.payee)
  }

  return (
    <div className="space-y-3">
      {/* Header */}
      <PageHeader
        icon={Percent}
        title="หัก ณ ที่จ่าย (WT)"
        subtitle="ออกหนังสือรับรอง 50 ทวิ พิมพ์ใบแนบ และส่งออกไฟล์ยื่นแบบ ภ.ง.ด."
        actions={<>
          {/* ภ.ง.ด.1 / 1ก have their own buttons on the payroll panel */}
          {!PAYROLL_FORMS[formFilter] && (<>
            <Button size="sm" variant="secondary" icon={<FileText className="h-4 w-4" />} onClick={handlePrintSheet}>พิมพ์ใบแนบ</Button>
            <Button size="sm" variant="secondary" icon={<Send className="h-4 w-4" />} onClick={handleOnlineFilingExport}>ยื่นแบบภาษีออนไลน์</Button>
          </>)}
          <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => requireWrite(profile?.role, 'accounting') && setShowCreateModal(true)}>สร้างใหม่</Button>
        </>}
      />

      <LoadError error={loadError} onRetry={loadData} loading={loading} />

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 shadow-sm">
          <div className="text-sm font-semibold text-slate-500 dark:text-slate-400">ฐานภาษีที่จ่ายรวม (ก่อน VAT)</div>
          <div className="mt-0.5 text-lg font-bold tabular-nums text-slate-900 dark:text-white">{baht(summary.totalBase)} บาท</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 shadow-sm">
          <div className="text-sm font-semibold text-slate-500 dark:text-slate-400">ภาษีหัก ณ ที่จ่ายรวม</div>
          <div className="mt-0.5 text-lg font-bold tabular-nums text-[#1E88E5] dark:text-sky-400">{baht(summary.totalWht)} บาท</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 shadow-sm">
          <div className="text-sm font-semibold text-slate-500 dark:text-slate-400">แยกตามแบบฟอร์ม</div>
          <div className="mt-0.5 text-sm font-bold text-slate-800 dark:text-slate-200">
            {summary.formCounts.length === 0 ? '-' : summary.formCounts.map((f, i) => (
              <span key={f.id}>{i > 0 && ' · '}{f.label}: <span className="text-[#1E88E5] tabular-nums">{f.count}</span></span>
            ))}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 shadow-sm">
          <div className="text-sm font-semibold text-slate-500 dark:text-slate-400">สถานะรอยื่นกรมสรรพากร</div>
          <div className="mt-0.5 text-lg font-bold tabular-nums text-amber-600 dark:text-amber-400">{summary.pendingCount} รายการ</div>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 space-y-2">
        <StatusTabs
          ariaLabel="กรองสถานะการยื่น"
          value={filingFilter}
          onChange={(v) => { setFilingFilter(v); setCurrentPage(1) }}
          items={[
            { key: 'ALL', label: 'ทั้งหมด', count: filingCounts.ALL },
            { key: 'PENDING', label: 'ยังไม่ยื่น', count: filingCounts.PENDING, tone: 'warning' },
            { key: 'FILED', label: 'ยื่นแล้ว', count: filingCounts.FILED, tone: 'success' },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
          <FilterSelect
            value={selectedMonth}
            ariaLabel="เดือนภาษี"
            onChange={(v) => { setSelectedMonth(v); setCurrentPage(1) }}
            options={THAI_MONTHS.map((m, idx) => ({ value: idx + 1, label: m }))}
            className="w-44"
            buttonClassName="erp-field !h-9 !py-1"
          />
          <FilterSelect
            value={selectedYear}
            ariaLabel="ปีภาษี"
            onChange={(v) => { setSelectedYear(v); setCurrentPage(1) }}
            options={[now.getFullYear() - 2, now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => ({ value: y, label: `พ.ศ. ${y + 543}` }))}
            className="w-40"
            buttonClassName="erp-field !h-9 !py-1"
          />

          <div className="flex flex-wrap items-center gap-1 ml-1">
            {[{ id: 'ALL', label: 'ทุกแบบ' }, ...WHT_FORMS].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => { setFormFilter(f.id); setCurrentPage(1) }}
                aria-pressed={formFilter === f.id}
                className={`h-8 rounded-lg px-2.5 text-sm font-semibold border transition cursor-pointer ${
                  formFilter === f.id
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700 dark:hover:bg-slate-700'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <label className="flex flex-wrap items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400">
            ยื่นวันที่
            <input type="date" value={filedFrom} onChange={(e) => { setFiledFrom(e.target.value); setCurrentPage(1) }} aria-label="ยื่นตั้งแต่วันที่" className="erp-field !h-9 !w-auto" />
            ถึง
            <input type="date" value={filedTo} onChange={(e) => { setFiledTo(e.target.value); setCurrentPage(1) }} aria-label="ยื่นถึงวันที่" className="erp-field !h-9 !w-auto" />
          </label>

          <div className="relative w-full sm:ml-auto sm:w-72">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="ค้นหาเลข WT, เอกสารต้นทาง, ชื่อผู้ถูกหัก, เลขผู้เสียภาษี..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setCurrentPage(1) }}
              className="erp-field !h-9 !pl-9"
            />
          </div>
        </div>
      </div>

      {/* Bulk Print Bar */}
      {selectedIds.length > 0 && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2 flex items-center justify-between text-sm">
          <span className="font-bold text-sky-900">เลือกอยู่ {selectedIds.length} รายการ</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                handlePrint50Tawi(certificateLines(records.filter((r) => selectedIds.includes(r.id))))
              }}
              className="rounded-lg bg-[var(--primary)] text-white px-3 py-1 font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>พิมพ์ 50 ทวิ</span>
            </button>
            <button type="button" onClick={() => setSelectedIds([])} className="text-slate-500 hover:underline cursor-pointer">
              ล้างการเลือก
            </button>
          </div>
        </div>
      )}

      {PAYROLL_FORMS[formFilter] && (
        <>
          {/* a new period is a new panel, so a slow answer for the old one cannot land on it */}
          <PayrollTaxPanel key={`${formFilter}-${selectedYear}-${selectedMonth}`} form={formFilter} year={selectedYear} month={selectedMonth} company={company} />
          <p className="text-xs text-slate-500 dark:text-slate-400">ตารางด้านล่างเป็นเอกสารที่สร้างเอง ไม่รวมในไฟล์และใบแนบของเงินเดือน</p>
        </>
      )}

      {/* Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="erp-thead">
            <tr>
              <th className="py-2 px-3 w-9 text-center">
                <input
                  type="checkbox"
                  checked={paginatedRecords.length > 0 && paginatedRecords.every((r) => selectedIds.includes(r.id))}
                  onChange={() => {
                    const pageIds = paginatedRecords.map((r) => r.id)
                    const all = pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id))
                    setSelectedIds((prev) => (all ? prev.filter((id) => !pageIds.includes(id)) : [...new Set([...prev, ...pageIds])]))
                  }}
                  className="h-3.5 w-3.5 rounded cursor-pointer"
                />
              </th>
              <th className="py-2 px-3 whitespace-nowrap">วันที่</th>
              <th className="py-2 px-3 whitespace-nowrap">เลขที่เอกสาร</th>
              <th className="py-2 px-3 min-w-[200px]">ชื่อผู้ถูกหัก ณ ที่จ่าย</th>
              <th className="py-2 px-3 text-center whitespace-nowrap">แบบฟอร์ม / ภาษี</th>
              <th className="py-2 px-3 text-right whitespace-nowrap">ภาษีหัก</th>
              <th className="py-2 px-3 text-center whitespace-nowrap">สถานะ</th>
              <th className="py-2 px-3 text-right whitespace-nowrap">จัดการ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            <TableState cols={8} loading={loading} isEmpty={paginatedRecords.length === 0} emptyText={loadError ? 'โหลดรายการไม่สำเร็จ' : 'ไม่พบรายการหัก ณ ที่จ่ายในรอบเดือนที่เลือก'}>
              {paginatedRecords.map((row) => {
                const formShort = WHT_FORMS.find((f) => f.id === row.tax_type)?.label || row.tax_type
                return (
                  <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60" {...rowClick(() => setViewingRow(row))}>
                    <td className="py-1.5 px-3 text-center">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(row.id)}
                        onChange={() =>
                          setSelectedIds((prev) => (prev.includes(row.id) ? prev.filter((x) => x !== row.id) : [...prev, row.id]))
                        }
                        className="h-3.5 w-3.5 rounded cursor-pointer"
                      />
                    </td>
                    <td className="py-1.5 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5 tabular-nums text-slate-600 dark:text-slate-300">
                        <span className={`h-2 w-2 rounded-full ${STATUS_TONES[(WHT_STATUS_META[row.status] ?? WHT_STATUS_META['รอยื่นภาษี']).tone].dotCls}`} />
                        <span>{formatThaiDate(row.document_date)}</span>
                      </div>
                    </td>
                    <td className="py-1.5 px-3 whitespace-nowrap font-mono font-bold text-[#1E88E5]">
                      {row.document_no}
                      {row.source_doc_no && <div className="text-xs font-normal text-slate-400">{row.source_doc_no}</div>}
                      {/* a manual document has no source; show the reference typed in its form */}
                      {!row.source_doc_no && row.vendor_tax_invoice_no && (
                        <div className="max-w-[220px] truncate text-xs font-normal text-slate-400" title={row.vendor_tax_invoice_no}>อ้างอิง: {row.vendor_tax_invoice_no}</div>
                      )}
                    </td>
                    <td className="py-1.5 px-3">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">{row.resolved_name}</div>
                      <div className="text-xs text-slate-400 font-mono">
                        Tax ID: {row.resolved_tax_id} · {row.income_type || 'ค่าบริการ'}
                      </div>
                      {row.status !== 'ยกเลิก' && row.payee.missing.length > 0 && (
                        <button
                          type="button"
                          onClick={() => requireWrite(profile?.role, 'accounting') && setPayeeRow(row)}
                          disabled={isWhtFiled(row)}
                          className="mt-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700 enabled:hover:bg-amber-100 enabled:cursor-pointer"
                        >
                          ข้อมูลไม่ครบ: {row.payee.missing.join(', ')}
                        </button>
                      )}
                      {row.edit_note && (
                        <div
                          title={row.edit_note}
                          className={`mt-1 ml-1 inline-block text-xs font-medium ${row.edit_note.includes(BOOKS_NOTE) ? 'text-rose-700' : 'text-[#0077A8]'}`}
                        >
                          {row.edit_note.includes(BOOKS_NOTE) ? `แก้ไขแล้ว · ${BOOKS_NOTE}` : 'แก้ไขแล้ว'}
                        </div>
                      )}
                    </td>
                    <td className="py-1.5 px-3 text-center whitespace-nowrap">
                      <div className="font-bold text-slate-800 dark:text-slate-200">{formShort}</div>
                      <div className="text-xs font-semibold text-amber-700 dark:text-amber-400">{row.wht_rate || 3}%</div>
                    </td>
                    <td className="py-1.5 px-3 text-right tabular-nums whitespace-nowrap">
                      <div className="text-slate-500 dark:text-slate-400">{baht(row.base_amount)}</div>
                      <div className="font-bold text-purple-800 dark:text-purple-400">{baht(row.wht_amount)}</div>
                    </td>
                    <td className="py-1.5 px-3 text-center whitespace-nowrap">
                      {(() => {
                        const curStatus = WHT_STATUS_META[row.status] ? row.status : 'รอยื่นภาษี'
                        return (
                          <StatusPillMenu
                            currentMeta={WHT_STATUS_META[curStatus]}
                            currentValue={curStatus}
                            options={WHT_STATUS_OPTIONS.map((st) => ({
                              value: st,
                              ...WHT_STATUS_META[st],
                            }))}
                            onSelect={(nextStatus) => handleStatusChange(row, nextStatus)}
                            extraActions={[
                              {
                                label: isWhtFiled(row) ? 'ปลดล็อก (รอยื่นภาษี)' : 'รีเซ็ต (รอยื่นภาษี)',
                                Icon: RotateCcw,
                                onClick: () => handleStatusChange(row, '__RESET__'),
                              },
                            ]}
                          />
                        )
                      })()}
                      {isWhtFiled(row) && (
                        <div className="mt-1 flex items-center justify-center gap-1 text-xs text-slate-500 dark:text-slate-400" title="ยื่นแล้ว ล็อกการแก้ไข">
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          <span>{row.filed_at ? `ยื่นเมื่อ ${formatThaiDate(row.filed_at)}` : 'ล็อกแล้ว'}</span>
                        </div>
                      )}
                    </td>
                    <td className="py-1.5 px-3 text-right tabular-nums whitespace-nowrap">
                      <RowActionMenu
                        actions={[
                          {
                            label: 'พิมพ์ 50 ทวิ (มีตราประทับ)',
                            icon: Printer,
                            onClick: () => handlePrint50Tawi(certificateLines([row]), true),
                          },
                          {
                            label: 'พิมพ์ 50 ทวิ (ไม่ใส่ตรา)',
                            icon: Printer,
                            onClick: () => handlePrint50Tawi(certificateLines([row]), false),
                          },
                          {
                            label: 'แก้ไขเอกสาร',
                            icon: Pencil,
                            hidden: row.status === 'ยกเลิก' || isWhtFiled(row),
                            onClick: () => {
                              if (!requireWrite(profile?.role, 'accounting')) return
                              const ids = new Set(siblingIds(records, row))
                              setEditRows(records.filter((r) => ids.has(r.id)))
                            },
                          },
                          {
                            label: 'แก้ข้อมูลผู้รับเงิน',
                            icon: Pencil,
                            hidden: row.status === 'ยกเลิก' || isWhtFiled(row),
                            onClick: () => requireWrite(profile?.role, 'accounting') && setPayeeRow(row),
                          },
                          {
                            label: isWhtFiled(row) ? 'ปลดล็อก (รอยื่นภาษี)' : 'รีเซ็ต (รอยื่นภาษี)',
                            warning: true,
                            hidden: row.status === 'รอยื่นภาษี',
                            onClick: () => handleStatusChange(row, '__RESET__'),
                          },
                          {
                            label: 'ยกเลิกเอกสาร',
                            danger: true,
                            hidden: row.status === 'ยกเลิก' || isWhtFiled(row),
                            onClick: () => handleStatusChange(row, 'ยกเลิก'),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                )
              })}
            </TableState>
          </tbody>
        </table>
        </div>

        {filteredRecords.length > 0 && (
          <div className="px-3 border-t border-slate-200 dark:border-slate-800 py-1 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex-1 min-w-[260px]">
                <Pagination
                  currentPage={currentPage}
                  totalItems={filteredRecords.length}
                  pageSize={pageSize}
                  onPageChange={setCurrentPage}
                  onPageSizeChange={(newSize) => { setPageSize(newSize); setCurrentPage(1) }}
                  pageSizeOptions={[10, 20, 30, 50]}
                />
              </div>
              <button
                type="button"
                aria-expanded={showAllTotals}
                onClick={() => setShowAllTotals((v) => !v)}
                className="h-8 shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
              >
                {showAllTotals ? 'ซ่อนยอดรวมทั้งหมด' : 'แสดงยอดรวมทั้งหมด'}
              </button>
            </div>
            {showAllTotals && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 dark:bg-slate-800 dark:border-slate-700 px-4 py-2 flex flex-wrap justify-end gap-6 text-sm">
                <div>ฐานภาษีรวม: <strong className="tabular-nums">{baht(summary.totalBase)} บาท</strong></div>
                <div className="text-purple-800">ภาษีหัก ณ ที่จ่ายรวม: <strong className="tabular-nums">{baht(summary.totalWht)} บาท</strong></div>
              </div>
            )}
          </div>
        )}
      </div>

      {rdRows && (
        <RdExportModal
          form={formFilter}
          rows={rdRows.map((r) => r.payee)}
          company={company}
          year={selectedYear}
          month={selectedMonth}
          onClose={() => setRdRows(null)}
          onDownloaded={() => markFiled(rdRows)}
        />
      )}

      {viewingRow && (
        <WhtDetailModal
          row={viewingRow}
          onClose={() => setViewingRow(null)}
          actions={<Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => handlePrint50Tawi(certificateLines([viewingRow]), true)}>พิมพ์ 50 ทวิ</Button>}
        />
      )}

      {payeeRow && (
        <WhtPayeeModal
          row={payeeRow}
          ids={siblingIds(records, payeeRow)}
          onClose={() => setPayeeRow(null)}
          onSaved={loadData}
        />
      )}

      <WithholdingTaxFormModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onSuccess={loadData}
        onPrint={handlePrint50Tawi}
        vendors={vendors}
        projects={projects}
      />

      <WithholdingTaxFormModal
        isOpen={Boolean(editRows)}
        editRows={editRows}
        onClose={() => setEditRows(null)}
        onSuccess={loadData}
        onPrint={handlePrint50Tawi}
        vendors={vendors}
        projects={projects}
      />
    </div>
  )
}
