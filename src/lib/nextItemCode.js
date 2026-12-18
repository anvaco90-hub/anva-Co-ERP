// Next item code = highest existing number for the prefix + 1 (a count would clash after a delete).
export function nextItemCode(prefix, existingCodes) {
  const rx = new RegExp(`^${prefix}[-_]?(\\d+)$`, 'i')
  let max = 0
  for (const c of existingCodes || []) {
    const m = String(c || '').match(rx)
    if (m) max = Math.max(max, parseInt(m[1], 10))
  }
  return `${prefix}-${String(max + 1).padStart(3, '0')}`
}
