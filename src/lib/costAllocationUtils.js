const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const round4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000

export function generateAllocDocNo(dateStr = new Date().toISOString().slice(0, 10)) {
  const ym = String(dateStr || '').replace(/-/g, '').slice(0, 6) || new Date().toISOString().slice(0, 7).replace('-', '')
  const rand = Math.floor(1000 + Math.random() * 9000)
  return `ALC${ym}${rand}`
}

/**
 * Split totalAmount equally across lines, assigning any 1-satang rounding remainder to the last line.
 */
export function computeEqualSplit(totalAmount, lines = []) {
  const total = round2(Math.max(0, Number(totalAmount) || 0))
  const n = lines.length
  if (n === 0) return []

  const baseAmt = Math.floor((total * 100) / n) / 100
  const basePct = round4(100 / n)
  let runningAmt = 0
  let runningPct = 0

  return lines.map((line, idx) => {
    const isLast = idx === n - 1
    const amt = isLast ? round2(total - runningAmt) : baseAmt
    const pct = isLast ? round4(100 - runningPct) : basePct
    runningAmt = round2(runningAmt + amt)
    runningPct = round4(runningPct + pct)
    return {
      ...line,
      share_percent: pct,
      allocated_amount: amt,
    }
  })
}

/**
 * Compute allocated_amount from share_percent for each line.
 */
export function computePercentSplit(totalAmount, lines = []) {
  const total = round2(Math.max(0, Number(totalAmount) || 0))
  if (lines.length === 0) return []

  const pctSum = round4(lines.reduce((s, l) => s + Math.max(0, Number(l?.share_percent) || 0), 0))
  let runningAmt = 0

  return lines.map((line, idx) => {
    const pct = Math.max(0, Number(line?.share_percent) || 0)
    const isLastAndExact100 = idx === lines.length - 1 && Math.abs(pctSum - 100) < 0.01
    const amt = isLastAndExact100
      ? round2(Math.max(0, total - runningAmt))
      : round2((total * pct) / 100)
    runningAmt = round2(runningAmt + amt)
    return {
      ...line,
      share_percent: pct,
      allocated_amount: amt,
    }
  })
}

/**
 * Compute share_percent from explicit allocated_amount on each line.
 */
export function computeAmountSplit(totalAmount, lines = []) {
  const total = round2(Math.max(0, Number(totalAmount) || 0))
  return lines.map((line) => {
    const amt = round2(Math.max(0, Number(line?.allocated_amount) || 0))
    const pct = total > 0 ? round4((amt / total) * 100) : 0
    return {
      ...line,
      share_percent: pct,
      allocated_amount: amt,
    }
  })
}

export function validateCostAllocation({ title, totalAmount, lines = [] }) {
  if (!String(title || '').trim()) {
    return 'กรุณาระบุชื่อรายการต้นทุนร่วม'
  }
  const total = round2(Number(totalAmount) || 0)
  if (total <= 0) {
    return 'กรุณาระบุยอดต้นทุนรวมที่ต้องการแบ่งมากกว่า 0'
  }
  const validLines = lines.filter((l) => l?.project_id)
  if (validLines.length < 2) {
    return 'กรุณาเลือกโครงการปลายทางอย่างน้อย 2 โครงการเพื่อเฉลี่ยต้นทุน'
  }
  const uniqueProjects = new Set(validLines.map((l) => l.project_id))
  if (uniqueProjects.size !== validLines.length) {
    return 'มีโครงการซ้ำกันในรายการแบ่งต้นทุน กรุณาเลือกโครงการไม่ซ้ำกัน'
  }
  const sumAllocated = round2(validLines.reduce((s, l) => s + (Number(l.allocated_amount) || 0), 0))
  if (Math.abs(sumAllocated - total) > 0.01) {
    return `ยอดรวมที่แบ่ง (${sumAllocated.toFixed(2)}) ต้องเท่ากับยอดต้นทุนรวม (${total.toFixed(2)})`
  }
  return ''
}
