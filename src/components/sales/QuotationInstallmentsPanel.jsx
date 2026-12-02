import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { createBillingForInstallment } from '../../lib/salesDocumentsApi'
import { loadQuotationInstallments } from '../../lib/salesBilling'
import { baht } from '../../lib/projects'

const STATUS_CLS = {
  'ยังไม่วางบิล': 'bg-slate-100 text-slate-600 border-slate-200',
  'รอเก็บเงิน': 'bg-amber-50 text-amber-800 border-amber-200',
  'เก็บเงินแล้ว': 'bg-emerald-50 text-emerald-800 border-emerald-200',
}

/** Installment table of a QT: per-row BL creation and status. */
export default function QuotationInstallmentsPanel({ quotation, canBill, onChanged }) {
  const [rows, setRows] = useState([])
  const [busySeq, setBusySeq] = useState(null)
  const [error, setError] = useState('')
  // BL dates are editable (spec §6.4): the issue date drives the JV, BL number month, due date and BL-point VAT
  const [pending, setPending] = useState(null)
  const [issueDate, setIssueDate] = useState('')
  const [dueDays, setDueDays] = useState(30)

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

  const openForm = (installment) => {
    setError('')
    setPending(installment)
    setIssueDate(new Date().toISOString().split('T')[0])
    setDueDays(30)
  }

  const create = async () => {
    const installment = pending
    if (!issueDate) return setError('กรุณาระบุวันที่ออกใบวางบิล')
    if (dueDays === '' || !Number.isInteger(Number(dueDays)) || Number(dueDays) < 0) return setError('จำนวนวันครบกำหนดไม่ถูกต้อง')
    setBusySeq(installment.seq)
    setError('')
    try {
      await createBillingForInstallment({
        quotation,
        installment,
        issueDate,
        dueDays: Number(dueDays),
        customerPoNo: quotation.customer_po_no || '',
      })
      setPending(null)
      await load()
      await onChanged?.()
    } catch (e) {
      setError('ออกใบวางบิลไม่สำเร็จ: ' + (e.message || ''))
    } finally {
      setBusySeq(null)
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs">
      <div className="font-bold text-slate-900 dark:text-white mb-2">งวดการวางบิล</div>
      <table className="w-full">
        <thead>
          <tr className="text-left text-slate-500">
            <th className="py-1">งวด</th>
            <th className="py-1 text-right">ยอด</th>
            <th className="py-1">สถานะ</th>
            <th className="py-1 text-right" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.seq} className="border-t border-slate-100 dark:border-slate-800">
              <td className="py-1.5">{r.seq}. {r.label}</td>
              <td className="py-1.5 text-right">{baht(r.amount)}</td>
              <td className="py-1.5">
                <span className={`inline-block rounded-full border px-2 py-0.5 font-bold ${STATUS_CLS[r.status]}`}>{r.status}</span>
              </td>
              <td className="py-1.5 text-right">
                {r.billing ? (
                  <Link to={`/accounting/billing/${r.billing.id}`} className="text-sky-700 hover:underline font-bold">
                    {r.billing.invoice_no}
                  </Link>
                ) : (
                  canBill && (
                    <button
                      type="button"
                      disabled={busySeq != null}
                      onClick={() => openForm(r)}
                      className="rounded-lg bg-sky-700 hover:bg-sky-800 text-white px-2.5 py-1 font-bold cursor-pointer disabled:opacity-50"
                    >
                      {busySeq === r.seq ? 'กำลังสร้าง...' : `สร้างใบวางบิล (งวด ${r.seq})`}
                    </button>
                  )
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {pending && (
        <div className="mt-3 rounded-xl border border-sky-200 bg-sky-50 dark:border-sky-900 dark:bg-sky-950/40 p-3 flex flex-wrap items-end gap-3">
          <div className="font-bold text-slate-800 dark:text-slate-100 w-full">
            สร้างใบวางบิล งวด {pending.seq} ({baht(pending.amount)})
          </div>
          <label className="text-slate-600 dark:text-slate-300">
            วันที่ออกเอกสาร
            <input
              type="date"
              value={issueDate}
              onChange={(e) => setIssueDate(e.target.value)}
              className="mt-1 block rounded-lg border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
            />
          </label>
          <label className="text-slate-600 dark:text-slate-300">
            ครบกำหนด (วัน)
            <input
              type="number"
              min="0"
              step="1"
              value={dueDays}
              onChange={(e) => setDueDays(e.target.value)}
              className="mt-1 block w-24 rounded-lg border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
            />
          </label>
          <button
            type="button"
            disabled={busySeq != null}
            onClick={create}
            className="rounded-lg bg-sky-700 hover:bg-sky-800 text-white px-3 py-1.5 font-bold cursor-pointer disabled:opacity-50"
          >
            {busySeq != null ? 'กำลังสร้าง...' : 'ยืนยันสร้างใบวางบิล'}
          </button>
          <button
            type="button"
            disabled={busySeq != null}
            onClick={() => setPending(null)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 font-bold text-slate-600 cursor-pointer disabled:opacity-50 dark:border-slate-700 dark:text-slate-300"
          >
            ยกเลิก
          </button>
        </div>
      )}
      {error && <p className="mt-2 text-rose-600">{error}</p>}
    </div>
  )
}
