import { useCallback, useEffect, useState } from 'react'
import { Send, FileText, CheckCircle2, RotateCcw } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { fetchPayrollTaxRows } from '../../lib/payroll'
import { formatThaiDate } from '../../lib/accounting'
import { baht } from '../../lib/projects'
import { payrollTaxRows, returnTotals, filedTotalsChanged } from '../../lib/rdFile'
import { buildPndSheetHtml } from '../../lib/pndSheet'
import { printWhenReady } from '../../lib/printFont'
import { toast } from '../../lib/toast'
import { confirmDialog, confirmDanger } from '../../lib/confirmDialog'
import { useAuth } from '../../context/AuthContext'
import { requireWrite, errorMessage } from '../../lib/permissions'
import Button from '../../components/common/Button'
import RdExportModal from './RdExportModal'

/** ภ.ง.ด.1 / 1ก from paid payroll. Salaries stay in payroll_entries; this reads them through an RPC. */
export default function PayrollTaxPanel({ form, year, month, company }) {
  const { profile } = useAuth()
  const [payroll, setPayroll] = useState([])
  const [filing, setFiling] = useState(null) // the tax_filings row, when filed
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [exporting, setExporting] = useState(false)

  const annual = form === 'WHT_1K'
  const period = { form, year, month: annual ? 0 : month }
  const label = annual ? `ภ.ง.ด.1ก ปี ${year + 543}` : `ภ.ง.ด.1 เดือน ${month}/${year + 543}`

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    const [pay, filed] = await Promise.all([
      fetchPayrollTaxRows(year),
      supabase.from('tax_filings').select('*').match({ form, year, month: form === 'WHT_1K' ? 0 : month }).maybeSingle(),
    ])
    const failed = pay.error || filed.error
    if (failed) setError(`โหลดภาษีเงินเดือนไม่สำเร็จ: ${errorMessage(failed)}`)
    setPayroll(pay.data || [])
    setFiling(filed.data || null)
    setLoading(false)
  }, [form, year, month])

  useEffect(() => {
    load()
  }, [load])

  const rows = payrollTaxRows(payroll, { form, year, month })
  const totalBase = rows.reduce((s, r) => s + r.base, 0)
  const totalWht = rows.reduce((s, r) => s + r.wht, 0)
  const filedAt = filing?.filed_at
  const changed = !loading && !error && filedTotalsChanged(filing, rows)

  const printSheet = () => {
    let html
    try {
      html = buildPndSheetHtml({ form, rows, company, year, month })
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

  const markFiled = async (question) => {
    if (!requireWrite(profile?.role, 'accounting')) return
    if (!(await confirmDialog(question))) return
    const { error: err } = await supabase.from('tax_filings').insert({ ...period, ...returnTotals(rows) })
    if (err) { toast(`บันทึกสถานะไม่สำเร็จ: ${errorMessage(err)}`); return }
    await load()
  }

  const unmarkFiled = async () => {
    if (!requireWrite(profile?.role, 'accounting')) return
    if (!(await confirmDanger(`ยกเลิกสถานะยื่นแล้วของ ${label}?\nวันที่ยื่นเดิมจะถูกล้าง`, { title: 'ยืนยันการยกเลิกสถานะ', confirmLabel: 'ยกเลิกสถานะ', cancelLabel: 'ไม่ยกเลิก' }))) return
    const { error: err } = await supabase.from('tax_filings').delete().match(period)
    if (err) { toast(`บันทึกสถานะไม่สำเร็จ: ${errorMessage(err)}`); return }
    await load()
  }

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 py-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">{label} จากเงินเดือนที่จ่ายแล้ว</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {rows.length} คน · เงินได้ {baht(totalBase)} บาท · ภาษี {baht(totalWht)} บาท
            {filedAt && ` · ยื่นแล้วเมื่อ ${formatThaiDate(filedAt)}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={printSheet} disabled={!rows.length} icon={<FileText className="h-4 w-4" />}>พิมพ์ใบแนบ</Button>
          <Button size="sm" variant="secondary" onClick={() => requireWrite(profile?.role, 'accounting') && setExporting(true)} disabled={!rows.length} icon={<Send className="h-4 w-4" />}>ส่งออกไฟล์ยื่นแบบ</Button>
          {filedAt ? (
            <Button size="sm" variant="secondary" onClick={unmarkFiled} icon={<RotateCcw className="h-4 w-4" />}>ยกเลิกสถานะยื่น</Button>
          ) : (
            <Button size="sm" onClick={() => markFiled(`บันทึกว่ายื่น ${label} แล้ว?`)} disabled={!rows.length || Boolean(error)} icon={<CheckCircle2 className="h-4 w-4" />}>บันทึกว่ายื่นแล้ว</Button>
          )}
        </div>
      </div>
      {changed && (
        <p role="alert" className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-800">
          ยอดเปลี่ยนหลังยื่น: ตอนยื่นเงินได้ {baht(filing.total_gross)} ภาษี {baht(filing.total_wht)} บาท ตรวจว่าต้องยื่นเพิ่มเติม
        </p>
      )}
      {error && <p role="alert" className="px-4 py-2 text-sm text-rose-700">{error}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="erp-thead">
            <tr>
              <th className="py-2 px-3">พนักงาน</th>
              <th className="py-2 px-3 whitespace-nowrap">เลขบัตรประชาชน</th>
              <th className="py-2 px-3 text-right whitespace-nowrap">เงินได้</th>
              <th className="py-2 px-3 text-right whitespace-nowrap">ภาษีหัก</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <tr><td colSpan={4} className="erp-empty">กำลังโหลดข้อมูล...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={4} className="erp-empty">ไม่มีเงินเดือนที่จ่ายแล้วในงวดนี้</td></tr>
            ) : rows.map((r) => (
              <tr key={r.id}>
                <td className="py-1.5 px-3">
                  <div className="font-semibold text-slate-800 dark:text-slate-100">{r.name}</div>
                  {r.missing.length > 0 && <div className="text-xs font-semibold text-amber-700">ข้อมูลไม่ครบ: {r.missing.join(', ')}{!r.unlinked && ' (แก้ที่หน้าพนักงาน)'}</div>}
                </td>
                <td className="py-1.5 px-3 font-mono text-slate-600 dark:text-slate-300">{r.taxId || '-'}</td>
                <td className="py-1.5 px-3 text-right tabular-nums">{baht(r.base)}</td>
                <td className="py-1.5 px-3 text-right tabular-nums">{baht(r.wht)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {exporting && (
        <RdExportModal
          form={form}
          rows={rows}
          company={company}
          year={year}
          month={month}
          onClose={() => setExporting(false)}
          onDownloaded={filedAt ? undefined : () => markFiled(`ส่งออกไฟล์ยื่นแบบเรียบร้อยแล้ว\nต้องการบันทึกว่ายื่น ${label} แล้วด้วยหรือไม่?`)}
        />
      )}
    </div>
  )
}
