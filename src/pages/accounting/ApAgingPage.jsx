import { useState, useEffect, useMemo } from 'react'
import { rowClick } from '../../lib/rowClick'
import { Link, useOutletContext } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import { createDefaultAccountingDateFilter, matchesAccountingDateFilter } from '../../lib/accountingDateFilter'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import SearchableSelect from '../../components/SearchableSelect'
import SourceItemsBreakdown from '../../components/accounting/SourceItemsBreakdown'
import { fetchUnifiedVendors, buildEntityLookupMap, ensureLegacyVendorId } from '../../lib/contactsSync'
import { formatBaht, formatThaiDate, calculateAging, exportToCSV } from '../../lib/accounting'
import {
  Building2, Calendar, Filter, Search, Download, RefreshCw, FileText,
  AlertCircle, CheckCircle2, ChevronRight, Check, Eye, X, Printer, ExternalLink, Plus
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { requireWrite } from '../../lib/permissions'
import { isApAwaitingReceipt } from '../../lib/apLedger'
import { isCancelledStatus } from '../../lib/projectFinancials'
import { apAwaitingSummary } from '../../lib/apReport'
import Modal from '../../components/common/Modal'
import PageHeader from '../../components/common/PageHeader'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import Button from '../../components/common/Button'
import { localToday } from '../../lib/dates'
import { cancelApOpening, createApOpening } from '../../lib/openingBalances'
import { rpcErrorText } from '../../lib/rpcErrors'
import { promptDialog } from '../../lib/confirmDialog'
import { toast } from '../../lib/toast'

const isApOpening = (ap) => !ap.po_id && String(ap.ap_no || '').startsWith('AP-OB-')

export default function ApAgingPage() {
  const { profile } = useAuth()
  const outletCtx = useOutletContext() || {}
  const [localDateFilter, setLocalDateFilter] = useState(createDefaultAccountingDateFilter)
  const dateFilter = outletCtx.dateFilter || localDateFilter
  const setDateFilter = outletCtx.setDateFilter || setLocalDateFilter

  const today = localToday()

  // Filters
  const [asOfDate, setAsOfDate] = useState(today)
  const [agingMethod, setAgingMethod] = useState('due_date') // 'due_date' | 'doc_date'
  const [selectedVendorId, setSelectedVendorId] = useState('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [showPaidOpening, setShowPaidOpening] = useState(false) // the only way to reach the payment of a settled opening payable

  // Data
  const [apList, setApList] = useState([])
  const [receivedPoIds, setReceivedPoIds] = useState(null) // null until loaded or when it cannot be read: nothing is held back
  const [vendors, setVendors] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [toastMsg, setToastMsg] = useState({ text: '', type: '' })
  const [selectedApDetail, setSelectedApDetail] = useState(null)
  const [showOpeningModal, setShowOpeningModal] = useState(false)

  const loadData = async () => {
    setLoading(true)
    try {
      const [apRes, vndRes, grRes] = await Promise.all([
        fetchAll(() => supabase
          .from('accounts_payable')
          .select('*, vendors(id, vendor_code, vendor_name, tax_id), purchase_orders(id, po_no, project_id, projects(id, project_code, project_name))')
          .order('created_at', { ascending: false })),
        fetchUnifiedVendors().catch(() => []),
        fetchAll(() => supabase.from('goods_receipts').select('po_id').not('po_id', 'is', null)),
      ]).then(([rawApRes, unifiedVnds, rawGrRes]) => {
        const vndList = unifiedVnds || []
        const vndMap = buildEntityLookupMap(vndList)
        const enriched = (rawApRes?.data || []).map((ap) => {
          const matched =
            vndMap.get(ap.vendor_id) ||
            vndMap.get(ap.contact_id) ||
            null
          return {
            ...ap,
            vendor_id: ap.vendor_id || matched?.id || null,
            vendors: ap.vendors || matched || null,
          }
        })
        return [
          { ...rawApRes, data: enriched },
          { data: vndList, error: null },
          rawGrRes,
        ]
      })

      setLoadError(loadErrorOf(apRes))
      setApList(apRes.data || [])
      setReceivedPoIds(grRes?.error ? null : new Set((grRes?.data || []).map((g) => g.po_id)))
      setVendors(vndRes.data || [])
    } catch (err) {
      console.error('Error loading AP aging data:', err)
      setToastMsg({ text: 'ไม่สามารถโหลดข้อมูลเจ้าหนี้ได้', type: 'error' })
      setLoadError(loadErrorOf({ error: err }))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  // Process AP list into aging buckets
  const agingRows = useMemo(() => {
    return apList
      .filter((ap) => {
        if (isCancelledStatus(ap.status)) return false
        if (isApAwaitingReceipt(ap, receivedPoIds)) return false // a PO with no receipt is a commitment, not an aged payable (same rule as the dashboard)
        const remaining = Number(ap.remaining_amount ?? ap.total_debt ?? 0)
        if (remaining <= 0.01 && !(showPaidOpening && isApOpening(ap))) return false // Already fully paid
        const docDate = ap.created_at ? ap.created_at.slice(0, 10) : ap.due_date
        const targetDate = agingMethod === 'due_date' ? ap.due_date : docDate
        if (!matchesAccountingDateFilter(targetDate, dateFilter)) return false
        if (selectedVendorId !== 'ALL' && ap.vendor_id !== selectedVendorId) return false
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase()
          const matchNo = (ap.po_no || ap.invoice_no || '').toLowerCase().includes(q)
          const matchVnd = (ap.vendor_name || ap.vendors?.vendor_name || '').toLowerCase().includes(q)
          const matchPrj = (ap.purchase_orders?.projects?.project_code || '').toLowerCase().includes(q)
          if (!matchNo && !matchVnd && !matchPrj) return false
        }
        return true
      })
      .map((ap) => {
        const remaining = Number(ap.remaining_amount ?? ap.total_debt ?? 0)
        const docDate = ap.created_at ? ap.created_at.slice(0, 10) : ap.due_date
        const targetDate = agingMethod === 'due_date' ? ap.due_date : docDate
        const { diffDays, bucket } = calculateAging(targetDate, asOfDate)

        return {
          id: ap.id,
          is_opening: isApOpening(ap),
          doc_no: ap.po_no || ap.invoice_no || 'AP-DOC',
          doc_date: docDate,
          due_date: ap.due_date,
          credit_days: ap.credit_days || 30,
          vendor_name: ap.vendor_name || ap.vendors?.vendor_name || 'ผู้จำหน่าย/คู่ค้า',
          vendor_tax_id: ap.vendors?.tax_id || '-',
          po_id: ap.purchase_orders?.id || ap.po_id || null,
          project_id: ap.purchase_orders?.project_id || ap.purchase_orders?.projects?.id || null,
          project_code: ap.purchase_orders?.projects?.project_code || 'ส่วนกลาง',
          total_debt: Number(ap.total_debt || 0),
          paid_amount: Number(ap.paid_amount || 0),
          remaining,
          diffDays,
          bucket,
          current: bucket === 'current' ? remaining : 0,
          d1_30: bucket === '1-30' ? remaining : 0,
          d31_60: bucket === '31-60' ? remaining : 0,
          d61_90: bucket === '61-90' ? remaining : 0,
          over90: bucket === 'over90' ? remaining : 0,
        }
      })
  }, [apList, selectedVendorId, searchQuery, agingMethod, asOfDate, dateFilter, receivedPoIds, showPaidOpening])
  const awaiting = useMemo(() => apAwaitingSummary(apList, receivedPoIds), [apList, receivedPoIds])

  // Aggregate totals
  const totals = useMemo(() => {
    return agingRows.reduce(
      (acc, row) => ({
        current: acc.current + row.current,
        d1_30: acc.d1_30 + row.d1_30,
        d31_60: acc.d31_60 + row.d31_60,
        d61_90: acc.d61_90 + row.d61_90,
        over90: acc.over90 + row.over90,
        remaining: acc.remaining + row.remaining,
      }),
      { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, over90: 0, remaining: 0 }
    )
  }, [agingRows])

  // Export to Excel / CSV
  const handleExportCSV = () => {
    const headers = [
      'เลขที่เอกสาร/PO',
      'วันที่บันทึก',
      'วันครบกำหนดชำระ',
      'ชื่อผู้จำหน่าย/คู่ค้า',
      'โครงการ',
      'ยอดหนี้รวม',
      'เกินกำหนด (วัน)',
      'ยังไม่ครบกำหนด',
      'เกิน 1-30 วัน',
      'เกิน 31-60 วัน',
      'เกิน 61-90 วัน',
      'เกินกว่า 90 วัน',
      'ยอดคงค้างจ่ายสุทธิ',
    ]

    const rows = agingRows.map((r) => [
      r.doc_no,
      r.doc_date,
      r.due_date,
      r.vendor_name,
      r.project_code,
      r.total_debt,
      r.diffDays > 0 ? r.diffDays : 0,
      r.current,
      r.d1_30,
      r.d31_60,
      r.d61_90,
      r.over90,
      r.remaining,
    ])

    exportToCSV(`AP_Aging_Report_${asOfDate}`, headers, rows)
  }

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Building2}
        title="รายงานเจ้าหนี้"
        subtitle="อายุหนี้คงค้างของผู้ขายและผู้รับเหมา เพื่อวางแผนการจ่ายเงิน"
        actions={
          <>
            <Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => requireWrite(profile?.role, 'accounting') && setShowOpeningModal(true)}>ยอดยกมาเจ้าหนี้</Button>
            <Button icon={<Download className="h-4 w-4" />} onClick={handleExportCSV}>ส่งออก Excel</Button>
          </>
        }
      />
      <LoadError error={loadError} onRetry={loadData} loading={loading} />

      {toastMsg.text && (
        <div className="p-3 rounded-lg text-sm font-semibold bg-rose-50 text-rose-800 border border-rose-200">
          {toastMsg.text}
        </div>
      )}

      {awaiting.count > 0 && (
        <div className="px-3 py-2 rounded-lg text-sm bg-amber-50 text-amber-800 border border-amber-200">
          ไม่รวมเจ้าหนี้ของ {awaiting.count} PO ที่ยังไม่รับของ (ทั้งระบบ คงเหลือ {formatBaht(awaiting.remaining)}) เพราะยังไม่ถึงกำหนดชำระ
        </div>
      )}

      {/* KPI Cards (Aging Buckets) */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {[
          ['คงค้างรวม', totals.remaining, 'text-slate-900 dark:text-slate-100'],
          ['ยังไม่ครบกำหนด', totals.current, 'text-emerald-700'],
          ['เกินกำหนด 1-30 วัน', totals.d1_30, 'text-sky-700'],
          ['เกินกำหนด 31-60 วัน', totals.d31_60, 'text-amber-700'],
          ['เกินกำหนด 61-90 วัน', totals.d61_90, 'text-orange-700'],
          ['เกินกำหนดเกิน 90 วัน', totals.over90, 'text-rose-700'],
        ].map(([label, v, tone]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs text-slate-500 dark:text-slate-400">{label}</div>
            <div className={`text-lg font-bold tabular-nums ${tone}`}>{formatBaht(v)}</div>
          </div>
        ))}
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="relative min-w-[220px] flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
          <input
            type="text"
            placeholder="ค้นหาเลขที่ / ผู้ขาย"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="erp-field pl-9"
          />
        </div>
        <label className="flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
            <Calendar className="h-4 w-4 text-slate-400 dark:text-slate-500" /> ณ วันที่
          </span>
          <input type="date" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} className="erp-field w-auto" />
        </label>
        <label className="flex items-center gap-1.5">
          <span className="font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">นับอายุตาม</span>
          <select value={agingMethod} onChange={(e) => setAgingMethod(e.target.value)} className="erp-field w-auto">
            <option value="due_date">วันครบกำหนด</option>
            <option value="doc_date">วันที่เอกสาร</option>
          </select>
        </label>
        <div className="min-w-[240px]">
          <SearchableSelect
            value={selectedVendorId}
            onChange={(val) => setSelectedVendorId(val)}
            options={[
              { value: 'ALL', label: 'ทุกผู้ขาย' },
              ...vendors.map((v) => ({
                value: v.id,
                label: v.vendor_name,
                subLabel: v.tax_id || '',
                keywords: `${v.vendor_name} ${v.tax_id || ''}`,
              })),
            ]}
            size="sm"
          />
        </div>
        <label className="flex items-center gap-1.5 whitespace-nowrap font-semibold text-slate-700 dark:text-slate-200">
          <input type="checkbox" checked={showPaidOpening} onChange={(e) => setShowPaidOpening(e.target.checked)} />
          แสดงยอดยกมาที่จ่ายครบแล้ว
        </label>
      </div>

      {/* Date / Month / Year Filter */}
      <AccountingDateFilter
        value={dateFilter}
        onChange={setDateFilter}
        dateLabel={agingMethod === 'due_date' ? 'วันครบกำหนด' : 'วันที่ตั้งหนี้'}
      />

      {/* AP Aging Table */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-400">
            <thead className="erp-thead">
              <tr>
                <th className="px-2 py-2 whitespace-nowrap">เลขที่เอกสาร / PO</th>
                <th className="px-2 py-2 whitespace-nowrap">วันนัดชำระ</th>
                <th className="px-2 py-2 min-w-[140px]">ผู้ขาย / ผู้รับเหมา</th>
                <th className="px-2 py-2 whitespace-nowrap">โครงการ</th>
                <th className="px-2 py-2 text-center">เครดิต (วัน)</th>
                <th className="px-2 py-2 text-center">เกิน (วัน)</th>
                <th className="px-2 py-2 text-right text-emerald-800">ยังไม่ครบกำหนด</th>
                <th className="px-2 py-2 text-right whitespace-nowrap text-sky-800">1-30 วัน</th>
                <th className="px-2 py-2 text-right whitespace-nowrap text-amber-800">31-60 วัน</th>
                <th className="px-2 py-2 text-right whitespace-nowrap text-orange-800">61-90 วัน</th>
                <th className="px-2 py-2 text-right whitespace-nowrap text-rose-800">เกิน 90 วัน</th>
                <th className="px-2 py-2 text-right whitespace-nowrap font-bold text-slate-900 dark:text-slate-100">คงค้าง</th>
                <th className="px-2 py-2 text-center whitespace-nowrap">ดู</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan="13" className="erp-empty">
                    กำลังโหลดข้อมูล...
                  </td>
                </tr>
              ) : agingRows.length === 0 ? (
                <tr>
                  <td colSpan="13" className="erp-empty">
                    ไม่มีเจ้าหนี้คงค้าง ณ วันที่เลือก
                  </td>
                </tr>
              ) : (
                agingRows.map((row) => (
                  <tr
                    key={row.id}
                    {...rowClick(() => setSelectedApDetail(row))}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition group"
                  >
                    <td className="px-2 py-1.5 font-mono font-bold text-sky-800 whitespace-nowrap">
                      {row.po_id ? (
                        <Link
                          to={`/purchasing/po/${row.po_id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="hover:underline flex items-center gap-1"
                        >
                          <span>{row.doc_no}</span>
                        </Link>
                      ) : (
                        <span>{row.doc_no}</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap tabular-nums text-slate-900 dark:text-slate-100">
                      {formatThaiDate(row.due_date)}
                    </td>
                    <td className="px-2 py-1.5 font-semibold text-slate-900 min-w-[140px] dark:text-slate-100">
                      {row.vendor_name}
                    </td>
                    <td className="px-2 py-1.5 text-sky-700 whitespace-nowrap">
                      {row.project_id ? (
                        <Link
                          to={`/projects/${row.project_id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="hover:underline font-semibold inline-flex items-center gap-1"
                        >
                          <Building2 className="h-3 w-3 text-sky-500 shrink-0" />
                          <span>[{row.project_code}]</span>
                        </Link>
                      ) : (
                        <span>{row.project_code}</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-center font-mono whitespace-nowrap">
                      {row.credit_days}
                    </td>
                    <td className="px-2 py-1.5 text-center font-mono font-bold whitespace-nowrap">
                      {row.diffDays > 0 ? (
                        <span className="text-rose-600">+{row.diffDays}</span>
                      ) : (
                        <span className="text-emerald-600">0</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono font-semibold text-emerald-700 whitespace-nowrap tabular-nums">
                      {row.current > 0 ? formatBaht(row.current) : '-'}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono font-semibold text-sky-700 whitespace-nowrap tabular-nums">
                      {row.d1_30 > 0 ? formatBaht(row.d1_30) : '-'}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono font-semibold text-amber-700 whitespace-nowrap tabular-nums">
                      {row.d31_60 > 0 ? formatBaht(row.d31_60) : '-'}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono font-semibold text-orange-700 whitespace-nowrap tabular-nums">
                      {row.d61_90 > 0 ? formatBaht(row.d61_90) : '-'}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono font-semibold text-rose-700 whitespace-nowrap tabular-nums">
                      {row.over90 > 0 ? formatBaht(row.over90) : '-'}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono font-bold text-slate-900 bg-slate-50/50 whitespace-nowrap tabular-nums dark:text-slate-100 dark:bg-slate-800/60">
                      {formatBaht(row.remaining)}
                    </td>
                    <td className="px-2 py-1.5 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => setSelectedApDetail(row)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-700 hover:text-sky-600 hover:border-sky-200 transition cursor-pointer"
                        title="ดูรายละเอียดเจ้าหนี้"
                        aria-label="ดูรายละเอียดเจ้าหนี้"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {/* Grand Total Footer */}
            {agingRows.length > 0 && (
              <tfoot className="bg-slate-100/75 font-bold text-sm border-t-2 border-slate-300 dark:bg-slate-800 dark:border-slate-700">
                <tr>
                  <td colSpan="6" className="px-2 py-1.5 text-right tabular-nums text-slate-700 whitespace-nowrap dark:text-slate-300">
                    รวมทั้งหมด
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-emerald-800 whitespace-nowrap tabular-nums">
                    {formatBaht(totals.current)}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-sky-800 whitespace-nowrap tabular-nums">
                    {formatBaht(totals.d1_30)}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-amber-800 whitespace-nowrap tabular-nums">
                    {formatBaht(totals.d31_60)}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-orange-800 whitespace-nowrap tabular-nums">
                    {formatBaht(totals.d61_90)}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-rose-800 whitespace-nowrap tabular-nums">
                    {formatBaht(totals.over90)}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-slate-900 text-sm bg-slate-200/50 whitespace-nowrap tabular-nums dark:text-slate-100">
                    {formatBaht(totals.remaining)}
                  </td>
                  <td className="px-2 py-1.5 bg-slate-100/75 dark:bg-slate-800"></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Detail Modal for AP Record */}
      {selectedApDetail && (
        <ApDetailModal
          row={selectedApDetail}
          canWrite={() => requireWrite(profile?.role, 'accounting')}
          onClose={() => setSelectedApDetail(null)}
          onChanged={() => {
            setSelectedApDetail(null)
            loadData()
          }}
        />
      )}

      {/* AP Opening Balance Modal */}
      {showOpeningModal && (
        <ApOpeningBalanceModal
          vendors={vendors}
          onClose={() => setShowOpeningModal(false)}
          onSuccess={() => {
            setShowOpeningModal(false)
            setToastMsg({ text: 'บันทึกยอดยกมาเจ้าหนี้เริ่มต้นสำเร็จ', type: 'success' })
            loadData()
          }}
        />
      )}
    </div>
  )
}

function ApOpeningBalanceModal({ vendors, onClose, onSuccess }) {
  const today = localToday()
  const [vendorId, setVendorId] = useState('')
  const [customVendorName, setCustomVendorName] = useState('')
  const [docNo, setDocNo] = useState(`OB-AP-${localToday().slice(2, 7).replace('-', '')}`)
  const [invoiceDate, setInvoiceDate] = useState(today)
  const [dueDate, setDueDate] = useState(today)
  const [amount, setAmount] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  const handleSubmit = async (e) => {
    e.preventDefault()
    const numAmt = Number(amount || 0)
    const selectedVendor = vendors.find((v) => v.id === vendorId)
    const resolvedVendorName = selectedVendor?.vendor_name || customVendorName.trim()
    if (!resolvedVendorName || numAmt <= 0) {
      setErr('กรุณาระบุชื่อผู้จำหน่าย และยอดหนี้ยกมามากกว่า 0')
      return
    }
    setSaving(true)
    setErr('')
    try {
      // the picker can hold a contacts id; accounts_payable.vendor_id references vendors
      const legacyVendorId = selectedVendor ? await ensureLegacyVendorId(selectedVendor) : null
      if (selectedVendor && !legacyVendorId) throw new Error('เชื่อมผู้จำหน่ายกับทะเบียนผู้ขายไม่สำเร็จ ยังไม่ได้บันทึก')
      await createApOpening({
        vendorId: legacyVendorId,
        vendorName: resolvedVendorName,
        invoiceNo: docNo,
        invoiceDate,
        dueDate,
        amount: numAmt,
      })
      onSuccess()
    } catch (error) {
      setErr(error.message || 'บันทึกยอดยกมาเจ้าหนี้ไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal onClose={onClose} size="sm">
      <form
        onSubmit={handleSubmit}
        className="p-5 space-y-4 text-sm"
      >
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            บันทึกยอดยกมาเจ้าหนี้
          </h3>
          <button type="button" onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer dark:text-slate-500">
            <X className="h-4 w-4" />
          </button>
        </div>
        {err && <div className="p-2.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200">{err}</div>}
        <div className="space-y-3">
          <div>
            <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">ผู้จำหน่าย / เจ้าหนี้ *</label>
            <SearchableSelect
              value={vendorId}
              onChange={(val) => setVendorId(val)}
              options={[
                { value: '', label: '-- เลือกจากทะเบียน หรือพิมพ์ชื่อด้านล่าง --' },
                ...vendors.map((v) => ({
                  value: v.id,
                  label: v.vendor_name,
                  keywords: `${v.vendor_name} ${v.tax_id || ''}`,
                })),
              ]}
            />
            {!vendorId && (
              <input
                type="text"
                placeholder="หรือพิมพ์ชื่อเจ้าหนี้ / ร้านค้า..."
                value={customVendorName}
                onChange={(e) => setCustomVendorName(e.target.value)}
                className="w-full mt-1.5 px-3 py-1.5 border border-slate-200 rounded-lg bg-white text-slate-900 dark:text-slate-100 dark:bg-slate-900 dark:border-slate-700"
              />
            )}
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">เลขที่เอกสารอ้างอิง *</label>
              <input
                type="text"
                required
                value={docNo}
                onChange={(e) => setDocNo(e.target.value)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-900 dark:text-slate-100 dark:bg-slate-900 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">ยอดค้างจ่ายยกมา (บาท) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-900 font-bold dark:text-slate-100 dark:bg-slate-900 dark:border-slate-700"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">วันที่บิลเดิม</label>
              <input
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-900 dark:text-slate-100 dark:bg-slate-900 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">วันครบกำหนดชำระ *</label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-900 dark:text-slate-100 dark:bg-slate-900 dark:border-slate-700"
              />
            </div>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-700">
          <button type="button" onClick={onClose} className="px-3.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 cursor-pointer dark:text-slate-400 dark:border-slate-700">
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold cursor-pointer disabled:opacity-50"
          >
            {saving ? 'กำลังบันทึก...' : 'บันทึกยอดยกมา'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

// Payments of an opening payable have no other page: a PO payable is handled on its PO.
function ApOpeningActions({ row, canWrite, onChanged }) {
  const [payments, setPayments] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    supabase
      .from('payment_transactions')
      .select('id, transaction_no, payment_date, amount_paid, status')
      .eq('document_type', 'AP')
      .eq('document_id', row.id)
      .order('payment_date')
      .then(({ data, error: err }) => {
        if (err) setError(rpcErrorText(err))
        else setPayments((data || []).filter((p) => p.status !== 'cancelled'))
      })
  }, [row.id])

  const run = async (message, title, action, done) => {
    if (!canWrite()) return
    const reason = await promptDialog(message, { title, danger: true, placeholder: 'เหตุผลการยกเลิก' })
    if (!reason?.trim()) return
    setBusy(true)
    setError('')
    try {
      await action(reason.trim())
      toast(done, 'success')
      onChanged()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }
  const cancelPayment = (p) =>
    run(`ยกเลิกการจ่าย ${p.transaction_no || ''} ${formatBaht(p.amount_paid)} และกลับรายการบัญชี`, 'ยกเลิกการจ่ายเงิน', async (reason) => {
      const { error: err } = await supabase.rpc('cancel_po_payment', { p_payment_id: p.id, p_reason: reason })
      if (err) throw new Error(rpcErrorText(err))
    }, 'ยกเลิกการจ่ายเงินแล้ว')
  const cancelOpening = () =>
    run(`ยกเลิกยอดยกมา ${row.doc_no} ${formatBaht(row.total_debt)} และกลับรายการบัญชี`, 'ยกเลิกยอดยกมาเจ้าหนี้',
      (reason) => cancelApOpening(row.id, reason), 'ยกเลิกยอดยกมาแล้ว')

  return (
    <div className="space-y-2">
      <h4 className="text-sm font-bold text-slate-900 dark:text-white">ยอดยกมา: การจ่ายเงินและการยกเลิก</h4>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      {payments?.map((p) => (
        <div key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700">
          <span>{p.transaction_no} · {formatThaiDate(p.payment_date)} · {formatBaht(p.amount_paid)}</span>
          <Button variant="danger" size="sm" disabled={busy} onClick={() => cancelPayment(p)}>ยกเลิกการจ่าย</Button>
        </div>
      ))}
      {payments?.length === 0 && (
        <Button variant="danger" size="sm" loading={busy} onClick={cancelOpening}>ยกเลิกยอดยกมานี้</Button>
      )}
      {payments?.length > 0 && <p className="text-xs text-slate-500 dark:text-slate-400">ต้องยกเลิกการจ่ายทุกรายการก่อน จึงจะยกเลิกยอดยกมาได้</p>}
    </div>
  )
}

function ApDetailModal({ row, canWrite, onClose, onChanged }) {
  if (!row) return null

  const isOverdue = row.diffDays > 0

  return (
    <Modal onClose={onClose} size="md" className="overflow-hidden flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-slate-900 to-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center dark:bg-slate-900">
              <FileText className="w-5 h-5 text-sky-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-white font-mono">{row.doc_no}</h3>
                <span className={`px-2 py-0.5 rounded text-xs font-bold ${
                  isOverdue ? 'bg-rose-500/30 text-rose-300 border border-rose-400/40' : 'bg-emerald-500/30 text-emerald-300 border border-emerald-400/40'
                }`}>
                  {isOverdue ? `เกินกำหนด ${row.diffDays} วัน` : 'ปกติ (ยังไม่ถึงกำหนด)'}
                </span>
              </div>
              <p className="text-sm text-slate-300">
                รายละเอียดเจ้าหนี้
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition dark:text-slate-500"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 text-sm text-slate-700 dark:text-slate-300">
          {/* Vendor & Project Info Card */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50/80 dark:bg-slate-800/50 p-4 rounded-xl border border-slate-200 dark:border-slate-700">
            <div>
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400">ผู้จำหน่าย / เจ้าหนี้</p>
              <p className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">{row.vendor_name}</p>
              <p className="text-xs text-slate-500 font-mono mt-0.5 dark:text-slate-400">เลขประจำตัวผู้เสียภาษี: {row.vendor_tax_id}</p>
            </div>
            <div>
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400">โครงการ / ไซต์งาน</p>
              {row.project_id ? (
                <Link
                  to={`/projects/${row.project_id}`}
                  className="inline-flex items-center gap-1.5 text-sm font-bold text-sky-700 dark:text-sky-400 hover:underline mt-0.5"
                >
                  <Building2 className="w-3.5 h-3.5 text-sky-500" />
                  <span>[{row.project_code}]</span>
                  <ExternalLink className="w-3 h-3 text-slate-400 dark:text-slate-500" />
                </Link>
              ) : (
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-300 mt-0.5">{row.project_code}</p>
              )}
            </div>
            <div>
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400">วันครบกำหนด</p>
              <p className="text-sm tabular-nums font-bold text-slate-900 dark:text-white mt-0.5">{formatThaiDate(row.due_date)}</p>
              <p className="text-xs text-slate-500 mt-0.5 dark:text-slate-400">เครดิตเทอม: {row.credit_days} วัน</p>
            </div>
            <div>
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400">วันที่เอกสาร / บันทึกหนี้</p>
              <p className="text-sm tabular-nums text-slate-900 dark:text-white mt-0.5">{row.doc_date ? formatThaiDate(row.doc_date) : '-'}</p>
              <p className="text-xs text-slate-500 mt-0.5 dark:text-slate-400">ช่วงอายุ: {row.bucket}</p>
            </div>
          </div>

          {/* Debt Summary Cards */}
          <div className="grid grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-slate-100/70 dark:bg-slate-800 text-center">
              <span className="text-xs text-slate-500 dark:text-slate-400 block font-bold">ยอดหนี้ตั้งต้น</span>
              <span className="text-sm font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                {formatBaht(row.total_debt || row.remaining)}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-center border border-emerald-200 dark:border-emerald-800">
              <span className="text-xs text-emerald-700 dark:text-emerald-400 block font-bold">จ่ายชำระแล้ว</span>
              <span className="text-sm font-mono font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
                {formatBaht(row.paid_amount || 0)}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-center border border-rose-200 dark:border-rose-800">
              <span className="text-xs text-rose-700 dark:text-rose-400 block font-bold">ยอดคงค้างสุทธิ</span>
              <span className="text-base font-mono font-bold text-rose-800 dark:text-rose-300 tabular-nums">
                {formatBaht(row.remaining)}
              </span>
            </div>
          </div>

          {/* Aging Distribution */}
          <div>
            <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-2">ยอดตามช่วงอายุหนี้</h4>
            <div className="grid grid-cols-5 gap-2 text-center text-sm">
              <div className={`p-2 rounded-lg border ${row.current > 0 ? 'bg-emerald-50 border-emerald-300 dark:bg-emerald-950/40' : 'bg-slate-50 border-slate-200 dark:bg-slate-800 dark:border-slate-700'}`}>
                <span className="text-xs text-slate-500 block font-bold dark:text-slate-400">ยังไม่ถึงกำหนด</span>
                <span className="font-sans tabular-nums font-bold text-emerald-800 dark:text-emerald-400">{row.current > 0 ? formatBaht(row.current) : '-'}</span>
              </div>
              <div className={`p-2 rounded-lg border ${row.d1_30 > 0 ? 'bg-sky-50 border-sky-300 dark:bg-sky-950/40' : 'bg-slate-50 border-slate-200 dark:bg-slate-800 dark:border-slate-700'}`}>
                <span className="text-xs text-slate-500 block font-bold dark:text-slate-400">1-30 วัน</span>
                <span className="font-sans tabular-nums font-bold text-sky-800 dark:text-sky-400">{row.d1_30 > 0 ? formatBaht(row.d1_30) : '-'}</span>
              </div>
              <div className={`p-2 rounded-lg border ${row.d31_60 > 0 ? 'bg-amber-50 border-amber-300 dark:bg-amber-950/40' : 'bg-slate-50 border-slate-200 dark:bg-slate-800 dark:border-slate-700'}`}>
                <span className="text-xs text-slate-500 block font-bold dark:text-slate-400">31-60 วัน</span>
                <span className="font-sans tabular-nums font-bold text-amber-800 dark:text-amber-400">{row.d31_60 > 0 ? formatBaht(row.d31_60) : '-'}</span>
              </div>
              <div className={`p-2 rounded-lg border ${row.d61_90 > 0 ? 'bg-orange-50 border-orange-300 dark:bg-orange-950/40' : 'bg-slate-50 border-slate-200 dark:bg-slate-800 dark:border-slate-700'}`}>
                <span className="text-xs text-slate-500 block font-bold dark:text-slate-400">61-90 วัน</span>
                <span className="font-sans tabular-nums font-bold text-orange-800 dark:text-orange-400">{row.d61_90 > 0 ? formatBaht(row.d61_90) : '-'}</span>
              </div>
              <div className={`p-2 rounded-lg border ${row.over90 > 0 ? 'bg-rose-50 border-rose-300 dark:bg-rose-950/40' : 'bg-slate-50 border-slate-200 dark:bg-slate-800 dark:border-slate-700'}`}>
                <span className="text-xs text-slate-500 block font-bold dark:text-slate-400">&gt; 90 วัน</span>
                <span className="font-sans tabular-nums font-bold text-rose-800 dark:text-rose-400">{row.over90 > 0 ? formatBaht(row.over90) : '-'}</span>
              </div>
            </div>
          </div>

          {row.is_opening && <ApOpeningActions row={row} canWrite={canWrite} onChanged={onChanged} />}

          {/* Source PO Items Breakdown */}
          {row.po_id && (
            <SourceItemsBreakdown
              sourceType="PO"
              poId={row.po_id}
              title={`รายการสินค้าที่สั่งซื้อตาม PO (${row.po_no || row.doc_no})`}
            />
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {row.po_id && (
              <Link
                to={`/purchasing/po/${row.po_id}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold text-sky-700 bg-white border border-sky-300 rounded-lg hover:bg-sky-50 shadow-sm dark:bg-slate-900"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>ไปที่ใบสั่งซื้อ (PO)</span>
              </Link>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 shadow-sm transition dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700"
          >
            ปิดหน้าต่าง
          </button>
        </div>
    </Modal>
  )
}

