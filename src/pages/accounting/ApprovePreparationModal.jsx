import { useState } from 'react'
import Button from '../../components/common/Button'
import { supabase } from '../../lib/supabase'
import Modal from '../../components/common/Modal'
import { useAuth } from '../../context/AuthContext'

/** Approves a payment preparation (RPC 190): the approver recorded is the signed-in user, never a typed name. */
export default function ApprovePreparationModal({ doc, onClose, onApproved }) {
  const { profile } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    setBusy(true)
    setError('')
    // the RPC checks the role, locks the row and refuses a doc that is no longer 'รอดำเนินการ' (a stale tab cannot pull a paid or cancelled doc back)
    const { error: err } = await supabase.rpc('approve_payment_preparation', { p_id: doc.id })
    if (err) {
      setError(`อนุมัติไม่สำเร็จ: ${err.message}`)
      setBusy(false)
      return
    }
    onApproved?.()
  }

  return (
    <Modal size="sm" labelledBy="approve-prep-title" className="space-y-3 p-5">
        <h3 id="approve-prep-title" className="text-base font-bold">อนุมัติใบเตรียมจ่าย — {doc.pay_no}</h3>
        <p className="text-sm text-slate-600 dark:text-slate-300">ผู้อนุมัติ: <b>{profile?.full_name || 'บัญชีที่ล็อกอินอยู่'}</b> (บันทึกตามบัญชีที่ล็อกอิน)</p>
        {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>ปิด</Button>
          <Button loading={busy} onClick={submit}>อนุมัติ</Button>
        </div>
    </Modal>
  )
}
