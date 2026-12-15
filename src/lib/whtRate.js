export const WHT_MAX_RATE = 15
const ERR = `หัก ณ ที่จ่ายต้องอยู่ระหว่าง 0 ถึง ${WHT_MAX_RATE}%`

export function parseWhtRate(raw) {
  const s = raw == null ? '' : String(raw).trim()
  if (s === '') return { ok: true, rate: 0, error: null }
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return { ok: false, rate: 0, error: ERR }
  const n = Number(s)
  if (n > WHT_MAX_RATE) return { ok: false, rate: 0, error: ERR }
  return { ok: true, rate: n, error: null }
}

// saved number -> input string; 0 shows empty
export function whtRateToInput(v) {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? String(n) : ''
}
