import { Fragment, useState, useEffect, useRef } from 'react'
import { MoreHorizontal } from 'lucide-react'

/**
 * Shared "..." Row Action Menu used across ERP tables.
 * Uses fixed positioning from the button rect so menus are never clipped by overflow-x-auto tables.
 * Action: { label, icon, onClick, hidden, danger, warning, divider (line above), iconClass }.
 */
export default function RowActionMenu({ actions = [], icon: TriggerIcon = MoreHorizontal, widthClass = 'w-48' }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ top: 0, right: 0 })
  const btnRef = useRef(null)
  const menuRef = useRef(null)

  const visibleActions = actions.filter((a) => a && !a.hidden)

  useEffect(() => {
    if (!open) return
    const onOutside = (e) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target) &&
        btnRef.current &&
        !btnRef.current.contains(e.target)
      ) {
        setOpen(false)
      }
    }
    const onScroll = () => setOpen(false)
    document.addEventListener('mousedown', onOutside)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', onOutside)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open])

  if (visibleActions.length === 0) return null

  const toggleMenu = (e) => {
    e.stopPropagation()
    if (!open && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect()
      const spaceBelow = window.innerHeight - rect.bottom
      const estHeight = visibleActions.length * 34 + 16
      const top = spaceBelow < estHeight ? Math.max(8, rect.top - estHeight - 4) : rect.bottom + 4
      setPos({ top, right: Math.max(8, window.innerWidth - rect.right) })
    }
    setOpen((v) => !v)
  }

  return (
    <div className="inline-block relative">
      <button
        ref={btnRef}
        type="button"
        onClick={toggleMenu}
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
        aria-label="จัดการรายการ"
        title="จัดการ"
      >
        <TriggerIcon className="h-4 w-4" />
      </button>

      {open && (
        <div
          ref={menuRef}
          style={{ position: 'fixed', top: `${pos.top}px`, right: `${pos.right}px` }}
          className={`z-50 ${widthClass} rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl py-1.5 text-left text-sm`}
          onClick={(e) => e.stopPropagation()}
        >
          {visibleActions.map((act, idx) => {
            const Icon = act.icon
            return (
              <Fragment key={`${act.label}-${idx}`}>
              {act.divider && idx > 0 && <div className="my-1 border-t border-slate-200 dark:border-slate-700" />}
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  act.onClick?.()
                }}
                className={`w-full px-3.5 py-2 flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer ${
                  act.danger
                    ? 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                    : act.warning
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-slate-700 dark:text-slate-200'
                }`}
              >
                {Icon && <Icon className={`h-3.5 w-3.5 shrink-0 ${act.iconClass || ''}`} />}
                <span>{act.label}</span>
              </button>
              </Fragment>
            )
          })}
        </div>
      )}
    </div>
  )
}
