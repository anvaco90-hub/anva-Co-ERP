import { useEffect, useState } from 'react'
import { Handshake, PackageCheck, PackageMinus, TrendingDown } from 'lucide-react'
import { baht } from '../../lib/projects'
import { rowClick } from '../../lib/rowClick'
import { formatIntQty } from '../../lib/store'
import { historyLabel, historyPlace, historyStatus } from '../../lib/storeHistory'
import Pagination from '../../components/Pagination'
import StatusBadge from '../../components/common/StatusBadge'
import TableState from '../../components/common/TableState'

// ไอคอนและสีเดียวกับการ์ดในหน้าทำรายการ
const KIND_ICON = {
  issue: [PackageMinus, 'text-amber-700 dark:text-amber-400'],
  return: [PackageCheck, 'text-emerald-700 dark:text-emerald-400'],
  adjust: [TrendingDown, 'text-rose-700 dark:text-rose-400'],
  loan: [Handshake, 'text-sky-700 dark:text-sky-400'],
}
const SHOWN = 2 // วัสดุที่แสดงต่อแถว ที่เหลือดูในรายละเอียด
const TH = 'whitespace-nowrap px-3 py-2 text-left'
const TD = 'px-3 py-2 align-top'

/** ตารางประวัติสโตร์ + แบ่งหน้า · records จาก lib/storeHistory · resetKey เปลี่ยน = กลับหน้า 1 */
export default function HistoryTable({ records, loading, error = '', onRetry, emptyText, onOpen, renderActions = null, showKind = true, resetKey = '' }) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  useEffect(() => { setPage(1) }, [resetKey])
  const pageNow = Math.min(page, Math.max(1, Math.ceil(records.length / pageSize)))
  const rows = records.slice((pageNow - 1) * pageSize, pageNow * pageSize)

  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="erp-thead"><tr>
            <th className={TH}>เลขที่ / วันที่</th>
            {showKind && <th className={TH}>รายการ</th>}
            <th className={TH}>{showKind ? 'โครงการ / ปลายทาง / ยืมกับ' : 'โครงการ / สถานที่'}</th>
            <th className={TH}>วัสดุ</th>
            <th className={`${TH} !text-right`}>จำนวน</th>
            <th className={`${TH} !text-right`}>มูลค่า (บาท)</th>
            <th className={TH}>สถานะ</th>
            {renderActions && <th className={TH} aria-label="ทำต่อ" />}
          </tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            <TableState cols={6 + (showKind ? 1 : 0) + (renderActions ? 1 : 0)} loading={loading} error={error} onRetry={onRetry} isEmpty={records.length === 0} emptyText={emptyText}>
              {rows.map((r) => {
                const [Icon, tone] = KIND_ICON[r.kind]
                const status = historyStatus(r)
                const items = r.items.slice(0, SHOWN)
                return (
                  <tr key={r.id} {...rowClick(() => onOpen(r))} className="cursor-pointer transition hover:bg-slate-50 dark:hover:bg-slate-800/60">
                    <td className={`${TD} whitespace-nowrap`}>
                      <button type="button" onClick={() => onOpen(r)} className="block cursor-pointer font-semibold leading-6 text-sky-800 hover:underline dark:text-sky-400">{r.code}</button>
                      <span className="text-xs text-slate-500 dark:text-slate-400">{r.dateTimeStr}</span>
                    </td>
                    {showKind && (
                      <td className={`${TD} whitespace-nowrap`}>
                        <span className="inline-flex items-center gap-1.5 font-medium leading-6"><Icon aria-hidden="true" className={`h-4 w-4 ${tone}`} />{historyLabel(r)}</span>
                      </td>
                    )}
                    <td className={`${TD} min-w-[180px] leading-6`}><span className="line-clamp-2" title={historyPlace(r)}>{historyPlace(r)}</span></td>
                    <td className={`${TD} leading-6`}>
                      {items.length === 0 && '-'}
                      {items.map((it, i) => <span key={i} className="block max-w-[260px] truncate" title={it.name}>{it.name}</span>)}
                      {r.items.length > SHOWN && <span className="text-xs text-slate-500 dark:text-slate-400">และอีก {r.items.length - SHOWN} รายการ</span>}
                    </td>
                    <td className={`${TD} whitespace-nowrap text-right leading-6 tabular-nums`}>
                      {items.map((it, i) => <span key={i} className="block">{formatIntQty(it.quantity)} <span className="text-slate-500 dark:text-slate-400">{it.unit}</span></span>)}
                    </td>
                    <td className={`${TD} whitespace-nowrap text-right font-semibold leading-6 tabular-nums`}>{r.totalAmount > 0 ? baht(r.totalAmount) : '-'}</td>
                    <td className={`${TD} whitespace-nowrap leading-6`}>{status ? <StatusBadge status={status} /> : <span className="text-slate-400 dark:text-slate-500">-</span>}</td>
                    {renderActions && <td className={`${TD} whitespace-nowrap text-right`}>{renderActions(r)}</td>}
                  </tr>
                )
              })}
            </TableState>
          </tbody>
        </table>
      </div>
      {records.length > 0 && (
        <Pagination className="border-t border-slate-200 px-3 dark:border-slate-800" currentPage={pageNow} totalItems={records.length} pageSize={pageSize}
          onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1) }} />
      )}
    </>
  )
}
