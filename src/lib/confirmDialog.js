// Promise-based replacement for window.confirm (native dialogs block browser automation and ignore the app theme).
// Usage: `if (!(await confirmDialog('ลบรายการนี้?', { danger: true }))) return`. <ConfirmHost /> must be mounted once.
let listener = null

/** @returns {Promise<boolean>} true = confirmed. Resolves false when no host is mounted, so nothing destructive runs silently. */
export function confirmDialog(message, { title = 'ยืนยัน', confirmLabel = 'ยืนยัน', cancelLabel = 'ยกเลิก', danger = false, subject, alertOnly = false, details } = {}) {
  return new Promise((resolve) => {
    if (!listener) return resolve(false)
    listener({ message, title, confirmLabel, cancelLabel, danger, subject, alertOnly, details, resolve })
  })
}

/** Splits `message` around the `{subject}` token so the UI can highlight the subject. @returns {string[]} [before, subject, after], or [message] when there is no token or subject. */
export function splitSubject(message, subject) {
  if (!subject || typeof message !== 'string' || !message.includes('{subject}')) return [message]
  const i = message.indexOf('{subject}')
  return [message.slice(0, i), subject, message.slice(i + '{subject}'.length)]
}

/** Replacement for window.prompt. @returns {Promise<string|null>} entered text, or null when cancelled / no host mounted. */
export function promptDialog(message, { title = 'ระบุข้อมูล', confirmLabel = 'ยืนยัน', cancelLabel = 'ยกเลิก', danger = false, placeholder = '', subject } = {}) {
  return new Promise((resolve) => {
    if (!listener) return resolve(null)
    listener({ message, title, confirmLabel, cancelLabel, danger, subject, input: { placeholder }, resolve })
  })
}

let chainCount = 0
/** The "cancel together with its blockers" window; props as in CancelChainDialog. @returns {Promise<boolean>} true = cancelled. */
export function cancelChainDialog(chain) {
  return new Promise((resolve) => {
    if (!listener) return resolve(false)
    listener({ chain, key: ++chainCount, resolve })
  })
}

/** Destructive actions (delete, cancel, deactivate): red confirm button. */
export const confirmDanger = (message, opts = {}) => confirmDialog(message, { danger: true, ...opts })

export function subscribeConfirm(fn) {
  listener = fn
  return () => { if (listener === fn) listener = null }
}
