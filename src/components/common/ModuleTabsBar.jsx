import { Link, NavLink } from 'react-router-dom'

const ACCENT_ACTIVE = {
  sky: 'bg-[#1E88E5] text-white shadow-sm',
  emerald: 'bg-emerald-600 text-white shadow-sm',
  amber: 'bg-amber-500 text-slate-950 font-bold shadow-sm',
}

/**
 * ModuleTabsBar - แถบแท็บแบบ Segmented Grid สมมาตร แบ่งความกว้างเท่ากันทุกแท็บ ไม่มี Scrollbar
 * รองรับทั้งโหมด Router (to) และโหมด State (activeKey + onSelect)
 */
export default function ModuleTabsBar({
  items = [],
  activeKey,
  onSelect,
  accent = 'sky',
  sticky = true,
}) {
  const activeCls = ACCENT_ACTIVE[accent] || ACCENT_ACTIVE.sky
  const inactiveCls =
    'bg-transparent text-slate-600 dark:text-slate-300 hover:bg-white/90 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'

  const baseItemCls =
    'flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium transition cursor-pointer min-w-0 text-center'

  return (
    <div
      className={`${
        sticky ? 'sticky top-[58px] z-30 backdrop-blur-md ' : ''
      }rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-900/95 p-1.5 shadow-2xs`}
    >
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-flow-col lg:auto-cols-fr gap-1.5">
        {items.map((item) => {
          const Icon = item.icon
          const key = item.key || item.to || item.label
          const badge = item.badge

          const renderContent = (isAct) => (
            <>
              {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
              <span className="truncate">{item.label}</span>
              {badge !== undefined && badge > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums leading-none shrink-0 ${
                    item.badgeHighlight
                      ? 'bg-rose-500 text-white'
                      : isAct
                        ? 'bg-white/25 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {badge}
                </span>
              )}
            </>
          )

          if (onSelect) {
            const isAct = activeKey === key
            return (
              <button
                key={key}
                type="button"
                onClick={() => onSelect(key)}
                title={item.label}
                className={`${baseItemCls} ${isAct ? `${activeCls} font-semibold` : inactiveCls}`}
              >
                {renderContent(isAct)}
              </button>
            )
          }

          if (typeof item.isActive === 'boolean') {
            return (
              <Link
                key={key}
                to={item.to}
                title={item.label}
                className={`${baseItemCls} ${item.isActive ? `${activeCls} font-semibold` : inactiveCls}`}
              >
                {renderContent(item.isActive)}
              </Link>
            )
          }

          return (
            <NavLink
              key={key}
              to={item.to}
              end={Boolean(item.end)}
              title={item.label}
              className={({ isActive }) =>
                `${baseItemCls} ${isActive ? `${activeCls} font-semibold` : inactiveCls}`
              }
            >
              {({ isActive }) => renderContent(isActive)}
            </NavLink>
          )
        })}
      </div>
    </div>
  )
}
