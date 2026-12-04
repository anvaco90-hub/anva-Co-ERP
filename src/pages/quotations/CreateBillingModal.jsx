import { useState } from 'react'
import Button from '../../components/common/Button'
import { createNextInstallmentBilling } from '../../lib/salesBilling'
import { localToday } from '../../lib/dates'

const inputCls = 'mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800'

/** Issue date + credit days for the next installment BL (replaces two window.prompt calls). */
export default function CreateBillingModal({ quotation, onClose }) {
  const [issueDate, setIssueDate] = useState(localToday())
  const [dueDays, setDueDays] = useState('30')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  const days = Number(dueDays)
  const formError = !issueDate ? 'กรุณาระบุวันที่ออกใบวางบิล' : dueDays === '' || !Number.isInteger(days) || days < 0 ? 'จำนวนวันครบกำหนดไม่ถูกต้อง' : ''

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      const { billing, created } = await createNextInstallmentBilling(quotation, {
        issueDate,
        dueDays: days,
        customerPoNo: quotation.customer_po_no || '',
      })
      setDone(created ? `สร้างใบวางบิล ${billing.invoice_no} แล้ว` : `มีใบวางบิล ${billing.invoice_no} อยู่แล้ว`)
    } catch (e) {
      setError('สร้างใบวางบิลไม่สำเร็จ: ' + (e.message || ''))
    }
    setBusy(false)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="create-bl-title" className="w-full max-w-sm space-y-3 rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
        <h3 id="create-bl-title" className="text-base font-bold">สร้างใบวางบิล — {quotation.quotation_no}</h3>
        {done ? (
          <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{done}</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 text-xs font-medium text-slate-600 dark:text-slate-300">
            <label>วันที่ออกใบวางบิล
              <input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} className={inputCls} />
            </label>
            <label>ครบกำหนดชำระ (วัน)
              <input type="number" min="0" step="1" value={dueDays} onChange={(e) => setDueDays(e.target.value)} className={inputCls} />
            </label>
          </div>
        )}
        {(formError || error) && !done && <p role="alert" className="text-sm text-rose-600">{error || formError}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>{done ? 'ปิด' : 'ยกเลิก'}</Button>
          {!done && <Button disabled={Boolean(formError) || busy} loading={busy} onClick={submit}>สร้างใบวางบิล</Button>}
        </div>
      </div>
    </div>
  )
}
