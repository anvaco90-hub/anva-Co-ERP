import { useCallback, useEffect, useMemo, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { Download, Scale } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import { exportToCSV } from '../../lib/accounting'
import { rpcErrorText } from '../../lib/rpcErrors'
import { buildTrialBalance } from '../../lib/trialBalance'
import { accountingFilterRange, formatAccountingDateFilterLabel } from '../../lib/accountingDateFilter'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import AlertBanner from '../../components/common/AlertBanner'
import Button from '../../components/common/Button'
import PageHeader from '../../components/common/PageHeader'
import TableState from '../../components/common/TableState'

const MONEY = [
  ['openDr', 'ยกมา เดบิต'], ['openCr', 'ยกมา เครดิต'],
  ['debit', 'ระหว่างงวด เดบิต'], ['credit', 'ระหว่างงวด เครดิต'],
  ['closeDr', 'คงเหลือ เดบิต'], ['closeCr', 'คงเหลือ เครดิต'],
]
const amount = (n) => (n ? baht(n) : '-')

export default function TrialBalancePage() {
  const { dateFilter, setDateFilter } = useOutletContext()
  const { from, to } = accountingFilterRange(dateFilter)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let stale = false // a slow answer for an earlier range must not replace the current one
    setLoading(true)
    setError('')
    setData(null)
    supabase.rpc('trial_balance', { p_from: from, p_to: to }).then(({ data: res, error: err }) => {
      if (stale) return
      setData(err ? null : res)
      setError(err ? rpcErrorText(err) : '')
      setLoading(false)
    })
    return () => { stale = true }
  }, [from, to, reload])

  const retry = useCallback(() => setReload((n) => n + 1), [])
  const { rows, totals, difference } = useMemo(() => buildTrialBalance(data?.rows), [data])
  const period = formatAccountingDateFilterLabel(dateFilter)

  const exportReport = () =>
    exportToCSV(
      `งบทดลอง ${from || 'เริ่มต้น'} ถึง ${to || 'ล่าสุด'}`,
      ['รหัสบัญชี', 'ชื่อบัญชี', ...MONEY.map(([, label]) => label)],
      [...rows, { code: '', name: 'รวม', ...totals }].map((r) => [r.code, r.name, ...MONEY.map(([key]) => r[key])])
    )

  return (
    <div className="space-y-3">
      <PageHeader
        icon={Scale}
        title="งบทดลอง"
        subtitle={`${period} · นับเฉพาะ JV ที่อนุมัติแล้ว`}
        actions={<Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={exportReport} disabled={!rows.length}>ส่งออกรายงาน (CSV)</Button>}
      />
      <AccountingDateFilter value={dateFilter} onChange={setDateFilter} dateLabel="วันที่ลงบัญชี" />

      {difference !== 0 && (
        <AlertBanner tone="purple" title={`เดบิตกับเครดิตต่างกัน ${baht(Math.abs(difference))} บาท`} detail="ตรวจ JV ที่ยอดไม่เท่ากันก่อนใช้งบนี้" actionLabel="ไปสมุดรายวัน" to="/accounting/journals" />
      )}
      {data?.pending > 0 && (
        <AlertBanner tone="amber" title={`JV รออนุมัติ ${data.pending} ใบ ยังไม่รวมในงบนี้`} detail={to ? 'นับถึงวันสิ้นสุดของช่วงที่เลือก' : ''} actionLabel="ไปสมุดรายวัน" to="/accounting/journals" />
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full text-left text-sm text-slate-700 dark:text-slate-300">
          <thead className="erp-thead">
            <tr>
              <th className="px-3 py-2 whitespace-nowrap">รหัสบัญชี</th>
              <th className="px-3 py-2">ชื่อบัญชี</th>
              {MONEY.map(([key, label]) => <th key={key} className="px-3 py-2 text-right whitespace-nowrap">{label}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            <TableState cols={8} loading={loading} error={error} onRetry={retry} isEmpty={!rows.length} emptyText="ไม่มีรายการบัญชีที่อนุมัติแล้วในช่วงนี้">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="px-3 py-1.5 whitespace-nowrap font-medium tabular-nums">{r.code}</td>
                  <td className="px-3 py-1.5">{r.name}</td>
                  {MONEY.map(([key]) => <td key={key} className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap">{amount(r[key])}</td>)}
                </tr>
              ))}
            </TableState>
          </tbody>
          {rows.length > 0 && (
            <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-100">
              <tr>
                <td className="px-3 py-2" colSpan={2}>รวม</td>
                {MONEY.map(([key]) => <td key={key} className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{baht(totals[key])}</td>)}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  )
}
