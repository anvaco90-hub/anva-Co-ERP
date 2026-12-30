import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, CircleHelp, Handshake, List, Printer, RotateCcw, Search } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { formatThaiDate } from '../../lib/accounting'
import { createDefaultAccountingDateFilter, matchesAccountingDateFilter } from '../../lib/accountingDateFilter'
import { localToday } from '../../lib/dates'
import { loadErrorOf } from '../../lib/loadError'
import { loanRecords } from '../../lib/storeHistory'
import { can } from '../../lib/permissions'
import { rowClick } from '../../lib/rowClick'
import { formatIntQty } from '../../lib/store'
import { baht } from '../../lib/projects'
import { LOAN_DIRECTION, LOAN_OWER, fetchLoans, loanAction, loanRent, loanView, loansOfTab } from '../../lib/stockLoans'
import Pagination from '../../components/Pagination'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import Button from '../../components/common/Button'
import PageHeader from '../../components/common/PageHeader'
import Select from '../../components/common/Select'
import StatusProgress, { CountBar } from '../../components/common/StatusProgress'
import TableState from '../../components/common/TableState'
import LoanHistoryModal from '../../components/reports/LoanHistoryModal'
import LoanDetailModal from './LoanDetailModal'
import LoanFormModal from './LoanFormModal'
import LoanGuideModal from './LoanGuideModal'
import LoanReturnPanel from './LoanReturnPanel'
import LoanStatus from './LoanStatus'
import TaskHistory from './TaskHistory'
import { BackToActions, ChoiceCard, TASK_BUTTON, TASK_COLOR } from './StoreFormParts'

const TABS = [
  { key: 'owed', label: 'ค้างคืน' },
  { key: 'waiting', label: 'รอรับของ' },
  { key: 'overdue', label: 'เกินกำหนด' },
  { key: 'closed', label: 'ปิดแล้ว' },
  { key: 'cancelled', label: 'ยกเลิก' },
  { key: 'all', label: 'ทุกสถานะ' },
]
const KINDS = [{ key: '', label: 'ทุกประเภท' }, { key: 'in', label: LOAN_DIRECTION.in }, { key: 'out', label: LOAN_DIRECTION.out }]
const itemNames = (v) => v.lines.map((l) => l.inventory_items?.item_name).filter(Boolean).join(', ')

