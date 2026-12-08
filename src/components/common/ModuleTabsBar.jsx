import { Link, NavLink } from 'react-router-dom'
import NotificationCountBadge from './NotificationCountBadge'

const ACCENT_STYLES = {
  sky: {
    active: 'bg-[#1E88E5] text-white border-[#1E88E5] ring-2 ring-[#1E88E5]/20 shadow-sm',
    idle: 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#1E88E5]/60 hover:bg-sky-50/50 dark:hover:bg-slate-800 shadow-2xs',
    idleIcon: 'text-[#1E88E5]',
  },
  emerald: {
    active: 'bg-emerald-600 text-white border-emerald-700 ring-2 ring-emerald-500/20 shadow-sm',
    idle: 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-emerald-400 hover:bg-emerald-50/40 dark:hover:bg-slate-800 shadow-2xs',
    idleIcon: 'text-emerald-600',
  },
  amber: {
    active: 'bg-amber-500 text-slate-950 border-amber-600 ring-2 ring-amber-500/25 font-bold shadow-sm',
    idle: 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-amber-400 hover:bg-amber-50/40 dark:hover:bg-slate-800 shadow-2xs',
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
    'flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition cursor-pointer min-w-0 text-center'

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
