import { STATUS_LABELS, STATUS_STYLES } from '../../lib/projects'

export default function StatusBadge({ status }) {
  return (
    <span className={`inline-flex items-center justify-center whitespace-nowrap shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLES[status] ?? ''}`}>
      {STATUS_LABELS[status] ?? status}
    </span>
  )
}
