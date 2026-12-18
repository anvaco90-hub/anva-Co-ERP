import { Link } from 'react-router-dom'
import { Check, ExternalLink } from 'lucide-react'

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
export default function DocumentChain({ steps, statusText = '', actions = {}, linkSuffix = '', linkState }) {
  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 shadow-sm">
      {statusText && (
        <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">
          สถานะปัจจุบัน: <b className="text-sky-700 dark:text-sky-400">{statusText}</b>
        </p>
      )}
      <ol aria-label="ลำดับขั้นตอนการทำงาน" className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
        {steps.map((s) => {
          const theme = THEME[s.state]
          return (
            <li key={s.key} className={`min-w-0 rounded-lg border px-2 py-1.5 flex flex-col justify-between ${theme.card}`}>
              <div>
                <div className="flex items-center gap-1.5">
                  <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-bold text-xs ${theme.circle}`}>
                    {s.state === 'done' ? <Check className="h-3 w-3" /> : s.num}
                  </span>
                  <span className="truncate text-sm font-bold leading-tight text-slate-900 dark:text-white" title={s.title}>{s.title}</span>
                </div>
                <div className={`mt-0.5 truncate text-xs font-semibold ${theme.badge}`} title={s.badge}>{s.badge}</div>
                {s.detail && <div className="truncate text-xs text-slate-500 dark:text-slate-400" title={s.detail}>{s.detail}</div>}
                {s.docs.length > 0 && (
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {/* แสดงสูงสุด 2 ใบ ที่เหลือรวมเป็น +N (ชี้ดูเลขที่ได้) */}
                    {s.docs.slice(0, 2).map((d) => (
                      <Link
                        key={d.id}
                        to={`${d.to}${linkSuffix}`}
                        state={linkState}
                        aria-current={d.current ? 'page' : undefined}
                        className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-mono hover:underline ${
                          d.current
                            ? 'font-black bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                            : 'font-semibold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        <span>{d.no}</span>
                        {!d.current && <ExternalLink className="h-2.5 w-2.5" />}
                      </Link>
                    ))}
                    {s.docs.length > 2 && (
                      <span
                        className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                        title={s.docs.slice(2).map((d) => d.no).join(', ')}
                      >
                        +{s.docs.length - 2}
                      </span>
                    )}
                  </div>
                )}
              </div>
              {actions[s.key] && (
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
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
