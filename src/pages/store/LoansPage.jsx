import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { formatThaiDate } from '../../lib/accounting'
import { localToday } from '../../lib/dates'
import { loadErrorOf } from '../../lib/loadError'
import { can } from '../../lib/permissions'
import { rowClick } from '../../lib/rowClick'
import { formatIntQty } from '../../lib/store'
import { LOAN_DIRECTION, fetchLoans, loanView, loansOfTab } from '../../lib/stockLoans'
import Pagination from '../../components/Pagination'
import Button from '../../components/common/Button'
import FilterBar from '../../components/common/FilterBar'
import PageHeader from '../../components/common/PageHeader'
import Select from '../../components/common/Select'
import StatusTabs from '../../components/common/StatusTabs'
import TableState from '../../components/common/TableState'
import LoanDetailModal from './LoanDetailModal'
import LoanFormModal from './LoanFormModal'
import LoanStatus from './LoanStatus'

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
  const [direction, setDirection] = useState('')
  const [rows, setRows] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [openId, setOpenId] = useState(null)
  const [form, setForm] = useState(null) // { direction } or { loan }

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
  const pick = (fn) => (value) => { fn(value); setPage(1) }

  return (
    <div className="space-y-3">
      <PageHeader
        icon={ArrowLeftRight}
        title="ยืม-คืน"
        subtitle="จดว่ายืมกับใคร ค้างเท่าไร คืนวันไหน และปรับสต็อกให้ ไม่ลงบัญชี"
        actions={canEdit && (
          <>
            <Button size="sm" variant="secondary" icon={<ArrowUpFromLine className="h-4 w-4" />} onClick={() => setForm({ direction: 'out' })}>ให้ยืม</Button>
            <Button size="sm" icon={<ArrowDownToLine className="h-4 w-4" />} onClick={() => setForm({ direction: 'in' })}>ยืมเข้า</Button>
          </>
        )}
      />

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <FilterBar
          tabs={<StatusTabs items={TABS.map((t) => ({ ...t, count: loansOfTab(searched, t.key).length }))} value={tab}
            onChange={pick((key) => setParams(key === 'owed' ? {} : { tab: key }, { replace: true }))} />}
          search={search}
          onSearch={pick(setSearch)}
          placeholder="ค้นหาเลขที่ ชื่อ หรือวัสดุ"
        >
          <Select value={direction} onChange={(e) => pick(setDirection)(e.target.value)} aria-label="ประเภท" className="h-9 w-44 rounded-lg border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-800">
            <option value="">ทุกประเภท</option>
            <option value="in">{LOAN_DIRECTION.in}</option>
            <option value="out">{LOAN_DIRECTION.out}</option>
          </Select>
        </FilterBar>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="erp-thead"><tr>
              <th className="px-3 py-2 text-left">เลขที่</th>
              <th className="px-3 py-2 text-left">ประเภท</th>
              <th className="px-3 py-2 text-left">ยืมกับ</th>
              <th className="px-3 py-2 text-left">วัสดุ</th>
              <th className="px-3 py-2 text-right">จำนวน</th>
              <th className="px-3 py-2 text-right">คืนแล้ว</th>
              <th className="px-3 py-2 text-right">ค้าง</th>
              <th className="px-3 py-2 text-left">วันที่ยืม</th>
              <th className="px-3 py-2 text-left">กำหนดคืน</th>
              <th className="px-3 py-2 text-left">สถานะ</th>
            </tr></thead>
            <tbody>
              <TableState cols={10} loading={loading} error={error} onRetry={load} isEmpty={shown.length === 0} emptyText="ไม่มีรายการยืม-คืน">
                {shown.slice((pageNow - 1) * pageSize, pageNow * pageSize).map((v) => (
                  <tr key={v.id} {...rowClick(() => setOpenId(v.id))} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50">
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono font-semibold text-sky-800 dark:text-sky-300">{v.loan_no}</td>
                    <td className="whitespace-nowrap px-3 py-1.5">{LOAN_DIRECTION[v.direction]}</td>
                    <td className="max-w-[180px] truncate px-3 py-1.5" title={v.party_name}>{v.party_name}</td>
                    <td className="max-w-[260px] truncate px-3 py-1.5" title={itemNames(v)}>{itemNames(v)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{formatIntQty(v.qty)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{formatIntQty(v.returned)}</td>
                    <td className="px-3 py-1.5 text-right font-bold tabular-nums">{formatIntQty(v.status === 'cancelled' ? 0 : v.owed)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5">{formatThaiDate(v.loan_date)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5">{formatThaiDate(v.due_date)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5">
                      <LoanStatus loan={v} />
                      {v.shortage > 0 && <span className="ml-2 inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400"><AlertTriangle className="h-3.5 w-3.5" />ต้องตรวจนับ {formatIntQty(v.shortage)}</span>}
                    </td>
                  </tr>
                ))}
              </TableState>
            </tbody>
          </table>
        </div>
        <Pagination className="px-3" currentPage={pageNow} totalItems={shown.length} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={pick(setPageSize)} />
      </div>

      {open && !form && (
        <LoanDetailModal loan={open} canEdit={canEdit} onClose={() => setOpenId(null)} onEdit={(loan) => setForm({ loan })} onChanged={load} />
      )}
      {form && (
        <LoanFormModal {...form} onClose={() => setForm(null)} onSaved={(id) => { setForm(null); setOpenId(id); load() }} />
      )}
    </div>
  )
}
