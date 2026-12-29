import { useState, useEffect } from 'react'
import { Lock, Unlock } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { fetchPeriodLocks, isDateLocked } from '../../lib/periodLock'
import { formatThaiDate } from '../../lib/accounting'
import { localToday } from '../../lib/dates'
import { useAuth } from '../../context/AuthContext'
import { can, requireWrite } from '../../lib/permissions'
import { promptDialog } from '../../lib/confirmDialog'
import { rpcErrorText } from '../../lib/rpcErrors'
import { toast } from '../../lib/toast'
import PageHeader from '../../components/common/PageHeader'
import Button from '../../components/common/Button'
import StatusBadge from '../../components/common/StatusBadge'
import YearEndCloseCard from '../../components/accounting/YearEndCloseCard'

const EMPTY_FORM = { start: '', end: '', reason: '' }
const formatAt = (at) => (at ? new Date(at).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : '-')
const rangeText = (l) => `${formatThaiDate(l.start_date)} - ${formatThaiDate(l.end_date)}`

// Enforcement is the journal_entries trigger of migration 165; this page only sets / clears / lists locks.
export default function PeriodLockPage() {
  const { profile } = useAuth()
  const canEdit = can(profile?.role, 'accounting')
  const [locks, setLocks] = useState([])
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState(null)

  const load = () => {
    setLoading(true)
    setError('')
    return fetchPeriodLocks()
      .then(setLocks)
      .catch((e) => setError(rpcErrorText(e)))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
    supabase.from('profiles').select('id, full_name').then(({ data }) => setUsers(data ?? []))
  }, [])

  const userName = (id) => users.find((u) => u.id === id)?.full_name || (id ? id.slice(0, 8) : 'ระบบ')
  const todayLocked = isDateLocked(localToday(), locks)

  const handleSet = async (e) => {
    e.preventDefault()
    if (!requireWrite(profile?.role, 'accounting')) return
    if (!form.start || !form.end) return toast('กรุณาระบุวันที่เริ่มต้นและวันที่สิ้นสุด', 'error')
    if (form.start > form.end) return toast('วันที่เริ่มต้นต้องไม่หลังวันที่สิ้นสุด', 'error')
    if (!form.reason.trim()) return toast('กรุณาระบุเหตุผลการล็อกงวด', 'error')
    setSaving(true)
    const { error: err } = await supabase.rpc('set_period_lock', { p_start: form.start, p_end: form.end, p_reason: form.reason.trim() })
    setSaving(false)
    if (err) return toast(`ล็อกงวดไม่สำเร็จ: ${rpcErrorText(err)}`, 'error')
    toast('ล็อกงวดบัญชีเรียบร้อยแล้ว', 'success')
    setForm(EMPTY_FORM)
    load()
  }

  const handleClear = async (lock) => {
    if (!requireWrite(profile?.role, 'accounting')) return
    const reason = await promptDialog(
      'ปลดล็อกงวด {subject}?\nหลังปลดล็อก จะบันทึก แก้ไข หรือกลับรายการสมุดรายวันที่ลงวันที่ในช่วงนี้ได้อีกครั้ง ประวัติการล็อกยังเก็บไว้',
      { title: 'ปลดล็อกงวดบัญชี', confirmLabel: 'ปลดล็อก', cancelLabel: 'ปิด', danger: true, placeholder: 'เหตุผลการปลดล็อก (บังคับ)', subject: rangeText(lock) }
    )
    if (!reason?.trim()) return
    setBusyId(lock.id)
    const { error: err } = await supabase.rpc('clear_period_lock', { p_id: lock.id, p_reason: reason.trim() })
    setBusyId(null)
    if (err) return toast(`ปลดล็อกไม่สำเร็จ: ${rpcErrorText(err)}`, 'error')
    toast('ปลดล็อกงวดบัญชีเรียบร้อยแล้ว', 'success')
    load()
  }

  return (
    <div className="space-y-3">
      <PageHeader icon={Lock} title="ล็อกงวด & ปิดบัญชี" subtitle="ห้ามบันทึก แก้ไข ลบ หรือกลับรายการสมุดรายวันที่ลงวันที่ในช่วงที่ล็อก (การยกเลิกเอกสารจะกลับรายการลงวันที่วันนี้)" />

      {todayLocked && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          วันนี้อยู่ในงวดที่ล็อก: การยกเลิกเอกสาร การจ่าย/รับเงิน และการเบิกสินค้าที่ลงบัญชีวันนี้จะทำไม่ได้จนกว่าจะปลดล็อก
        </p>
      )}

      {canEdit && (
        <form
          onSubmit={handleSet}
          className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900"
        >
          <label className="text-xs">
            <span className="erp-label">ตั้งแต่วันที่</span>
            <input type="date" required className="erp-field w-auto" value={form.start} onChange={(e) => setForm((f) => ({ ...f, start: e.target.value }))} />
          </label>
          <label className="text-xs">
            <span className="erp-label">ถึงวันที่</span>
            <input type="date" required className="erp-field w-auto" value={form.end} onChange={(e) => setForm((f) => ({ ...f, end: e.target.value }))} />
          </label>
          <label className="min-w-[16rem] flex-1 text-xs">
            <span className="erp-label">เหตุผล</span>
            <input className="erp-field" required placeholder="เช่น ปิดงบเดือนมีนาคม" value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} />
          </label>
          <Button type="submit" icon={<Lock className="h-4 w-4" />} loading={saving}>ล็อกงวด</Button>
        </form>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-400">
            <thead className="erp-thead">
              <tr>
                <th className="px-3 py-2 whitespace-nowrap">ช่วงวันที่</th>
                <th className="px-3 py-2 text-center whitespace-nowrap">สถานะ</th>
                <th className="px-3 py-2">เหตุผล</th>
                <th className="px-3 py-2 whitespace-nowrap">ล็อกโดย</th>
                <th className="px-3 py-2">ปลดล็อก</th>
                {canEdit && <th className="px-3 py-2"></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr><td colSpan="6" className="erp-empty">กำลังโหลด...</td></tr>
              ) : error ? (
                <tr><td colSpan="6" className="erp-empty text-rose-600">{error}</td></tr>
              ) : locks.length === 0 ? (
                <tr><td colSpan="6" className="erp-empty">ยังไม่มีงวดที่ล็อก</td></tr>
              ) : (
                locks.map((l) => (
                  <tr key={l.id}>
                    <td className="px-3 py-1.5 whitespace-nowrap font-medium text-slate-800 dark:text-slate-200">{rangeText(l)}</td>
                    <td className="px-3 py-1.5 text-center">
                      {l.cleared_at
                        ? <StatusBadge status="cancelled" label="ปลดล็อกแล้ว" />
                        : <StatusBadge status="warning" label="ล็อกอยู่" />}
                    </td>
                    <td className="px-3 py-1.5">{l.reason}</td>
                    <td className="px-3 py-1.5 whitespace-nowrap">
                      {userName(l.created_by)}
                      <div className="text-xs text-slate-400">{formatAt(l.created_at)}</div>
                    </td>
                    <td className="px-3 py-1.5">
                      {l.cleared_at ? (
                        <>
                          {userName(l.cleared_by)} <span className="text-xs text-slate-400">{formatAt(l.cleared_at)}</span>
                          <div className="text-xs">{l.clear_reason}</div>
                        </>
                      ) : '-'}
                    </td>
                    {canEdit && (
                      <td className="px-3 py-1.5 text-right tabular-nums">
                        {!l.cleared_at && (
                          <Button variant="secondary" size="sm" icon={<Unlock className="h-4 w-4" />} loading={busyId === l.id} onClick={() => handleClear(l)}>
                            ปลดล็อก
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* shows the yearly profit: same roles as the financial statements (241) */}
      {canEdit && <YearEndCloseCard canEdit={canEdit} />}
    </div>
  )
}
