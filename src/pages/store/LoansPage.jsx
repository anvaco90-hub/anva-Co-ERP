import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Printer } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { formatThaiDate } from '../../lib/accounting'
import { localToday } from '../../lib/dates'
import { loadErrorOf } from '../../lib/loadError'
import { can } from '../../lib/permissions'
import { rowClick } from '../../lib/rowClick'
import { formatIntQty } from '../../lib/store'
import { baht } from '../../lib/projects'
import { LOAN_DIRECTION, LOAN_OWER, fetchLoans, loanAction, loanRent, loanView, loansOfTab } from '../../lib/stockLoans'
import Pagination from '../../components/Pagination'
import Button from '../../components/common/Button'
import FilterBar from '../../components/common/FilterBar'
import PageHeader from '../../components/common/PageHeader'
import StatCards from '../../components/common/StatCards'
import StatusTabs from '../../components/common/StatusTabs'
import TableState from '../../components/common/TableState'
import LoanHistoryModal from '../../components/reports/LoanHistoryModal'
import LoanDetailModal from './LoanDetailModal'
import LoanFormModal from './LoanFormModal'
import LoanStatus from './LoanStatus'
import StoreGuide from './StoreGuide'

const TABS = [
  { key: 'owed', label: 'ค้างคืน', tone: 'warning' },
  { key: 'waiting', label: 'รอรับของ', tone: 'info' },
  { key: 'overdue', label: 'เกินกำหนด', tone: 'danger' },
  { key: 'closed', label: 'ปิดแล้ว', tone: 'success' },
  { key: 'cancelled', label: 'ยกเลิก', tone: 'neutral' },
  { key: 'all', label: 'ทั้งหมด', tone: 'neutral' },
]
const itemNames = (v) => v.lines.map((l) => l.inventory_items?.item_name).filter(Boolean).join(', ')

