import { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Check } from 'lucide-react'

export default function StatusPillMenu({
  currentMeta,
  options = [],
  currentValue,
  onSelect,
  extraActions = [],
}) {
  const [open, setOpen] = useState(false)
  const [coords, setCoords] = useState({ top: 0, left: 0, openUp: false })
  const btnRef = useRef(null)

  const updatePosition = () => {
    if (!btnRef.current) return
    const rect = btnRef.current.getBoundingClientRect()
    const estimatedHeight = (options.length + extraActions.length) * 36 + 24
    const openUp = rect.bottom + estimatedHeight > window.innerHeight - 16
    setCoords({
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      left: Math.min(window.innerWidth - 220, Math.max(12, rect.left + rect.width / 2 - 104)),
      openUp,
    })
  }

  useEffect(() => {
    if (!open) return
    updatePosition()
    const close = () => setOpen(false)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  const CurIcon = currentMeta.Icon

  return (
    <div className="relative inline-block text-left">
      <button
        ref={btnRef}
        type="button"
        onClick={() => {
          if (!open) updatePosition()
          setOpen((v) => !v)
        }}
        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold border transition cursor-pointer ${currentMeta.pill}`}
      >
        <CurIcon className={`h-3.5 w-3.5 shrink-0 ${currentMeta.iconColor}`} />
        <span>{currentMeta.label}</span>
        <ChevronDown className="h-3 w-3 opacity-70" />
      </button>

      {open &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[90]" onClick={() => setOpen(false)} />
            <div
              style={{
                position: 'fixed',
                top: coords.top,
                left: coords.left,
                transform: coords.openUp ? 'translateY(-100%)' : 'none',
              }}
              className="z-[100] min-w-[208px] w-max rounded-xl border border-slate-200 bg-white shadow-xl py-1.5 text-left"
            >
              {options.map((opt) => {
                const OptIcon = opt.Icon
                const selected = opt.value === currentValue
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setOpen(false)
                      if (!selected && onSelect) onSelect(opt.value)
                    }}
                    className={`w-full flex items-center justify-between gap-3 px-3.5 py-2 text-xs whitespace-nowrap transition cursor-pointer ${
                      selected ? 'bg-slate-50 font-semibold' : 'hover:bg-slate-50 font-medium'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 text-slate-700">
                      <OptIcon className={`h-3.5 w-3.5 shrink-0 ${opt.iconColor}`} />
                      <span>{opt.label}</span>
                    </span>
                    {selected && <Check className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />}
                  </button>
                )
              })}

              {extraActions.length > 0 && (
                <>
                  <div className="my-1 border-t border-slate-100" />
                  {extraActions.map((act) => {
                    const ActIcon = act.Icon
                    return (
                      <button
                        key={act.label}
                        type="button"
                        onClick={() => {
                          setOpen(false)
                          act.onClick()
                        }}
                        className="w-full flex items-center gap-2 px-3.5 py-2 text-xs text-slate-600 hover:bg-slate-50 font-medium whitespace-nowrap cursor-pointer"
                      >
                        {ActIcon && <ActIcon className="h-3.5 w-3.5 shrink-0 text-slate-500" />}
                        <span>{act.label}</span>
                      </button>
                    )
                  })}
                </>
              )}
            </div>
          </>,
          document.body
        )}
    </div>
  )
}
