import { useState } from 'react'
import { rowClick } from '../../lib/rowClick'
import { KeyRound, Pencil, UserCheck, UserPlus, UserX, RefreshCw } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { callAdminUsers } from '../../lib/userAccounts'
import { ROLE_LABELS } from '../../lib/roles'
import { toast } from '../../lib/toast'
import { confirmDanger } from '../../lib/confirmDialog'
import Button from '../../components/common/Button'
import StatusBadge from '../../components/common/StatusBadge'
import { assignableRoles } from '../../../supabase/functions/admin-users/rules.js'
import { DataTable, th, td, rowCls, surface, fieldLabel, strong, muted, iconButton } from './hrTable'
import Select from '../../components/common/Select'

const TITLES = { create: 'เพิ่มบัญชีพนักงาน', edit: 'แก้ไขบัญชี', password: 'ตั้งรหัสผ่านชั่วคราวใหม่' }
const when = (value) => (value ? new Date(value).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : 'ยังไม่เคยเข้าระบบ')

export default function UserAccounts({ accounts, error, reload, callerId, callerRole }) {
  const [form, setForm] = useState(null) // { mode, id, email, full_name, role, oldRole, password }
  const [busy, setBusy] = useState(false)
  const roles = assignableRoles(callerRole)
  const own = form?.id === callerId

  const open = (mode, account = {}) =>
    setForm({ mode, id: account.id, email: account.email || '', full_name: account.full_name || '', role: mode === 'create' ? 'store' : account.role || '', oldRole: account.role || '', password: '' })
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))

  async function run(action, input, done) {
    setBusy(true)
    try {
      await callAdminUsers(supabase, action, input)
      toast(done, 'success')
      setForm(null) // also clears the typed password
      await reload()
    } catch (err) {
      toast(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  function submit(e) {
    e.preventDefault()
    const { mode, id, email, full_name, role, oldRole, password } = form
    if (mode === 'create') return run('create', { email, full_name, role, password }, `สร้างบัญชี ${email} แล้ว`)
    if (mode === 'password') return run('reset_password', { id, password }, `ตั้งรหัสผ่านใหม่ให้ ${email} แล้ว`)
    // send the role only when HR changed it, so a name edit never rewrites it
    return run('update', role === oldRole ? { id, full_name } : { id, full_name, role }, 'บันทึกบัญชีแล้ว')
  }

  async function toggleActive(account) {
    const active = !account.is_active
    if (!active && !(await confirmDanger(`ปิดใช้งานบัญชี ${account.email}? เจ้าของบัญชีจะใช้ระบบไม่ได้ทันที`))) return
    await run('update', { id: account.id, is_active: active }, active ? 'เปิดใช้งานบัญชีแล้ว' : 'ปิดใช้งานบัญชีแล้ว')
  }

  const actions = (a) => {
    if (a.role === 'admin' && callerRole !== 'admin') return <span className={muted}>เฉพาะผู้ดูแลระบบ</span>
    return (
      <span className="inline-flex gap-1.5">
        <button type="button" className={iconButton} onClick={() => open('edit', a)} aria-label={`แก้ไข ${a.email}`} title="แก้ไขชื่อและฝ่าย">
          <Pencil className="h-3.5 w-3.5" />
        </button>
        <button type="button" className={iconButton} onClick={() => open('password', a)} aria-label={`ตั้งรหัสใหม่ ${a.email}`} title="ตั้งรหัสผ่านใหม่">
          <KeyRound className="h-3.5 w-3.5" />
        </button>
        {a.id !== callerId && (
          <button type="button" className={iconButton} disabled={busy} onClick={() => toggleActive(a)}
            aria-label={`${a.is_active ? 'ปิดใช้งาน' : 'เปิดใช้งาน'} ${a.email}`} title={a.is_active ? 'ปิดใช้งาน' : 'เปิดใช้งาน'}>
            {a.is_active ? <UserX className="h-3.5 w-3.5 text-rose-600" /> : <UserCheck className="h-3.5 w-3.5 text-emerald-600" />}
          </button>
        )}
      </span>
    )
  }

  return (
    <div className="space-y-3">
      {error && <p role="alert" className="text-sm text-rose-600">โหลดบัญชีผู้ใช้ไม่สำเร็จ: {error}</p>}

      {form && (
        <form onSubmit={submit} className={`${surface} space-y-3 p-3`}>
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">{TITLES[form.mode]}</h2>
            {form.mode !== 'create' && <p className={`text-sm ${muted}`}>{form.email}</p>}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {form.mode === 'create' && (
              <label>
                <span className={fieldLabel}>อีเมล (ใช้เข้าระบบ) *</span>
                <input type="email" required autoComplete="off" value={form.email} onChange={set('email')} className="input" />
              </label>
            )}
            {form.mode !== 'password' && (
              <>
                <label>
                  <span className={fieldLabel}>ชื่อ-สกุล *</span>
                  <input type="text" required value={form.full_name} onChange={set('full_name')} className="input" />
                </label>
                <label>
                  <span className={fieldLabel}>ฝ่าย *</span>
                  <Select required={form.mode === 'create'} disabled={own && form.mode === 'edit'} value={form.role} onChange={set('role')} className="input">
                    {!roles.includes(form.role) && <option value={form.role}>{ROLE_LABELS[form.role] || form.role || '-'}</option>}
                    {roles.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                  </Select>
                </label>
              </>
            )}
            {form.mode !== 'edit' && (
              <label>
                <span className={fieldLabel}>รหัสผ่านชั่วคราว *</span>
                {/* visible on purpose: HR reads it out to the employee */}
                <input type="text" required minLength={8} placeholder="อย่างน้อย 8 ตัว" autoComplete="off" value={form.password} onChange={set('password')} className="input font-mono" />
              </label>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setForm(null)} disabled={busy}>ยกเลิก</Button>
            <Button type="submit" size="sm" loading={busy}>บันทึก</Button>
          </div>
        </form>
      )}

      <DataTable
        title="บัญชีผู้ใช้"
        action={
          <span className="inline-flex items-center gap-2">
            <button type="button" onClick={reload} className={iconButton} aria-label="โหลดข้อมูลใหม่" title="โหลดข้อมูลใหม่">
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <Button size="sm" icon={<UserPlus className="h-3.5 w-3.5" />} onClick={() => open('create')}>เพิ่มบัญชี</Button>
          </span>
        }
        head={[th('ชื่อ-สกุล'), th('อีเมล'), th('ฝ่าย'), th('เข้าระบบล่าสุด'), th('สถานะ', 'center'), th('จัดการ', 'right')]}
        rows={accounts}
        empty={error ? 'ยังแสดงรายการไม่ได้' : 'ยังไม่มีบัญชีผู้ใช้'}
        renderRow={(a) => (
          <tr key={a.id} className={rowCls} {...rowClick((a.role !== 'admin' || callerRole === 'admin') && (() => open('edit', a)))}>
            <td className={`${td()} ${strong}`}>{a.full_name || '-'}{a.id === callerId && <span className={`ml-1.5 font-normal ${muted}`}>(คุณ)</span>}</td>
            <td className={td()}>{a.email}</td>
            <td className={td()}>{ROLE_LABELS[a.role] || a.role || '-'}</td>
            <td className={`${td()} tabular-nums`}>{when(a.last_sign_in_at)}</td>
            <td className={td('center')}>
              <StatusBadge group={a.is_active ? 'success' : 'danger'} label={a.is_active ? 'ใช้งานอยู่' : 'ปิดใช้งาน'} />
            </td>
            <td className={`${td('right')} whitespace-nowrap`}>{actions(a)}</td>
          </tr>
        )}
      />
    </div>
  )
}
