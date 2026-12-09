// Non-blocking replacement for window.alert (native alerts freeze browser automation and ignore the app theme).
// Usage: `toast('ลบเรียบร้อยแล้ว')` or `toast(err.message, 'error')`. <ToastHost /> must be mounted once.
// Without an explicit type the message is classified by its text, so ported alert(...) calls keep working unchanged.
let listener = null
let nextId = 1

const FAIL = /ไม่สำเร็จ|ไม่สามารถ|ไม่พบ|ไม่ได้|ไม่มี|ไม่ถูกต้อง|กรุณา|แต่บันทึก|ผิดพลาด|ล้มเหลว|error/i
const OK = /เรียบร้อย|^สำเร็จ|สำเร็จ:|แล้ว$/

export function classifyToast(message) {
  const text = String(message ?? '')
  if (FAIL.test(text)) return 'error'
  if (OK.test(text)) return 'success'
  return 'info'
}

/** Shows a toast. No host mounted: logs to the console instead of dropping the message silently. */
export function toast(message, type) {
  const text = String(message ?? '')
  if (!text) return
  const t = type || classifyToast(text)
  if (!listener) { console.warn('[toast]', t, text); return }
  listener({ id: nextId++, text, type: t })
}

export function subscribeToast(fn) {
  listener = fn
  return () => { if (listener === fn) listener = null }
}
