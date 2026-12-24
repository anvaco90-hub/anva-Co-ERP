import { Children, Fragment } from 'react'

const textOf = (node) => Children.toArray(node).join('')

/** Flattens <option>/<optgroup> children into the list a custom menu can draw. */
export function readOptions(children, group = '') {
  return Children.toArray(children).flatMap((child) => {
    const { value, label, disabled, children: inner } = child.props ?? {}
    if (child.type === Fragment) return readOptions(inner, group)
    if (child.type === 'optgroup') return readOptions(inner, label)
    if (child.type !== 'option') return []
    const text = textOf(inner)
    return [{ value: String(value ?? text), label: text, disabled: Boolean(disabled), group }]
  })
}

const LAYOUT = /^!?((sm|md|lg|xl):)?!?(w-|min-w-|max-w-|flex-1|flex-none|shrink|grow|col-span|-?m[trblxy]?-)/

export function splitSelectClass(className = '') {
  const all = className.split(/\s+/).filter(Boolean)
  return {
    box: all.filter((c) => LAYOUT.test(c)).join(' '),
    field: [...all.filter((c) => !LAYOUT.test(c)), 'w-full'].join(' '),
  }
}
