import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, Lock, Undo2 } from 'lucide-react'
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

const inputCls = 'erp-field'
const VIEWS = [['unfiled', 'ยังไม่ยื่น'], ['filed', 'ยื่นแล้ว'], ['all', 'ทั้งหมด']]
const vendorOf = (p) => p.vendors?.vendor_name || p.custom_vendor_name || '-'

export default function PoTaxFilingPage() {
  const { profile } = useAuth()
  const [pos, setPos] = useState([])
  const [loading, setLoading] = useState(true)
  const [view, setView] = useState('unfiled')
  const [month, setMonth] = useState(() => localToday().slice(0, 7))
  const [selected, setSelected] = useState([])
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    const res = await fetchAll(() =>
      supabase
        .from('purchase_orders')
        .select('id, po_no, order_date, status, tax_type, vat_rate, vat_amount, total_amount, vendor_tax_invoice_no, tax_invoice_date, custom_vendor_name, tax_filing_month, tax_filed_at, vendors(vendor_name, tax_id), projects(project_code, project_name)')
    )
    if (res.error) toast(`โหลดใบ PO ไม่สำเร็จ (รัน migration 108 แล้วหรือยัง): ${res.error.message}`, 'error')
    setPos((res.data || []).sort((a, b) => String(b.order_date).localeCompare(String(a.order_date))))
    setSelected([])
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  // 'filed' narrows to the chosen month = the filing report for that month
  const list = useMemo(() => filterPoFiling(pos, { view, month: view === 'filed' ? month : '' }), [pos, view, month])
  const totals = filingTotals(list)
  const allChecked = list.length > 0 && list.every((p) => selected.includes(p.id))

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
      `ภาษีซื้อจากใบ PO ${view === 'filed' ? month : view}.csv`,
      ['เดือนที่ยื่น', 'เลขที่ PO', 'วันที่ PO', 'ผู้ขาย', 'เลขผู้เสียภาษี', 'เลขที่ใบกำกับ', 'วันที่ใบกำกับ', 'มูลค่าก่อน VAT', 'VAT'],
      list.map((p) => [p.tax_filing_month || '', p.po_no, p.order_date, vendorOf(p), p.vendors?.tax_id || '', p.vendor_tax_invoice_no || '', p.tax_invoice_date || '', poBeforeVat(p), p.vat_amount || 0])
    )

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">ยื่นภาษีซื้อจากใบ PO</h1>
          <p className="text-sm text-slate-500">เลือกใบ PO ที่มี VAT เพื่อยื่นภาษีในเดือนที่ต้องการ ยกเลิกได้ภายหลัง</p>
        </div>
        <Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={exportReport} disabled={!list.length}>ส่งออกรายงาน</Button>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-sm">
        <div className="flex gap-1">
          {VIEWS.map(([v, l]) => (
            <Button key={v} variant={view === v ? 'primary' : 'secondary'} onClick={() => { setView(v); setSelected([]) }}>{l}</Button>
          ))}
        </div>
        <label>
          <span className="erp-label">เดือนที่ยื่นภาษี</span>
          <input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
        </label>
        {view !== 'filed' ? (
          <Button loading={busy} disabled={!selected.length || !month} icon={<Lock className="h-4 w-4" />} onClick={() => setFiling(selected, month)}>
            ยื่นภาษีเดือนนี้ ({selected.length})
          </Button>
        ) : (
          <Button variant="danger" loading={busy} disabled={!selected.length} icon={<Undo2 className="h-4 w-4" />} onClick={() => setFiling(selected, null)}>
            ยกเลิกการยื่น ({selected.length})
          </Button>
        )}
        <div className="ml-auto text-right tabular-nums">
          <div>{totals.count} ใบ · มูลค่าก่อน VAT {baht(totals.subtotal)}</div>
          <div className="text-sm font-bold">VAT รวม {baht(totals.vat)}</div>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="erp-thead">
            <tr>
              <th className="py-3 px-4 w-9 text-center">
                <input type="checkbox" checked={allChecked} onChange={() => setSelected(allChecked ? [] : list.map((p) => p.id))} />
              </th>
              <th className="py-3 px-4 whitespace-nowrap">เลขที่ PO</th>
              <th className="py-3 px-4 whitespace-nowrap">วันที่</th>
              <th className="py-3 px-4">ผู้ขาย</th>
              <th className="py-3 px-4">หน้างาน</th>
              <th className="py-3 px-4 whitespace-nowrap">เลขที่ใบกำกับ</th>
              <th className="py-3 px-4 text-right">ก่อน VAT</th>
              <th className="py-3 px-4 text-right">VAT</th>
              <th className="py-3 px-4 whitespace-nowrap">ยื่นภาษี</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <tr><td colSpan={9} className="erp-empty">กำลังโหลดข้อมูล...</td></tr>
            ) : list.length === 0 ? (
              <tr><td colSpan={9} className="erp-empty">ไม่มีใบ PO ในมุมมองนี้</td></tr>
            ) : (
              list.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="py-3 px-4 text-center">
                    <input
                      type="checkbox"
                      checked={selected.includes(p.id)}
                      onChange={() => setSelected((s) => (s.includes(p.id) ? s.filter((x) => x !== p.id) : [...s, p.id]))}
                    />
                  </td>
                  <td className="py-3 px-4 font-semibold"><Link to={`/purchasing/po/${p.id}`} className="hover:underline">{p.po_no}</Link></td>
                  <td className="py-3 px-4 whitespace-nowrap">{formatThaiDate(p.order_date)}</td>
                  <td className="py-3 px-4">{vendorOf(p)}</td>
                  <td className="py-3 px-4">{p.projects?.project_name || '-'}</td>
                  <td className="py-3 px-4">{p.vendor_tax_invoice_no || <span className="text-amber-600">ยังไม่มี</span>}</td>
                  <td className="py-3 px-4 text-right tabular-nums">{baht(poBeforeVat(p))}</td>
                  <td className="py-3 px-4 text-right tabular-nums font-semibold">{baht(p.vat_amount)}</td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {p.tax_filing_month ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                        <Lock className="h-3 w-3" /> {p.tax_filing_month}
                        {view === 'all' && (
                          <button type="button" title="ยกเลิกการยื่น" className="ml-1 text-rose-600" onClick={() => setFiling([p.id], null)}>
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
