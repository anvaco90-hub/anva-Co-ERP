import { useCallback, useEffect, useMemo, useState } from 'react'
import { rowClick } from '../../lib/rowClick'
import { Link, useOutletContext, useNavigate, useSearchParams } from 'react-router-dom'
import { Calendar, Download, FileCheck2, Lock, Search, Undo2 } from 'lucide-react'
import { supabase, fetchAll } from '../../lib/supabase'
import { toast } from '../../lib/toast'
import { confirmDialog } from '../../lib/confirmDialog'
import { baht } from '../../lib/projects'
import { localToday } from '../../lib/dates'
import { formatThaiDate, exportToCSV } from '../../lib/accounting'
import { requireWrite, errorMessage } from '../../lib/permissions'
import { useAuth } from '../../context/AuthContext'
import { filterPoFiling, filingTotals, poBeforeVat } from '../../lib/poTaxFiling'
import Button from '../../components/common/Button'
import PageHeader from '../../components/common/PageHeader'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import StatusTabs from '../../components/common/StatusTabs'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import { createDefaultAccountingDateFilter, matchesAccountingDateFilter } from '../../lib/accountingDateFilter'

const VIEWS = [['unfiled', 'ยังไม่ยื่น', 'warning'], ['filed', 'ยื่นแล้ว', 'success'], ['all', 'ทั้งหมด']]
const vendorOf = (p) => p.vendors?.vendor_name || p.custom_vendor_name || '-'

