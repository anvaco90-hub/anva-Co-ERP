import { Clock, ExternalLink, MapPin } from 'lucide-react'
import R2Image, { FileLink } from '../../components/R2Image'
import Modal from '../../components/common/Modal'
import { DetailHeader, DetailSplit } from '../../components/common/DetailSplit'

export default function AttendanceDetailModal({ record, allAttendance = [], onClose }) {
  if (!record) return null

  const empHistory = (allAttendance || [])
    .filter((a) => a.id !== record.id && (record.emp_id ? a.emp_id === record.emp_id : a.emp_name === record.emp_name))
    .slice(0, 8)

  return (
    <Modal onClose={onClose} size="sm" className="max-h-[90vh] overflow-y-auto text-sm">
        <div className="px-4 pt-4">
          <DetailHeader icon={Clock} title="รายละเอียดการลงเวลาทำงาน" sub={`${record.emp_name} · ${record.work_date}`} onClose={onClose} />
        </div>

        <div className="p-4 space-y-3">
          <DetailSplit
            info={[
              ['เวลาเข้างาน', <span className="font-mono">{record.check_in_at ? new Date(record.check_in_at).toLocaleTimeString('th-TH') : '-'}</span>],
              ['เวลาออกงาน', <span className="font-mono">{record.check_out_at ? new Date(record.check_out_at).toLocaleTimeString('th-TH') : '-'}</span>],
              ['พิกัด GPS', <span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5 shrink-0 text-[#1E88E5]" />{record.gps_location || '-'}</span>],
              ['สถานะ / OT', `${record.status === 'late' ? 'มาสาย' : record.status === 'absent' ? 'ขาดงาน' : 'ตรงเวลา'}${Number(record.ot_hours || 0) > 0 ? ` · OT ${record.ot_hours} ชม.` : ''}`],
            ]}
          />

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
                  <div key={h.id} className="py-1.5 flex items-center justify-between text-xs">
                    <span className="font-mono text-slate-800">{h.work_date}</span>
                    <span className="text-slate-500 truncate max-w-[180px]">{h.gps_location || '-'}</span>
                    <span className="font-semibold">{h.status === 'late' ? 'มาสาย' : h.status === 'absent' ? 'ขาดงาน' : 'ตรงเวลา'}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer">
              ปิด
            </button>
          </div>
        </div>
    </Modal>
  )
}
