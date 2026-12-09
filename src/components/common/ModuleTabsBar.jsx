import { Link, NavLink } from 'react-router-dom'
import NotificationCountBadge from './NotificationCountBadge'

const ACCENT_STYLES = {
  sky: {
    active: 'bg-sky-600 text-white border-sky-600 ring-2 ring-sky-600/20 shadow-sm',
    idle: 'bg-transparent text-slate-600 dark:text-slate-300 border-transparent hover:bg-white hover:text-slate-900 hover:border-slate-200 dark:hover:bg-slate-800 dark:hover:text-slate-100 dark:hover:border-slate-700',
    idleIcon: 'text-sky-600 dark:text-sky-400',
  },
  emerald: {
    active: 'bg-emerald-600 text-white border-emerald-700 ring-2 ring-emerald-500/20 shadow-sm',
    idle: 'bg-transparent text-slate-600 dark:text-slate-300 border-transparent hover:bg-white hover:text-slate-900 hover:border-slate-200 dark:hover:bg-slate-800 dark:hover:text-slate-100 dark:hover:border-slate-700',
    idleIcon: 'text-emerald-600',
  },
  amber: {
    active: 'bg-amber-500 text-slate-950 border-amber-600 ring-2 ring-amber-500/25 font-bold shadow-sm',
    idle: 'bg-transparent text-slate-600 dark:text-slate-300 border-transparent hover:bg-white hover:text-slate-900 hover:border-slate-200 dark:hover:bg-slate-800 dark:hover:text-slate-100 dark:hover:border-slate-700',
    idleIcon: 'text-amber-600',
  },
}

/**
 * ModuleTabsBar - แถบแท็บแบบ Segmented Grid สมมาตร แบ่งกรอบ สี และไอคอนชัดเจน
 * รองรับทั้งโหมด Router (to) และโหมด State (activeKey + onSelect)
 */
export default function ModuleTabsBar({
  items = [],
  activeKey,
  onSelect,
  accent = 'sky',
  sticky = true,
}) {
  const palette = ACCENT_STYLES[accent] || ACCENT_STYLES.sky

  const baseItemCls =
    'flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition cursor-pointer min-w-0 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-1'

  return (
    <div
      className={`${
        sticky ? 'sticky top-[54px] z-30 backdrop-blur-md ' : ''
      }rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900/95 p-1.5 shadow-2xs`}
    >
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-flow-col lg:auto-cols-fr gap-1.5">
        {items.map((item) => {
          const Icon = item.icon
          const key = item.key || item.to || item.label
          const badge = item.badge

          const renderContent = (isAct) => (
            <>
              {Icon && (
                <Icon
                  className={`h-3.5 w-3.5 shrink-0 ${
                    isAct ? '' : palette.idleIcon
                  }`}
                />
              )}
              <span className="truncate">{item.label}</span>
              {badge !== undefined && badge > 0 && (
                item.badgeHighlight ? (
                  <NotificationCountBadge count={badge} />
                ) : (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold font-mono tabular-nums leading-none shrink-0 border ${
                      isAct
                        ? 'bg-white/20 text-white border-white/30'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {badge}
                  </span>
                )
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
                aria-current={isAct ? 'page' : undefined}
                className={`${baseItemCls} ${isAct ? `${palette.active} font-semibold` : palette.idle}`}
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
                aria-current={item.isActive ? 'page' : undefined}
                className={`${baseItemCls} ${item.isActive ? `${palette.active} font-semibold` : palette.idle}`}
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
                `${baseItemCls} ${isActive ? `${palette.active} font-semibold` : palette.idle}`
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
