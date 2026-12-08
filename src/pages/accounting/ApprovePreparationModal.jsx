import { useState } from 'react'
import Button from '../../components/common/Button'
import { supabase } from '../../lib/supabase'

/** Approves a payment preparation: records the approver name (replaces window.prompt, which blocks automation and has no validation UI). */
export default function ApprovePreparationModal({ doc, onClose, onApproved }) {
  const [name, setName] = useState((doc.approvers || [])[0] || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    const approver = name.trim()
    if (!approver) return setError('กรุณาระบุชื่อผู้อนุมัติ')
    setBusy(true)
    setError('')
    const nextApproved = [...new Set([...(doc.approved_by_list || []), approver])]
    const { data, error: err } = await supabase
      .from('payment_preparations')
      .update({ status: 'อนุมัติแล้ว', approved_by_list: nextApproved, updated_at: new Date().toISOString() })
      .eq('id', doc.id)
      // a stale tab must not pull a paid or cancelled doc back to approved
      .eq('status', 'รอดำเนินการ')
      .select('id')
    if (err || !data?.length) {
      setError(`อนุมัติไม่สำเร็จ: ${err?.message || 'สถานะเอกสารเปลี่ยนไปแล้ว กรุณาโหลดหน้าใหม่'}`)
      setBusy(false)
      return
    }
    onApproved?.()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="approve-prep-title" className="w-full max-w-sm space-y-3 rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
        <h3 id="approve-prep-title" className="text-base font-bold">อนุมัติใบเตรียมจ่าย — {doc.pay_no}</h3>
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">ชื่อผู้อนุมัติ
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') onClose() }}
            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800"
          />
        </label>
        {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>ปิด</Button>
          <Button loading={busy} onClick={submit}>อนุมัติ</Button>
        </div>
      </div>
    </div>
  )
}
