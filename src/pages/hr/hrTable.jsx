// Table and class names shared by the HR page tabs.
export const surface = 'rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
export const fieldLabel = 'mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300'
export const code = 'font-mono text-xs font-bold text-sky-800 dark:text-sky-400'
export const strong = 'font-semibold text-slate-900 dark:text-slate-100'
export const muted = 'text-slate-500 dark:text-slate-400'
export const iconButton = 'rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer'

export const th = (label, align = 'left') => ({ label, align })
export const td = (align = 'left') =>
  `px-3.5 py-3 align-middle ${align === 'right' ? 'text-right tabular-nums' : align === 'center' ? 'text-center' : ''}`
const ALIGN = { left: 'text-left', center: 'text-center', right: 'text-right' }

export function DataTable({ title, action, head, rows, empty, renderRow, footer }) {
  return (
    <section className={`${surface} overflow-hidden`}>
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 py-3">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">{title}</h2>
        {action}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full table-auto text-xs text-slate-600 dark:text-slate-300">
          <thead className="border-b-2 border-slate-300 dark:border-slate-700 bg-slate-100/90 dark:bg-slate-800/90 text-[11px] font-bold text-slate-700 dark:text-slate-200">
            <tr>
              {head.map((h, i) => (
                <th key={i} scope="col" className={`whitespace-nowrap px-3.5 py-3 ${ALIGN[h.align]}`}>{h.label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={head.length} className={`px-4 py-10 text-center ${muted}`}>{empty}</td>
              </tr>
            ) : (
              rows.map(renderRow)
            )}
          </tbody>
          {footer}
        </table>
      </div>
    </section>
  )
}

export const rowCls = 'hover:bg-emerald-50/70 dark:hover:bg-slate-800/90 transition-colors'
