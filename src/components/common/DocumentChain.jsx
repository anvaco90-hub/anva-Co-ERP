import { Link } from 'react-router-dom'
import { Check, ExternalLink, Workflow } from 'lucide-react'

const THEME = {
  done: {
    card: 'border-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/20 dark:border-emerald-800',
    circle: 'bg-emerald-600 text-white',
    badge: 'text-emerald-800 dark:text-emerald-300',
  },
  active: {
    card: 'border-amber-400 bg-amber-50/60 dark:bg-amber-950/30 dark:border-amber-700 ring-2 ring-amber-400/20',
    circle: 'bg-amber-500 text-slate-950 font-black',
    badge: 'text-amber-900 dark:text-amber-300',
  },
  pending: {
    card: 'border-slate-200 bg-slate-50/40 dark:bg-slate-800/40 dark:border-slate-800 opacity-80',
    circle: 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300',
    badge: 'text-slate-500 dark:text-slate-400',
  },
  off: {
    card: 'border-dashed border-slate-200 bg-slate-50/40 dark:bg-slate-800/30 dark:border-slate-700 opacity-60',
    circle: 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500',
    badge: 'text-slate-400 dark:text-slate-500',
  },
}

/**
 * ผังขั้นตอน 8 ขั้น ใช้ร่วมกันในหน้าใบเสนอราคา / PR / PO
 * steps มาจาก buildDocumentChain · actions คือปุ่มของหน้านั้น แยกตาม step.key
 */
export default function DocumentChain({ steps, statusText, actions = {}, linkSuffix = '', linkState }) {
  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300">
            <Workflow className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">ลำดับขั้นตอนการทำงาน</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              ใบเสนอราคา → ใบขอซื้อ → ใบสั่งซื้อ → รับของ → ส่งมอบ → บัญชี
            </p>
          </div>
        </div>
        {statusText && (
          <div className="text-xs font-mono font-bold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-3 py-1 rounded-full border border-slate-200 dark:border-slate-700">
            สถานะปัจจุบัน: <span className="text-sky-600 dark:text-sky-400 font-bold">{statusText}</span>
          </div>
        )}
      </div>

      <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {steps.map((s) => {
          const theme = THEME[s.state]
          return (
            <li key={s.key} className={`rounded-xl border p-3.5 flex flex-col justify-between ${theme.card}`}>
              <div>
                <div className="flex items-center justify-between gap-1">
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-bold text-xs shadow-xs ${theme.circle}`}>
                    {s.state === 'done' ? <Check className="h-3.5 w-3.5" /> : s.num}
                  </span>
                  <span className={`text-[10px] font-bold uppercase tracking-wider truncate ${theme.badge}`}>{s.badge}</span>
                </div>
                <div className="font-bold text-slate-900 dark:text-white mt-2 text-xs">
                  {s.num}. {s.title}
                </div>
                {s.detail && <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{s.detail}</div>}
                {s.docs.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {s.docs.map((d) => (
                      <Link
                        key={d.id}
                        to={`${d.to}${linkSuffix}`}
                        state={linkState}
                        aria-current={d.current ? 'page' : undefined}
                        className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-mono hover:underline ${
                          d.current
                            ? 'font-black bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                            : 'font-semibold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        <span>{d.no}</span>
                        {!d.current && <ExternalLink className="h-2.5 w-2.5" />}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
              {actions[s.key] && (
                <div className="mt-3 pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 text-[11px]">
                  {actions[s.key]}
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
