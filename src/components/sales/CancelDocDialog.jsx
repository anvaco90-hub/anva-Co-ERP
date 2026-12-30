import { useEffect, useState } from 'react'
import Button from '../common/Button'
import { cancelDocument, previewCancel } from '../../lib/salesDocumentsApi'
import Modal from '../common/Modal'

/** Previews the cascade (QT -> BL -> INV -> CN) a cancel would touch; blockers (action 'block') disable confirm. */
export default function CancelDocDialog({ docType, docId, docNo, onClose, onDone }) {
  const [items, setItems] = useState(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    previewCancel(docType, docId).then(setItems).catch((e) => setError(e.message))
  }, [docType, docId])

  const blocked = (items || []).some((i) => i.action === 'block')
  const canConfirm = items && !blocked && reason.trim() && !busy

  const confirm = async () => {
    setBusy(true)
    setError('')
    try {
      await cancelDocument(docType, docId, reason.trim())
      onDone?.()
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <Modal size="sm" className="space-y-3 p-5">
        <h3 className="text-base font-bold">{`ยืนยันการยกเลิก ${docType}${docNo ? ` ${docNo}` : ''}`}</h3>
        {!items && !error && <p className="text-sm text-slate-500">กำลังตรวจสอบเอกสารที่เกี่ยวข้อง...</p>}
        {items && (
          <ul className="space-y-1 text-sm">
            {items.map((i) => (
              <li
                key={`${i.doc_type}-${i.doc_id}`}
                className={i.action === 'block' ? 'font-semibold text-rose-600' : 'text-slate-700 dark:text-slate-200'}
              >
                {i.doc_type} {i.doc_no}
                {i.action === 'block' ? ' — ยกเลิกไม่ได้ (ภาษีขายยื่นแล้วหรืออยู่ในงวดที่ล็อก หรือรับชำระแบบเดิม) ต้องออกใบลดหนี้' : ' — จะถูกยกเลิก (ถ้ามีรับชำระ/ใบเสร็จ จะถูกกลับรายการด้วย)'}
              </li>
            ))}
          </ul>
        )}
        <label className="block text-sm font-medium text-slate-600 dark:text-slate-300">
          เหตุผลการยกเลิก
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800"
          />
        </label>
        {error && <p className="text-sm text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>ปิด</Button>
          <Button variant="danger" disabled={!canConfirm} loading={busy} onClick={confirm}>ยืนยันยกเลิก</Button>
        </div>
    </Modal>
  )
}
