import { useCallback, useEffect, useMemo, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { ChartNoAxesCombined, Download, Landmark } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import { exportToCSV } from '../../lib/accounting'
import { rpcErrorText } from '../../lib/rpcErrors'
import { buildBalanceSheet, buildIncomeStatement } from '../../lib/financialStatements'
import { accountingFilterRange, formatAccountingDateFilterLabel } from '../../lib/accountingDateFilter'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import AlertBanner from '../../components/common/AlertBanner'
import Button from '../../components/common/Button'
import PageHeader from '../../components/common/PageHeader'
import TableState from '../../components/common/TableState'

const ROW_CLASS = {
  head: 'bg-slate-50 font-bold text-slate-900 dark:bg-slate-800/60 dark:text-slate-100',
  row: 'hover:bg-slate-50 dark:hover:bg-slate-800/50',
  total: 'font-semibold text-slate-900 dark:text-slate-100',
  grand: 'border-t-2 border-slate-300 bg-slate-50 font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-100',
}

/** งบกำไรขาดทุน (kind="income", ตามช่วงวันที่) และงบดุล (kind="balance", ยอดสะสมถึงวันสิ้นสุดของช่วง) */
export default function FinancialStatementPage({ kind }) {
  const isBalance = kind === 'balance'
  const { dateFilter, setDateFilter } = useOutletContext()
  const range = accountingFilterRange(dateFilter)
  const from = isBalance ? null : range.from // a balance sheet is cumulative: only the end date counts
  const { to } = range
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let stale = false // a slow answer for an earlier range must not replace the current one
    setLoading(true)
    setError('')
    setData(null)
    supabase.rpc(isBalance ? 'trial_balance' : 'income_statement', { p_from: from, p_to: to }).then(({ data: res, error: err }) => {
      if (stale) return
      setData(err ? null : res)
      setError(err ? rpcErrorText(err) : '')
      setLoading(false)
    })
    return () => { stale = true }
  }, [isBalance, from, to, reload])

  const retry = useCallback(() => setReload((n) => n + 1), [])
  const { lines, difference = 0 } = useMemo(() => (isBalance ? buildBalanceSheet : buildIncomeStatement)(data?.rows), [isBalance, data])

  const title = isBalance ? 'งบดุล' : 'งบกำไรขาดทุน'
  const dayLabel = to ? `ณ ${formatAccountingDateFilterLabel({ mode: 'day', date: to })}` : 'ณ รายการล่าสุด'
  const period = isBalance ? dayLabel : formatAccountingDateFilterLabel(dateFilter)
  const rangeText = isBalance ? `ณ ${to || 'ล่าสุด'}` : `${from || 'เริ่มต้น'} ถึง ${to || 'ล่าสุด'}`

  const exportReport = () =>
    exportToCSV(`${title} ${rangeText}`, ['รหัสบัญชี', 'รายการ', 'จำนวนเงิน'], lines.map((l) => [l.code, l.name, l.amount ?? '']))

  return (
    <div className="space-y-3">
      <PageHeader
        icon={isBalance ? Landmark : ChartNoAxesCombined}
        title={title}
        subtitle={`${period} · นับเฉพาะ JV ที่อนุมัติแล้ว${isBalance ? '' : ' · ไม่รวม JV ปิดบัญชีสิ้นปี'}`}
        actions={<Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={exportReport} disabled={!lines.length}>ส่งออกรายงาน (CSV)</Button>}
      />
      <AccountingDateFilter value={dateFilter} onChange={setDateFilter} dateLabel={isBalance ? 'ยอด ณ วันสิ้นสุดของ' : 'วันที่ลงบัญชี'} />

      {difference !== 0 && (
        <AlertBanner tone="purple" title={`สินทรัพย์กับหนี้สินและทุนต่างกัน ${baht(Math.abs(difference))} บาท`} detail="ตรวจ JV ที่ยอดไม่เท่ากันก่อนใช้งบนี้" actionLabel="ไปสมุดรายวัน" to="/accounting/journals" />
      )}
      {data?.pending > 0 && (
        <AlertBanner tone="amber" title={`JV รออนุมัติ ${data.pending} ใบ ยังไม่รวมในงบนี้`} detail={isBalance && to ? 'นับถึงวันที่ของงบ' : ''} actionLabel="ไปสมุดรายวัน" to="/accounting/journals" />
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full text-left text-sm text-slate-700 dark:text-slate-300">
          <thead className="erp-thead">
            <tr>
              <th className="w-32 px-3 py-2 whitespace-nowrap">รหัสบัญชี</th>
              <th className="px-3 py-2">รายการ</th>
              <th className="px-3 py-2 text-right whitespace-nowrap">จำนวนเงิน (บาท)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            <TableState cols={3} loading={loading} error={error} onRetry={retry} isEmpty={!lines.length} emptyText="ไม่มีรายการบัญชีที่อนุมัติแล้วในช่วงนี้">
              {lines.map((l) => (
                <tr key={`${l.type}|${l.code}|${l.name}`} className={ROW_CLASS[l.type]}>
                  <td className="px-3 py-1.5 whitespace-nowrap tabular-nums">{l.code}</td>
                  <td className="px-3 py-1.5">{l.name}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap">{l.type === 'head' ? '' : baht(l.amount)}</td>
                </tr>
              ))}
            </TableState>
          </tbody>
        </table>
      </div>
    </div>
  )
}
