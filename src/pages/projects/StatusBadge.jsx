import { STATUS_LABELS, STATUS_TONE } from '../../lib/projects'
import Badge from '../../components/common/StatusBadge'

export default function StatusBadge({ status }) {
  return <Badge group={STATUS_TONE[status]} label={STATUS_LABELS[status] ?? status} />
}
