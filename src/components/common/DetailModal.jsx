import { X } from 'lucide-react'
import Modal from './Modal'
import Button from './Button'

/** Section of ruled label/value rows inside a detail view. `columns={2}` renders a compact 2-column grid. */
export const DetailSection = ({ title, columns = 1, className = '', children }) => (
  <section className={className}>
    <h4 className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">{title}</h4>
    <dl className={columns === 2
      ? 'grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-slate-200 bg-slate-50/40 px-3.5 py-2.5 dark:border-slate-700 dark:bg-slate-800/30'
      : 'divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-700'
    }>
      {children}
    </dl>
  </section>
)

/** One row: label left, value right (or stacked when `stacked`); `strong` highlights a total. */
export const DetailRow = ({ label, children, strong = false, stacked = false, span = '' }) => (
  stacked ? (
    <div className={`min-w-0 ${span}`}>
      <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className={`mt-0.5 text-[13px] ${strong ? 'font-bold text-slate-900 dark:text-slate-100' : 'font-semibold text-slate-800 dark:text-slate-200'}`}>{children ?? '-'}</dd>
    </div>
  ) : (
    <div className={`flex items-baseline justify-between gap-3 px-3 py-1.5 ${strong ? 'bg-slate-50 dark:bg-slate-800/60 py-2' : ''} ${span}`}>
      <dt className={`shrink-0 ${strong ? 'text-[13px] font-bold text-slate-900 dark:text-slate-100' : 'text-[13px] text-slate-500 dark:text-slate-400'}`}>{label}</dt>
      <dd className={`text-right ${strong ? 'text-sm font-bold text-slate-900 dark:text-slate-100' : 'text-[13px] font-medium text-slate-800 dark:text-slate-200'}`}>{children ?? '-'}</dd>
    </div>
  )
)

/** Read-only document view: icon + kind + number header, scrollable body, close (and optional actions) footer. */
export default function DetailModal({ icon: Icon, kind, no, status = null, onClose, actions = null, children }) {
  return (
    <Modal onClose={onClose} size="md" dismissOnBackdrop className="overflow-hidden">
      <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-700">
        <div className="flex min-w-0 items-center gap-2.5">
          {Icon && <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400"><Icon className="h-4.5 w-4.5" /></span>}
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 leading-tight">รายละเอียด{kind}</p>
            <h3 className="truncate text-base font-bold text-slate-900 dark:text-slate-100 leading-tight mt-0.5">{no || '-'}</h3>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {status}
          <button type="button" onClick={onClose} aria-label="ปิด" className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="max-h-[72vh] space-y-3 overflow-y-auto px-4 py-3.5 text-sm">{children}</div>
      <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
        {actions}
        <Button variant="secondary" onClick={onClose}>ปิด</Button>
      </div>
    </Modal>
  )
}
