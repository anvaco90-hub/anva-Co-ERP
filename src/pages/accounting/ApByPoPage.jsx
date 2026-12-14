import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download } from 'lucide-react'
import { supabase, fetchAll } from '../../lib/supabase'
import { toast } from '../../lib/toast'
import { baht } from '../../lib/projects'
import { localToday } from '../../lib/dates'
import { exportToCSV } from '../../lib/accounting'
import { groupAp, apTotals } from '../../lib/apReport'
import Button from '../../components/common/Button'

const VIEWS = [['po', 'ตามใบ PO'], ['vendor', 'ตามผู้ขาย / ผู้รับเหมา']]

export default function ApByPoPage() {
  const [aps, setAps] = useState([])
  const [receivedPoIds, setReceivedPoIds] = useState(null) // null until loaded or when it cannot be read: nothing is held back
  const [loading, setLoading] = useState(true)
  const [by, setBy] = useState('po')
  const [onlyOpen, setOnlyOpen] = useState(true)
  const [q, setQ] = useState('')
  const asOf = localToday()

  useEffect(() => {
    Promise.all([
      fetchAll(() =>
        supabase
          .from('accounts_payable')
          .select('*, vendors(id, vendor_name), purchase_orders(id, po_no, status, projects(project_code, project_name))')
      ),
      fetchAll(() => supabase.from('goods_receipts').select('po_id').not('po_id', 'is', null)),
    ]).then(([res, grRes]) => {
      if (res.error) toast(`โหลดเจ้าหนี้ไม่สำเร็จ: ${res.error.message}`, 'error')
      setAps(res.data || [])
      setReceivedPoIds(grRes.error ? null : new Set((grRes.data || []).map((g) => g.po_id)))
      setLoading(false)
    })
  }, [])

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    return groupAp(aps, { by, asOf, receivedPoIds }).filter((g) =>
      (!onlyOpen || g.remaining > 0.01) &&
      (!s || [g.label, g.vendor, g.project].some((x) => String(x).toLowerCase().includes(s)))
    )
  }, [aps, by, asOf, onlyOpen, q, receivedPoIds])
  const totals = apTotals(rows)
  // what the totals leave out, for the rows the search matches (same filter as the table; paid-up POs have nothing to leave out)
  const awaiting = useMemo(() => {
    const s = q.trim().toLowerCase()
    const g = groupAp(aps, { by: 'po', asOf, receivedPoIds }).filter((x) =>
      x.awaiting && x.remaining > 0.01 && (!s || [x.label, x.vendor, x.project].some((v) => String(v).toLowerCase().includes(s))))
    return { count: g.length, remaining: g.reduce((sum, x) => sum + x.remaining, 0) }
  }, [aps, asOf, q, receivedPoIds])

  const exportReport = () =>
    exportToCSV(
      `เจ้าหนี้${by === 'po' ? 'ตามใบ PO' : 'ตามผู้ขาย'} ${asOf}`,
      [by === 'po' ? 'เลขที่ PO' : 'ผู้ขาย/ผู้รับเหมา', ...(by === 'po' ? ['ผู้ขาย', 'หน้างาน'] : []), 'จำนวนรายการ', 'ยอดหนี้', 'จ่ายแล้ว', 'คงค้าง', 'เกินกำหนด', ...(by === 'po' ? ['หมายเหตุ'] : [])],
      rows.map((g) => [g.label, ...(by === 'po' ? [g.vendor, g.project] : []), g.count, g.total, g.paid, g.remaining, g.overdue, ...(by === 'po' ? [g.awaiting ? 'ยังไม่รับของ (ไม่นับในยอดรวม)' : ''] : [])])
    )

  const cols = by === 'po' ? 8 : 6
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">รายงานเจ้าหนี้ตาม PO / ผู้รับเหมา</h1>
          <p className="text-sm text-slate-500">ยอดหนี้ จ่ายแล้ว คงค้าง และเกินกำหนด ณ วันที่ {asOf}</p>
        </div>
        <Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={exportReport} disabled={!rows.length}>ส่งออกรายงาน</Button>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-sm">
        <div className="flex gap-1">
          {VIEWS.map(([v, l]) => (
            <Button key={v} variant={by === v ? 'primary' : 'secondary'} onClick={() => setBy(v)}>{l}</Button>
          ))}
        </div>
        <label>
          <span className="erp-label">ค้นหา</span>
          <input className="erp-field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="เลขที่ PO / ผู้ขาย / หน้างาน" />
        </label>
        <label className="flex items-center gap-2 pb-2">
          <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> เฉพาะที่ยังค้างจ่าย
        </label>
        <div className="ml-auto text-right tabular-nums">
          <div>ยอดหนี้ {baht(totals.total)} · จ่ายแล้ว {baht(totals.paid)}</div>
          <div className="font-bold">คงค้าง {baht(totals.remaining)} <span className="text-rose-600">· เกินกำหนด {baht(totals.overdue)}</span></div>
          {awaiting.count > 0 && <div className="text-xs text-amber-700">ไม่รวม {awaiting.count} PO ที่ยังไม่รับของ (คงเหลือ {baht(awaiting.remaining)})</div>}
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="erp-thead">
            <tr>
              <th className="py-3 px-4">{by === 'po' ? 'เลขที่ PO' : 'ผู้ขาย / ผู้รับเหมา'}</th>
              {by === 'po' && <th className="py-3 px-4">ผู้ขาย</th>}
              {by === 'po' && <th className="py-3 px-4">หน้างาน</th>}
              <th className="py-3 px-4 text-right">รายการ</th>
              <th className="py-3 px-4 text-right">ยอดหนี้</th>
              <th className="py-3 px-4 text-right">จ่ายแล้ว</th>
              <th className="py-3 px-4 text-right">คงค้าง</th>
              <th className="py-3 px-4 text-right">เกินกำหนด</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <tr><td colSpan={cols} className="erp-empty">กำลังโหลดข้อมูล...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={cols} className="erp-empty">ไม่มีเจ้าหนี้ในมุมมองนี้</td></tr>
            ) : (
              rows.map((g) => (
                <tr key={g.key} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="py-3 px-4 font-semibold">
                    {g.po_id ? <Link to={`/purchasing/po/${g.po_id}`} className="hover:underline">{g.label}</Link> : g.label}
                    {g.awaiting && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800" title="ตั้งหนี้ตามใบสั่งซื้อแล้ว แต่ยังไม่ได้รับของ: ไม่นับในยอดรวม">ยังไม่รับของ</span>}
                  </td>
                  {by === 'po' && <td className="py-3 px-4">{g.vendor}</td>}
                  {by === 'po' && <td className="py-3 px-4">{g.project}</td>}
                  <td className="py-3 px-4 text-right tabular-nums">{g.count}</td>
                  <td className="py-3 px-4 text-right tabular-nums">{baht(g.total)}</td>
                  <td className="py-3 px-4 text-right tabular-nums text-emerald-600">{baht(g.paid)}</td>
                  <td className="py-3 px-4 text-right tabular-nums font-semibold">{baht(g.remaining)}</td>
                  <td className="py-3 px-4 text-right tabular-nums text-rose-600">{g.overdue ? baht(g.overdue) : '-'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
