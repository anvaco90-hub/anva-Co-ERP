import { Link, NavLink } from 'react-router-dom'
import NotificationCountBadge from './NotificationCountBadge'

// สีประจำโมดูล ใช้เฉพาะแท็บที่เลือก (เส้นใต้ + ตัวอักษร + ไอคอน + ตัวนับ) ตาม Design System
const ACCENT_STYLES = {
  sky: {
    active: 'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:ring-sky-800',
    bar: 'bg-sky-600 dark:bg-sky-400',
    icon: 'text-sky-600 dark:text-sky-400',
    count: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
  },
  emerald: {
    active: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-800',
    bar: 'bg-emerald-600 dark:bg-emerald-400',
    icon: 'text-emerald-600 dark:text-emerald-400',
    count: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  },
  amber: {
    active: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-800',
    bar: 'bg-amber-500 dark:bg-amber-400',
    icon: 'text-amber-600 dark:text-amber-400',
    count: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  },
}

const IDLE =
  'ring-transparent text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-100'

/**
 * ModuleTabsBar - แถบแท็บแบบเส้นใต้ (Underline Tabs) พื้นทึบ ติดใต้แถบนำทางเมื่อเลื่อน
 * attached: วางเป็นลูกตัวแรกของหน้า (ต่อจากแถบนำทาง) จะขยายเต็มความกว้างและต่อเป็นชิ้นเดียวกับ header
 * รองรับทั้งโหมด Router (to) และโหมด State (activeKey + onSelect)
 */
export default function ModuleTabsBar({
  items = [],
  activeKey,
  onSelect,
  accent = 'sky',
  sticky = true,
  attached = false,
}) {
  const palette = ACCENT_STYLES[accent] || ACCENT_STYLES.sky

  const itemCls = (isAct) =>
    `group relative my-1.5 flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 text-[13px] ring-1 ring-inset transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
      isAct ? `${palette.active} font-semibold` : `${IDLE} font-medium`
    }`

  // เส้นใต้สีโมดูล: ขยายจากกลางเมื่อแท็บถูกเลือก / ยืดครึ่งเดียวสีเทาเมื่อชี้ (แถบแท็บไม่ remount จึงเห็นเส้นย้ายแท็บ)
  const bar = (isAct) => (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-x-2 -bottom-1.5 h-0.5 origin-center rounded-full transition-transform duration-300 ease-out motion-reduce:transition-none ${
        isAct ? `scale-x-100 ${palette.bar}` : 'scale-x-0 bg-slate-300 group-hover:scale-x-50 dark:bg-slate-600'
      }`}
    />
  )

  // -mt-4 หักล้าง space-y-4 ของ main เพื่อให้ติดกับแถบนำทางพอดี; -mx/px ให้พื้นทึบเต็มขอบ main
  const frame = attached
    ? '-mx-4 md:-mx-6 lg:-mx-8 -mt-4 px-4 md:px-6 lg:px-8 border-b'
    : 'rounded-xl border px-2'

  return (
    <div
      style={sticky ? { top: 'var(--erp-nav-h, 0px)' } : undefined}
      className={`${sticky ? 'sticky z-30 ' : ''}${frame} border-slate-200 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.05)] dark:border-slate-800 dark:bg-slate-900`}
    >
      <nav aria-label="เมนูย่อยของโมดูล" className="flex gap-1 overflow-x-auto [scrollbar-width:none]">
        {items.map((item) => {
          const Icon = item.icon
          const key = item.key || item.to || item.label
          const badge = item.badge

          const renderContent = (isAct) => (
            <>
              {Icon && <Icon aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform duration-200 group-hover:-translate-y-0.5 motion-reduce:transform-none ${isAct ? palette.icon : 'text-slate-400 dark:text-slate-500'}`} />}
              <span>{item.label}</span>
              {badge !== undefined && badge > 0 && (
                item.badgeHighlight ? (
                  <NotificationCountBadge count={badge} />
                ) : (
                  <span
                    className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-md border text-[10px] font-semibold tabular-nums leading-none ${
                      isAct ? palette.count : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {badge}
                  </span>
                )
              )}
              {bar(isAct)}
            </>
          )

          if (onSelect) {
            const isAct = activeKey === key
            return (
              <button
                key={key}
                type="button"
                onClick={() => onSelect(key)}
                aria-current={isAct ? 'page' : undefined}
                className={itemCls(isAct)}
              >
                {renderContent(isAct)}
              </button>
            )
          }

          if (typeof item.isActive === 'boolean') {
            return (
              <Link key={key} to={item.to} aria-current={item.isActive ? 'page' : undefined} className={itemCls(item.isActive)}>
                {renderContent(item.isActive)}
              </Link>
            )
          }

          return (
            <NavLink key={key} to={item.to} end={Boolean(item.end)} className={({ isActive }) => itemCls(isActive)}>
              {({ isActive }) => renderContent(isActive)}
            </NavLink>
          )
        })}
      </nav>
    </div>
  )
}
