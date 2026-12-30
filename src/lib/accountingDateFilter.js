import { localYmd } from './dates.js'

const THAI_MONTHS = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
]

export { THAI_MONTHS }

/**
 * สร้างค่าเริ่มต้นของตัวกรอง วัน / เดือน / ปี สำหรับโมดูลบัญชี
 */
export function createDefaultAccountingDateFilter(now = new Date()) {
  const year = now.getFullYear()
  const month = now.getMonth() + 1
  const pad = (n) => String(n).padStart(2, '0')
  const todayIso = `${year}-${pad(month)}-${pad(now.getDate())}`
  const monthStartIso = `${year}-${pad(month)}-01`

  return {
    mode: 'all', // 'all' | 'day' | 'month' | 'year' | 'range'
    date: todayIso,
    month,
    year,
    fromDate: monthStartIso,
    toDate: todayIso,
  }
}

/**
 * ช่วงลัด "N วันล่าสุด" นับถึงวันนี้: เป็นโหมด range ธรรมดา ส่วน preset ใช้แค่จำว่าเลือกปุ่มลัดไหน
 */
export function lastDaysFilter(days, now = new Date()) {
  const from = new Date(now)
  from.setDate(from.getDate() - days)
  return { mode: 'range', preset: `last${days}`, fromDate: localYmd(from), toDate: localYmd(now) }
}

/**
 * แปลงค่าวันที่ดิบ (YYYY-MM-DD หรือ ISO Timestamp) ให้เป็น YYYY-MM-DD
 */
export function normalizeDateYmd(rawDate) {
  if (!rawDate) return ''
  const str = String(rawDate).trim()
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/)
  if (match) return match[1]
  const parsed = new Date(str)
  if (Number.isNaN(parsed.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`
}

/**
 * ตรวจสอบว่าวันที่ของรายการตรงกับตัวกรอง วัน / เดือน / ปี หรือไม่
 */
export function matchesAccountingDateFilter(rawDate, filter) {
  if (!filter || filter.mode === 'all') return true

  const ymd = normalizeDateYmd(rawDate)
  if (!ymd) return false

  if (filter.mode === 'day') {
    return !filter.date || ymd === filter.date
  }

  const [yStr, mStr] = ymd.split('-')
  const y = Number(yStr)
  const m = Number(mStr)

  if (filter.mode === 'month') {
    return y === Number(filter.year) && m === Number(filter.month)
  }

  if (filter.mode === 'year') {
    return y === Number(filter.year)
  }

  if (filter.mode === 'range') {
    if (filter.fromDate && ymd < filter.fromDate) return false
    if (filter.toDate && ymd > filter.toDate) return false
    return true
  }

  return true
}

/**
 * แปลงตัวกรองเป็นช่วงวันที่ { from, to } (YYYY-MM-DD, null = ไม่จำกัด) สำหรับ query ที่กรองในฐานข้อมูล
 */
export function accountingFilterRange(filter) {
  const pad = (n) => String(n).padStart(2, '0')
  const { mode, date, month, year, fromDate, toDate } = filter || {}
  if (mode === 'day') return { from: date || null, to: date || null }
  if (mode === 'month') return { from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}` }
  if (mode === 'year') return { from: `${year}-01-01`, to: `${year}-12-31` }
  if (mode === 'range') return { from: fromDate || null, to: toDate || null }
  return { from: null, to: null }
}

/**
 * คืนรายการปี ค.ศ. สำหรับตัวเลือก (รวมปีหน้าและย้อนหลัง 5 ปี)
 */
export function getAvailableAccountingYears(baseYear = new Date().getFullYear()) {
  const years = []
  for (let y = baseYear + 1; y >= baseYear - 5; y -= 1) {
    years.push(y)
  }
  return years
}

/**
 * แสดงข้อความสรุปช่วงเวลาที่กำลังกรอง
 */
export function formatAccountingDateFilterLabel(filter) {
  if (!filter || filter.mode === 'all') return 'ข้อมูลทั้งหมด'

  if (filter.mode === 'day') {
    if (!filter.date) return 'ระบุวัน'
    const [y, m, d] = filter.date.split('-').map(Number)
    return `วันที่ ${d} ${THAI_MONTHS[(m || 1) - 1] || ''} ${y + 543}`
  }

  if (filter.mode === 'month') {
    const monthName = THAI_MONTHS[(Number(filter.month) || 1) - 1] || ''
    return `เดือน ${monthName} ${Number(filter.year) + 543}`
  }

  if (filter.mode === 'year') {
    return `ปี พ.ศ. ${Number(filter.year) + 543} (${filter.year})`
  }

  if (filter.mode === 'range') {
    const fmt = (iso) => {
      if (!iso) return '...'
      const [y, m, d] = iso.split('-').map(Number)
      return `${d}/${m}/${y + 543}`
    }
    return `ช่วง ${fmt(filter.fromDate)} – ${fmt(filter.toDate)}`
  }

  return 'ข้อมูลทั้งหมด'
}
