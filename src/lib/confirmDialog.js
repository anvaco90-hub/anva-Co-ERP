// Promise-based replacement for window.confirm (native dialogs block browser automation and ignore the app theme).
// Usage: `if (!(await confirmDialog('ลบรายการนี้?', { danger: true }))) return`. <ConfirmHost /> must be mounted once.
let listener = null

/** @returns {Promise<boolean>} true = confirmed. Resolves false when no host is mounted, so nothing destructive runs silently. */
export function confirmDialog(message, { title = 'ยืนยัน', confirmLabel = 'ยืนยัน', cancelLabel = 'ยกเลิก', danger = false } = {}) {
  return new Promise((resolve) => {
    if (!listener) return resolve(false)
    listener({ message, title, confirmLabel, cancelLabel, danger, resolve })
  })
}

/** Replacement for window.prompt. @returns {Promise<string|null>} entered text, or null when cancelled / no host mounted. */
export function promptDialog(message, { title = 'ระบุข้อมูล', confirmLabel = 'ยืนยัน', cancelLabel = 'ยกเลิก', danger = false, placeholder = '' } = {}) {
  return new Promise((resolve) => {
    if (!listener) return resolve(null)
    listener({ message, title, confirmLabel, cancelLabel, danger, input: { placeholder }, resolve })
  })
}

/** Destructive actions (delete, cancel, deactivate): red confirm button. */
export const confirmDanger = (message, opts = {}) => confirmDialog(message, { danger: true, ...opts })

export function subscribeConfirm(fn) {
  listener = fn
  return () => { if (listener === fn) listener = null }
}
