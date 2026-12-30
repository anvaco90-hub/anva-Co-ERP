import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, CircleHelp, Printer, Search } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { formatThaiDate } from '../../lib/accounting'
import { createDefaultAccountingDateFilter, matchesAccountingDateFilter } from '../../lib/accountingDateFilter'
import { localToday } from '../../lib/dates'
import { loadErrorOf } from '../../lib/loadError'
import { can } from '../../lib/permissions'
import { rowClick } from '../../lib/rowClick'
import { formatIntQty } from '../../lib/store'
import { baht } from '../../lib/projects'
import { LOAN_DIRECTION, LOAN_OWER, fetchLoans, loanAction, loanRent, loanView, loansOfTab } from '../../lib/stockLoans'
import Pagination from '../../components/Pagination'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import Button from '../../components/common/Button'
import PageHeader from '../../components/common/PageHeader'
import StatusProgress, { CountBar } from '../../components/common/StatusProgress'
import StatusTabs from '../../components/common/StatusTabs'
import TableState from '../../components/common/TableState'
import LoanHistoryModal from '../../components/reports/LoanHistoryModal'
import LoanDetailModal from './LoanDetailModal'
import LoanFormModal from './LoanFormModal'
import LoanGuideModal from './LoanGuideModal'
import LoanStatus from './LoanStatus'

const TABS = [
  { key: 'owed', label: 'ค้างคืน', tone: 'warning' },
  { key: 'waiting', label: 'รอรับของ', tone: 'info' },
  { key: 'overdue', label: 'เกินกำหนด', tone: 'danger' },
  { key: 'closed', label: 'ปิดแล้ว', tone: 'success' },
  { key: 'cancelled', label: 'ยกเลิก', tone: 'neutral' },
  { key: 'all', label: 'ทั้งหมด', tone: 'neutral' },
]
const KINDS = [{ key: '', label: 'ทั้งหมด' }, { key: 'in', label: LOAN_DIRECTION.in }, { key: 'out', label: LOAN_DIRECTION.out }]
const itemNames = (v) => v.lines.map((l) => l.inventory_items?.item_name).filter(Boolean).join(', ')