export default function LoansPage() {
  const { profile } = useAuth()
  const canEdit = can(profile?.role, 'stock_issue')
  const [params, setParams] = useSearchParams()
  const tab = TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'owed'
  const [search, setSearch] = useState(params.get('q') || '')
  const direction = LOAN_DIRECTION[params.get('dir')] ? params.get('dir') : ''
  const [rows, setRows] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [openId, setOpenId] = useState(null)
  const [startForm, setStartForm] = useState(null) // detail window opens with this form: 'receive' or 'return'
  const [form, setForm] = useState(null) // { direction } or { loan }
  const [report, setReport] = useState(null) // { docNo }, empty = every loan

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
      && (!q || `${v.loan_no} ${v.party_name} ${v.notes || ''} ${v.projects?.project_name || ''} ${v.lines.map((l) => `${l.inventory_items?.item_code} ${l.inventory_items?.item_name}`).join(' ')}`.toLowerCase().includes(q)))
  }, [views, search, direction])
  const shown = loansOfTab(searched, tab)
  const pageNow = Math.min(page, Math.max(1, Math.ceil(shown.length / pageSize)))
  const open = views.find((v) => v.id === openId)
  const openLoan = (id, formKind = null) => { setStartForm(formKind); setOpenId(id) }
  const setParam = (key, value) => setParams((prev) => {
    const next = new URLSearchParams(prev)
    if (value) next.set(key, value)
    else next.delete(key)
    return next
  }, { replace: true })
  const directionCard = (key, label, hint, icon, tone) => ({
    key: key || 'all', label, hint, icon, tone, unit: 'ใบค้างคืน', active: direction === key,
    value: loansOfTab(views, 'owed').filter((v) => !key || v.direction === key).length, onClick: () => pick(setParam.bind(null, 'dir'))(key),
  })
  const pick = (fn) => (value) => { fn(value); setPage(1) }

  return (
    <div className="space-y-3">
      <PageHeader
        icon={ArrowLeftRight}
        title="ยืม-คืน"
        subtitle="จดว่ายืมกับใคร ค้างเท่าไร คืนวันไหน และปรับสต็อกให้ ไม่ลงบัญชี"
        actions={
          <>
            <Button size="sm" variant="secondary" icon={<Printer className="h-4 w-4" />} disabled={!rows || Boolean(error)} onClick={() => setReport({})}>ประวัติ / พิมพ์</Button>
            {canEdit && <Button size="sm" variant="secondary" icon={<ArrowUpFromLine className="h-4 w-4" />} onClick={() => setForm({ direction: 'out' })}>ให้ยืม</Button>}
            {canEdit && <Button size="sm" icon={<ArrowDownToLine className="h-4 w-4" />} onClick={() => setForm({ direction: 'in' })}>ยืมเข้า</Button>}
          </>
        }
      />

      <StoreGuide page="loans" />

      <StatCards className="grid-cols-1 sm:grid-cols-3" items={[
        directionCard('', 'ทั้งหมด', 'ยืมเข้าและให้ยืม', ArrowLeftRight, 'slate'),
        directionCard('in', LOAN_DIRECTION.in, LOAN_OWER.in, ArrowDownToLine, 'sky'),
        directionCard('out', LOAN_DIRECTION.out, LOAN_OWER.out, ArrowUpFromLine, 'amber'),
      ]} />

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <FilterBar
          tabs={<StatusTabs items={TABS.map((t) => ({ ...t, count: loansOfTab(searched, t.key).length }))} value={tab}
            onChange={pick((key) => setParam('tab', key === 'owed' ? '' : key))} />}
          search={search}
          onSearch={pick(setSearch)}
          placeholder="ค้นหาเลขที่ ชื่อ หรือวัสดุ"
        />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="erp-thead"><tr>
              <th className="px-3 py-2 text-left">เลขที่ / วันที่ยืม</th>
              <th className="px-3 py-2 text-left">ยืมกับ</th>
              <th className="px-3 py-2 text-left">วัสดุ</th>
              <th className="px-3 py-2 text-left">คืนแล้ว / ทั้งหมด</th>
              <th className="px-3 py-2 text-left">กำหนดคืน</th>
              <th className="px-3 py-2 text-right">ค่าเช่า (บาท)</th>
              <th className="px-3 py-2 text-left">สถานะ</th>
              <th className="px-3 py-2" aria-label="ทำต่อ" />
            </tr></thead>
            <tbody>
              <TableState cols={8} loading={loading} error={error} onRetry={load} isEmpty={shown.length === 0} emptyText="ไม่มีรายการยืม-คืน">
                {shown.slice((pageNow - 1) * pageSize, pageNow * pageSize).map((v) => {
                  const rent = loanRent(v, localToday()).total
                  const action = canEdit && loanAction(v)
                  const DirIcon = v.direction === 'in' ? ArrowDownToLine : ArrowUpFromLine
                  const live = v.status !== 'cancelled'
                  return (
                    <tr key={v.id} {...rowClick(() => openLoan(v.id))} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50">
                      <td className="whitespace-nowrap px-3 py-1.5">
                        <span className="block font-mono font-semibold text-sky-800 dark:text-sky-300">{v.loan_no}</span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">{formatThaiDate(v.loan_date)}</span>
                      </td>
                      <td className="px-3 py-1.5">
                        <span className="block max-w-[200px] truncate font-semibold" title={v.party_name}>{v.party_name}</span>
                        <span className={`flex items-center gap-1 whitespace-nowrap text-xs font-semibold ${v.direction === 'in' ? 'text-sky-700 dark:text-sky-400' : 'text-amber-700 dark:text-amber-400'}`}>
                          <DirIcon className="h-3.5 w-3.5" />{LOAN_DIRECTION[v.direction]}{v.owed > 0 && live && ` · ${LOAN_OWER[v.direction]}`}
                        </span>
                      </td>
                      <td className="px-3 py-1.5"><span className="block max-w-[260px] truncate" title={itemNames(v)}>{itemNames(v)}</span></td>
                      <td className="min-w-[150px] px-3 py-1.5">
                        <span className="flex justify-between gap-3 whitespace-nowrap tabular-nums">
                          <span>{formatIntQty(v.returned)} / {formatIntQty(v.qty)}</span>
                          {v.owed > 0 && live && <b>ค้าง {formatIntQty(v.owed)}</b>}
                        </span>
                        <span aria-hidden="true" className="mt-1 block h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                          <span className="block h-full rounded-full bg-[var(--primary)]" style={{ width: `${v.qty > 0 ? Math.round((v.returned / v.qty) * 100) : 0}%` }} />
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5">{formatThaiDate(v.due_date)}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{rent > 0 ? baht(rent) : '-'}</td>
                      <td className="whitespace-nowrap px-3 py-1.5">
                        <LoanStatus loan={v} />
                        {v.shortage > 0 && <span className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400"><AlertTriangle className="h-3.5 w-3.5" />ต้องตรวจนับ {formatIntQty(v.shortage)}</span>}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {action && <Button size="sm" variant="secondary" onClick={() => openLoan(v.id, action.kind)}>{action.label}</Button>}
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
        <LoanDetailModal key={open.id} loan={open} startForm={startForm} canEdit={canEdit} onClose={() => setOpenId(null)} onEdit={(loan) => { setStartForm(null); setForm({ loan }) }} onPrint={(loan) => { setStartForm(null); setReport({ docNo: loan.loan_no }) }} onChanged={load} />
      )}
      {report && <LoanHistoryModal views={views} docNo={report.docNo} onClose={() => setReport(null)} />}
      {form && (
        <LoanFormModal {...form} onClose={() => setForm(null)} onSaved={(id) => { setForm(null); openLoan(id); load() }} />
      )}
    </div>
  )
}
