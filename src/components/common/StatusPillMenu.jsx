import { useState, useRef, useEffect, useLayoutEffect, Fragment } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Check } from 'lucide-react'
import { STATUS_TONES } from './StatusBadge'
import { toneFromClass } from '../../lib/statusTone'

// meta: { label, Icon, tone } สีมาจาก StatusBadge · หรือส่ง pill / iconColor เองถ้าหน้านั้นมีชุดสีเฉพาะ
const DOT_TEXT = { draft: 'text-slate-500', progress: 'text-sky-500', success: 'text-emerald-500', warning: 'text-amber-500', danger: 'text-rose-500' }
const iconCls = (meta) => meta.iconColor ?? DOT_TEXT[meta.tone] ?? ''

const Chip = ({ meta }) => (
  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${meta.chip ?? STATUS_TONES[meta.tone]?.badgeCls ?? 'bg-slate-100 dark:bg-slate-800'} ${meta.chip ? '' : iconCls(meta)}`}>
    <meta.Icon className="h-3.5 w-3.5" />
  </span>
)

export default function StatusPillMenu({
  currentMeta,
  options = [],
  currentValue,
  onSelect,
  extraActions = [],
  // field = เต็มความกว้างแบบช่องฟอร์ม เส้นคั่นทุกตัวเลือก ไอคอนในกรอบสี (opt.chip)
  field = false,
  hideIcon = false,
  id,
  ariaLabel,
  buttonClassName = 'erp-field',
  disabled,
}) {
  const [open, setOpen] = useState(false)
  const [coords, setCoords] = useState({ top: 0, left: 0, openUp: false })
  const btnRef = useRef(null)
  const menuRef = useRef(null)

  const updatePosition = () => {
    if (!btnRef.current) return
    const rect = btnRef.current.getBoundingClientRect()
    const estimatedHeight = Math.min(320, (options.length + extraActions.length) * 45) + 24
    const below = window.innerHeight - rect.bottom - 16
    const above = rect.top - 16
    const openUp = estimatedHeight > below && above > below
    setCoords({
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      left: Math.max(12, field ? rect.left : rect.left + rect.width / 2 - 104),
      minWidth: Math.max(208, field ? rect.width : 0),
      maxHeight: Math.min(320, openUp ? above : below),
      openUp,
    })
  }

  useEffect(() => {
    if (!open) return
    updatePosition()
    const close = () => setOpen(false)
    // capture + stop: Esc closes only this list, not the modal form around it
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      close()
      btnRef.current?.focus()
    }
    window.addEventListener('keydown', onKey, true)
    // scrolling the list itself must not close it
    const onScroll = (e) => !menuRef.current?.contains(e.target) && close()
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  // the menu is as wide as its longest label, so pull it back once that width is known
  useLayoutEffect(() => {
    const el = menuRef.current
    if (!open || !el) return
    // a vertical scrollbar takes its width out of the list, which would cut the labels
    if (el.scrollHeight > el.clientHeight) el.style.minWidth = `${el.offsetWidth + (el.offsetWidth - el.clientWidth)}px`
    el.style.left = `${Math.max(12, Math.min(coords.left, window.innerWidth - el.offsetWidth - 12))}px`
  }, [open, coords])

  const moveFocus = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    const items = [...menuRef.current.querySelectorAll('button:not(:disabled)')]
    items[(items.indexOf(document.activeElement) + step + items.length) % items.length]?.focus()
  }

  return (
    <div className={`relative text-left ${field ? 'block' : 'inline-block'}`}>
      <button
        ref={btnRef}
        type="button"
        id={id}
        disabled={disabled}
        aria-label={ariaLabel ? `${ariaLabel}: ${currentMeta.label}` : undefined}
        onClick={() => {
          if (!open) updatePosition()
          setOpen((v) => !v)
        }}
        className={field
          ? `${buttonClassName} flex items-center gap-2 text-left cursor-pointer disabled:cursor-not-allowed disabled:opacity-60`
          : 'inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800'}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {field
          ? !hideIcon && <Chip meta={currentMeta} />
          : <span className={`erp-dot ${STATUS_TONES[currentMeta.tone ?? toneFromClass(currentMeta.pill)]?.dotCls}`} />}
        <span className={field ? 'flex-1 truncate' : undefined}>{currentMeta.label}</span>
        <ChevronDown className={field ? 'h-4 w-4 shrink-0 opacity-70' : 'h-3 w-3 opacity-70'} />
      </button>

      {open &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[90]" onClick={() => setOpen(false)} />
            <div
              ref={menuRef}
              onKeyDown={moveFocus}
              style={{
                position: 'fixed',
                top: coords.top,
                left: coords.left,
                minWidth: coords.minWidth,
                maxWidth: window.innerWidth - 24,
                maxHeight: coords.maxHeight,
                transform: coords.openUp ? 'translateY(-100%)' : 'none',
              }}
              className={`z-[100] w-max overflow-y-auto divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white shadow-xl text-left dark:divide-slate-700 dark:border-slate-700 dark:bg-slate-900`}
            >
              {options.map((opt, i) => {
                const selected = String(opt.value) === String(currentValue)
                const heading = opt.group && opt.group !== options[i - 1]?.group
                return (
                  <Fragment key={opt.value}>
                  {heading && <div className="bg-slate-50 px-3.5 py-1.5 text-xs font-bold text-slate-500 dark:bg-slate-800 dark:text-slate-400">{opt.group}</div>}
                  <button
                    type="button"
                    autoFocus={field && selected}
                    disabled={opt.disabled}
                    onClick={() => {
                      setOpen(false)
                      btnRef.current?.focus()
                      if (!selected && onSelect) onSelect(opt.value)
                    }}
                    className={`w-full flex items-center justify-between gap-3 px-3.5 py-2 text-sm whitespace-nowrap transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 focus-visible:!-outline-offset-2 ${
                      selected ? 'bg-slate-50 dark:bg-slate-800 font-semibold' : 'hover:bg-slate-50 dark:hover:bg-slate-800 font-medium'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200">
                      {!hideIcon && <Chip meta={opt} />}
                      <span>{opt.label}</span>
                    </span>
                    {selected && <Check className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />}
                  </button>
                  </Fragment>
                )
              })}

              {extraActions.length > 0 && (
                <>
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
                        className="w-full flex items-center gap-2 px-3.5 py-2 text-sm text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800 font-medium whitespace-nowrap cursor-pointer"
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
