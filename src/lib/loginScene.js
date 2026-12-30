/** Season of the login scene, by the Thai calendar. Fixed-date festivals win over the season they fall in. */
export function getLoginSeason(date) {
  const md = (date.getMonth() + 1) * 100 + date.getDate()
  if (md >= 1201 || md <= 105) return 'xmas'
  if (md >= 410 && md <= 416) return 'songkran'
  if (md >= 301 && md <= 531) return 'summer'
  if (md >= 601 && md <= 1031) return 'rainy'
  return 'cool'
}

export const getHour = (date) => date.getHours() + date.getMinutes() / 60

export function getDayPart(hour) {
  if (hour >= 5 && hour < 10) return 'morning'
  if (hour >= 10 && hour < 16) return 'day'
  if (hour >= 16 && hour < 19) return 'evening'
  return 'night'
}

/** How far the sun (05:00 to 19:00) or the moon (19:00 to 05:00) is along its arc, 0 to 1. */
export function getSkyProgress(hour) {
  return getDayPart(hour) === 'night' ? ((hour + 5) % 24) / 10 : (hour - 5) / 14
}

/**
 * Hour for a sun or moon dragged to `progress`. While it is held it stays on its own arc;
 * let go at the right end, the sun sets into the night and the moon into the morning.
 */
export function hourFromDrag(progress, night, released = false) {
  const p = Math.min(0.99, Math.max(0.01, progress))
  if (released && progress >= 0.96) return night ? 7 : 21
  return night ? (19 + p * 10) % 24 : 5 + p * 14
}

export const GREETING = {
  morning: 'สวัสดีตอนเช้า',
  day: 'สวัสดีตอนกลางวัน',
  evening: 'สวัสดีตอนเย็น',
  night: 'สวัสดีตอนค่ำ',
}

export const SEASON_NOTE = {
  xmas: 'สุขสันต์วันคริสต์มาสและสวัสดีปีใหม่',
  cool: 'อากาศเย็นแล้ว รักษาสุขภาพด้วย',
  summer: 'แดดแรง อย่าลืมดื่มน้ำบ่อยๆ',
  songkran: 'สุขสันต์วันสงกรานต์ เดินทางปลอดภัย',
  rainy: 'ฝนตกบ่อย ระวังพื้นไซต์งานลื่น',
}
