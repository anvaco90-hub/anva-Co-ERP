import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { uploadFile } from '../../lib/files'
import { baht } from '../../lib/projects'
import { formatThaiDate } from '../../lib/accounting'
import {
  calculateLeaveBalances,
  LEAVE_TYPE_LABELS,
  LEAVE_STATUS_META,
  DEFAULT_HR_DEPARTMENTS,
  generateEmpCodeForDepartment,
  findEmployeeHeldAssets,
} from '../../lib/hrUtils'
import { normalizeTaxId } from '../../lib/companyProfile'
import { isValidTaxId } from '../../lib/whtPayee'
import SearchableSelect from '../../components/SearchableSelect'
import CurrencyInput from '../../components/CurrencyInput'
import { X, Save, Upload, FileText, Trash2, ExternalLink, UserCheck, Camera, User, Calendar, Building2, AlertCircle, History, ChevronDown, Search, Filter, HeartPulse, Clock, CheckCircle2, XCircle } from 'lucide-react'
import R2Image, { FileLink } from '../../components/R2Image'
import Modal from '../../components/common/Modal'

let employeeHistoryTableUnavailable = false

const DOC_TYPES = [
  { value: 'id_card', label: 'สำเนาบัตรประชาชน / ทะเบียนบ้าน' },
  { value: 'contract', label: 'สัญญาจ้างงาน' },
  { value: 'certificate', label: 'วุฒิการศึกษา / ใบรับรองวิชาชีพ' },
  { value: 'bank_book', label: 'หน้าสมุดบัญชีธนาคาร' },
  { value: 'general', label: 'เอกสารอื่นๆ' },
]

