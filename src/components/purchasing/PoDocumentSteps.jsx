import { Link } from 'react-router-dom'
import { Check, PackageCheck } from 'lucide-react'

const THEME = {
  done: {
    label: 'เสร็จแล้ว',
    circle: 'border-emerald-600 bg-emerald-600 text-white',
    line: 'bg-emerald-600',
    title: 'text-slate-900 dark:text-white',
    status: 'text-emerald-700 dark:text-emerald-400',
  },
  active: {
    label: 'ทำขั้นนี้ต่อ',
    circle: 'border-amber-600 bg-white text-amber-700 dark:bg-slate-900 dark:text-amber-300',
    line: 'bg-slate-200 dark:bg-slate-700',
    title: 'text-slate-900 dark:text-white',
    status: 'text-amber-700 dark:text-amber-300',
  },
  pending: {
    label: 'ยังไม่ถึงขั้นนี้',
    circle: 'border-slate-300 bg-white text-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-400',
    line: 'bg-slate-200 dark:bg-slate-700',
    title: 'text-slate-600 dark:text-slate-300',
    status: 'text-slate-500 dark:text-slate-400',
  },
  off: {
    label: 'ไม่ต้องทำ',
    circle: 'border-dashed border-slate-400 bg-white text-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-400',
    line: 'bg-slate-200 dark:bg-slate-700',
    title: 'text-slate-500 dark:text-slate-400',
    status: 'text-slate-500 dark:text-slate-400',
  },
}

/**
 * ขั้นตอนของใบสั่งซื้อ 1 ใบ บนเส้นเดียว · steps และ summary มาจาก buildPoDocumentSteps
 * แต่ละขั้น: ชื่อขั้นคู่กับสถานะในบรรทัดเดียว แล้วตามด้วยแถว หัวข้อ / ค่า
 */
export default function PoDocumentSteps({ steps, summary, onReceive }) {
  return (
    <div className="space-y-4 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold text-slate-900 dark:text-white">{summary}</p>
        {onReceive && (
          <button
            type="button"
            onClick={onReceive}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 text-sm font-semibold text-white transition hover:bg-[var(--primary-hover)]"
          >
            <PackageCheck className="h-3.5 w-3.5" />
            <span>ตรวจรับของ</span>
          </button>
        )}
      </div>
      <ol aria-label="ขั้นตอนเอกสาร" className="grid grid-cols-1 gap-y-6 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((s, i) => {
          const theme = THEME[s.state]
          return (
            <li key={s.key} className="min-w-0">
              <div className="flex items-center">
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold ${theme.circle}`}>
                  {s.state === 'done' ? <Check className="h-4 w-4" /> : s.num}
                </span>
                {i < steps.length - 1 && <span aria-hidden="true" className={`mx-2 hidden h-0.5 flex-1 rounded-full sm:block ${theme.line}`} />}
              </div>
              <div className="mt-3 pr-8">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className={`text-sm font-bold ${theme.title}`}>{s.title}</span>
                  <span className={`text-xs font-semibold ${theme.status}`}>{s.badge || theme.label}</span>
                </div>
                {(s.docs.length > 0 || s.rows.length > 0) && (
                  <dl className="mt-2 space-y-1.5 border-t border-slate-200 pt-2 text-xs dark:border-slate-700">
                    {s.docs.length > 0 && (
                      <div className="flex items-baseline justify-between gap-4">
                        <dt className="shrink-0 text-slate-500 dark:text-slate-400">เลขที่</dt>
                        <dd className="flex flex-wrap justify-end gap-x-3 gap-y-1 font-mono font-bold">
                          {s.docs.map((d) => d.current
                            ? <span key={d.id} className="text-slate-900 dark:text-white">{d.no}</span>
                            : <Link key={d.id} to={d.to} className="text-sky-700 hover:underline dark:text-sky-400">{d.no}</Link>)}
                        </dd>
                      </div>
                    )}
                    {s.rows.map(([label, value]) => (
                      <div key={label} className="flex items-baseline justify-between gap-4">
                        <dt className="shrink-0 text-slate-500 dark:text-slate-400">{label}</dt>
                        <dd className="text-right font-medium text-slate-700 dark:text-slate-200">{value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
