import { Clock, ExternalLink, MapPin, X } from 'lucide-react'
import R2Image, { FileLink } from '../../components/R2Image'

export default function AttendanceDetailModal({ record, allAttendance = [], onClose }) {
  if (!record) return null

  const empHistory = (allAttendance || [])
    .filter((a) => a.id !== record.id && (record.emp_id ? a.emp_id === record.emp_id : a.emp_name === record.emp_name))
    .slice(0, 8)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-2xl text-xs">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Clock className="h-5 w-5 text-[#1E88E5]" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">รายละเอียดการลงเวลาทำงาน</h3>
              <p className="text-[11px] text-slate-500">{record.emp_name} · {record.work_date}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 grid grid-cols-2 gap-3">
            <div>
              <div className="text-[11px] text-slate-500">เวลาเข้างาน (Check-in)</div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">
                {record.check_in_at ? new Date(record.check_in_at).toLocaleTimeString('th-TH') : '-'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">เวลาออกงาน (Check-out)</div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">
                {record.check_out_at ? new Date(record.check_out_at).toLocaleTimeString('th-TH') : '-'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">พิกัด GPS</div>
              <div className="mt-0.5 flex items-center gap-1 text-slate-800">
                <MapPin className="h-3.5 w-3.5 text-[#1E88E5] shrink-0" />
                <span>{record.gps_location || '-'}</span>
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">OT / สถานะ</div>
              <div className="mt-0.5 font-semibold text-slate-800">
                {record.status === 'late' ? 'มาสาย' : record.status === 'absent' ? 'ขาดงาน' : 'ตรงเวลา'}
                {Number(record.ot_hours || 0) > 0 ? ` · OT ${record.ot_hours} ชม.` : ''}
              </div>
            </div>
          </div>

          {record.photo_url && (
            <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800">รูปถ่ายยืนยันตัวตน</span>
                <FileLink fileKey={record.photo_url} className="inline-flex items-center gap-1 text-[#1E88E5] font-semibold hover:underline">
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>เปิดภาพเต็ม</span>
                </FileLink>
              </div>
              <R2Image fileKey={record.photo_url} alt="Attendance proof" className="max-h-56 rounded-lg border border-slate-200 object-contain" />
            </div>
          )}

          <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
            <div className="font-bold text-slate-800 border-b border-slate-100 pb-1.5">ประวัติลงเวลาล่าสุดของ {record.emp_name}</div>
            {empHistory.length === 0 ? (
              <div className="text-center py-3 text-slate-400">ไม่มีประวัติอื่น</div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                {empHistory.map((h) => (
                  <div key={h.id} className="py-1.5 flex items-center justify-between text-[11px]">
                    <span className="font-mono text-slate-800">{h.work_date}</span>
                    <span className="text-slate-500 truncate max-w-[180px]">{h.gps_location || '-'}</span>
                    <span className="font-semibold">{h.status === 'late' ? 'มาสาย' : h.status === 'absent' ? 'ขาดงาน' : 'ตรงเวลา'}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer">
              ปิด
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
