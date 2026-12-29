import { Link } from 'react-router-dom'
import { ArrowRight, BellRing } from 'lucide-react'

const TONE = {
  purple: { bar: 'from-purple-600 to-indigo-600', action: 'text-purple-700 hover:bg-purple-50' },
  amber: { bar: 'from-amber-600 to-orange-600', action: 'text-amber-700 hover:bg-amber-50' },
  sky: { bar: 'from-sky-600 to-blue-600', action: 'text-sky-700 hover:bg-sky-50' },
}

/** แถบแจ้งเตือนงานค้างบรรทัดเดียว: หัวข้อ + รายละเอียด (ซ้าย) · ปุ่มไปทำงาน (ขวา) ใช้ to หรือ onClick อย่างใดอย่างหนึ่ง ไม่ใส่ actionLabel = ไม่มีปุ่ม */
export default function AlertBanner({ tone = 'purple', title, detail, actionLabel, to, onClick }) {
  const t = TONE[tone]
  const cls = `inline-flex shrink-0 items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${t.action}`
  const label = <><span>{actionLabel}</span><ArrowRight className="h-3.5 w-3.5" /></>
  return (
    <div role="status" className={`flex items-center gap-2 rounded-xl bg-gradient-to-r px-3 py-1.5 text-sm text-white shadow-sm ${t.bar}`}>
      <BellRing className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate" title={[title, detail].filter(Boolean).join(' · ')}>
        <strong>{title}</strong>
        {detail && <span className="opacity-90"> · {detail}</span>}
      </span>
      {actionLabel && (to ? <Link to={to} className={cls}>{label}</Link> : <button type="button" onClick={onClick} className={cls}>{label}</button>)}
    </div>
  )
}
