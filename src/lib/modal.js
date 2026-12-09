/** Esc closes only the top modal, and only when focus is not inside a field, so typing (or closing a dropdown) never discards a form. */
export function shouldCloseOnKey(e, isTop) {
  if (e.key !== 'Escape' || e.defaultPrevented || !isTop) return false
  return !e.target?.closest?.('input, textarea, select, [contenteditable="true"], [role="combobox"]')
}
