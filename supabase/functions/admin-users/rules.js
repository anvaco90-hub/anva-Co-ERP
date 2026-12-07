// Who may do what with employee accounts. No imports: Deno (the function) and node (the tests) both load it.
// Spec: docs/superpowers/specs/2026-12-07-employee-accounts-design.md
const ROLES = ['admin', 'management', 'accounting', 'purchasing', 'store']
const MIN_PASSWORD = 8

export function assignableRoles(callerRole) {
  if (callerRole === 'admin') return [...ROLES]
  if (callerRole === 'management') return ROLES.filter((r) => r !== 'admin')
  return []
}

export function profilePatch(input) {
  const patch = {}
  if (input.full_name !== undefined) patch.full_name = String(input.full_name).trim()
  if (input.role !== undefined) patch.role = input.role
  if (input.is_active !== undefined) patch.is_active = input.is_active
  return patch
}

const deny = (error) => ({ status: 403, error })
const bad = (error) => ({ status: 400, error })

const nameError = (name) => (typeof name === 'string' && name.trim() ? null : bad('กรุณาระบุชื่อ'))
const passwordError = (password) =>
  typeof password === 'string' && password.length >= MIN_PASSWORD
    ? null
    : bad(`รหัสผ่านต้องมีอย่างน้อย ${MIN_PASSWORD} ตัวอักษร`)
function roleError(role, callerRole) {
  if (!ROLES.includes(role)) return bad('กรุณาเลือกฝ่าย')
  return assignableRoles(callerRole).includes(role) ? null : deny('ไม่มีสิทธิ์กำหนดฝ่ายนี้')
}

/** null when allowed, otherwise { status, error }. `target` is { id, role } of an existing account. */
export function checkRequest({ callerId, callerRole, action, input = {}, target }) {
  if (!assignableRoles(callerRole).length) return deny('ไม่มีสิทธิ์จัดการบัญชีผู้ใช้')
  if (action === 'list') return null
  if (action === 'create') {
    if (typeof input.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
      return bad('อีเมลไม่ถูกต้อง')
    }
    return nameError(input.full_name) || roleError(input.role, callerRole) || passwordError(input.password)
  }
  if (action !== 'update' && action !== 'reset_password') return bad('ไม่รู้จักคำสั่งนี้')
  if (!target) return { status: 404, error: 'ไม่พบบัญชีผู้ใช้' }
  if (target.role === 'admin' && callerRole !== 'admin') return deny('เฉพาะผู้ดูแลระบบเท่านั้นที่แก้บัญชีผู้ดูแลระบบได้')
  if (action === 'reset_password') return passwordError(input.password)

  const patch = profilePatch(input)
  if (!Object.keys(patch).length) return bad('ไม่มีข้อมูลที่จะแก้ไข')
  if (target.id === callerId) {
    if (patch.is_active === false) return deny('ปิดใช้งานบัญชีของตัวเองไม่ได้')
    if (patch.role !== undefined && patch.role !== target.role) return deny('เปลี่ยนฝ่ายของตัวเองไม่ได้')
  }
  if (patch.is_active !== undefined && typeof patch.is_active !== 'boolean') return bad('สถานะบัญชีไม่ถูกต้อง')
  return (
    (patch.full_name !== undefined ? nameError(patch.full_name) : null) ||
    (patch.role !== undefined ? roleError(patch.role, callerRole) : null)
  )
}