export default function PoTaxFilingPage() {
  const navigate = useNavigate()
  const { profile } = useAuth()
  const [pos, setPos] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [searchParams] = useSearchParams()
  const [view, setView] = useState(() => (searchParams.get('view') === 'all' ? 'all' : 'unfiled'))
  const [month, setMonth] = useState(() => localToday().slice(0, 7))
  const [selected, setSelected] = useState([])
  const [busy, setBusy] = useState(false)
  const [q, setQ] = useState(() => searchParams.get('q') || '')
  const outletCtx = useOutletContext() || {}
  const [localDateFilter, setLocalDateFilter] = useState(createDefaultAccountingDateFilter)
  const dateFilter = outletCtx.dateFilter || localDateFilter
  const setDateFilter = outletCtx.setDateFilter || setLocalDateFilter

  const load = useCallback(async () => {
    setLoading(true)
    const res = await fetchAll(() =>
      supabase
        .from('purchase_orders')
        .select('id, po_no, order_date, status, tax_type, vat_rate, vat_amount, total_amount, vendor_tax_invoice_no, tax_invoice_date, custom_vendor_name, tax_filing_month, tax_filed_at, vendors(vendor_name, tax_id), projects(project_code, project_name)')
    )
    setLoadError(res.error ? `${loadErrorOf(res)} (รัน migration 108 แล้วหรือยัง)` : '')
    setPos((res.data || []).sort((a, b) => String(b.order_date).localeCompare(String(a.order_date))))
    setSelected([])
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  // 'filed' narrows to the chosen month = the filing report for that month
  const list = useMemo(() => filterPoFiling(pos, { view, month: view === 'filed' ? month : '' }), [pos, view, month])
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return list.filter((p) =>
      (!t || [p.po_no, vendorOf(p), p.vendor_tax_invoice_no, p.projects?.project_code, p.projects?.project_name].some((v) => String(v || '').toLowerCase().includes(t)))
      && matchesAccountingDateFilter(p.tax_invoice_date || p.order_date, dateFilter))
  }, [list, q, dateFilter])
  const totals = filingTotals(shown)
  // only rows still visible can be filed, so a search never files hidden POs
  const picked = selected.filter((id) => shown.some((p) => p.id === id))
  const pickedTotals = filingTotals(shown.filter((p) => picked.includes(p.id)))
  const allChecked = shown.length > 0 && shown.every((p) => selected.includes(p.id))

  const setFiling = async (ids, m) => {
    if (!requireWrite(profile?.role, 'accounting') || !ids.length) return
    const msg = m ? `ทำเครื่องหมายยื่นภาษีเดือน ${m} ให้ ${ids.length} ใบ?` : `ยกเลิกการยื่นภาษีของ ${ids.length} ใบ?`
    if (!(await confirmDialog(msg, { danger: !m }))) return
    setBusy(true)
    const { error } = await supabase.rpc('set_po_tax_filing', { p_ids: ids, p_month: m })
    setBusy(false)
    if (error) return toast(errorMessage(error), 'error')
    toast(m ? 'บันทึกการยื่นภาษีแล้ว' : 'ยกเลิกการยื่นภาษีแล้ว', 'success')
    load()
  }

  const exportReport = () =>
    exportToCSV(
      `ภาษีซื้อจากใบ PO ${view === 'filed' ? month : view}`,
      ['เดือนที่ยื่น', 'เลขที่ PO', 'วันที่ PO', 'ผู้ขาย', 'เลขผู้เสียภาษี', 'เลขที่ใบกำกับ', 'วันที่ใบกำกับ', 'มูลค่าก่อน VAT', 'VAT'],
      list.map((p) => [p.tax_filing_month || '', p.po_no, p.order_date, vendorOf(p), p.vendors?.tax_id || '', p.vendor_tax_invoice_no || '', p.tax_invoice_date || '', poBeforeVat(p), p.vat_amount || 0])
    )

  return (
    <div className="space-y-3">
      <PageHeader
        icon={FileCheck2}
        title="ยื่นภาษีซื้อจากใบ PO"
        subtitle="เลือกใบ PO ที่มี VAT เพื่อยื่นภาษีในเดือนที่ต้องการ ยกเลิกได้ภายหลัง"
        actions={<Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={exportReport} disabled={!list.length}>ส่งออกรายงาน</Button>}
      />
      <LoadError error={loadError} onRetry={load} loading={loading} />

      <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <StatusTabs
          value={view}
          onChange={(v) => { setView(v); setSelected([]) }}
          items={VIEWS.map(([key, label, tone]) => ({ key, label, tone, count: filterPoFiling(pos, { view: key, month: key === 'filed' ? month : '' }).length }))}
          summary={<>{totals.count} ใบ · ก่อน VAT {baht(totals.subtotal)} · <b className="text-slate-900 dark:text-slate-100">VAT รวม {baht(totals.vat)}</b></>}
        />
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="erp-field pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาเลขที่ PO ผู้ขาย ใบกำกับ หน้างาน..." />
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2 text-sm">
            {picked.length > 0 && <span className="text-slate-600 tabular-nums dark:text-slate-300">เลือกแล้ว VAT {baht(pickedTotals.vat)}</span>}
            <label className="flex items-center gap-1.5 font-semibold whitespace-nowrap text-slate-700 dark:text-slate-300">
              <Calendar className="h-3.5 w-3.5" /> เดือนที่ยื่นภาษี
              <input type="month" className="erp-field w-44" value={month} onChange={(e) => setMonth(e.target.value)} />
            </label>
            {view !== 'filed' ? (
              <Button loading={busy} disabled={!picked.length || !month} icon={<Lock className="h-4 w-4" />} onClick={() => setFiling(picked, month)}>
                ยื่นภาษีเดือนนี้ ({picked.length})
              </Button>
            ) : (
              <Button variant="danger" loading={busy} disabled={!picked.length} icon={<Undo2 className="h-4 w-4" />} onClick={() => setFiling(picked, null)}>
                ยกเลิกการยื่น ({picked.length})
              </Button>
            )}
          </div>
        </div>
        <AccountingDateFilter bare value={dateFilter} onChange={setDateFilter} dateLabel="วันที่ใบกำกับ" />
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="erp-thead">
            <tr>
              <th className="py-2 px-3 w-9 text-center">
                <input type="checkbox" aria-label="เลือกทั้งหมด" checked={allChecked} onChange={() => setSelected(allChecked ? [] : shown.map((p) => p.id))} />
              </th>
              <th className="py-2 px-3 whitespace-nowrap">เลขที่ PO</th>
              <th className="py-2 px-3 whitespace-nowrap">วันที่</th>
              <th className="py-2 px-3">ผู้ขาย</th>
              <th className="py-2 px-3">หน้างาน</th>
              <th className="py-2 px-3 whitespace-nowrap">เลขที่ใบกำกับ</th>
              <th className="py-2 px-3 text-right">ก่อน VAT</th>
              <th className="py-2 px-3 text-right">VAT</th>
              <th className="py-2 px-3 whitespace-nowrap">ยื่นภาษี</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <tr><td colSpan={9} className="erp-empty">กำลังโหลดข้อมูล...</td></tr>
            ) : shown.length === 0 ? (
              <tr><td colSpan={9} className="erp-empty">ไม่มีใบ PO ในมุมมองนี้</td></tr>
            ) : (
              shown.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50" {...rowClick(() => navigate(`/purchasing/po/${p.id}`))}>
                  <td className="py-1.5 px-3 text-center">
                    <input
                      type="checkbox"
                      aria-label={`เลือก ${p.po_no}`}
                      checked={selected.includes(p.id)}
                      onChange={() => setSelected((s) => (s.includes(p.id) ? s.filter((x) => x !== p.id) : [...s, p.id]))}
                    />
                  </td>
                  <td className="py-1.5 px-3 font-semibold"><Link to={`/purchasing/po/${p.id}`} className="whitespace-nowrap text-sky-800 hover:underline dark:text-sky-400">{p.po_no}</Link></td>
                  <td className="py-1.5 px-3 whitespace-nowrap">{formatThaiDate(p.order_date)}</td>
                  <td className="py-1.5 px-3">{vendorOf(p)}</td>
                  <td className="py-1.5 px-3">{p.projects?.project_name || '-'}</td>
                  <td className="py-1.5 px-3">{p.vendor_tax_invoice_no || <span className="text-amber-600">ยังไม่มี</span>}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{baht(poBeforeVat(p))}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums font-semibold">{baht(p.vat_amount)}</td>
                  <td className="py-1.5 px-3 whitespace-nowrap">
                    {p.tax_filing_month ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                        <Lock className="h-3 w-3" /> {p.tax_filing_month}
                        {view === 'all' && (
                          <button type="button" title="ยกเลิกการยื่น" aria-label="ยกเลิกการยื่น" className="ml-1 text-rose-600" onClick={() => setFiling([p.id], null)}>
                            <Undo2 className="h-3 w-3" />
                          </button>
                        )}
                      </span>
                    ) : (
                      <span className="text-slate-400">ยังไม่ยื่น</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
