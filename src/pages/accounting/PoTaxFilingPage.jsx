import { useCallback, useEffect, useMemo, useState } from 'react'
import { rowClick } from '../../lib/rowClick'
import { Link, useOutletContext, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, Calendar, Download, FileCheck2, Lock, Search, Undo2 } from 'lucide-react'
import { supabase, fetchAll } from '../../lib/supabase'
import { toast } from '../../lib/toast'
import { confirmDialog } from '../../lib/confirmDialog'
import { baht } from '../../lib/projects'
import { localToday } from '../../lib/dates'
import { formatThaiDate, exportToCSV } from '../../lib/accounting'
import { requireWrite, errorMessage } from '../../lib/permissions'
import { useAuth } from '../../context/AuthContext'
import { buildFilingRows, filterFiling, filingTotals, repeatLabel } from '../../lib/poTaxFiling'
import Button from '../../components/common/Button'
import PageHeader from '../../components/common/PageHeader'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import StatusTabs from '../../components/common/StatusTabs'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import { createDefaultAccountingDateFilter, matchesAccountingDateFilter } from '../../lib/accountingDateFilter'

const VIEWS = [['unfiled', 'ยังไม่ยื่น', 'warning'], ['filed', 'ยื่นแล้ว', 'success'], ['all', 'ทั้งหมด']]
const KIND_LABEL = { PO: 'PO', EXP: 'ค่าใช้จ่าย' }
const KINDS = [{ key: 'all', label: 'ทั้งหมด' }, { key: 'PO', label: KIND_LABEL.PO }, { key: 'EXP', label: KIND_LABEL.EXP }]
const pathOf = (r) => (r.kind === 'PO' ? `/purchasing/po/${r.id}` : `/accounting/expenses/${r.id}`)
const repeatText = (r) => r.repeats.map(repeatLabel).join(', ')