export default function LoansPage() {
  const { profile } = useAuth()
  const canEdit = can(profile?.role, 'stock_issue')
  const [params, setParams] = useSearchParams()
  const tab = TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'owed'
  const [search, setSearch] = useState(params.get('q') || '')
  const direction = LOAN_DIRECTION[params.get('dir')] ? params.get('dir') : ''
  const [dateFilter, setDateFilter] = useState(createDefaultAccountingDateFilter)
  const [rows, setRows] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [openId, setOpenId] = useState(null)
  const [startForm, setStartForm] = useState(null) // detail window opens with this form: 'receive' or 'return'
  const [form, setForm] = useState(null) // { direction } or { loan }
  const [selected, setSelected] = useState([]) // loan ids ticked for printing
  const [guide, setGuide] = useState(false)
  const [report, setReport] = useState(null) // { docNos }, empty = every loan

  const load = useCallback(async () => {
    setLoading(true)
    const res = await fetchLoans()
    if (res.data) setRows(res.data)
    setError(loadErrorOf(res))
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  const views = useMemo(() => (rows || []).map((r) => loanView(r, localToday())), [rows])
  const searched = useMemo(() => {
    const q = search.trim().toLowerCase()
    return views.filter((v) => (!direction || v.direction === direction)
      && matchesAccountingDateFilter(v.loan_date, dateFilter)
      && (!q || `${v.loan_no} ${v.party_name} ${v.notes || ''} ${v.projects?.project_name || ''} ${v.lines.map((l) => `${l.inventory_items?.item_code} ${l.inventory_items?.item_name}`).join(' ')}`.toLowerCase().includes(q)))
  }, [views, search, direction, dateFilter])
  const shown = loansOfTab(searched, tab)
  const rentOf = (dir) => shown.reduce((s, v) => s + (v.direction === dir ? loanRent(v, localToday()).total : 0), 0)
  const [rentIn, rentOut] = [rentOf('in'), rentOf('out')]
  const pageNow = Math.min(page, Math.max(1, Math.ceil(shown.length / pageSize)))
  const pageRows = shown.slice((pageNow - 1) * pageSize, pageNow * pageSize)
  // only rows still in the list are printed, so a filter never prints hidden documents; a cancelled loan has nothing to sign
  const picked = shown.filter((v) => v.status !== 'cancelled' && selected.includes(v.id))
  const selectable = pageRows.filter((v) => v.status !== 'cancelled').map((v) => v.id)
  const allChecked = selectable.length > 0 && selectable.every((id) => selected.includes(id))
  const toggleAll = () => setSelected((s) => (allChecked ? s.filter((id) => !selectable.includes(id)) : [...new Set([...s, ...selectable])]))
  const toggle = (id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  const open = views.find((v) => v.id === openId)
  const openLoan = (id, formKind = null) => { setStartForm(formKind); setOpenId(id) }
  const setParam = (key, value) => setParams((prev) => {
    const next = new URLSearchParams(prev)
    if (value) next.set(key, value)
    else next.delete(key)
    return next
  }, { replace: true })
  const pick = (fn) => (value) => { fn(value); setPage(1) }

  return (
    <div className="space-y-3">
      <PageHeader
        icon={ArrowLeftRight}
        title="ยืม-คืน"
        actions={
          <>
            <Button variant="ghost" icon={<CircleHelp className="h-4 w-4" />} onClick={() => setGuide(true)}>วิธีใช้</Button>
            <Button variant="secondary" icon={<Printer className="h-4 w-4" />} disabled={!rows || Boolean(error)} onClick={() => setReport({})}>ประวัติ / พิมพ์</Button>
            {canEdit && <Button variant="secondary" icon={<ArrowUpFromLine className="h-4 w-4" />} onClick={() => setForm({ direction: 'out' })}>ให้ยืม</Button>}
            {canEdit && <Button icon={<ArrowDownToLine className="h-4 w-4" />} onClick={() => setForm({ direction: 'in' })}>ยืมเข้า</Button>}
          </>
        }
      />

      <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <StatusTabs
          items={TABS.map((t) => ({ ...t, count: loansOfTab(searched, t.key).length }))}
          value={tab}
          onChange={pick((key) => setParam('tab', key === 'owed' ? '' : key))}
          summary={<>{shown.length} ใบ{rentIn > 0 && <> · ค่าเช่าที่เราต้องจ่าย <b className="text-slate-900 dark:text-slate-100">{baht(rentIn)}</b></>}{rentOut > 0 && <> · ค่าเช่าที่เราต้องได้ <b className="text-slate-900 dark:text-slate-100">{baht(rentOut)}</b></>}</>}
        />
        <div className="flex flex-wrap items-center gap-2">
          <StatusTabs ariaLabel="เลือกประเภท" items={KINDS} value={direction} onChange={pick((key) => setParam('dir', key))} />
          <div className="relative min-w-[220px] max-w-md flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="erp-field pl-9" aria-label="ค้นหา" value={search} onChange={(e) => pick(setSearch)(e.target.value)} placeholder="ค้นหาเลขที่ ชื่อคนยืม วัสดุ โครงการ..." />
          </div>
          <Button className="ml-auto" disabled={!picked.length} icon={<Printer className="h-4 w-4" />} onClick={() => setReport({ docNos: picked.map((v) => v.loan_no) })}>
            พิมพ์ใบลงนาม ({picked.length})
          </Button>
        </div>
        <AccountingDateFilter bare value={dateFilter} onChange={pick(setDateFilter)} dateLabel="วันที่ยืม" />
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="erp-thead"><tr>
              <th className="w-9 px-3 py-2 text-center"><input type="checkbox" aria-label="เลือกทั้งหน้า" checked={allChecked} disabled={!selectable.length} onChange={toggleAll} /></th>
              <th className="px-3 py-2 text-left">ประเภท</th>
              <th className="px-3 py-2 text-left">เลขที่</th>
              <th className="px-3 py-2 text-left">วันที่ยืม</th>
              <th className="px-3 py-2 text-left">ยืมกับ</th>
              <th className="px-3 py-2 text-left">วัสดุ</th>
              <th className="px-3 py-2 text-right">ค้าง</th>
              <th className="px-3 py-2 text-left">กำหนดคืน</th>
              <th className="whitespace-nowrap px-3 py-2 text-right">ค่าเช่า (บาท)</th>
              <th className="px-3 py-2 text-left">สถานะ</th>
              <th className="px-3 py-2" aria-label="ทำต่อ" />
            </tr></thead>
            <tbody>
              <TableState cols={11} loading={loading} error={error} onRetry={load} isEmpty={shown.length === 0} emptyText="ไม่มีรายการยืม-คืน">
                {pageRows.map((v) => {
                  const rent = loanRent(v, localToday()).total
                  const action = canEdit && loanAction(v)
                  const live = v.status !== 'cancelled'
                  return (
                    <tr key={v.id} {...rowClick(() => openLoan(v.id))} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50">
                      <td className="px-3 py-1.5 text-center">
                        <input type="checkbox" aria-label={`เลือก ${v.loan_no}`} disabled={!live} title={live ? undefined : 'ใบที่ยกเลิกไม่ต้องลงนาม'} checked={live && selected.includes(v.id)} onChange={() => toggle(v.id)} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5" title={LOAN_OWER[v.direction]}>{LOAN_DIRECTION[v.direction]}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 font-semibold">
                        <button type="button" className="cursor-pointer text-sky-800 hover:underline dark:text-sky-400" onClick={() => openLoan(v.id)}>{v.loan_no}</button>
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5">{formatThaiDate(v.loan_date)}</td>
                      <td className="px-3 py-1.5"><span className="block max-w-[170px] truncate" title={v.party_name}>{v.party_name}</span></td>
                      <td className="px-3 py-1.5"><span className="block max-w-[190px] truncate" title={itemNames(v)}>{itemNames(v)}</span></td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right font-bold tabular-nums">{v.owed > 0 && live ? formatIntQty(v.owed) : '-'}</td>
                      <td className="whitespace-nowrap px-3 py-1.5">{formatThaiDate(v.due_date)}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{rent > 0 ? baht(rent) : '-'}</td>
                      <td className="whitespace-nowrap px-3 py-1.5">
                        <StatusProgress className="items-start" badge={<LoanStatus loan={v} />}>
                          {live && <CountBar done={v.returned} total={v.qty} verb="คืนแล้ว" />}
                        </StatusProgress>
                        {v.shortage > 0 && <span className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400"><AlertTriangle className="h-3.5 w-3.5" />ต้องตรวจนับ {formatIntQty(v.shortage)}</span>}
                      </td>
                      <td className="px-3 py-1.5">
                        {action && <Button size="sm" variant="secondary" className="-my-1 whitespace-nowrap" onClick={() => openLoan(v.id, action.kind)}>{action.label}</Button>}
                      </td>
                    </tr>
                  )
                })}
              </TableState>
            </tbody>
          </table>
        </div>
        <Pagination className="px-3" currentPage={pageNow} totalItems={shown.length} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={pick(setPageSize)} />
      </div>

      {open && !form && !report && (
        <LoanDetailModal key={open.id} loan={open} startForm={startForm} canEdit={canEdit} onClose={() => setOpenId(null)} onEdit={(loan) => { setStartForm(null); setForm({ loan }) }} onPrint={(loan) => { setStartForm(null); setReport({ docNos: [loan.loan_no] }) }} onChanged={load} />
      )}
      {guide && <LoanGuideModal onClose={() => setGuide(false)} />}
      {report && <LoanHistoryModal views={views} docNos={report.docNos} onClose={() => setReport(null)} />}
      {form && (
        <LoanFormModal {...form} onClose={() => setForm(null)} onSaved={(id) => { setForm(null); openLoan(id); load() }} />
      )}
    </div>
  )
}
