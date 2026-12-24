import StatusBadge from '../../components/common/StatusBadge'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { rowClick } from '../../lib/rowClick'
import { Link, useOutletContext, useNavigate } from 'react-router-dom'
import { ClipboardList, Download, Search } from 'lucide-react'
import { supabase, fetchAll } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import { localToday } from '../../lib/dates'
import { exportToCSV } from '../../lib/accounting'
import { groupAp, apTotals } from '../../lib/apReport'
import Button from '../../components/common/Button'
import PageHeader from '../../components/common/PageHeader'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import { createDefaultAccountingDateFilter, matchesAccountingDateFilter } from '../../lib/accountingDateFilter'

const VIEWS = [['po', 'ตามใบ PO'], ['vendor', 'ตามผู้ขาย / ผู้รับเหมา']]

export default function ApByPoPage() {
  const navigate = useNavigate()
  const [aps, setAps] = useState([])
  const [receivedPoIds, setReceivedPoIds] = useState(null) // null until loaded or when it cannot be read: nothing is held back
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [by, setBy] = useState('po')
  const [onlyOpen, setOnlyOpen] = useState(true)
  const [q, setQ] = useState('')
  const outletCtx = useOutletContext() || {}
  const [localDateFilter, setLocalDateFilter] = useState(createDefaultAccountingDateFilter)
  const dateFilter = outletCtx.dateFilter || localDateFilter
  const setDateFilter = outletCtx.setDateFilter || setLocalDateFilter
  const asOf = localToday()

  const load = useCallback(() => {
    setLoading(true)
    Promise.all([
      fetchAll(() =>
        supabase
          .from('accounts_payable')
          .select('*, vendors(id, vendor_name), purchase_orders(id, po_no, status, projects(project_code, project_name))')
      ),
      fetchAll(() => supabase.from('goods_receipts').select('po_id').not('po_id', 'is', null)),
    ]).then(([res, grRes]) => {
      setLoadError(loadErrorOf(res))
      setAps(res.data || [])
      setReceivedPoIds(grRes.error ? null : new Set((grRes.data || []).map((g) => g.po_id)))
      setLoading(false)
    })
  }, [])
  useEffect(() => { load() }, [load])

  const dated = useMemo(() => aps.filter((a) => matchesAccountingDateFilter(a.created_at || a.due_date, dateFilter)), [aps, dateFilter])

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    return groupAp(dated, { by, asOf, receivedPoIds }).filter((g) =>
      (!onlyOpen || g.remaining > 0.01) &&
      (!s || [g.label, g.vendor, g.project].some((x) => String(x).toLowerCase().includes(s)))
    )
  }, [dated, by, asOf, onlyOpen, q, receivedPoIds])
  const totals = apTotals(rows)
  // what the totals leave out, for the rows the search matches (same filter as the table; paid-up POs have nothing to leave out)
  const awaiting = useMemo(() => {
    const s = q.trim().toLowerCase()
    const g = groupAp(dated, { by: 'po', asOf, receivedPoIds }).filter((x) =>
      x.awaiting && x.remaining > 0.01 && (!s || [x.label, x.vendor, x.project].some((v) => String(v).toLowerCase().includes(s))))
    return { count: g.length, remaining: g.reduce((sum, x) => sum + x.remaining, 0) }
  }, [dated, asOf, q, receivedPoIds])

  const exportReport = () =>
    exportToCSV(
      `เจ้าหนี้${by === 'po' ? 'ตามใบ PO' : 'ตามผู้ขาย'} ${asOf}`,
      [by === 'po' ? 'เลขที่ PO' : 'ผู้ขาย/ผู้รับเหมา', ...(by === 'po' ? ['ผู้ขาย', 'หน้างาน'] : []), 'จำนวนรายการ', 'ยอดหนี้', 'จ่ายแล้ว', 'คงค้าง', 'เกินกำหนด', ...(by === 'po' ? ['หมายเหตุ'] : [])],
      rows.map((g) => [g.label, ...(by === 'po' ? [g.vendor, g.project] : []), g.count, g.total, g.paid, g.remaining, g.overdue, ...(by === 'po' ? [g.awaiting ? 'ยังไม่รับของ (ไม่นับในยอดรวม)' : ''] : [])])
    )

  const cols = by === 'po' ? 8 : 6
  // a PO opens its document; a vendor opens the list of its POs
  const openRow = (g) => {
    if (by === 'vendor') return () => { setBy('po'); setQ(g.label) }
    return g.po_id && (() => navigate(`/purchasing/po/${g.po_id}`))
  }
  return (
    <div className="space-y-4">
      <PageHeader
        icon={ClipboardList}
        title="เจ้าหนี้ตาม PO / ผู้รับเหมา"
        subtitle={`ยอดหนี้ จ่ายแล้ว คงค้าง และเกินกำหนด ณ วันที่ ${asOf}`}
        actions={<Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={exportReport} disabled={!rows.length}>ส่งออกรายงาน</Button>}
      />
      <LoadError error={loadError} onRetry={load} loading={loading} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['ยอดหนี้', totals.total, 'text-slate-900 dark:text-slate-100'],
          ['จ่ายแล้ว', totals.paid, 'text-emerald-600'],
          ['คงค้าง', totals.remaining, 'text-slate-900 dark:text-slate-100'],
          ['เกินกำหนด', totals.overdue, 'text-rose-600'],
        ].map(([label, v, tone]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs text-slate-500">{label}</div>
            <div className={`text-lg font-bold tabular-nums ${tone}`}>{baht(v)}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex gap-1">
          {VIEWS.map(([v, l]) => (
            <Button key={v} variant={by === v ? 'primary' : 'secondary'} onClick={() => setBy(v)}>{l}</Button>
          ))}
        </div>
        <div className="relative min-w-[220px] flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className="erp-field pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาเลขที่ PO / ผู้ขาย / หน้างาน" />
        </div>
        <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
          <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> เฉพาะที่ยังคงค้าง
        </label>
        {awaiting.count > 0 && <div className="ml-auto text-xs text-amber-700">ไม่รวม {awaiting.count} PO ที่ยังไม่รับของ (คงเหลือ {baht(awaiting.remaining)})</div>}
      </div>

      <AccountingDateFilter value={dateFilter} onChange={setDateFilter} dateLabel="วันที่เอกสาร" />

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="erp-thead">
            <tr>
              <th className="py-2 px-3">{by === 'po' ? 'เลขที่ PO' : 'ผู้ขาย / ผู้รับเหมา'}</th>
              {by === 'po' && <th className="py-2 px-3">ผู้ขาย</th>}
              {by === 'po' && <th className="py-2 px-3">หน้างาน</th>}
              <th className="py-2 px-3 text-right">จำนวนรายการ</th>
              <th className="py-2 px-3 text-right">ยอดหนี้</th>
              <th className="py-2 px-3 text-right">จ่ายแล้ว</th>
              <th className="py-2 px-3 text-right">คงค้าง</th>
              <th className="py-2 px-3 text-right">เกินกำหนด</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <tr><td colSpan={cols} className="erp-empty">กำลังโหลดข้อมูล...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={cols} className="erp-empty">ไม่มีรายการเจ้าหนี้</td></tr>
            ) : (
              rows.map((g) => (
                <tr key={g.key} className="hover:bg-slate-50 dark:hover:bg-slate-800/50" {...rowClick(openRow(g))}>
                  <td className="py-1.5 px-3 font-semibold">
                    {g.po_id ? <Link to={`/purchasing/po/${g.po_id}`} className="hover:underline">{g.label}</Link> : g.label}
                    {g.awaiting && <span title="ตั้งหนี้ตามใบสั่งซื้อแล้ว แต่ยังไม่ได้รับของ: ไม่นับในยอดรวม"><StatusBadge group="warning" className="ml-2" label="ยังไม่รับของ" /></span>}
                  </td>
                  {by === 'po' && <td className="py-1.5 px-3">{g.vendor}</td>}
                  {by === 'po' && <td className="py-1.5 px-3">{g.project}</td>}
                  <td className="py-1.5 px-3 text-right tabular-nums">{g.count}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{baht(g.total)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums text-emerald-600">{baht(g.paid)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums font-semibold">{baht(g.remaining)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums text-rose-600">{g.overdue ? baht(g.overdue) : '-'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
