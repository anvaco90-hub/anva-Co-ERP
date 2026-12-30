import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronUp, History, Printer, Search } from 'lucide-react'
import { createDefaultAccountingDateFilter } from '../../lib/accountingDateFilter'
import { loadErrorOf } from '../../lib/loadError'
import { adjustmentRecord, fetchAdjustments, fetchIssues, filterHistory, issueRecord } from '../../lib/storeHistory'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import Button from '../../components/common/Button'
import StoreHistoryPrintModal from '../../components/reports/StoreHistoryPrintModal'
import HistoryTable from './HistoryTable'
import IssueDetailModal from './IssueDetailModal'

// task: ประเภทใน lib/storeHistory + ตัวโหลด (ยืม-คืนไม่มีตัวโหลด หน้านั้นส่ง records มาให้)
const TASKS = {
  issue: { title: 'ประวัติเบิกของ', kinds: ['issue'], tab: 'issue', fetchRows: fetchIssues, toRecord: issueRecord },
  return: { title: 'ประวัติคืนของ', kinds: ['return'], tab: 'return', fetchRows: fetchAdjustments, toRecord: adjustmentRecord },
  damage: { title: 'ประวัติตัดชำรุด', kinds: ['adjust'], tab: 'adjust', fetchRows: fetchAdjustments, toRecord: adjustmentRecord },
  loan: { title: 'ประวัติยืม-คืน', kinds: ['loan'], tab: 'loan' },
}

/**
 * ประวัติของงานนั้นใต้ฟอร์ม: ซ่อนไว้ก่อน โหลดเมื่อกดแสดง · ประวัติรวมทุกงานและการอนุมัติ/ยกเลิกอยู่ที่ /store/issues
 * reloadKey เปลี่ยน = โหลดใหม่ (หลังบันทึก) · records/loading/error/onRetry = หน้านั้นโหลดเองแล้ว · onOpen แทนหน้าต่างรายละเอียดปกติ
 */
export default function TaskHistory({ task, reloadKey = 0, records: given = null, loading: givenLoading = false, error: givenError = '', onRetry, onOpen }) {
  const { title, kinds, tab, fetchRows, toRecord } = TASKS[task]
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState([])
  const [ownLoading, setOwnLoading] = useState(true)
  const [ownError, setOwnError] = useState('')
  const [date, setDate] = useState(createDefaultAccountingDateFilter)
  const [search, setSearch] = useState('')
  const [viewing, setViewing] = useState(null)
  const [printing, setPrinting] = useState(false)

  const load = useCallback(async () => {
    if (!fetchRows) return
    setOwnLoading(true)
    const res = await fetchRows()
    setOwnError(loadErrorOf(res))
    setRows((res.data ?? []).map(toRecord))
    setOwnLoading(false)
  }, [fetchRows, toRecord])
  useEffect(() => { if (open) load() }, [open, load, reloadKey])

  const all = given || rows
  const loading = given ? givenLoading : ownLoading
  const error = given ? givenError : ownError
  const records = useMemo(() => all.filter((r) => kinds.includes(r.kind)), [all, kinds])
  const shown = useMemo(() => filterHistory(records, { date, search }), [records, date, search])

  return (
    <section aria-label={title} className="overflow-hidden rounded-xl border border-slate-200 bg-white text-sm shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-2 p-3">
        <h2 className="mr-auto flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100"><History aria-hidden="true" className="h-4 w-4 text-[color:var(--mod)]" />{title}</h2>
        <Button as={Link} to={`/store/issues?tab=${tab}`} size="sm" variant="ghost">ไปศูนย์ประวัติ</Button>
        <Button size="sm" variant="secondary" aria-expanded={open} icon={open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />} onClick={() => setOpen(!open)}>{open ? 'ซ่อนประวัติ' : 'แสดงประวัติ'}</Button>
      </div>
      {open && (
        <div className="border-t border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3 dark:border-slate-800">
            <div className="relative w-full sm:min-w-[200px] sm:max-w-xs sm:flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input className="erp-field pl-9" aria-label="ค้นหาประวัติ" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ค้นหาเลขที่ วัสดุ โครงการ" />
            </div>
            <AccountingDateFilter bare compact value={date} onChange={setDate} dateLabel="วันที่" />
            <Button className="sm:ml-auto" variant="secondary" icon={<Printer className="h-4 w-4" />} disabled={loading || Boolean(error) || records.length === 0} onClick={() => setPrinting(true)}>พิมพ์</Button>
          </div>
          <HistoryTable records={shown} loading={loading} error={error} onRetry={onRetry || load} emptyText="ไม่มีประวัติในช่วงนี้" showKind={task === 'loan'} resetKey={JSON.stringify([task, date, search])} onOpen={onOpen || setViewing} />
        </div>
      )}
      {printing && <StoreHistoryPrintModal records={records} kinds={kinds} initial={{ date, search }} onClose={() => setPrinting(false)} />}
      {viewing && <IssueDetailModal record={viewing} onClose={() => setViewing(null)} />}
    </section>
  )
}
