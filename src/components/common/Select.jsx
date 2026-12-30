import StatusPillMenu from './StatusPillMenu'
import { optionLook } from '../../lib/optionLook'
import { readOptions, splitSelectClass } from '../../lib/selectOptions'

/**
 * Drop-in for a native <select>: same value / onChange(e) / <option> children,
 * with an icon, a colour and a divider on every choice.
 */
export default function Select({ value, onChange, children, className = '', disabled, required, hideIcon, sort, id, title, 'aria-label': ariaLabel }) {
  const options = readOptions(children).map((o) => ({ ...optionLook(o.label, { sort }), ...o }))
  const current = options.find((o) => o.value === String(value ?? '')) ?? options[0] ?? { ...optionLook(''), value: '', label: '' }
  const { box, field } = splitSelectClass(className)
  return (
    // the menu is a portal, but React still bubbles its clicks to clickable rows around the field
    <div className={`relative ${box}`} title={title} onClick={(e) => e.stopPropagation()}>
      <StatusPillMenu
        field
        hideIcon={hideIcon}
        id={id}
        ariaLabel={ariaLabel}
        buttonClassName={field}
        disabled={disabled}
        currentValue={current.value}
        currentMeta={current}
        options={options}
        onSelect={(v) => onChange?.({ target: { value: v } })}
      />
      {/* keeps the browser's own "please fill in" check for required fields */}
      {required && (
        <input tabIndex={-1} aria-hidden="true" required value={value ?? ''} onChange={() => {}} className="pointer-events-none absolute bottom-0 left-4 h-px w-px opacity-0" />
      )}
    </div>
  )
}