export default function PoTaxFilingPage() {
  const navigate = useNavigate()
  const { profile } = useAuth()
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [searchParams] = useSearchParams()
  const [view, setView] = useState(() => (searchParams.get('view') === 'all' ? 'all' : 'unfiled'))
  const [kind, setKind] = useState('all')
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
    const [pos, expenses, vendors] = await Promise.all([
      fetchAll(() =>
        supabase
          .from('purchase_orders')
          .select('id, po_no, order_date, status, tax_type, vat_rate, vat_amount, total_amount, vendor_id, vendor_tax_invoice_no, tax_invoice_date, custom_vendor_name, tax_filing_month, vendors(vendor_name, tax_id), projects(project_code, project_name)')
      ),
      fetchAll(() =>
        supabase
          .from('expenses')
          .select('id, expense_no, expense_date, status, po_id, reference_no, subtotal, vat_amount, vendor_id, vendor_tax_invoice_no, tax_invoice_date, tax_filing_month, contacts(company_name, business_name, tax_id), projects(project_code, project_name)')
          .is('po_id', null)
          .gt('vat_amount', 0)
      ),
      // expenses.vendor_id has no foreign key, so it cannot be embedded
      fetchAll(() => supabase.from('vendors').select('id, vendor_name, tax_id')),
    ])
    const failed = loadErrorOf(pos, expenses, vendors)
    setLoadError(failed && `${failed} (รัน migration 242 แล้วหรือยัง)`)
    setRows(buildFilingRows({ pos: pos.data || [], expenses: expenses.data || [], vendors: vendors.data || [] }))
    setSelected([])
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  // 'filed' narrows to the chosen month = the filing report for that month
  const list = useMemo(() => filterFiling(rows, { view, kind, month: view === 'filed' ? month : '' }), [rows, view, kind, month])
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return list.filter((r) =>
      (!t || [r.no, r.vendor, r.invoiceNo, r.project?.project_code, r.project?.project_name].some((v) => String(v || '').toLowerCase().includes(t)))
      && matchesAccountingDateFilter(r.invoiceDate || r.date, dateFilter))
  }, [list, q, dateFilter])
  const totals = filingTotals(shown)
  // a filed document must be unmarked before it can take another month (243)
  const selectable = view === 'filed' ? shown : shown.filter((r) => !r.month)
  // only rows still visible can be filed, so a search never files hidden documents
  const picked = selectable.filter((r) => selected.includes(r.key))
  const pickedTotals = filingTotals(picked)
  const allChecked = selectable.length > 0 && picked.length === selectable.length
  const incomplete = Boolean(loadError) // one list may be missing: nothing is filed or exported from it

  const setFiling = async (docs, m) => {
    if (!requireWrite(profile?.role, 'accounting') || !docs.length || incomplete) return
    const ids = (k) => docs.filter((r) => r.kind === k).map((r) => r.id)
    const counts = ['PO', 'EXP'].filter((k) => ids(k).length).map((k) => `${KIND_LABEL[k]} ${ids(k).length} ใบ`).join(' และ ')
    const repeated = m ? docs.filter((r) => r.repeats.length) : []
    const msg = m ? `ทำเครื่องหมายยื่นภาษีเดือน ${m} ให้ ${counts}?` : `ยกเลิกการยื่นภาษีของ ${counts}?`
    const ok = await confirmDialog(repeated.length ? `${msg}\n\nรายการนี้อาจซ้ำกับ PO ตรวจก่อนยืนยัน:` : msg, {
      danger: !m,
      details: repeated.length ? repeated.map((r) => `${r.no} อาจซ้ำกับ ${repeatText(r)}`) : undefined,
    })
    if (!ok) return
    setBusy(true)
    const { error } = await supabase.rpc('set_input_vat_filing', { p_po_ids: ids('PO'), p_expense_ids: ids('EXP'), p_month: m })
    setBusy(false)
    if (error) return toast(errorMessage(error), 'error')
    toast(m ? 'บันทึกการยื่นภาษีแล้ว' : 'ยกเลิกการยื่นภาษีแล้ว', 'success')
    load()
  }

  const exportReport = () =>
    exportToCSV(
      `ภาษีซื้อ${kind === 'all' ? '' : ` ${KIND_LABEL[kind]}`} ${view === 'filed' ? month : view}`,
      ['เดือนที่ยื่น', 'ประเภท', 'เลขที่เอกสาร', 'วันที่เอกสาร', 'ผู้ขาย', 'เลขผู้เสียภาษี', 'เลขที่ใบกำกับ', 'วันที่ใบกำกับ', 'มูลค่าก่อน VAT', 'VAT', 'อาจซ้ำกับ PO'],
      list.map((r) => [r.month || '', KIND_LABEL[r.kind], r.no, r.date, r.vendor || '-', r.taxId, r.invoiceNo, r.invoiceDate, r.base, r.vat, repeatText(r)])
    )

  return (
    <div className="space-y-3">
      <PageHeader
        icon={FileCheck2}
        title="ยื่นภาษีซื้อ (PO / ค่าใช้จ่าย)"
        subtitle="เลือกใบ PO และค่าใช้จ่ายที่มี VAT เพื่อยื่นภาษีในเดือนที่ต้องการ ยกเลิกได้ภายหลัง ค่าใช้จ่ายที่สร้างจาก PO นับที่ใบ PO แล้ว"
        actions={<Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={exportReport} disabled={!list.length || incomplete}>ส่งออกรายงาน</Button>}
      />
      <LoadError error={loadError} onRetry={load} loading={loading} />
      {profile?.role === 'purchasing' && (
        <p className="text-sm text-amber-700 dark:text-amber-400">สิทธิ์จัดซื้อเห็นเฉพาะค่าใช้จ่ายที่มีโครงการ รายการค่าใช้จ่ายในหน้านี้อาจไม่ครบ</p>
      )}

      <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <StatusTabs
          value={view}
          onChange={(v) => { setView(v); setSelected([]) }}
          items={VIEWS.map(([key, label, tone]) => ({ key, label, tone, count: filterFiling(rows, { view: key, kind, month: key === 'filed' ? month : '' }).length }))}
          summary={<>{totals.count} ใบ · ก่อน VAT {baht(totals.subtotal)} · <b className="text-slate-900 dark:text-slate-100">VAT รวม {baht(totals.vat)}</b></>}
        />
        <div className="flex flex-wrap items-center gap-2">
          <StatusTabs ariaLabel="เลือกประเภทเอกสาร" value={kind} onChange={(k) => { setKind(k); setSelected([]) }} items={KINDS} />
          <div className="relative min-w-[220px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="erp-field pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาเลขที่เอกสาร ผู้ขาย ใบกำกับ หน้างาน..." />
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2 text-sm">
            {picked.length > 0 && <span className="text-slate-600 tabular-nums dark:text-slate-300">เลือกแล้ว VAT {baht(pickedTotals.vat)}</span>}
            <label className="flex items-center gap-1.5 font-semibold whitespace-nowrap text-slate-700 dark:text-slate-300">
              <Calendar className="h-3.5 w-3.5" /> เดือนที่ยื่นภาษี
              <input type="month" className="erp-field w-44" value={month} onChange={(e) => setMonth(e.target.value)} />
            </label>
            {view !== 'filed' ? (
              <Button loading={busy} disabled={!picked.length || !month || incomplete} icon={<Lock className="h-4 w-4" />} onClick={() => setFiling(picked, month)}>
                ยื่นภาษีเดือนนี้ ({picked.length})
              </Button>
            ) : (
              <Button variant="danger" loading={busy} disabled={!picked.length || incomplete} icon={<Undo2 className="h-4 w-4" />} onClick={() => setFiling(picked, null)}>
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
                <input type="checkbox" aria-label="เลือกทั้งหมด" checked={allChecked} disabled={!selectable.length} onChange={() => setSelected(allChecked ? [] : selectable.map((r) => r.key))} />
              </th>
              <th className="py-2 px-3 whitespace-nowrap">ประเภท</th>
              <th className="py-2 px-3 whitespace-nowrap">เลขที่เอกสาร</th>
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
              <tr><td colSpan={10} className="erp-empty">กำลังโหลดข้อมูล...</td></tr>
            ) : shown.length === 0 ? (
              <tr><td colSpan={10} className="erp-empty">ไม่มีรายการในมุมมองนี้</td></tr>
            ) : (
              shown.map((r) => (
                <tr key={r.key} className="hover:bg-slate-50 dark:hover:bg-slate-800/50" {...rowClick(() => navigate(pathOf(r)))}>
                  <td className="py-1.5 px-3 text-center">
                    <input
                      type="checkbox"
                      aria-label={`เลือก ${r.no}`}
                      disabled={!selectable.includes(r)}
                      title={selectable.includes(r) ? undefined : 'ยื่นแล้ว ต้องยกเลิกการยื่นก่อนจึงจะยื่นเดือนอื่นได้'}
                      checked={selected.includes(r.key)}
                      onChange={() => setSelected((s) => (s.includes(r.key) ? s.filter((x) => x !== r.key) : [...s, r.key]))}
                    />
                  </td>
                  <td className="py-1.5 px-3 whitespace-nowrap">{KIND_LABEL[r.kind]}</td>
                  <td className="py-1.5 px-3 font-semibold">
                    <Link to={pathOf(r)} className="whitespace-nowrap text-sky-800 hover:underline dark:text-sky-400">{r.no}</Link>
                    {r.repeats.length > 0 && (
                      <div className="flex flex-wrap items-center gap-x-1 text-xs text-amber-700 dark:text-amber-400">
                        <AlertTriangle className="h-3 w-3" aria-hidden="true" /> อาจซ้ำกับ
                        {r.repeats.map((po) => <Link key={po.key} to={pathOf(po)} className="whitespace-nowrap underline">{repeatLabel(po)}</Link>)}
                      </div>
                    )}
                  </td>
                  <td className="py-1.5 px-3 whitespace-nowrap">{formatThaiDate(r.date)}</td>
                  <td className="py-1.5 px-3">{r.vendor || '-'}</td>
                  <td className="py-1.5 px-3">{r.project?.project_name || '-'}</td>
                  <td className="py-1.5 px-3">{r.invoiceNo || <span className="text-amber-600">ยังไม่มี</span>}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{baht(r.base)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums font-semibold">{baht(r.vat)}</td>
                  <td className="py-1.5 px-3 whitespace-nowrap">
                    {r.month ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                        <Lock className="h-3 w-3" /> {r.month}
                        {view === 'all' && (
                          <button type="button" title="ยกเลิกการยื่น" aria-label="ยกเลิกการยื่น" className="ml-1 text-rose-600" onClick={() => setFiling([r], null)}>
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