export default function LoansPage() {
  const navigate = useNavigate()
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
  const history = useMemo(() => loanRecords(views), [views])
  const searched = useMemo(() => {
    const q = search.trim().toLowerCase()
    return views.filter((v) => (!direction || v.direction === direction)
      && matchesAccountingDateFilter(v.loan_date, dateFilter)
      && (!q || `${v.loan_no} ${v.party_name} ${v.notes || ''} ${v.projects?.project_name || ''} ${v.lines.map((l) => `${l.inventory_items?.item_code} ${l.inventory_items?.item_name}`).join(' ')}`.toLowerCase().includes(q)))
  }, [views, search, direction, dateFilter])
  const shown = loansOfTab(searched, tab)
  const overdue = loansOfTab(searched, 'overdue').length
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
  // the task is in the URL (?form=in or out: borrow, return: give back, a loan id: edit; ?tab=...: the list), so the browser's back button works
  const formKey = canEdit ? params.get('form') : null
  const editing = views.find((v) => v.id === formKey && v.status !== 'cancelled')
  // "ยืม" is the first choice, as on the other task pages; any filter in the address means the list
  const borrowing = canEdit && !editing && (params.size === 0 || Boolean(LOAN_DIRECTION[formKey]))
  const returning = canEdit && formKey === 'return'
  const listing = !borrowing && !returning
  const draftDir = useRef(null) // the new-loan form stays mounted while the list is shown, so typed data is kept
  if (borrowing) draftDir.current = formKey || 'in'
  const openForm = (key) => setParams((prev) => { const next = new URLSearchParams(prev); next.set('form', key); return next })
  const openLoan = (id, formKind = null) => { setStartForm(formKind); setOpenId(id) }
  const setParam = (key, value) => setParams((prev) => {
    const next = new URLSearchParams(prev)
    if (key !== 'form' && !next.get('tab')) next.set('tab', tab) // an empty address means the new-loan form, so a filter keeps the tab in it
    if (value) next.set(key, value)
    else next.delete(key)
    return next
  }, { replace: true })
  const showTab = (key) => { setParam('tab', key); setPage(1) }
  const pick = (fn) => (value) => { fn(value); setPage(1) }

  const saved = (id) => {
    if (!editing) draftDir.current = null
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      next.delete('form')
      if (!next.get('tab')) next.set('tab', 'all')
      return next
    }, { replace: true })
    openLoan(id)
    load()
  }
  const showList = (key) => { setParams({ tab: key }); setPage(1) }
  const waitingCount = loansOfTab(views, 'waiting').length
  const owedCount = loansOfTab(views, 'owed').length

  if (editing) return <LoanFormModal key={editing.id} loan={editing} onClose={() => setParam('form', '')} onSaved={saved} />

  return (
    <div className={`space-y-3 ${returning ? TASK_COLOR.return : TASK_COLOR.loan}`}>
      <PageHeader
        icon={Handshake}
        title="ยืม-คืน"
        subtitle={canEdit ? 'เลือกก่อนว่าจะยืม คืน หรือดูรายการ แล้วทำตามเลข 1, 2, 3' : 'รายการยืม-คืนทั้งหมด'}
        actions={
          <>
            <BackToActions />
            <Button variant="icon" size="sm" tooltip="วิธีใช้" aria-label="วิธีใช้" onClick={() => setGuide(true)}><CircleHelp className="h-4 w-4" /></Button>
            <Button size="sm" variant="secondary" icon={<Printer className="h-4 w-4" />} disabled={!rows || Boolean(error)} onClick={() => setReport({})}>พิมพ์</Button>
          </>
        }
      />

      {canEdit && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className={TASK_COLOR.loan}>
            <ChoiceCard icon={Handshake} label="ยืม" selected={borrowing} onSelect={() => { if (!borrowing) openForm(draftDir.current || 'in') }} />
          </div>
          <div className={TASK_COLOR.return}>
            <ChoiceCard icon={RotateCcw} label={owedCount > 0 ? `คืน (ค้างคืน ${owedCount} ใบ)` : 'คืน'} selected={returning} onSelect={() => { if (!returning) openForm('return') }} />
          </div>
          <ChoiceCard icon={List} label="ดูรายการ" selected={listing} onSelect={() => { if (!listing) showList('all') }} />
        </div>
      )}

      {!listing && waitingCount > 0 && (
        <p className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          ของที่ยืมมายังไม่ได้กดรับ {waitingCount} ใบ
          <Button size="sm" variant="secondary" onClick={() => showList('waiting')}>ไปกดรับของ</Button>
        </p>
      )}

      {returning && <LoanReturnPanel views={views} loading={loading} error={error} onRetry={load} onChanged={load} />}

      {draftDir.current && (
        <div className={borrowing ? '' : 'hidden'}>
          <LoanFormModal direction={draftDir.current} onDirection={(d) => setParam('form', d)} onClose={() => navigate('/store/actions')} onSaved={saved} />
        </div>
      )}

      {listing && <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3 dark:border-slate-800">
          <div className="relative w-full sm:min-w-[220px] sm:max-w-sm sm:flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="erp-field pl-9" aria-label="ค้นหา" value={search} onChange={(e) => pick(setSearch)(e.target.value)} placeholder="ค้นหาเลขที่ ชื่อ วัสดุ โครงการ" />
          </div>
          <Select className="erp-field w-full sm:w-52" aria-label="สถานะ" value={tab} onChange={(e) => showTab(e.target.value)}>
            {TABS.map((t) => <option key={t.key} value={t.key}>{`${t.label} (${loansOfTab(searched, t.key).length})`}</option>)}
          </Select>
          <Select className="erp-field w-full sm:w-44" aria-label="ประเภท" value={direction} onChange={(e) => pick((key) => setParam('dir', key))(e.target.value)}>
            {KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
          </Select>
          <AccountingDateFilter bare compact value={dateFilter} onChange={pick(setDateFilter)} dateLabel="วันที่ยืม" />
          {picked.length > 0 && (
            <Button className="ml-auto" icon={<Printer className="h-4 w-4" />} onClick={() => setReport({ docNos: picked.map((v) => v.loan_no) })}>
              พิมพ์ใบลงนาม ({picked.length})
            </Button>
          )}
        </div>
        {(rentIn > 0 || rentOut > 0 || (overdue > 0 && tab !== 'overdue')) && (
          <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-slate-200 px-4 py-2 text-sm tabular-nums text-slate-600 dark:border-slate-800 dark:text-slate-300">
            {overdue > 0 && tab !== 'overdue' && <button type="button" onClick={() => showTab('overdue')} className="cursor-pointer font-semibold text-rose-700 hover:underline dark:text-rose-400">เกินกำหนด {overdue} ใบ</button>}
            {rentIn > 0 && <span>ค่าเช่าที่เราต้องจ่าย <b className="text-slate-900 dark:text-slate-100">{baht(rentIn)}</b></span>}
            {rentOut > 0 && <span>ค่าเช่าที่เราต้องได้ <b className="text-slate-900 dark:text-slate-100">{baht(rentOut)}</b></span>}
          </div>
        )}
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
                        {action && <Button size="sm" className={`whitespace-nowrap ${action.kind === 'receive' ? TASK_BUTTON.loan : ''}`} onClick={() => openLoan(v.id, action.kind)}>{action.label}</Button>}
                      </td>
                    </tr>
                  )
                })}
              </TableState>
            </tbody>
          </table>
        </div>
        <Pagination className="px-3" currentPage={pageNow} totalItems={shown.length} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={pick(setPageSize)} />
      </div>}

      <TaskHistory task="loan" records={history} loading={loading} error={error} onRetry={load} onOpen={(r) => openLoan(views.find((v) => v.loan_no === r.code)?.id)} />

      {open && !report && (
        <LoanDetailModal key={open.id} loan={open} startForm={startForm} canEdit={canEdit} onClose={() => setOpenId(null)} onEdit={(loan) => { setStartForm(null); openForm(loan.id) }} onPrint={(loan) => { setStartForm(null); setReport({ docNos: [loan.loan_no] }) }} onChanged={load} />
      )}
      {guide && <LoanGuideModal onClose={() => setGuide(false)} />}
      {report && <LoanHistoryModal views={views} docNos={report.docNos} initial={{ date: dateFilter, direction, search }} onClose={() => setReport(null)} />}
    </div>
  )
}
