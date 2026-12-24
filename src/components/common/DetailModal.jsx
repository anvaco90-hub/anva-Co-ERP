import Modal from './Modal'
import Button from './Button'
import { DetailHeader } from './DetailSplit'

/** Read-only document view: icon + kind + number header, scrollable body, close (and optional actions) footer. */
export default function DetailModal({ icon: Icon, kind, no, status = null, onClose, actions = null, children }) {
  return (
    <Modal onClose={onClose} size="md" dismissOnBackdrop className="overflow-hidden">
      <div className="px-4 pt-4">
        <DetailHeader icon={Icon} title={`รายละเอียด${kind}`} no={no || '-'} badges={status} onClose={onClose} />
      </div>
      <div className="max-h-[72vh] space-y-3 overflow-y-auto px-4 py-3 text-sm">{children}</div>
      <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
        {actions}
        <Button variant="secondary" onClick={onClose}>ปิด</Button>
      </div>
    </Modal>
  )
}
