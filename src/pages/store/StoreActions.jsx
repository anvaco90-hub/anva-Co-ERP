import { Link, useOutletContext } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'

// --mod ของการ์ด = สีของงานนั้น (ไอคอน ลิงก์ และขอบตอนชี้ใช้สีเดียวกัน)
const CARDS = {
  '/store/issue/new': {
    detail: 'นำวัสดุไปใช้กับโครงการหรือส่งลูกค้า',
    color: '[--mod:#b45309] dark:[--mod:#fcd34d]',
    tint: 'bg-amber-50 dark:bg-amber-900/30',
  },
  '/store/adjust': {
    detail: 'คืนของที่เบิกไปแล้วเหลือ หรือตัดของเสียออก',
    color: '[--mod:#047857] dark:[--mod:#6ee7b7]',
    tint: 'bg-emerald-50 dark:bg-emerald-900/30',
  },
  '/store/loans': {
    detail: 'ยืมแล้วต้องคืน: บันทึกยืม บันทึกคืน ดูของค้าง',
    color: '[--mod:#0369a1] dark:[--mod:#7dd3fc]',
    tint: 'bg-sky-50 dark:bg-sky-900/30',
  },
}

/** หน้าเลือกงาน: กดเลือกการ์ดก่อนแล้วจึงเข้าไปทำรายการ (การ์ดตามสิทธิ์ส่งมาจาก StoreLayout) */
export default function StoreActions() {
  const actions = useOutletContext()
  return (
    // ความสูงขั้นต่ำ = จอหักแถบด้านบนกับขอบล่าง การ์ดจึงอยู่กลางจอทั้งสองแนว
    <div className="flex min-h-[calc(100dvh-17rem)] items-center sm:min-h-[calc(100dvh-12.5rem)]">
      <div className="mx-auto flex w-full max-w-md flex-col gap-3 sm:max-w-none sm:flex-row sm:justify-center sm:gap-5">
        {actions.map(({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className={`group erp-lift flex overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--mod)] sm:max-w-72 sm:flex-1 sm:flex-col sm:text-center dark:border-slate-800 dark:bg-slate-900 ${CARDS[to].color}`}
          >
            <span aria-hidden="true" className={`flex w-24 shrink-0 items-center justify-center text-[color:var(--mod)] sm:h-36 sm:w-full ${CARDS[to].tint}`}>
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white shadow-sm sm:h-20 sm:w-20 dark:bg-slate-900">
                <Icon className="h-7 w-7 sm:h-10 sm:w-10" />
              </span>
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1 p-4 sm:items-center sm:p-5">
              <span className="text-lg font-bold">{label}</span>
              <span className="text-sm text-slate-500 dark:text-slate-400">{CARDS[to].detail}</span>
              <span aria-hidden="true" className="mt-auto flex items-center gap-1.5 pt-2 text-sm font-semibold text-[color:var(--mod)] sm:pt-3">
                เริ่มทำรายการ <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1 motion-reduce:transform-none" />
              </span>
            </span>
          </Link>
        ))}
      </div>
    </div>
  )
}
