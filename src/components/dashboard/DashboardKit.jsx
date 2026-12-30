import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { baht } from '../../lib/projects'
import FilterSelect from '../common/FilterSelect'

// Dashboard palette: forest green for the main story, coral only for money that needs action.
export const TONE = {
  plain: 'text-slate-900 dark:text-slate-100',
  good: 'text-[#0B6B45] dark:text-[#7FD3AC]',
  alert: 'text-[#B93A12] dark:text-[#FF9B7D]',
}

// same card as PageHeader and the list pages
export const PANEL = 'rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900'

/** Headline figure: satang and unit stay small so the baht part reads first. */
export function Money({ value, size = 'text-3xl', tone = 'plain', className = '' }) {
  const [whole, satang] = baht(value).split('.')
  return (
    <span className={`font-bold leading-none tracking-tight tabular-nums ${size} ${TONE[tone] || ''} ${className}`}>
      {whole}
      <span className="text-[max(0.5em,0.8125rem)] font-medium tracking-normal opacity-70">.{satang} บาท</span>
    </span>
  )
}

/** Section title inside a PANEL: same icon, title and one-line subtitle as PageHeader. */
export function SectionHead({ icon: Icon, title, subtitle, actions = null }) {
  return (
    <div className="flex flex-col gap-2 border-b border-slate-200 pb-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--mod-soft)] text-[color:var(--mod)] ring-1 ring-inset ring-[color:var(--mod-line)]"><Icon className="h-5 w-5" /></span>
        <div className="min-w-0">
          <h2 className="text-base font-bold leading-tight text-slate-900 dark:text-slate-100">{title}</h2>
          {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 sm:shrink-0">{actions}</div>}
    </div>
  )
}

/** How many rows a dashboard list shows: '5' | '10' | '20' | 'all'. */
export function RowLimit({ value, onChange }) {
  return (
    <FilterSelect
      className="w-full sm:w-44"
      buttonClassName="erp-field !h-9 !py-1"
      ariaLabel="จำนวนรายการที่แสดง"
      value={value}
      onChange={onChange}
      options={[...['5', '10', '20'].map((n) => ({ value: n, label: `แสดง ${n} รายการ` })), { value: 'all', label: 'แสดงทั้งหมด' }]}
    />
  )
}

/** Card: title and note, headline figure, detail, then one link at the bottom. */
export function StatPanel({ icon: Icon, title, note, value, tone, size, to, href, linkLabel, children, className = '' }) {
  const linkCls = 'group mt-3 inline-flex items-center gap-1.5 self-start text-sm font-semibold text-[var(--primary-hover)] hover:underline'
  const linkBody = <>{linkLabel}<ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" /></>
  return (
    <section className={`${PANEL} erp-lift flex flex-col p-4 ${className}`}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
          <Icon className="h-5 w-5 shrink-0 text-[var(--primary)]" />{title}
        </h2>
        {note && <span className="shrink-0 text-sm text-[var(--text-muted)]">{note}</span>}
      </div>
      <div className="mt-3"><Money value={value} tone={tone} size={size} /></div>
      <div className="mt-4 flex-1">{children}</div>
      {to && <Link to={to} className={linkCls}>{linkBody}</Link>}
      {href && <a href={href} className={linkCls}>{linkBody}</a>}
    </section>
  )
}

/** One bar split by amount, with a legend row per part. parts: [{ label, value, color, text, tone }] */
export function SplitBar({ parts }) {
  const total = parts.reduce((s, p) => s + Math.max(p.value, 0), 0)
  return (
    <div>
      <div className="h-2.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
        <div className="erp-bar-grow flex h-full gap-0.5">
        {total > 0 && parts.map((p) => p.value > 0 && <div key={p.label} className={p.color} style={{ width: `${(p.value / total) * 100}%` }} />)}
        </div>
      </div>
      <dl className="mt-3 space-y-2 text-sm">
        {parts.map((p) => (
          <div key={p.label} className="flex items-center justify-between gap-3">
            <dt className="flex items-center gap-2 text-[var(--text-muted)]"><span className={`h-2.5 w-2.5 shrink-0 rounded-full ${p.color}`} />{p.label}</dt>
            <dd className={`font-semibold tabular-nums ${TONE[p.tone || 'plain']}`}>{p.text}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/** Titled card around a SplitBar, for breakdowns that have no single headline figure. */
export function SummaryPanel({ icon: Icon, title, footer, children }) {
  return (
    <section className={`${PANEL} flex flex-col p-4`}>
      <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100"><Icon className="h-5 w-5 shrink-0 text-[var(--primary)]" />{title}</h2>
      <div className="flex-1">{children}</div>
      {footer && <div className="mt-4 flex justify-between gap-3 border-t border-[var(--border)] pt-3 text-sm text-[var(--text-muted)]">{footer}</div>}
    </section>
  )
}
