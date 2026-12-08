import { LEAVE_TYPE_LABELS, LEAVE_STATUS_META, calculateLeaveBalances } from '../../lib/hrUtils'
import { formatThaiDate } from '../../lib/accounting'
import { Calendar, CheckCircle2, Clock, ExternalLink, FileText, HeartPulse, User, X, XCircle } from 'lucide-react'
import R2Image, { FileLink } from '../../components/R2Image'

export default function LeaveDetailModal({
  leave,
  employee = null,
  allLeaves = [],
  canApproveManager = false,
  canApproveFinal = false,
  onAction,
  onRequestReject,
  onClose,
}) {
  if (!leave) return null

  const meta = LEAVE_STATUS_META[leave.status] || { label: leave.status, tone: 'slate' }
  const empAllLeaves = (allLeaves || []).filter(
    (l) => (leave.emp_id ? l.emp_id === leave.emp_id : l.emp_name === leave.emp_name)
  )
  const empHistory = empAllLeaves.filter((l) => l.id !== leave.id)
  const balances = calculateLeaveBalances(
    employee || { id: leave.emp_id, sick_leave_quota: 30, personal_leave_quota: 3, annual_leave_quota: 6 },
    empAllLeaves
  )
  const totalApprovedDays = balances.annual.used + balances.sick.used + balances.personal.used
  const currentTypeBal = balances[leave.leave_type] || null
  const leaveTypeLabel = LEAVE_TYPE_LABELS[leave.leave_type] || leave.leave_type
  const statusPillCls =
    meta.tone === 'emerald'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
      : meta.tone === 'sky'
        ? 'bg-sky-100 text-sky-800 border-sky-200'
        : meta.tone === 'rose'
          ? 'bg-rose-100 text-rose-800 border-rose-200'
          : 'bg-amber-100 text-amber-800 border-amber-200'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-2xl text-xs">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 border border-sky-200 text-[#1E88E5]">
              <FileText className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">รายละเอียดเอกสารใบลา</h3>
              <p className="text-[11px] text-slate-500">
                {leave.emp_name}
                {employee?.emp_code ? ` · ${employee.emp_code}` : ''}
                {employee?.department ? ` · ${employee.department}` : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${statusPillCls}`}>
              {meta.label}
            </span>
            <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 cursor-pointer">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {/* Structured Leave Info */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
                <div className="text-[11px] font-medium text-slate-500 flex items-center gap-1">
                  <User className="h-3 w-3 text-slate-400" />
                  <span>ชื่อพนักงาน</span>
                </div>
                <div className="mt-1 text-sm font-bold text-slate-900">{leave.emp_name}</div>
                {(employee?.emp_code || employee?.position) && (
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {[employee?.emp_code, employee?.department, employee?.position].filter(Boolean).join(' · ')}
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
                <div className="text-[11px] font-medium text-slate-500">ประเภทการลา</div>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                    leave.leave_type === 'sick'
                      ? 'bg-rose-100 text-rose-800'
                      : leave.leave_type === 'annual'
                        ? 'bg-sky-100 text-sky-800'
                        : 'bg-amber-100 text-amber-800'
                  }`}>
                    {leave.leave_type === 'sick' ? <HeartPulse className="h-3.5 w-3.5" /> : <Calendar className="h-3.5 w-3.5" />}
                    <span>{leaveTypeLabel}</span>
                  </span>
                  <span className="text-base font-extrabold font-mono text-[#1E88E5]">
                    {leave.days} วัน
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
                <div className="text-[11px] font-medium text-slate-500">วันที่ลา – ถึงวันที่</div>
                <div className="mt-1 text-xs sm:text-sm font-bold text-slate-900">
                  {formatThaiDate(leave.start_date)} ถึง {formatThaiDate(leave.end_date)}
                </div>
                <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                  ({leave.start_date} – {leave.end_date} · รวม {leave.days} วัน)
                </div>
              </div>

              <div className={`rounded-lg border px-3.5 py-2.5 ${
                currentTypeBal && currentTypeBal.remaining <= 0
                  ? 'border-rose-200 bg-rose-50/70'
                  : 'border-emerald-200 bg-emerald-50/70'
              }`}>
                <div className="text-[11px] font-medium text-slate-600">จำนวนลาที่เหลือ ({leaveTypeLabel})</div>
                {currentTypeBal ? (
                  <>
                    <div className={`mt-1 text-base font-extrabold font-mono ${
                      currentTypeBal.remaining <= 0 ? 'text-rose-700' : 'text-emerald-700'
                    }`}>
                      {currentTypeBal.remaining} วัน
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      ใช้แล้ว {currentTypeBal.used} / โควตา {currentTypeBal.quota} วัน
                    </div>
                  </>
                ) : (
                  <div className="mt-1 text-sm font-bold text-slate-700">-</div>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-slate-500">เหตุผลการลา</div>
              <div className="text-slate-800 mt-0.5 leading-relaxed">{leave.reason || '-'}</div>
            </div>
            {leave.status === 'rejected' && leave.reject_reason && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5">
                <div className="text-[11px] font-bold text-rose-700">เหตุผลที่ไม่อนุมัติ</div>
                <div className="text-rose-800 mt-0.5 leading-relaxed">{leave.reject_reason}</div>
              </div>
            )}
          </div>

          {/* Attachment Proof */}
          {leave.attachment_url && (
            <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800">หลักฐาน / รูปภาพประกอบ</span>
                <FileLink fileKey={leave.attachment_url} className="inline-flex items-center gap-1 text-[#1E88E5] font-semibold hover:underline">
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>เปิดภาพเต็ม</span>
                </FileLink>
              </div>
              <R2Image fileKey={leave.attachment_url} alt="Leave proof" className="max-h-56 rounded-lg border border-slate-200 object-contain" />
            </div>
          )}

          {/* Approval Timeline */}
          <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
            <div className="font-bold text-slate-800 border-b border-slate-100 pb-1.5">ประวัติการดำเนินการ (Approval Timeline)</div>
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between text-slate-700">
                <span className="inline-flex items-center gap-1.5"><Clock className="h-3.5 w-3.5 text-slate-400" /> 1. พนักงานยื่นใบลา</span>
                <span className="font-mono text-slate-500">{leave.created_at ? new Date(leave.created_at).toLocaleString('th-TH') : leave.start_date}</span>
              </div>
              <div className="flex items-center justify-between text-slate-700">
                <span className="inline-flex items-center gap-1.5"><CheckCircle2 className={`h-3.5 w-3.5 ${leave.manager_approved_by ? 'text-sky-600' : 'text-slate-300'}`} /> 2. หัวหน้าอนุมัติ</span>
                <span className="text-slate-500">{leave.manager_approved_by ? `${leave.manager_approved_by}` : 'รอดำเนินการ'}</span>
              </div>
              <div className="flex items-center justify-between text-slate-700">
                <span className="inline-flex items-center gap-1.5">
                  {leave.status === 'rejected' ? <XCircle className="h-3.5 w-3.5 text-rose-600" /> : <CheckCircle2 className={`h-3.5 w-3.5 ${leave.status === 'approved' ? 'text-emerald-600' : 'text-slate-300'}`} />}
                  3. อนุมัติขั้นสุดท้าย (HR)
                </span>
                <span className="text-slate-500">
                  {leave.status === 'approved' ? (leave.approved_by || leave.approver || 'อนุมัติแล้ว') : leave.status === 'rejected' ? (leave.reject_reason || 'ไม่อนุมัติ') : 'รอดำเนินการ'}
                </span>
              </div>
            </div>
          </div>

          {/* Employee's Leave Summary & Past History */}
          <div className="rounded-xl border border-slate-200 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
              <span className="font-bold text-slate-800">
                สรุปวันลาของ {leave.emp_name} (ใช้ไปแล้วทั้งหมด {totalApprovedDays} วัน)
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="rounded-lg border border-sky-200 bg-sky-50/60 px-3 py-2">
                <div className="text-[11px] font-semibold text-sky-800">ลาพักร้อน (โควตา {balances.annual.quota} วัน)</div>
                <div className="mt-0.5 text-xs font-bold text-slate-900">
                  ใช้แล้ว {balances.annual.used} วัน · <span className="text-sky-700">เหลือ {balances.annual.remaining} วัน</span>
                </div>
              </div>
              <div className="rounded-lg border border-rose-200 bg-rose-50/60 px-3 py-2">
                <div className="text-[11px] font-semibold text-rose-800">ลาป่วย (โควตา {balances.sick.quota} วัน)</div>
                <div className="mt-0.5 text-xs font-bold text-slate-900">
                  ใช้แล้ว {balances.sick.used} วัน · <span className="text-rose-700">เหลือ {balances.sick.remaining} วัน</span>
                </div>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2">
                <div className="text-[11px] font-semibold text-amber-800">ลากิจ (โควตา {balances.personal.quota} วัน)</div>
                <div className="mt-0.5 text-xs font-bold text-slate-900">
                  ใช้แล้ว {balances.personal.used} วัน · <span className="text-amber-700">เหลือ {balances.personal.remaining} วัน</span>
                </div>
              </div>
            </div>
            {empHistory.length === 0 ? (
              <div className="text-center py-3 text-slate-400">ไม่มีประวัติการลาอื่น</div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-44 overflow-y-auto">
                {empHistory.map((h) => {
                  const hMeta = LEAVE_STATUS_META[h.status] || { label: h.status }
                  return (
                    <div key={h.id} className="py-2 flex items-start justify-between gap-2 text-[11px]">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-800">{LEAVE_TYPE_LABELS[h.leave_type] || h.leave_type}</span>
                          <span className="text-slate-500">{formatThaiDate(h.start_date)} – {formatThaiDate(h.end_date)}</span>
                          <span className="font-bold text-[#1E88E5]">({h.days} วัน)</span>
                        </div>
                        <div className="text-slate-500">เหตุผล: {h.reason || '-'}</div>
                      </div>
                      <span className="font-semibold text-slate-600 shrink-0">{hMeta.label}</span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Footer Actions */}
          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-100">
            {leave.status === 'pending' && canApproveManager && (
              <button type="button" onClick={() => { onAction?.(leave, 'manager_approved'); onClose?.() }} className="rounded-xl bg-sky-600 hover:bg-sky-700 px-3.5 py-2 font-semibold text-white cursor-pointer">
                หัวหน้าอนุมัติ
              </button>
            )}
            {(leave.status === 'pending' || leave.status === 'manager_approved') && canApproveFinal && (
              <button type="button" onClick={() => { onAction?.(leave, 'approved'); onClose?.() }} className="rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 font-semibold text-white cursor-pointer">
                อนุมัติขั้นสุดท้าย
              </button>
            )}
            {(leave.status === 'pending' || leave.status === 'manager_approved') && (canApproveManager || canApproveFinal) && (
              <button
                type="button"
                onClick={() => {
                  if (onRequestReject) {
                    onRequestReject(leave)
                  } else {
                    onAction?.(leave, 'rejected')
                    onClose?.()
                  }
                }}
                className="rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 px-3.5 py-2 font-semibold cursor-pointer"
              >
                ปฏิเสธ
              </button>
            )}
            <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer">
              ปิด
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
