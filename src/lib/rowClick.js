const INTERACTIVE = 'a, button, input, select, textarea, label, [role="menu"]'

/**
 * Props for a <tr> that opens its detail: <tr {...rowClick(() => setDetail(row))}>.
 * Links, buttons and inputs inside the row keep their own action, and so do menus drawn outside it (portals).
 * A falsy `open` returns no props, so a row with nothing to show is not presented as clickable.
 */
export function rowClick(open) {
  if (!open) return {}
  return {
    'data-row-click': '',
    tabIndex: 0,
    onClick: (e) => {
      if (!e.currentTarget.contains(e.target) || e.target.closest(INTERACTIVE)) return
      if (String(globalThis.getSelection?.() || '')) return // the user is selecting text to copy
      open()
    },
    onKeyDown: (e) => {
      if (e.key === 'Enter' && e.target === e.currentTarget) open()
    },
  }
}
