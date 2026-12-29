import { Link } from 'react-router-dom'
import { ArrowRight, BellRing } from 'lucide-react'

const TONE = {
  // amber = งานรอทำ, rose = มีปัญหาต้องแก้, sky = แจ้งให้ทราบ
  amber: { bar: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40', action: 'border-amber-300 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:hover:bg-amber-900/40' },
  rose: { bar: 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/40', action: 'border-rose-300 text-rose-800 hover:bg-rose-100 dark:border-rose-800 dark:hover:bg-rose-900/40' },
  sky: { bar: 'border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950/40', action: 'border-sky-300 text-sky-800 hover:bg-sky-100 dark:border-sky-800 dark:hover:bg-sky-900/40' },
}

/** แถบแจ้งเตือนงานค้างบรรทัดเดียว: หัวข้อ + รายละเอียด (ซ้าย) · ปุ่มไปทำงาน (ขวา) ใช้ to หรือ onClick อย่างใดอย่างหนึ่ง ไม่ใส่ actionLabel = ไม่มีปุ่ม */
export default function AlertBanner({ tone = 'amber', title, detail, actionLabel, to, onClick }) {
  const t = TONE[tone]
  const cls = `inline-flex shrink-0 items-center gap-1 rounded-lg border bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${t.action}`
  const label = <><span>{actionLabel}</span><ArrowRight className="h-3.5 w-3.5" /></>
  return (
    <div role="status" className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-sm ${t.bar}`}>
      <BellRing className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate" title={[title, detail].filter(Boolean).join(' · ')}>
        <strong>{title}</strong>
        {detail && <span className="opacity-90"> · {detail}</span>}
      </span>
      {actionLabel && (to ? <Link to={to} className={cls}>{label}</Link> : <button type="button" onClick={onClick} className={cls}>{label}</button>)}
    </div>
  )
}
