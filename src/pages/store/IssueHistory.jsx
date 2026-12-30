import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, Printer } from 'lucide-react'
import { supabase, fetchAll } from '../../lib/supabase'
import { createDefaultAccountingDateFilter } from '../../lib/accountingDateFilter'
import { loadErrorOf } from '../../lib/loadError'
import { ISSUE_COLUMNS, filterHistory, issueRecord } from '../../lib/storeHistory'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import Button from '../../components/common/Button'
import StoreHistoryPrintModal from '../../components/reports/StoreHistoryPrintModal'
import HistoryTable from './HistoryTable'
import IssueDetailModal from './IssueDetailModal'

/** ประวัติเบิกใต้ฟอร์มเบิกของ เลือกวันที่ พิมพ์ และซ่อนได้ · อนุมัติ/ยกเลิกทำที่หน้าประวัติเบิก-คืน */
export default function IssueHistory() {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [date, setDate] = useState(createDefaultAccountingDateFilter)
  const [viewing, setViewing] = useState(null)
  const [printing, setPrinting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    const res = await fetchAll(() => supabase.from('stock_issues').select(ISSUE_COLUMNS).order('created_at', { ascending: false }))
    setError(loadErrorOf(res))
    setRows((res.data ?? []).map(issueRecord))
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])
  const shown = useMemo(() => filterHistory(rows, { date }), [rows, date])

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-2 p-3">
        <h2 className="mr-auto text-base font-bold text-slate-900 dark:text-slate-100">ประวัติเบิก</h2>
        {open && <AccountingDateFilter bare compact value={date} onChange={setDate} dateLabel="วันที่" />}
        <Button size="sm" variant="secondary" icon={<Printer className="h-4 w-4" />} disabled={loading || Boolean(error) || rows.length === 0} onClick={() => setPrinting(true)}>พิมพ์</Button>
        <Button size="sm" variant="secondary" aria-expanded={open} icon={open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />} onClick={() => setOpen(!open)}>
          {open ? 'ซ่อนประวัติ' : 'แสดงประวัติ'}
        </Button>
      </div>
      {open && (
        <div className="border-t border-slate-200 dark:border-slate-800">
          <HistoryTable records={shown} loading={loading} error={error} onRetry={load} emptyText="ไม่มีประวัติการเบิกในช่วงนี้" showKind={false} resetKey={JSON.stringify(date)} onOpen={setViewing} />
        </div>
      )}
      {printing && (
        <StoreHistoryPrintModal records={rows} kinds={['issue']} initial={{ date }} onClose={() => setPrinting(false)} />
      )}
      {viewing && <IssueDetailModal record={viewing} onClose={() => setViewing(null)} />}
    </section>
  )
}