export default function EmployeeDetailModal({
  employee,
  employees = [],
  departmentsList = DEFAULT_HR_DEPARTMENTS,
  leaves = [],
  assets = [],
  canEdit = true,
  onClose,
  onSaved,
  onRequestDelete,
}) {
  const isNew = !employee?.id
  const [form, setForm] = useState({
    emp_code: employee?.emp_code || '',
    full_name: employee?.full_name || '',
    department: employee?.department || '',
    position: employee?.position || '',
    salary: employee?.salary ?? '',
    phone: employee?.phone || '',
    email: employee?.email || '',
    id_card_no: employee?.id_card_no || '',
    address: employee?.address || '',
    start_date: employee?.start_date || new Date().toISOString().slice(0, 10),
    status: employee?.status || 'active',
    avatar_url: employee?.avatar_url || '',
    bank_name: employee?.bank_name || '',
    bank_account_no: employee?.bank_account_no || '',
    annual_leave_quota: employee?.annual_leave_quota ?? '',
    sick_leave_quota: employee?.sick_leave_quota ?? '',
    personal_leave_quota: employee?.personal_leave_quota ?? '',
    manager_id: employee?.manager_id || '',
  })
  const [saving, setSaving] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [error, setError] = useState('')

  const [docs, setDocs] = useState([])
  const [docType, setDocType] = useState('contract')
  const [docName, setDocName] = useState('')
  const [uploadingDoc, setUploadingDoc] = useState(false)
  const [historyList, setHistoryList] = useState([])
  const [showLeaveHistory, setShowLeaveHistory] = useState(false)
  const [leaveTypeFilter, setLeaveTypeFilter] = useState('ALL')
  const [leaveYearFilter, setLeaveYearFilter] = useState('ALL')
  const [leaveMonthFilter, setLeaveMonthFilter] = useState('ALL')
  const [leaveSearch, setLeaveSearch] = useState('')

  const heldAssets = useMemo(
    () => (isNew ? [] : findEmployeeHeldAssets({ ...employee, ...form }, assets)),
    [isNew, employee, form, assets]
  )

  useEffect(() => {
    if (!employee?.id) return
    supabase
      .from('employee_documents')
      .select('*')
      .eq('emp_id', employee.id)
      .order('created_at', { ascending: false })
      .then((res) => {
        if (!res.error) setDocs(res.data || [])
      })
    if (!employeeHistoryTableUnavailable) {
      supabase
        .from('employee_history')
        .select('*')
        .eq('emp_id', employee.id)
        .order('created_at', { ascending: false })
        .then((res) => {
          if (res.error) {
            if (res.status === 404 || res.error?.code === 'PGRST205' || /does not exist/i.test(res.error.message || '')) {
              employeeHistoryTableUnavailable = true
            }
            return
          }
          setHistoryList(res.data || [])
        })
    }
  }, [employee?.id])

  const handleAvatarUpload = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadingAvatar(true)
    setError('')
    try {
      const uploaded = await uploadFile(file, 'hr-avatars')
      const url = uploaded.r2Key
      if (url) setForm((f) => ({ ...f, avatar_url: url }))
    } catch (err) {
      setError(err.message)
    } finally {
      setUploadingAvatar(false)
      e.target.value = ''
    }
  }

  const handleSave = async (e) => {
    e.preventDefault()
    if (!form.emp_code.trim() || !form.full_name.trim()) {
      return setError('กรุณากรอกรหัสพนักงานและชื่อ-นามสกุล')
    }
    const idCard = normalizeTaxId(form.id_card_no)
    if (form.id_card_no.trim() && !isValidTaxId(idCard)) {
      return setError('เลขบัตรประชาชนต้องเป็นตัวเลข 13 หลัก')
    }
    const address = form.address.trim()
    setSaving(true)
    setError('')
    try {
      const basePayload = {
        emp_code: form.emp_code.trim(),
        full_name: form.full_name.trim(),
        department: form.department.trim() || 'ทั่วไป',
        position: form.position.trim() || 'พนักงาน',
        salary: Number(form.salary || 0),
        phone: form.phone.trim() || null,
        start_date: form.start_date || new Date().toISOString().slice(0, 10),
        status: form.status || 'active',
      }
      const extPayload = {
        ...basePayload,
        avatar_url: form.avatar_url || null,
        email: form.email.trim() || null,
        bank_name: form.bank_name.trim() || null,
        bank_account_no: form.bank_account_no.trim() || null,
        annual_leave_quota: form.annual_leave_quota === '' || form.annual_leave_quota === null ? 0 : Number(form.annual_leave_quota),
        sick_leave_quota: form.sick_leave_quota === '' || form.sick_leave_quota === null ? 0 : Number(form.sick_leave_quota),
        personal_leave_quota: form.personal_leave_quota === '' || form.personal_leave_quota === null ? 0 : Number(form.personal_leave_quota),
        manager_id: form.manager_id || null,
        id_card_no: idCard || null,
        // sent only when there is something to write, so saving still works before migration 150
        ...(address || (employee && 'address' in employee) ? { address: address || null } : {}),
      }

      const runSave = async (payload) => {
        if (isNew) {
          return supabase.from('employees').insert(payload).select().single()
        }
        return supabase.from('employees').update(payload).eq('id', employee.id).select().single()
      }

      const hasExtendedCols = !isNew && 'annual_leave_quota' in employee
      let res = await runSave(hasExtendedCols || isNew ? extPayload : basePayload)
      if (res.error && /column .* does not exist|Could not find the .* column/i.test(res.error.message || '')) {
        // the fallback would drop the address without saying so
        if (address) throw new Error('ยังบันทึกที่อยู่ไม่ได้ ต้องรัน migration 150 ก่อน')
        res = await runSave(basePayload)
      }
      if (res.error) throw res.error

      if (!isNew && employee?.id) {
        const oldSal = Number(employee.salary || 0)
        const newSal = Number(basePayload.salary || 0)
        const oldPos = String(employee.position || '').trim()
        const newPos = basePayload.position
        const oldDept = String(employee.department || '').trim()
        const newDept = basePayload.department
        const oldStat = String(employee.status || 'active')
        const newStat = basePayload.status

        const salChanged = oldSal !== newSal
        const posChanged = oldPos !== newPos || oldDept !== newDept
        const statChanged = oldStat !== newStat

        if ((salChanged || posChanged || statChanged) && !employeeHistoryTableUnavailable) {
          const changeType =
            salChanged && !posChanged && !statChanged
              ? 'salary'
              : posChanged && !salChanged && !statChanged
                ? 'position'
                : statChanged && !salChanged && !posChanged
                  ? 'status'
                  : 'update'

          await supabase
            .from('employee_history')
            .insert({
              emp_id: employee.id,
              change_type: changeType,
              old_department: oldDept || null,
              new_department: newDept || null,
              old_position: oldPos || null,
              new_position: newPos || null,
              old_salary: oldSal,
              new_salary: newSal,
              old_status: oldStat,
              new_status: newStat,
              effective_date: new Date().toISOString().slice(0, 10),
            })
            .then(() => {})
        }
      }

      onSaved?.(res.data)
      onClose?.()
    } catch (err) {
      setError(err?.message || 'บันทึกข้อมูลพนักงานไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  const handleUploadDoc = async (e) => {
    const file = e.target.files?.[0]
    if (!file || !employee?.id) return
    setUploadingDoc(true)
    setError('')
    try {
      const uploaded = await uploadFile(file, 'hr-docs')
      const fileUrl = uploaded.r2Key
      if (!fileUrl) throw new Error('อัปโหลดไฟล์ไม่สำเร็จ')
      const { data, error: insErr } = await supabase
        .from('employee_documents')
        .insert({
          emp_id: employee.id,
          doc_type: docType,
          doc_name: docName.trim() || file.name,
          file_url: fileUrl,
        })
        .select()
        .single()
      if (insErr) throw insErr
      setDocs((prev) => [data, ...prev])
      setDocName('')
    } catch (err) {
      setError(err?.message || 'ไม่สามารถอัปโหลดเอกสารได้')
    } finally {
      setUploadingDoc(false)
      e.target.value = ''
    }
  }

  const handleDeleteDoc = async (docId) => {
    const { error: delErr } = await supabase.from('employee_documents').delete().eq('id', docId)
    if (!delErr) setDocs((prev) => prev.filter((d) => d.id !== docId))
  }

  return (
    <Modal onClose={onClose} size="md" className="max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <UserCheck className="h-5 w-5 text-[#1E88E5]" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {isNew ? 'เพิ่มข้อมูลพนักงานใหม่' : `ประวัติพนักงาน: ${employee.full_name}`}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-5 text-sm">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700 font-medium">
              {error}
            </div>
          )}

          {/* Top Profile Header: Photo + Core Info */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col sm:flex-row gap-5 items-center sm:items-start">
            <div className="flex flex-col items-center gap-2 shrink-0">
              <div className="h-24 w-24 rounded-xl border-2 border-slate-200 bg-white overflow-hidden flex items-center justify-center shadow-2xs">
                {form.avatar_url ? (
                  <R2Image fileKey={form.avatar_url} alt={form.full_name || 'Employee'} className="h-full w-full object-cover" />
                ) : (
                  <User className="h-10 w-10 text-slate-300" />
                )}
              </div>
              {canEdit && (
                <label className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 cursor-pointer">
                  <Camera className="h-3.5 w-3.5 text-[#1E88E5]" />
                  <span>{uploadingAvatar ? 'กำลังอัปโหลด...' : 'อัปโหลดรูป'}</span>
                  <input type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} disabled={uploadingAvatar} />
                </label>
              )}
            </div>

            <div className="flex-1 w-full grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">รหัสพนักงาน *</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.emp_code}
                  onChange={(e) => setForm({ ...form, emp_code: e.target.value })}
                  placeholder="เช่น EMP-010"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">ชื่อ - นามสกุล *</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.full_name}
                  onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                  placeholder="ชื่อ นามสกุล"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">แผนก *</label>
                <SearchableSelect
                  size="sm"
                  disabled={!canEdit}
                  icon={Building2}
                  value={form.department}
                  placeholder="เลือกแผนก (รันรหัสพนักงานอัตโนมัติ)..."
                  onChange={(deptName) => {
                    const matchedDept = departmentsList.find((d) => d.dept_name === deptName)
                    setForm((prev) => ({
                      ...prev,
                      department: deptName,
                      emp_code:
                        isNew && matchedDept
                          ? generateEmpCodeForDepartment(matchedDept.dept_code, employees)
                          : prev.emp_code,
                    }))
                  }}
                  options={departmentsList.map((d) => ({
                    value: d.dept_name,
                    badge: d.dept_code,
                    label: d.dept_name,
                    icon: Building2,
                  }))}
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">ตำแหน่ง</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.position}
                  onChange={(e) => setForm({ ...form, position: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                />
              </div>
            </div>
          </div>

          {/* ภ.ง.ด.1 / 1ก */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <h4 className="font-bold text-slate-800 border-b border-slate-100 pb-2">ข้อมูลยื่นภาษี (ภ.ง.ด.1 / 1ก)</h4>
            <label className="block font-semibold text-slate-700">เลขบัตรประชาชน (13 หลัก)
              <input
                type="text"
                inputMode="numeric"
                maxLength={17}
                disabled={!canEdit}
                value={form.id_card_no}
                onChange={(e) => setForm({ ...form, id_card_no: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono font-normal"
              />
            </label>
            <label className="block font-semibold text-slate-700">ที่อยู่
              <textarea
                rows={2}
                disabled={!canEdit}
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="เช่น 12 ม.3 ต.สุเทพ อ.เมือง จ.เชียงใหม่ 50200"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-normal resize-none"
              />
            </label>
          </div>

          {/* Section 2: Contact, Employment & Salary */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <h4 className="font-bold text-slate-800 border-b border-slate-100 pb-2">ข้อมูลการจ้างงาน &amp; บัญชีรับเงินเดือน</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">เงินเดือนประจำ (บาท)</label>
                <CurrencyInput
                  disabled={!canEdit}
                  value={form.salary}
                  onChange={(val) => setForm({ ...form, salary: val })}
                  placeholder="ระบุเงินเดือน เช่น 25,000"
                  color="emerald"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">วันเริ่มงาน</label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={form.start_date}
                  onChange={(e) => setForm({ ...form, start_date: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">สถานะ</label>
                <select
                  disabled={!canEdit}
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                >
                  <option value="active">ปฏิบัติงาน (Active)</option>
                  <option value="inactive">พ้นสภาพ (Inactive)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">เบอร์โทรศัพท์</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">อีเมล</label>
                <input
                  type="email"
                  disabled={!canEdit}
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">หัวหน้าทีม (Manager)</label>
                <SearchableSelect
                  disabled={!canEdit}
                  value={form.manager_id}
                  onChange={(v) => setForm((f) => ({ ...f, manager_id: v }))}
                  placeholder="-- ไม่ระบุ --"
                  options={employees
                    .filter((x) => x.id !== employee?.id)
                    .map((m) => ({ value: m.id, badge: m.emp_code, label: m.full_name }))}
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">ธนาคาร (รับเงินเดือน)</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.bank_name}
                  onChange={(e) => setForm({ ...form, bank_name: e.target.value })}
                  placeholder="เช่น กสิกรไทย / ไทยพาณิชย์"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">เลขที่บัญชีธนาคาร</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.bank_account_no}
                  onChange={(e) => setForm({ ...form, bank_account_no: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono"
                />
              </div>
            </div>
            {form.status === 'inactive' && heldAssets.length > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold text-amber-800">
                  <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
                  <span>แจ้งเตือน: พนักงานรายนี้ยังมีทรัพย์สินบริษัทค้างส่งคืน {heldAssets.length} รายการ</span>
                </div>
                <ul className="list-disc pl-5 space-y-0.5 text-xs text-amber-800">
                  {heldAssets.map((ast) => (
                    <li key={ast.id}>
                      <span className="font-mono font-semibold">{ast.asset_code}</span> · {ast.asset_name} ({ast.category})
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-amber-700">
                  กรุณาตรวจรับคืนและอัปเดตสถานะ/ผู้ถือครองในแท็บ &ldquo;ทรัพย์สินบริษัท&rdquo;
                </p>
              </div>
            )}
          </div>

          {/* Section 3: Leave Quotas & Balances */}
          <div className="grid grid-cols-3 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            {(() => {
              const bal = !isNew ? calculateLeaveBalances({ ...employee, ...form }, leaves) : null
              return (
                <>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">โควตาลาพักร้อน (วัน)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      disabled={!canEdit}
                      value={form.annual_leave_quota}
                      onChange={(e) => setForm({ ...form, annual_leave_quota: e.target.value })}
                      placeholder="ระบุจำนวนวัน"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right font-mono"
                    />
                    {bal && (
                      <div className="mt-1 text-xs text-sky-700 font-semibold">
                        ลาแล้ว {bal.annual.used} · เหลือ {bal.annual.remaining} วัน
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">โควตาลาป่วย (วัน)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      disabled={!canEdit}
                      value={form.sick_leave_quota}
                      onChange={(e) => setForm({ ...form, sick_leave_quota: e.target.value })}
                      placeholder="ระบุจำนวนวัน"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right font-mono"
                    />
                    {bal && (
                      <div className="mt-1 text-xs text-rose-700 font-semibold">
                        ลาแล้ว {bal.sick.used} · เหลือ {bal.sick.remaining} วัน
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">โควตาลากิจ (วัน)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      disabled={!canEdit}
                      value={form.personal_leave_quota}
                      onChange={(e) => setForm({ ...form, personal_leave_quota: e.target.value })}
                      placeholder="ระบุจำนวนวัน"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right font-mono"
                    />
                    {bal && (
                      <div className="mt-1 text-xs text-amber-700 font-semibold">
                        ลาแล้ว {bal.personal.used} · เหลือ {bal.personal.remaining} วัน
                      </div>
                    )}
                  </div>
                </>
              )
            })()}
          </div>

          {/* Section 3.5: Employee Leave History (Collapsed by default + filterable by type & date) */}
          {!isNew && (() => {
            const empLeaves = (leaves || []).filter((l) => l.emp_id === employee.id || l.emp_name === employee.full_name)
            const availableYears = [...new Set(empLeaves.map((l) => String(l.start_date || '').slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))].sort((a, b) => b.localeCompare(a))
            const thaiMonths = [
              { value: '01', label: 'มกราคม' }, { value: '02', label: 'กุมภาพันธ์' }, { value: '03', label: 'มีนาคม' },
              { value: '04', label: 'เมษายน' }, { value: '05', label: 'พฤษภาคม' }, { value: '06', label: 'มิถุนายน' },
              { value: '07', label: 'กรกฎาคม' }, { value: '08', label: 'สิงหาคม' }, { value: '09', label: 'กันยายน' },
              { value: '10', label: 'ตุลาคม' }, { value: '11', label: 'พฤศจิกายน' }, { value: '12', label: 'ธันวาคม' },
            ]
            const filteredEmpLeaves = empLeaves.filter((l) => {
              if (leaveTypeFilter !== 'ALL' && l.leave_type !== leaveTypeFilter) return false
              const sDate = String(l.start_date || '')
              if (leaveYearFilter !== 'ALL' && !sDate.startsWith(leaveYearFilter)) return false
              if (leaveMonthFilter !== 'ALL' && sDate.slice(5, 7) !== leaveMonthFilter) return false
              if (leaveSearch.trim()) {
                const q = leaveSearch.toLowerCase().trim()
                const hit =
                  sDate.includes(q) ||
                  String(l.end_date || '').includes(q) ||
                  String(l.reason || '').toLowerCase().includes(q) ||
                  String(LEAVE_TYPE_LABELS[l.leave_type] || '').toLowerCase().includes(q)
                if (!hit) return false
              }
              return true
            })
            const filteredDaysTotal = filteredEmpLeaves.reduce((s, l) => s + Number(l.days || 0), 0)

            return (
              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowLeaveHistory((v) => !v)}
                  className="w-full px-4 py-3 bg-slate-50/70 hover:bg-slate-100/70 flex items-center justify-between gap-2 text-left cursor-pointer transition"
                >
                  <div className="flex items-center gap-2 font-bold text-slate-800">
                    <Calendar className="h-4 w-4 text-[#1E88E5]" />
                    <span>ประวัติการลางาน ({empLeaves.length} ครั้ง)</span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E88E5]">
                    <span>{showLeaveHistory ? 'ซ่อนประวัติ' : 'กดเพื่อดู / ค้นหาประวัติ'}</span>
                    <ChevronDown className={`h-4 w-4 transition-transform ${showLeaveHistory ? 'rotate-180' : ''}`} />
                  </span>
                </button>

                {showLeaveHistory && (
                  <div className="p-4 space-y-3 border-t border-slate-200 bg-white">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      <SearchableSelect
                        size="sm"
                        icon={Filter}
                        value={leaveTypeFilter}
                        onChange={(v) => setLeaveTypeFilter(v || 'ALL')}
                        placeholder="ประเภทการลา..."
                        options={[
                          { value: 'ALL', label: 'ทุกประเภทการลา', icon: Filter },
                          { value: 'annual', label: 'ลาพักร้อน', icon: Calendar },
                          { value: 'sick', label: 'ลาป่วย', icon: HeartPulse },
                          { value: 'personal', label: 'ลากิจ', icon: Clock },
                        ]}
                      />
                      <SearchableSelect
                        size="sm"
                        icon={Calendar}
                        value={leaveYearFilter}
                        onChange={(v) => setLeaveYearFilter(v || 'ALL')}
                        placeholder="เลือกปี..."
                        options={[
                          { value: 'ALL', label: 'ทุกปี', icon: Calendar },
                          ...availableYears.map((y) => ({
                            value: y,
                            label: `ปี ${Number(y) + 543}`,
                            icon: Calendar,
                          })),
                        ]}
                      />
                      <SearchableSelect
                        size="sm"
                        icon={Clock}
                        value={leaveMonthFilter}
                        onChange={(v) => setLeaveMonthFilter(v || 'ALL')}
                        placeholder="เลือกเดือน..."
                        options={[
                          { value: 'ALL', label: 'ทุกเดือน', icon: Clock },
                          ...thaiMonths.map((m) => ({
                            value: m.value,
                            label: m.label,
                            icon: Calendar,
                          })),
                        ]}
                      />
                      <div className="relative">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                        <input
                          type="text"
                          value={leaveSearch}
                          onChange={(e) => setLeaveSearch(e.target.value)}
                          placeholder="ค้นหาวันที่ / เหตุผล..."
                          className="w-full h-full rounded-lg border border-slate-200 pl-8 pr-2.5 py-1.5 text-sm"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span>แสดง {filteredEmpLeaves.length} จาก {empLeaves.length} รายการ (รวม {filteredDaysTotal} วัน)</span>
                      {(leaveTypeFilter !== 'ALL' || leaveYearFilter !== 'ALL' || leaveMonthFilter !== 'ALL' || leaveSearch) && (
                        <button
                          type="button"
                          onClick={() => {
                            setLeaveTypeFilter('ALL')
                            setLeaveYearFilter('ALL')
                            setLeaveMonthFilter('ALL')
                            setLeaveSearch('')
                          }}
                          className="text-[#1E88E5] hover:underline font-semibold cursor-pointer"
                        >
                          ล้างตัวกรอง
                        </button>
                      )}
                    </div>

                    {filteredEmpLeaves.length === 0 ? (
                      <div className="text-center py-4 text-slate-400">ไม่พบประวัติการลางานตามเงื่อนไขที่เลือก</div>
                    ) : (
                      <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                        {filteredEmpLeaves.map((l) => {
                          const st = LEAVE_STATUS_META[l.status] || { label: l.status, tone: 'slate' }
                          return (
                            <div key={l.id} className="py-2.5 flex items-start justify-between gap-3">
                              <div className="space-y-0.5 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${
                                    l.leave_type === 'sick'
                                      ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                      : l.leave_type === 'annual'
                                        ? 'bg-sky-50 text-sky-700 border border-sky-200'
                                        : 'bg-amber-50 text-amber-700 border border-amber-200'
                                  }`}>
                                    {l.leave_type === 'sick' ? (
                                      <HeartPulse className="h-3 w-3" />
                                    ) : l.leave_type === 'personal' ? (
                                      <Clock className="h-3 w-3" />
                                    ) : (
                                      <Calendar className="h-3 w-3" />
                                    )}
                                    <span>{LEAVE_TYPE_LABELS[l.leave_type] || l.leave_type}</span>
                                  </span>
                                  <span className="text-slate-600">{formatThaiDate(l.start_date)} – {formatThaiDate(l.end_date)}</span>
                                  <span className="font-bold text-[#1E88E5]">({l.days} วัน)</span>
                                </div>
                                <div className="text-xs text-slate-500">เหตุผล: {l.reason || '-'}</div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {l.attachment_url && (
                                  <FileLink fileKey={l.attachment_url} className="text-[#1E88E5] hover:underline text-xs font-semibold">
                                    ดูรูปแนบ
                                  </FileLink>
                                )}
                                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${
                                  st.tone === 'emerald'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : st.tone === 'sky'
                                      ? 'bg-sky-100 text-sky-800'
                                      : st.tone === 'rose'
                                        ? 'bg-rose-100 text-rose-800'
                                        : 'bg-amber-100 text-amber-800'
                                }`}>
                                  {st.tone === 'emerald' ? (
                                    <CheckCircle2 className="h-3 w-3" />
                                  ) : st.tone === 'rose' ? (
                                    <XCircle className="h-3 w-3" />
                                  ) : (
                                    <Clock className="h-3 w-3" />
                                  )}
                                  <span>{st.label}</span>
                                </span>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })()}

          {/* Section 3.6: Salary, Position & Department History */}
          {!isNew && (
            <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
              <h4 className="font-bold text-slate-800 flex items-center gap-1.5 border-b border-slate-100 pb-2">
                <History className="h-4 w-4 text-[#1E88E5]" />
                <span>ประวัติการปรับเงินเดือน / ย้ายตำแหน่ง ({historyList.length})</span>
              </h4>
              {historyList.length === 0 ? (
                <div className="text-center py-3 text-slate-400">ยังไม่มีประวัติการเปลี่ยนแปลง (ระบบจะบันทึกอัตโนมัติเมื่อแก้ไขเงินเดือน, ตำแหน่ง, แผนก หรือสถานะ)</div>
              ) : (
                <div className="divide-y divide-slate-100 max-h-44 overflow-y-auto">
                  {historyList.map((h) => (
                    <div key={h.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-700">
                            {formatThaiDate(h.effective_date || String(h.created_at || '').slice(0, 10))}
                          </span>
                          {Number(h.old_salary) !== Number(h.new_salary) && (
                            <span className="font-mono font-semibold text-emerald-800">
                              เงินเดือน: {baht(h.old_salary)} → {baht(h.new_salary)} บ.
                            </span>
                          )}
                          {(h.old_position !== h.new_position || h.old_department !== h.new_department) && (
                            <span className="rounded bg-sky-50 border border-sky-200 px-2 py-0.5 font-semibold text-sky-800">
                              {[h.old_department, h.old_position].filter(Boolean).join(' · ') || '-'} → {[h.new_department, h.new_position].filter(Boolean).join(' · ')}
                            </span>
                          )}
                          {h.old_status !== h.new_status && (
                            <span className="rounded bg-amber-50 border border-amber-200 px-2 py-0.5 font-semibold text-amber-800">
                              สถานะ: {h.old_status === 'inactive' ? 'พ้นสภาพ' : 'ปฏิบัติงาน'} → {h.new_status === 'inactive' ? 'พ้นสภาพ' : 'ปฏิบัติงาน'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Section 4: Online Documents */}
          {!isNew && (
            <div className="rounded-xl border border-slate-200 p-4 space-y-3">
              <h4 className="font-bold text-slate-800 flex items-center gap-1.5">
                <FileText className="h-4 w-4 text-[#1E88E5]" />
                <span>เอกสารส่วนตัวออนไลน์ ({docs.length})</span>
              </h4>

              {canEdit && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={docType}
                    onChange={(e) => setDocType(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                  >
                    {DOC_TYPES.map((dt) => (
                      <option key={dt.value} value={dt.value}>{dt.label}</option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={docName}
                    onChange={(e) => setDocName(e.target.value)}
                    placeholder="ชื่อเอกสาร (ถ้าไม่ระบุใช้ชื่อไฟล์)"
                    className="flex-1 min-w-[160px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                  />
                  <label className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E88E5] hover:bg-[#1976D2] px-3 py-1.5 font-semibold text-white cursor-pointer">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploadingDoc ? 'กำลังอัปโหลด...' : 'อัปโหลดไฟล์'}</span>
                    <input type="file" className="hidden" onChange={handleUploadDoc} disabled={uploadingDoc} />
                  </label>
                </div>
              )}

              {docs.length === 0 ? (
                <div className="text-center py-3 text-slate-400">ยังไม่มีเอกสารแนบออนไลน์</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {docs.map((d) => (
                    <div key={d.id} className="flex items-center justify-between py-2 gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-800 truncate">{d.doc_name}</div>
                        <div className="text-xs text-slate-400">
                          {DOC_TYPES.find((t) => t.value === d.doc_type)?.label || d.doc_type}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <FileLink fileKey={d.file_url}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-[#1E88E5] hover:bg-sky-50"
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span>เปิดดู</span>
                        </FileLink>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => handleDeleteDoc(d.id)}
                            className="rounded-lg p-1 text-rose-500 hover:bg-rose-50 cursor-pointer"
                            title="ลบเอกสาร"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <div>
              {!isNew && canEdit && onRequestDelete && (
                <button
                  type="button"
                  onClick={() => onRequestDelete(employee)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 px-3.5 py-2 font-semibold text-rose-600 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>ลบพนักงาน</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 px-4 py-2 font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                ปิด
              </button>
              {canEdit && (
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-4 py-2 font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  <Save className="h-4 w-4" />
                  <span>{saving ? 'กำลังบันทึก...' : 'บันทึกข้อมูลพนักงาน'}</span>
                </button>
              )}
            </div>
          </div>
        </form>
    </Modal>
  )
}
