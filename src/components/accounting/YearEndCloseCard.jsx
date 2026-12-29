import { useCallback, useEffect, useState } from 'react'
import { BookCheck, Undo2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import { confirmDialog, promptDialog } from '../../lib/confirmDialog'
import { rpcErrorText } from '../../lib/rpcErrors'
import { toast } from '../../lib/toast'
import Button from '../common/Button'
import StatusBadge from '../common/StatusBadge'
import TableState from '../common/TableState'

const formatAt = (at) => (at ? new Date(at).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : '-')

/** ปิดบัญชีสิ้นปี (migration 236): ระบบสร้าง JV ย้ายรายได้และค่าใช้จ่ายของปีเข้า 3210-01 */
export default function YearEndCloseCard({ canEdit }) {
  const [years, setYears] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyYear, setBusyYear] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    const { data, error: err } = await supabase.rpc('fiscal_year_status')
    setError(err ? rpcErrorText(err) : '')
    if (!err) setYears(data || [])
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  const run = async (year, name, args, done) => {
    setBusyYear(year)
    const { data, error: err } = await supabase.rpc(name, args)
    setBusyYear(null)
    if (err) return toast(rpcErrorText(err), 'error')
    toast(`${done} (${data})`, 'success')
    load()
  }

  const close = async (y) => {
    const profit = Number(y.income) - Number(y.cost)
    const ok = await confirmDialog(
      `ปิดบัญชีปี ${y.year + 543}?\nรายได้ ${baht(y.income)} · ค่าใช้จ่าย ${baht(y.cost)}\nระบบจะสร้าง JV วันที่ 31 ธ.ค. ${y.year + 543} ย้าย${profit < 0 ? 'ขาดทุน' : 'กำไร'} ${baht(Math.abs(profit))} บาท เข้าบัญชี 3210-01`,
      { title: 'ปิดบัญชีสิ้นปี', confirmLabel: 'ปิดบัญชี' }
    )
    if (ok) run(y.year, 'close_fiscal_year', { p_year: y.year }, `ปิดบัญชีปี ${y.year + 543} แล้ว`)
  }

  const reopen = async (y) => {
    const reason = await promptDialog(`ยกเลิกการปิดบัญชีปี ${y.year + 543}?\nระบบจะสร้าง JV กลับรายการ แก้ไขแล้วต้องปิดบัญชีใหม่`,
      { title: 'ยกเลิกการปิดบัญชี', confirmLabel: 'ยกเลิกการปิด', cancelLabel: 'ไม่ยกเลิก', danger: true, placeholder: 'เหตุผล (บังคับ)' })
    if (reason?.trim()) run(y.year, 'reopen_fiscal_year', { p_year: y.year, p_reason: reason.trim() }, `ยกเลิกการปิดบัญชีปี ${y.year + 543} แล้ว`)
  }

  const badge = (y) => {
    if (y.closing && Number(y.leftover) !== 0) return <StatusBadge status="warning" label="มีรายการเพิ่มหลังปิด" />
    if (y.closing) return <StatusBadge group="success" label="ปิดแล้ว" />
    return <StatusBadge status="draft" label={y.ended ? 'ยังไม่ปิด' : 'ยังไม่สิ้นปี'} />
  }

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="border-b border-slate-200 px-3 py-2 dark:border-slate-800">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">ปิดบัญชีสิ้นปี</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">ทำปีละครั้งหลังตรวจและปรับยอดครบ ระบบย้ายกำไรหรือขาดทุนเข้าบัญชี 3210-01 ถ้าเดือนธันวาคมล็อกอยู่ ให้ปลดล็อกก่อนปิด แล้วล็อกใหม่</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm text-slate-600 dark:text-slate-400">
          <thead className="erp-thead">
            <tr>
              <th className="px-3 py-2">ปี</th>
              <th className="px-3 py-2 text-right">รายได้</th>
              <th className="px-3 py-2 text-right">ค่าใช้จ่าย</th>
              <th className="px-3 py-2 text-right">กำไร (ขาดทุน)</th>
              <th className="px-3 py-2 text-right whitespace-nowrap">JV รออนุมัติ</th>
              <th className="px-3 py-2 text-center">สถานะ</th>
              <th className="px-3 py-2">ปิดโดย</th>
              {canEdit && <th className="px-3 py-2"></th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            <TableState cols={canEdit ? 8 : 7} loading={loading} error={error} onRetry={load} isEmpty={!years.length} emptyText="ยังไม่มีสมุดรายวัน">
              {years.map((y) => (
                <tr key={y.year}>
                  <td className="px-3 py-1.5 font-medium text-slate-800 dark:text-slate-200">{y.year + 543}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{baht(y.income)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{baht(y.cost)}</td>
                  <td className="px-3 py-1.5 text-right font-semibold tabular-nums">{baht(Number(y.income) - Number(y.cost))}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{y.pending || '-'}</td>
                  <td className="px-3 py-1.5 text-center">{badge(y)}</td>
                  <td className="px-3 py-1.5 whitespace-nowrap">
                    {y.closing ? <>{y.closing.by || '-'} <span className="text-xs text-slate-400">{y.closing.entry_no} · {formatAt(y.closing.at)}</span></> : '-'}
                  </td>
                  {canEdit && (
                    <td className="px-3 py-1.5 text-right">
                      {y.closing ? (
                        <Button variant="secondary" size="sm" icon={<Undo2 className="h-4 w-4" />} loading={busyYear === y.year} onClick={() => reopen(y)}>ยกเลิกการปิด</Button>
                      ) : y.ended ? (
                        <Button size="sm" icon={<BookCheck className="h-4 w-4" />} loading={busyYear === y.year} onClick={() => close(y)}>ปิดบัญชี</Button>
                      ) : (
                        <span className="text-xs text-slate-400">ปิดได้ตั้งแต่ 1 ม.ค. {y.year + 544}</span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </TableState>
          </tbody>
        </table>
      </div>
    </section>
  )
}
