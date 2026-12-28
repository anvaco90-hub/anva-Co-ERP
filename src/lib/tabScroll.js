/** scrollLeft ใหม่ของแถบแท็บ: แท็บที่เห็นไม่ครบเลื่อนมากลางแถบ แท็บที่เห็นครบแล้วไม่ขยับ */
export function tabScrollLeft({ scrollLeft, viewWidth, contentWidth, tabLeft, tabWidth }) {
  if (tabLeft >= scrollLeft && tabLeft + tabWidth <= scrollLeft + viewWidth) return scrollLeft
  const centered = tabLeft - (viewWidth - tabWidth) / 2
  return Math.max(0, Math.min(centered, contentWidth - viewWidth))
}
