import { progressSegments } from '../../lib/progressSegments'
import StatusBadge from './StatusBadge'

const SEGMENT = {
  done: 'bg-anva-primary',
  active: 'bg-anva-warning',
  pending: 'bg-slate-200 dark:bg-slate-700',
}

const qtyText = (n) => (Number(n) || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 })

/** Strip of small segments and "n/m". `states`: one of done | active | pending per segment. `label` is read aloud. */
export function SegmentBar({ states, text, label, className = '' }) {
  return (
    <span className={`relative inline-flex items-center gap-1.5 whitespace-nowrap ${className}`} title={label}>
      <span className="flex gap-0.5" aria-hidden="true">
        {states.map((s, i) => <span key={i} className={`h-1.5 w-4 rounded-full ${SEGMENT[s] || SEGMENT.pending}`} />)}
      </span>
      <span className="sr-only">{label}</span>
      <span aria-hidden="true" className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{text}</span>
    </span>
  )
}

/** Progress of a quantity: `verb` says what is counted, e.g. "คืนแล้ว". Nothing to count = nothing shown. */
export function CountBar({ done, total, verb = 'เสร็จแล้ว', unit = '', className }) {
  const { count, filled } = progressSegments(done, total)
  if (!count) return null
  return (
    <SegmentBar
      className={className}
      states={Array.from({ length: count }, (_, i) => (i < filled ? 'done' : 'pending'))}
      text={`${qtyText(done)}/${qtyText(total)}`}
      label={`${verb} ${qtyText(done)} จาก ${qtyText(total)} ${unit}`.trim()}
    />
  )
}

/** Status with its progress under it: the one look for "status + n/m" in the whole system. `badge` replaces the standard StatusBadge. */
export default function StatusProgress({ badge = null, status, group, label, className = 'items-center', children }) {
  return (
    <span className={`inline-flex flex-col gap-1 ${className}`}>
      {badge || <StatusBadge status={status} group={group} label={label} />}
      {children}
    </span>
  )
}
