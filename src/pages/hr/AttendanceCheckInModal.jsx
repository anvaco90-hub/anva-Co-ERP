import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { uploadFile } from '../../lib/files'
import { getTodayAttendanceStatus } from '../../lib/hrUtils'
import { MapPin, Camera, Clock, X, CheckCircle2, AlertCircle } from 'lucide-react'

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

  const todayIso = new Date().toISOString().slice(0, 10)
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
      const url = typeof uploaded === 'string' ? uploaded : uploaded?.url || uploaded?.publicUrl
      if (url) setPhotoUrl(url)
    } catch {
      const reader = new FileReader()
      reader.onload = () => setPhotoUrl(String(reader.result || ''))
      reader.readAsDataURL(file)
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

      if (mode === 'check_in') {
        const { data: dupRow } = await supabase
          .from('attendance_records')
          .select('id, check_in_at')
          .eq('emp_id', empId)
          .eq('work_date', todayIso)
          .limit(1)
          .maybeSingle()

        if (dupRow?.id) {
          setError('พนักงานรายนี้ลงเวลาเข้างานวันนี้แล้ว ไม่สามารถ Check-in ซ้ำได้ กรุณาใช้โหมด Check-out')
          setMode('check_out')
          setSaving(false)
          return
        }
      }

      if (mode === 'check_out') {
        const { data: existing } = await supabase
          .from('attendance_records')
          .select('id')
          .eq('emp_id', empId)
          .eq('work_date', todayIso)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()

        if (existing?.id) {
          const otVal = Number(otHours || 0)
          const upd = {
            check_out_at: nowIso,
            check_out_gps: gpsLocation || null,
            ot_hours: otVal,
            ot_status: otVal > 0 ? 'pending' : 'none',
          }
          let res = await supabase.from('attendance_records').update(upd).eq('id', existing.id)
          if (res.error && /column .* does not exist/i.test(res.error.message || '')) {
            res = await supabase.from('attendance_records').update({ ot_hours: otVal }).eq('id', existing.id)
          }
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

      let res = await supabase.from('attendance_records').insert(extRow)
      if (res.error && /column .* does not exist/i.test(res.error.message || '')) {
        res = await supabase.from('attendance_records').insert(baseRow)
      }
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Clock className="h-5 w-5 text-[#1E88E5]" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">ลงเวลาเข้า-ออกงาน (GPS &amp; Photo)</h3>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700 font-medium">
              {error}
            </div>
          )}

          {todayStatus.hasCheckedIn && (
            <div className={`rounded-xl border px-3 py-2 text-[11px] font-medium flex items-start gap-2 ${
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
              className={`rounded-xl border py-2 font-bold cursor-pointer transition ${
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
              className={`rounded-xl border py-2 font-bold cursor-pointer transition ${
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
            <select
              value={empId}
              onChange={(e) => setEmpId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2"
            >
              {employees.map((e) => (
                <option key={e.id} value={e.id}>{e.emp_code} · {e.full_name}</option>
              ))}
            </select>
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
                className="inline-flex items-center gap-1 rounded-lg bg-[#1E88E5] hover:bg-[#1976D2] px-3 py-2 font-semibold text-white cursor-pointer shrink-0"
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
                <img src={photoUrl} alt="Check-in verification" className="h-12 w-12 rounded-lg object-cover border border-slate-200" />
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {mode === 'check_in' && (
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">สถานะเข้างาน</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                >
                  <option value="present">ตรงเวลา (Present)</option>
                  <option value="late">มาสาย (Late)</option>
                  <option value="absent">ขาดงาน (Absent)</option>
                </select>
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
            <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-600 cursor-pointer">
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving || (mode === 'check_in' && todayStatus.hasCheckedIn)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#68B92E] hover:bg-[#529622] px-4 py-2 font-semibold text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>{saving ? 'กำลังบันทึก...' : mode === 'check_out' ? 'บันทึกเวลาออกงาน' : 'บันทึกเวลาเข้างาน'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
