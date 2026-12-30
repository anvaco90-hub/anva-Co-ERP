/**
 * หัวหน้าเพจมาตรฐาน: ไอคอน + ชื่อหน้า (ภาษาไทยสั้น ๆ) + คำอธิบายหนึ่งบรรทัด + ปุ่มด้านขวา
 * icon: lucide component (e.g. BookOpen), not an element
 */
export default function PageHeader({ icon: Icon, title, subtitle, actions = null }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-sm sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
      <div className="flex min-w-0 items-center gap-3">
        {Icon && (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--mod-soft)] text-[color:var(--mod)] ring-1 ring-inset ring-[color:var(--mod-line)]">
            <Icon className="h-5 w-5" />
          </span>
        )}
        <div className="min-w-0">
          <h1 className="truncate text-lg font-bold leading-tight tracking-tight text-slate-900 dark:text-slate-100">{title}</h1>
          {subtitle && <p className="truncate text-xs text-slate-500 dark:text-slate-400" title={subtitle}>{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
