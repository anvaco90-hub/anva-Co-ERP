export const STATUS_LABELS = {
  planning: 'วางแผน',
  in_progress: 'กำลังก่อสร้าง',
  on_hold: 'หยุดชั่วคราว',
  completed: 'เสร็จสิ้น',
  cancelled: 'ยกเลิก',
}

/** StatusBadge tone per status. Each one differs: the dot is the only color cue. */
export const STATUS_TONE = {
  planning: 'draft',
  in_progress: 'progress',
  on_hold: 'warning',
  completed: 'success',
  cancelled: 'danger',
}

/** Choices of the status control (ProjectStatusControl adds icons). */
export const STATUS_OPTIONS = Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label }))

export const BUDGET_CATEGORIES = [
  'หมวดค่าอุปกรณ์และวัสดุก่อสร้างหลัก',
  'หมวดค่าแรงงานและการติดตั้ง',
  'หมวดค่าเครื่องจักรและเช่าอุปกรณ์',
  'หมวดค่าผู้รับเหมาช่วงและบริการภายนอก',
  'หมวดค่าดำเนินการและโสหุ้ย',
  'งบสำรองฉุกเฉิน',
]

export const baht = (n) =>
  Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Returns the new updated_at. `.single()` makes a row-level-security refusal (0 rows) an error. */
export async function setProjectStatus(client, id, status) {
  if (!Object.hasOwn(STATUS_LABELS, status)) throw new Error('สถานะโครงการไม่ถูกต้อง')
  const { data, error } = await client
    .from('projects')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('updated_at')
    .single()
  if (error) throw error
  return data.updated_at
}

const projectColumns = (form) => ({
  project_code: form.project_code.trim(),
  project_name: form.project_name.trim(),
  client_name: form.client_name,
  site_address: form.site_address,
  budget_total: Number(form.budget_total) || 0,
  start_date: form.start_date || null,
  end_date: form.end_date || null,
  status: form.status,
})

/** Columns to save. With the loaded form: only what the user changed, so a status or contract set elsewhere meanwhile stays. */
export function projectPayload(form, loaded) {
  const now = projectColumns(form)
  if (!loaded) return now
  const before = projectColumns(loaded)
  return Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== before[k]))
}

/** จำนวนวันรวมวันแรกและวันสุดท้าย; null = วันที่ไม่ครบหรือสิ้นสุดก่อนเริ่ม */
export function calcDurationDays(startDate, endDate) {
  const days = Math.round((new Date(endDate || NaN) - new Date(startDate || NaN)) / 86400000)
  return days >= 0 ? days + 1 : null
}

/** รหัสถัดไปจากรหัสล่าสุด: บวกเลขท้าย คงจำนวนหลักเดิม และข้ามรหัสที่ใช้แล้ว; '' = เดาไม่ได้ */
export function nextProjectCode(codesNewestFirst = []) {
  const match = /^(.*?)(\d{1,15})$/.exec(codesNewestFirst.find((c) => /\d$/.test(c || '')) || '')
  if (!match) return ''
  const used = new Set(codesNewestFirst)
  let n = Number(match[2])
  let code
  do code = `${match[1]}${String(++n).padStart(match[2].length, '0')}`
  while (used.has(code))
  return code
}
