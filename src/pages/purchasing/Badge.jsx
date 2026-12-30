import StatusBadge from '../../components/common/StatusBadge'
import { toneFromClass } from '../../lib/statusTone'

export default function Badge({ map, status }) {
  const s = map[status] ?? { label: status }
  return <StatusBadge group={toneFromClass(s.cls)} label={s.label} />
}
