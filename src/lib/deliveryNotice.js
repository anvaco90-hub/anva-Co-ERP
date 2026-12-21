// ใบแจ้งส่งมอบ: แยกของที่ส่งได้ทันที (รอบ 1) กับของค้างส่ง (รอบ 2) และข้อความแจ้งลูกค้า

export const qtyText = (v) => Number(v || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 })

/** One row per stocked line. stockRows comes from checkQuotationStock, in the same order as items. Service lines are left out. */
export function deliveryNoticeRows(items = [], stockRows = []) {
  return items
    .map((it, i) => ({ it, stock: stockRows[i] }))
    .filter(({ stock }) => stock && stock.status !== 'service')
    .map(({ it, stock }, i) => ({
      id: it.id || i,
      name: it.item_name,
      unit: it.unit || 'หน่วย',
      ordered: Number(it.quantity) || 0,
      delivered: Number(stock.alreadyIssued) || 0,
      // issueQty, not the ordered quantity: what was already issued must not be promised again
      ready: Number(stock.issueQty) || 0,
      short: Number(stock.shortfall) || 0,
    }))
}

/** ข้อความสำเร็จรูปสำหรับส่ง LINE / Email */
export function deliveryNoticeMessage({ customerName, quotationNo, rows }) {
  const ready = rows.filter((r) => r.ready > 0)
  const short = rows.filter((r) => r.short > 0)
  const list = (group, label, key) => group.map((r, i) => `  ${i + 1}. ${r.name}: ${label} ${qtyText(r[key])} ${r.unit}`)
  const lines = [
    `เรียน ลูกค้า ${customerName}`,
    `เรื่อง: แจ้งสถานะการส่งมอบสินค้าตามใบเสนอราคา ${quotationNo}`,
    '',
  ]
  if (!ready.length && !short.length) {
    lines.push('บริษัทฯ ได้ส่งมอบสินค้าครบทุกรายการแล้ว', '')
  } else {
    lines.push('บริษัทฯ ขอแจ้งการจัดส่งสินค้า ดังนี้', '')
    if (ready.length) lines.push('📦 รอบที่ 1: จัดส่งได้ทันที', ...list(ready, 'จำนวน', 'ready'), '')
    if (short.length) lines.push('⏳ รอบที่ 2: ค้างส่ง อยู่ระหว่างรอสินค้าเข้า', ...list(short, 'ค้างส่ง', 'short'), '')
    lines.push(`บริษัทฯ ขอยืนยันว่าท่านจะได้รับสินค้าครบถ้วนตามใบเสนอราคา${short.length ? ' โดยรายการค้างส่งจะจัดส่งทันทีที่สินค้าเข้า' : ''}`, '')
  }
  lines.push('ขอขอบพระคุณที่ไว้วางใจในบริการของเรา', 'ฝ่ายขายและบริการลูกค้า')
  return lines.join('\n')
}
