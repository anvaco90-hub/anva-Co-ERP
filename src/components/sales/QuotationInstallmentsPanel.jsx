import { useCallback, useEffect, useState } from 'react'
import { rowClick } from '../../lib/rowClick'
import { Link, useNavigate } from 'react-router-dom'
import { loadQuotationInstallments } from '../../lib/salesBilling'
import { baht } from '../../lib/projects'
import StatusBadge from '../common/StatusBadge'
import { toneFromClass } from '../../lib/statusTone'

const STATUS_CLS = {
  'ยังไม่วางบิล': 'bg-slate-100 text-slate-600 border-slate-200',
  'รอเก็บเงิน': 'bg-amber-50 text-amber-800 border-amber-200',
  'รับชำระบางส่วน': 'bg-sky-50 text-sky-800 border-sky-200',
  'เก็บเงินแล้ว': 'bg-emerald-50 text-emerald-800 border-emerald-200',
}

/** Installment table of a QT: per-row BL status, with a shortcut to the BL form preset to that QT + installment. */
export default function QuotationInstallmentsPanel({ quotation, canBill }) {
  const navigate = useNavigate()
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      setRows((await loadQuotationInstallments(quotation)).installments)
    } catch (e) {
      setError(e.message)
    }
  }, [quotation])

  useEffect(() => {
    load()
  }, [load])

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-sm">
      <table className="w-full">
        <thead className="erp-thead">
          <tr className="text-left">
            {/* ชื่อส่วนอยู่ในหัวตาราง ไม่แยกบรรทัด */}
            <th className="py-1 text-sm font-bold text-slate-900 dark:text-white">งวดการวางบิล</th>
            <th className="py-1 text-right">ยอด</th>
            <th className="py-1 pl-6">สถานะ</th>
            <th className="py-1 text-right" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.seq} className="border-t border-slate-100 dark:border-slate-800" {...rowClick(r.billing && (() => navigate(`/sales/billing/${r.billing.id}`)))}>
              <td className="py-1">{r.seq}. {r.label}</td>
              <td className="py-1 text-right tabular-nums">{baht(r.amount)}</td>
              <td className="py-1 pl-6">
                <StatusBadge group={toneFromClass(STATUS_CLS[r.status])} label={r.status} />
              </td>
              <td className="py-1 text-right tabular-nums">
                {r.billing ? (
                  <Link to={`/sales/billing/${r.billing.id}`} className="text-sky-700 hover:underline font-bold">
                    {r.billing.invoice_no}
                  </Link>
                ) : (
                  canBill && (
                    <Link
                      to={`/sales/billing/new?quotation_id=${quotation.id}&seq=${r.seq}`}
                      className="inline-block rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white px-2.5 py-1 text-xs font-semibold"
                    >
                      {`สร้างใบวางบิล (งวด ${r.seq})`}
                    </Link>
                  )
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {error && <p className="mt-2 text-rose-600">{error}</p>}
    </div>
  )
}
