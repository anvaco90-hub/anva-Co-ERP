import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { loadQuotationInstallments } from '../../lib/salesBilling'
import { baht } from '../../lib/projects'

const STATUS_CLS = {
  'ยังไม่วางบิล': 'bg-slate-100 text-slate-600 border-slate-200',
  'รอเก็บเงิน': 'bg-amber-50 text-amber-800 border-amber-200',
  'รับชำระบางส่วน': 'bg-sky-50 text-sky-800 border-sky-200',
  'เก็บเงินแล้ว': 'bg-emerald-50 text-emerald-800 border-emerald-200',
}

/** Installment table of a QT: per-row BL status, with a shortcut to the BL form preset to that QT + installment. */
export default function QuotationInstallmentsPanel({ quotation, canBill }) {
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
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 text-sm">
      <div className="font-bold text-slate-900 dark:text-white mb-1.5">งวดการวางบิล</div>
      <table className="w-full">
        <thead className="erp-thead">
          <tr className="text-left">
            <th className="py-1">งวด</th>
            <th className="py-1 text-right">ยอด</th>
            <th className="py-1 pl-6">สถานะ</th>
            <th className="py-1 text-right" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.seq} className="border-t border-slate-100 dark:border-slate-800">
              <td className="py-1.5">{r.seq}. {r.label}</td>
              <td className="py-1.5 text-right tabular-nums">{baht(r.amount)}</td>
              <td className="py-1.5 pl-6">
                <span className={`inline-block rounded-full border px-2 py-0.5 font-bold ${STATUS_CLS[r.status]}`}>{r.status}</span>
              </td>
              <td className="py-1.5 text-right">
                {r.billing ? (
                  <Link to={`/sales/billing/${r.billing.id}`} className="text-sky-700 hover:underline font-bold">
                    {r.billing.invoice_no}
                  </Link>
                ) : (
                  canBill && (
                    <Link
                      to={`/sales/billing/new?quotation_id=${quotation.id}&seq=${r.seq}`}
                      className="inline-block rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white px-2.5 py-1 font-semibold"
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
