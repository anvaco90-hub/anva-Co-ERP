// Due-date reminders for credit expenses, per payment channel (customer spec):
// cheque: 14 and 7 days before; transfer: 7 and 3 days; contractor: 3 days and on the day.
export const REMINDER_CHANNELS = {
  cheque: { label: 'จ่ายเช็ค', offsets: [14, 7] },
  transfer: { label: 'โอนเงิน', offsets: [7, 3] },
  contractor: { label: 'จ่ายผู้รับเหมา', offsets: [3, 0] },
}

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const DAY = 86400000
const daysBetween = (fromIso, toIso) => Math.round((Date.parse(toIso) - Date.parse(fromIso)) / DAY)

/** Channel of an expense: stored pay_reminder, else cheque when paid by cheque, else transfer. */
export function reminderChannel(expense) {
  if (REMINDER_CHANNELS[expense?.pay_reminder]) return expense.pay_reminder
  return expense?.payment_method === 'เช็ค' ? 'cheque' : 'transfer'
}

/**
 * The next unpaid installment. Payments fill installments in seq order.
 * No schedule: the whole remaining balance falls due on expense.due_date.
 * Returns null when nothing is left to pay or no due date is known.
 */
export function nextDueInstallment(expense, schedule = [], paidAmount = 0) {
  const paid = r2(paidAmount)
  const rows = [...schedule].sort((a, b) => Number(a.seq) - Number(b.seq))
  if (!rows.length) {
    const left = r2(Number(expense?.total_amount || 0) - paid)
    const due = String(expense?.due_date || '').slice(0, 10)
    return left > 0.005 && due ? { seq: null, dueDate: due, amount: left, count: 0 } : null
  }
  let cum = 0
  for (const r of rows) {
    const prev = cum
    cum = r2(cum + Number(r.amount || 0))
    if (cum - paid > 0.005) {
      return { seq: Number(r.seq), dueDate: String(r.due_date).slice(0, 10), amount: r2(cum - Math.max(prev, paid)), count: rows.length }
    }
  }
  return null
}

/**
 * Reminder for a due date today: null until the first offset is reached.
 * level: 'overdue' | 'today' | 'due_soon'; threshold = the offset window it falls in.
 */
export function reminderFor(dueIso, todayIso, channel = 'transfer') {
  if (!dueIso) return null
  const days = daysBetween(todayIso, dueIso)
  const offsets = (REMINDER_CHANNELS[channel] || REMINDER_CHANNELS.transfer).offsets
  if (days < 0) return { level: 'overdue', days, threshold: null }
  if (days === 0) return { level: 'today', days, threshold: 0 }
  const hit = [...offsets].sort((a, b) => a - b).find((o) => days <= o)
  return hit == null ? null : { level: 'due_soon', days, threshold: hit }
}

/** Schedule rows must be dated, positive, and not exceed the document total. */
export function validatePaymentSchedule(rows = [], total = 0) {
  const errors = []
  if (rows.some((r) => !r.due_date)) errors.push('ทุกงวดต้องมีวันกำหนดจ่าย')
  if (rows.some((r) => !(Number(r.amount) > 0))) errors.push('ยอดแต่ละงวดต้องมากกว่า 0')
  const sum = r2(rows.reduce((s, r) => s + Number(r.amount || 0), 0))
  if (rows.length && Math.abs(sum - r2(total)) > 0.005) errors.push(`ยอดรวมทุกงวด (${sum.toFixed(2)}) ต้องเท่ากับยอดเอกสาร (${r2(total).toFixed(2)})`)
  return { ok: errors.length === 0, errors }
}
