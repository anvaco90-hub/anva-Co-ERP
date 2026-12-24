import { CalendarClock, CheckCircle2, HardHat, PauseCircle, XCircle } from 'lucide-react'
import StatusPillMenu from '../../components/common/StatusPillMenu'
import StatusBadge from './StatusBadge'
import { STATUS_LABELS, STATUS_OPTIONS, STATUS_TONE, setProjectStatus } from '../../lib/projects'
import { supabase } from '../../lib/supabase'
import { toast } from '../../lib/toast'
import { errorMessage } from '../../lib/permissions'

const ICONS = { planning: CalendarClock, in_progress: HardHat, on_hold: PauseCircle, completed: CheckCircle2, cancelled: XCircle }
const FIELD_OPTIONS = STATUS_OPTIONS.map((o) => ({ ...o, Icon: ICONS[o.value], tone: STATUS_TONE[o.value] }))

/** Form field version of the status choice (no save, the form owns the value). */
export function ProjectStatusField({ id, value, onChange }) {
  const current = FIELD_OPTIONS.find((o) => o.value === value) ?? FIELD_OPTIONS[0]
  return <StatusPillMenu field id={id} currentValue={value} currentMeta={current} options={FIELD_OPTIONS} onSelect={onChange} />
}

export default function ProjectStatusControl({ project, canEdit, onChanged }) {
  if (!canEdit || !ICONS[project.status]) return <StatusBadge status={project.status} />

  const select = async (status) => {
    try {
      const updatedAt = await setProjectStatus(supabase, project.id, status)
      onChanged(status, updatedAt)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  return (
    // the list card navigates on click, and the menu backdrop is a portal whose events still bubble here
    <div onClick={(e) => e.stopPropagation()}>
      <StatusPillMenu
        currentValue={project.status}
        currentMeta={{ label: STATUS_LABELS[project.status], Icon: ICONS[project.status], tone: STATUS_TONE[project.status] }}
        options={FIELD_OPTIONS}
        onSelect={select}
      />
    </div>
  )
}
