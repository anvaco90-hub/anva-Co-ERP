import StatusPillMenu from './StatusPillMenu'
import { optionLook } from '../../lib/optionLook'

/**
 * Dropdown for filters and sort: every choice has an icon, a colour and a divider.
 * options: [{ value, label }] · onChange gets the chosen value with its own type (number stays number).
 */
export default function FilterSelect({ value, onChange, options, sort = false, fallback, className = '', buttonClassName, id, ariaLabel }) {
  const list = options.map((o) => ({ ...optionLook(o.label, { sort, fallback }), ...o }))
  const current = list.find((o) => String(o.value) === String(value)) ?? list[0] ?? { ...optionLook(''), label: '' }
  return (
    <div className={className}>
      <StatusPillMenu
        field
        id={id}
        ariaLabel={ariaLabel}
        buttonClassName={buttonClassName}
        currentValue={value}
        currentMeta={current}
        options={list}
        onSelect={onChange}
      />
    </div>
  )
}
