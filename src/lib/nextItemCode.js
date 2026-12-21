// Next item code = highest existing number for the prefix + 1 (a count would clash after a delete).
export function nextItemCode(prefix, existingCodes) {
  const esc = String(prefix).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const rx = new RegExp(`^${esc}[-_]?(\\d+)$`, 'i')
  let max = 0
  for (const c of existingCodes || []) {
    const m = String(c || '').match(rx)
    if (m) max = Math.max(max, parseInt(m[1], 10))
  }
  return `${prefix}-${String(max + 1).padStart(3, '0')}`
}
