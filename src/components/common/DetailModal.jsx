import { X } from 'lucide-react'
import Modal from './Modal'
import Button from './Button'

/** Section of ruled label/value rows inside a detail view. */
export const DetailSection = ({ title, children }) => (
  <section>
    <h4 className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">{title}</h4>
    <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-700">{children}</dl>
  </section>
)

/** One row: label left, value right; `strong` highlights a total. */
export const DetailRow = ({ label, children, strong = false }) => (
  <div className={`grid grid-cols-[9rem_1fr] gap-3 px-3 py-2 ${strong ? 'bg-slate-50 dark:bg-slate-800/60' : ''}`}>
    <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
    <dd className={`text-right ${strong ? 'text-base font-bold text-slate-900 dark:text-slate-100' : 'font-medium text-slate-800 dark:text-slate-200'}`}>{children ?? '-'}</dd>
  </div>
)

/** Read-only document view: icon + kind + number header, scrollable body, close (and optional actions) footer. */
export default function DetailModal({ icon: Icon, kind, no, status = null, onClose, actions = null, children }) {
  return (
    <Modal onClose={onClose} size="md" dismissOnBackdrop className="overflow-hidden">
      <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-700">
        <div className="flex min-w-0 items-center gap-3">
          {Icon && <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400"><Icon className="h-5 w-5" /></span>}
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">รายละเอียด{kind}</p>
            <h3 className="truncate text-lg font-bold text-slate-900 dark:text-slate-100">{no || '-'}</h3>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {status}
          <button type="button" onClick={onClose} aria-label="ปิด" className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="max-h-[70vh] space-y-4 overflow-y-auto px-5 py-4 text-sm">{children}</div>
      <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-700 dark:bg-slate-800">
        {actions}
        <Button variant="secondary" onClick={onClose}>ปิด</Button>
      </div>
    </Modal>
  )
}
