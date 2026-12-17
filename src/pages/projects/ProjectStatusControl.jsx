import { CalendarClock, CheckCircle2, HardHat, PauseCircle } from 'lucide-react'
import StatusPillMenu from '../../components/common/StatusPillMenu'
import StatusBadge from './StatusBadge'
import { STATUS_LABELS, STATUS_STYLES, setProjectStatus } from '../../lib/projects'
import { supabase } from '../../lib/supabase'
import { toast } from '../../lib/toast'
import { errorMessage } from '../../lib/permissions'

const ICONS = { planning: CalendarClock, in_progress: HardHat, on_hold: PauseCircle, completed: CheckCircle2 }
const OPTIONS = Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label, Icon: ICONS[value], iconColor: 'text-slate-500' }))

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
        currentMeta={{ label: STATUS_LABELS[project.status], Icon: ICONS[project.status], iconColor: '', pill: `${STATUS_STYLES[project.status]} border-transparent` }}
        options={OPTIONS}
        onSelect={select}
      />
    </div>
  )
}
