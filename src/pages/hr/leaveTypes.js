import { Ban, Banknote, Calendar, Clock, GraduationCap, HeartPulse, LogOut, UserX } from 'lucide-react'
import { LEAVE_QUOTAS, LEAVE_TYPE_LABELS } from '../../lib/hrUtils'

const BLOCKED = { ruleIcon: Ban, rule: 'เกินแล้วยื่นไม่ได้' }
const META = {
  personal: { icon: Clock, tone: 'text-amber-800', card: 'border-amber-200 bg-amber-50', chip: 'bg-amber-100 text-amber-700', ...BLOCKED },
  annual: { icon: Calendar, tone: 'text-sky-800', card: 'border-sky-200 bg-sky-50', chip: 'bg-sky-100 text-sky-700', ...BLOCKED },
  sick: { icon: HeartPulse, tone: 'text-rose-800', card: 'border-rose-200 bg-rose-50', chip: 'bg-rose-100 text-rose-700', ruleIcon: Banknote, rule: 'เกินแล้วหักเงินเดือน' },
  ceremony: { icon: GraduationCap, tone: 'text-purple-800', card: 'border-purple-200 bg-purple-50', chip: 'bg-purple-100 text-purple-700', ...BLOCKED },
  resign: { icon: LogOut, tone: 'text-slate-700', card: 'border-slate-300 bg-slate-50', chip: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-100', ruleIcon: UserX, rule: 'พ้นสภาพตั้งแต่วันที่มีผล' },
}

export const LEAVE_TYPES = Object.keys(META)

/** ไอคอน สี ชื่อ และกติกาของประเภทการลา ใช้ร่วมกันทุกหน้า; limit = สิทธิ์ต่อปี */
export const leaveTypeMeta = (type) => ({
  ...(META[type] || META.annual),
  label: LEAVE_TYPE_LABELS[type] || type,
  limit: LEAVE_QUOTAS[type] ? `${LEAVE_QUOTAS[type]} วัน` : '1 ครั้ง',
})

/** ตัวเลือกประเภทการลาสำหรับ SearchableSelect */
export const LEAVE_TYPE_OPTIONS = LEAVE_TYPES.map((value) => ({ value, label: LEAVE_TYPE_LABELS[value], icon: META[value].icon }))
