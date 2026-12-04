import { useState } from 'react'
import Button from '../../components/common/Button'
import { voidPaymentPreparation } from '../../lib/expensesApi'

/** Voids a payment preparation via void_payment_preparation (075). A paid prep also reverses its PV / JV / WHT records. */
export default function VoidPreparationModal({ doc, onClose, onVoided }) {
  const paid = doc.status === 'โอนจ่ายแล้ว'
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (busy) return
    if (!reason.trim()) return setError('กรุณาระบุเหตุผลการยกเลิก')
    setBusy(true)
    setError('')
    try {
      await voidPaymentPreparation({ id: doc.id, reason: reason.trim() })
      onVoided?.()
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="void-prep-title" className="w-full max-w-sm space-y-3 rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
        <h3 id="void-prep-title" className="text-base font-bold">ยกเลิกใบเตรียมจ่าย — {doc.pay_no}</h3>
        {paid && (
          <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            ใบนี้โอนจ่ายแล้ว: ระบบจะกลับรายการบัญชี (JV), ยกเลิกใบจ่าย (PV) และรายการภาษีหัก ณ ที่จ่ายที่ยังไม่ยื่น ถ้าภาษียื่นแล้วจะยกเลิกไม่ได้
          </p>
        )}
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">เหตุผลการยกเลิก
          <input
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') onClose() }}
            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800"
          />
        </label>
        {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>ปิด</Button>
          <Button variant="danger" loading={busy} onClick={submit}>ยืนยันยกเลิก</Button>
        </div>
      </div>
    </div>
  )
}
