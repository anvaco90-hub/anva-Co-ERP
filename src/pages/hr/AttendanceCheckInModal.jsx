import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { uploadFile } from '../../lib/files'
import R2Image from '../../components/R2Image'
import { getTodayAttendanceStatus } from '../../lib/hrUtils'
import { MapPin, Camera, Clock, X, CheckCircle2, AlertCircle } from 'lucide-react'
import Modal from '../../components/common/Modal'
import SearchableSelect from '../../components/SearchableSelect'
import { localToday } from '../../lib/dates'
import Select from '../../components/common/Select'

const fmtTime = (iso) => {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

export default function AttendanceCheckInModal({
  employees = [],
  attendance = [],
  defaultEmpId = '',
  onClose,
  onSaved,
}) {
  const now = new Date()
  const isDefaultLate = now.getHours() > 9 || (now.getHours() === 9 && now.getMinutes() > 0)

  const [empId, setEmpId] = useState(defaultEmpId || employees[0]?.id || '')
  const [mode, setMode] = useState('check_in') // 'check_in' | 'check_out'
  const [gpsLocation, setGpsLocation] = useState('')
  const [locating, setLocating] = useState(false)
  const [photoUrl, setPhotoUrl] = useState('')
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const [status, setStatus] = useState(isDefaultLate ? 'late' : 'present')
  const [otHours, setOtHours] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const todayIso = localToday()
  const todayStatus = useMemo(
    () => getTodayAttendanceStatus(empId, attendance, todayIso),
    [empId, attendance, todayIso]
  )

  useEffect(() => {
    if (todayStatus.pendingCheckout) {
      setMode('check_out')
    } else if (!todayStatus.hasCheckedIn) {
      setMode('check_in')
    }
    setError('')
  }, [empId, todayStatus.pendingCheckout, todayStatus.hasCheckedIn])

  const captureGps = () => {
    if (!navigator.geolocation) {
      setError('เบราว์เซอร์ไม่รองรับ GPS')
      return
    }
    setLocating(true)
    setError('')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(6)
        const lng = pos.coords.longitude.toFixed(6)
        setGpsLocation(`${lat}, ${lng}`)
        setLocating(false)
      },
      (err) => {
        setError(`ไม่สามารถดึงพิกัด GPS ได้: ${err.message}`)
        setLocating(false)
      },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  const handlePhotoChange = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadingPhoto(true)
    setError('')
    try {
      const uploaded = await uploadFile(file, 'attendance-photos')
      const url = uploaded.r2Key
      if (url) setPhotoUrl(url)
    } catch (err) {
      setError(err.message)
    } finally {
      setUploadingPhoto(false)
      e.target.value = ''
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!empId) return setError('กรุณาเลือกพนักงาน')
    setSaving(true)
    setError('')
    try {
      const emp = employees.find((x) => x.id === empId)
      const nowIso = new Date().toISOString()

      // a failed lookup must stop here: read as "no row today" it inserts a second row (audit G9)
      if (mode === 'check_in') {
        const { data: dupRow, error: dupErr } = await supabase
          .from('attendance_records')
          .select('id, check_in_at')
          .eq('emp_id', empId)
          .eq('work_date', todayIso)
          .limit(1)
          .maybeSingle()
        if (dupErr) throw new Error(`ตรวจการลงเวลาของวันนี้ไม่สำเร็จ: ${dupErr.message}`)

        if (dupRow?.id) {
          setError('พนักงานรายนี้ลงเวลาเข้างานวันนี้แล้ว ไม่สามารถ Check-in ซ้ำได้ กรุณาใช้โหมด Check-out')
          setMode('check_out')
          setSaving(false)
          return
        }
      }

      if (mode === 'check_out') {
        const { data: existing, error: existingErr } = await supabase
          .from('attendance_records')
          .select('id')
          .eq('emp_id', empId)
          .eq('work_date', todayIso)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        if (existingErr) throw new Error(`ตรวจการลงเวลาของวันนี้ไม่สำเร็จ: ${existingErr.message}`)

        // a shift that ends after midnight belongs to the row it started on
        // shortcut: a shift longer than 16 hours is taken as a forgotten check-out; raise it if such shifts exist
        let openId = existing?.id
        if (!openId) {
          const { data: overnight, error: overnightErr } = await supabase
            .from('attendance_records')
            .select('id')
            .eq('emp_id', empId)
            .is('check_out_at', null)
            .gte('check_in_at', new Date(Date.now() - 16 * 3600 * 1000).toISOString())
            .order('check_in_at', { ascending: false })
            .limit(1)
            .maybeSingle()
          if (overnightErr) throw new Error(`ตรวจการลงเวลาของเมื่อคืนไม่สำเร็จ: ${overnightErr.message}`)
          openId = overnight?.id
        }

        if (openId) {
          const otVal = Number(otHours || 0)
          const upd = {
            check_out_at: nowIso,
            check_out_gps: gpsLocation || null,
            ot_hours: otVal,
            ot_status: otVal > 0 ? 'pending' : 'none',
          }
          const res = await supabase.from('attendance_records').update(upd).eq('id', openId)
          if (res.error) throw res.error
          onSaved?.()
          onClose?.()
          return
        }
      }

      const otVal = Number(otHours || 0)
      const baseRow = {
        emp_id: empId,
        emp_name: emp?.full_name || '',
        work_date: todayIso,
        gps_location: gpsLocation || 'ไม่ระบุพิกัด',
        ot_hours: otVal,
        status,
      }
      const extRow = {
        ...baseRow,
        check_in_at: mode === 'check_in' ? nowIso : null,
        check_out_at: mode === 'check_out' ? nowIso : null,
        photo_url: photoUrl || null,
        ot_status: otVal > 0 ? 'pending' : 'none',
      }

      const res = await supabase.from('attendance_records').insert(extRow)
      // 238: another device saved today's row after the check above
      if (res.error?.code === '23505') throw new Error('มีการลงเวลาของพนักงานรายนี้ในวันนี้แล้ว กรุณาปิดหน้าต่างแล้วเปิดใหม่')
      if (res.error) throw res.error
      onSaved?.()
      onClose?.()
    } catch (err) {
      setError(err?.message || 'บันทึกเวลาเข้างานไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal onClose={onClose} size="sm" className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Clock className="h-5 w-5 text-[#1E88E5]" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">ลงเวลาเข้า-ออกงาน (GPS &amp; Photo)</h3>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3 text-sm">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700 font-medium">
              {error}
            </div>
          )}

          {todayStatus.hasCheckedIn && (
            <div className={`rounded-xl border px-3 py-2 text-xs font-medium flex items-start gap-2 ${
              todayStatus.hasCheckedOut
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-sky-200 bg-sky-50 text-sky-800'
            }`}>
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                {todayStatus.hasCheckedOut ? (
                  <span>
                    วันนี้ลงเวลาเข้า–ออกงานครบแล้ว
                    {todayStatus.record?.check_in_at ? ` (เข้า ${fmtTime(todayStatus.record.check_in_at)}` : ''}
                    {todayStatus.record?.check_out_at ? ` · ออก ${fmtTime(todayStatus.record.check_out_at)})` : ''}
                  </span>
                ) : (
                  <span>
                    พนักงานรายนี้ Check-in วันนี้แล้ว
                    {todayStatus.record?.check_in_at ? ` (เวลา ${fmtTime(todayStatus.record.check_in_at)})` : ''}
                    {' '}— ระบบสลับเป็นโหมด Check-out ให้อัตโนมัติ
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode('check_in')}
              className={`rounded-xl border py-2 font-semibold cursor-pointer transition ${
                mode === 'check_in'
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-700 ring-2 ring-emerald-500/20'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              Check-in (เข้างาน)
            </button>
            <button
              type="button"
              onClick={() => setMode('check_out')}
              className={`rounded-xl border py-2 font-semibold cursor-pointer transition ${
                mode === 'check_out'
                  ? 'border-sky-600 bg-sky-50 text-sky-700 ring-2 ring-sky-500/20'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              Check-out (ออกงาน)
            </button>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">พนักงาน</label>
            <SearchableSelect
              value={empId}
              onChange={(v) => setEmpId(v)}
              placeholder="ค้นหารหัสหรือชื่อพนักงาน..."
              options={employees.map((e) => ({ value: e.id, badge: e.emp_code, label: e.full_name }))}
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">พิกัด GPS</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={gpsLocation}
                onChange={(e) => setGpsLocation(e.target.value)}
                placeholder="กดปุ่มเพื่อดึงพิกัด หรือระบุหน้างาน"
                className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono"
              />
              <button
                type="button"
                onClick={captureGps}
                disabled={locating}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-3 py-2 font-semibold text-white cursor-pointer shrink-0"
              >
                <MapPin className="h-3.5 w-3.5" />
                <span>{locating ? 'กำลังจับพิกัด...' : 'ดึงพิกัด GPS'}</span>
              </button>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">ถ่ายรูปยืนยันตัวตน</label>
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-3 py-2 font-semibold text-slate-700 cursor-pointer">
                <Camera className="h-4 w-4 text-[#1E88E5]" />
                <span>{uploadingPhoto ? 'กำลังอัปโหลด...' : 'ถ่ายรูป / แนบรูป'}</span>
                <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handlePhotoChange} />
              </label>
              {photoUrl && (
                <R2Image fileKey={photoUrl} alt="Check-in verification" className="h-12 w-12 rounded-lg object-cover border border-slate-200" />
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {mode === 'check_in' && (
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">สถานะเข้างาน</label>
                <Select
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                >
                  <option value="present">ตรงเวลา (Present)</option>
                  <option value="late">มาสาย (Late)</option>
                  <option value="absent">ขาดงาน (Absent)</option>
                </Select>
              </div>
            )}
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">ชั่วโมง OT (ถ้ามี)</label>
              <input
                type="number"
                step="0.5"
                min="0"
                value={otHours}
                onChange={(e) => setOtHours(e.target.value)}
                placeholder="0"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-right font-mono"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 font-semibold text-slate-600 cursor-pointer">
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving || (mode === 'check_in' && todayStatus.hasCheckedIn)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-4 py-2 font-semibold text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>{saving ? 'กำลังบันทึก...' : mode === 'check_out' ? 'บันทึกเวลาออกงาน' : 'บันทึกเวลาเข้างาน'}</span>
            </button>
          </div>
        </form>
    </Modal>
  )
}
