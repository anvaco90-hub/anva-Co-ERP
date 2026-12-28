import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import { confirmDanger, confirmDialog } from '../../lib/confirmDialog'
import { vendorFormFields } from '../../lib/contactsUtils'
import { useState, useEffect, useMemo } from 'react'
import { localToday } from '../../lib/dates'
import { supabase, fetchAll } from '../../lib/supabase'
import { formatThaiDate } from '../../lib/accounting'
import { baht } from '../../lib/projects'
import SearchableSelect from '../../components/SearchableSelect'
import CurrencyInput from '../../components/CurrencyInput'
import WhtRateInput from '../../components/WhtRateInput'
import { parseWhtRate, whtRateToInput } from '../../lib/whtRate'
import {
  WHT_INCOME_TYPES,
  applyIncomeSpec,
  needsIncomeSpec,
  WHT_VAT_TYPE_OPTIONS,
  resolveWhtTaxType,
  computeWhtDocumentSummary,
  buildWhtTaxRows,
  findPaidWhtDuplicates,
  WHT_FORMS,
} from '../../lib/whtUtils'
import { toEditRow, describeWhtChanges, mergeEditedRows, BOOKS_NOTE } from '../../lib/whtEdit'
import { resolveWhtRow } from '../../lib/whtPayee'
import {
  FileText,
  History,
  ChevronDown,
  Share2,
  Printer,
  Download,
  MoreHorizontal,
  Plus,
  Trash2,
  Ban,
  AlertCircle,
} from 'lucide-react'
import Modal from '../../components/common/Modal'
import Select from '../../components/common/Select'

const FORM_OPTIONS = [{ id: '', label: '-- กรุณาเลือก --' }, ...WHT_FORMS]

const createEmptyLine = () => ({
  id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  income_type: WHT_INCOME_TYPES[0].label,
  wht_rate: WHT_INCOME_TYPES[0].defaultRate,
  amount: '',
  vat_type: 'exclude',
})

export default function WithholdingTaxFormModal({
  isOpen,
  onClose,
  onSuccess,
  onPrint,
  vendors = [],
  projects = [],
  editRows = null, // page records of one document; null = create
}) {
  const today = localToday()

  // Header & Document State
  const [docNo, setDocNo] = useState('') // '' until the database gives a number on save
  const [docDate, setDocDate] = useState(today)
  const [showHistoryPopover, setShowHistoryPopover] = useState(false)

  // Payee Info State
  const [vendorId, setVendorId] = useState('')
  const [vendorName, setVendorName] = useState('')
  const [vendorAddress, setVendorAddress] = useState('')
  const [vendorPostalCode, setVendorPostalCode] = useState('')
  const [vendorTaxId, setVendorTaxId] = useState('')
  const [vendorBranchNo, setVendorBranchNo] = useState('00000')

  // Tax Form & Optional Project/Ref
  const [taxType, setTaxType] = useState('')
  const [taxTypePicked, setTaxTypePicked] = useState(false) // chosen by the user: a typed name no longer changes it
  const [whtCondition, setWhtCondition] = useState(1)
  const [projectId, setProjectId] = useState('')
  const [refDocNo, setRefDocNo] = useState('')

  // Line Items
  const [items, setItems] = useState(() => [createEmptyLine()])

  // Footer
  const [includeESignature, setIncludeESignature] = useState(true)
  const [notes, setNotes] = useState('')
  const [internalNotes, setInternalNotes] = useState('')

  // UI Controls
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [toastMsg, setToastMsg] = useState('')
  const [showSaveMenu, setShowSaveMenu] = useState(false)
  const [showMoreMenu, setShowMoreMenu] = useState(false)

  const resetForm = (nextDate = today) => {
    setDocNo('')
    setDocDate(nextDate)
    setVendorId('')
    setVendorName('')
    setVendorAddress('')
    setVendorPostalCode('')
    setVendorTaxId('')
    setVendorBranchNo('00000')
    setTaxType('')
    setTaxTypePicked(false)
    setWhtCondition(1)
    setProjectId('')
    setRefDocNo('')
    setItems([createEmptyLine()])
    setIncludeESignature(true)
    setNotes('')
    setInternalNotes('')
    setFormError('')
    setShowSaveMenu(false)
    setShowMoreMenu(false)
  }

  useEffect(() => {
    if (!isOpen) return
    resetForm(today)
    if (!editRows) return
    const [first] = editRows
    const head = toEditRow(first)
    setDocNo(head.document_no || '')
    setDocDate(head.document_date || today)
    setVendorId(head.contact_id || '')
    setVendorName(head.recipient_name || '')
    setVendorAddress(head.recipient_address || '')
    setVendorTaxId(head.recipient_tax_id || '')
    setVendorBranchNo(head.recipient_branch || '00000')
    setTaxType(head.tax_type)
    setTaxTypePicked(true)
    setWhtCondition(Number(head.wht_condition) || 1)
    setProjectId(head.project_id || '')
    setRefDocNo(head.vendor_tax_invoice_no || '')
    setIncludeESignature(head.include_e_signature !== false)
    setNotes(head.income_description || '')
    setItems(
      editRows.map((r) => {
        const row = toEditRow(r)
        const line = {
          amount: String(Number(row.base_amount) || 0),
          wht_rate: Number(row.wht_rate) || 0,
          vat_type: Number(row.vat_amount) > 0 ? 'exclude' : 'none',
        }
        const stored = { ...line, base: Number(row.base_amount) || 0, vat: Number(row.vat_amount) || 0, wht: Number(row.wht_amount) || 0 }
        return { id: row.id, sourceId: row.id, income_type: row.income_type, ...line, stored }
      })
    )
  }, [isOpen, editRows])

  // Real-time document summary
  const summary = useMemo(() => computeWhtDocumentSummary(items), [items])

  const selectedVendorObj = useMemo(
    () => vendors.find((v) => v.id === vendorId || v.contact_id === vendorId),
    [vendors, vendorId]
  )

  const vendorOptions = useMemo(
    () =>
      vendors.map((v) => ({
        value: v.id,
        label: `${v.name || v.vendor_name}${v.tax_id ? ` (${v.tax_id})` : ''}`,
      })),
    [vendors]
  )

  const handleSelectVendor = (selectedVal) => {
    setVendorId(selectedVal)
    const v = vendors.find((x) => x.id === selectedVal)
    if (v) {
      const f = vendorFormFields(v)
      const resolvedName = f.name
      setVendorName(resolvedName)
      setVendorAddress(f.address)
      setVendorPostalCode(f.postalCode)
      setVendorTaxId(f.taxId)
      setVendorBranchNo(f.branchNo)
      setTaxType(resolveWhtTaxType(resolvedName, v.entity_type))
      setTaxTypePicked(false)
    }
  }

  const handleCustomVendorNameChange = (val) => {
    setVendorName(val)
    if (vendorId) setVendorId('')
    if (val.trim() && !taxTypePicked) setTaxType(resolveWhtTaxType(val))
  }

  const handleLineChange = (lineId, field, value) => {
    setItems((prev) =>
      prev.map((row) => {
        if (row.id !== lineId) return row
        if (field === 'income_type') {
          const matched = WHT_INCOME_TYPES.find((t) => t.label === value)
          return {
            ...row,
            income_type: value,
            income_base: value,
            income_spec: '',
            wht_rate: matched?.defaultRate ?? row.wht_rate,
            wht_rate_input: undefined, // back to showing the default rate of the new income type
          }
        }
        if (field === 'income_spec') {
          return { ...row, income_spec: value, income_type: applyIncomeSpec(row.income_base || row.income_type, value) }
        }
        return { ...row, [field]: value }
      })
    )
  }

  // rate is typed as text (wht_rate_input); wht_rate stays the number the summary and rows use
  const handleLineRateChange = (lineId, raw) =>
    setItems((prev) => prev.map((row) => (row.id === lineId ? { ...row, wht_rate_input: raw, wht_rate: parseWhtRate(raw).rate } : row)))

  const handleAddLine = () => {
    setItems((prev) => [...prev, createEmptyLine()])
  }

  const handleRemoveLine = (lineId) => {
    setItems((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== lineId) : prev))
  }

  const showToast = (msg) => {
    setToastMsg(msg)
    setTimeout(() => setToastMsg(''), 2600)
  }

  // one tax_records row per income line; the certificate is printed from the same rows
  const buildRows = (documentNo) => {
    const d = new Date(`${docDate}T00:00:00`)
    const date = Number.isNaN(d.getTime()) ? new Date() : d
    return buildWhtTaxRows(
      {
        tax_type: taxType || 'WHT_53',
        tax_month: date.getMonth() + 1,
        tax_year: date.getFullYear(),
        document_date: docDate,
        document_no: documentNo,
        vendor_tax_invoice_no: refDocNo.trim() || null,
        contact_id: selectedVendorObj?.contactId || selectedVendorObj?.id || vendorId || null,
        project_id: projectId || null,
        status: editRows?.[0].status || 'ดำเนินการแล้ว',
        income_description:
          [notes.trim(), internalNotes.trim() ? `[Internal: ${internalNotes.trim()}]` : ''].filter(Boolean).join(' ') || null,
        include_e_signature: includeESignature,
        recipient_name: vendorName.trim(),
        recipient_tax_id: vendorTaxId.replace(/\D/g, ''),
        recipient_branch: vendorBranchNo.trim() || '00000',
        recipient_address: `${vendorAddress.trim()}${vendorPostalCode ? ` ${vendorPostalCode}` : ''}`.trim() || null,
        wht_condition: whtCondition,
      },
      items,
      summary.lineResults
    )
  }

  const printRows = (rows) => onPrint?.(rows.map((r) => resolveWhtRow(r)), includeESignature)

  // returns false when nothing was saved and the form stays open
  const saveEdit = async (rows) => {
    const original = editRows.map(toEditRow)
    const { changes, books } = describeWhtChanges(original, rows)
    if (changes.length === 0) {
      setFormError('ยังไม่มีการแก้ไข')
      return false
    }
    const warn = books && original[0].journal_entry_id
    const ok = await confirmDialog(
      `${changes.join('\n')}${warn ? `\n\nเอกสารนี้ลงบัญชีแล้ว ${BOOKS_NOTE} ยอดภาษีอาจไม่ตรงกับบัญชี` : ''}`,
      { title: 'ยืนยันการแก้ไขเอกสาร', confirmLabel: 'บันทึกการแก้ไข', danger: Boolean(warn) }
    )
    if (!ok) return false
    const note = `${localToday()} แก้: ${changes.join('; ')}${warn ? ` (${BOOKS_NOTE})` : ''}`
    // one statement: all lines change together. select() reports a write blocked by RLS
    const { data, error } = await supabase.from('tax_records').upsert(mergeEditedRows(original, rows, note)).select('id')
    if (error) throw error
    if (!data?.length) throw new Error('บันทึกไม่สำเร็จ: ไม่มีสิทธิ์แก้ไข')
    return true
  }

  // a payment from a PO, an expense or a preparation already made its own document; false = the user stops here
  const confirmNoDuplicate = async (head) => {
    const paidRows = () => supabase
      .from('tax_records')
      .select('id, document_no, source_doc_no, document_date, tax_month, tax_year, contact_id, recipient_tax_id, recipient_name, party_name, base_amount, wht_amount, status, journal_entry_id')
      .like('tax_type', 'WHT%')
      .not('journal_entry_id', 'is', null)
      .neq('status', 'ยกเลิก')
    const ref = head.vendor_tax_invoice_no
    const [month, byRef] = await Promise.all([
      fetchAll(() => paidRows().eq('tax_year', head.tax_year).eq('tax_month', head.tax_month)),
      ref ? fetchAll(() => paidRows().ilike('source_doc_no', `%${ref.replace(/[\\%_]/g, '\\$&')}%`)) : { data: [], error: null },
    ])
    if (month.error || byRef.error) throw new Error('ตรวจเอกสารซ้ำไม่สำเร็จ ยังไม่ได้บันทึก กรุณาลองใหม่')
    const rows = [...new Map([...month.data, ...byRef.data].map((r) => [r.id, r])).values()]
    const found = findPaidWhtDuplicates(rows, head)
    if (!found.length) return true
    const lines = found.slice(0, 5).map((d) =>
      `• ${d.document_no}${d.source_doc_no ? ` จาก ${d.source_doc_no}` : ''} วันที่ ${formatThaiDate(d.document_date)} ฐาน ${baht(d.base)} ภาษี ${baht(d.wht)}`)
    if (found.length > 5) lines.push(`และอีก ${found.length - 5} ใบ`)
    return confirmDialog(
      `ระบบออกเอกสารหัก ณ ที่จ่ายจากการจ่ายเงินไว้แล้ว:\n${lines.join('\n')}\n\nถ้าเป็นการจ่ายครั้งเดียวกัน ภาษีจะถูกนับซ้ำ`,
      { title: 'อาจซ้ำกับที่จ่ายผ่านระบบแล้ว', confirmLabel: 'สร้างต่อ', cancelLabel: 'กลับไปตรวจสอบ', danger: true }
    )
  }

  const handleSave = async (mode = 'close') => {
    setFormError('')
    const badRate = items.map((row) => parseWhtRate(row.wht_rate_input ?? whtRateToInput(row.wht_rate))).find((p) => !p.ok)
    if (badRate) {
      setFormError(badRate.error)
      return
    }
    const cleanName = vendorName.trim()
    const cleanTaxId = vendorTaxId.replace(/\D/g, '')

    if (!cleanName) {
      setFormError('กรุณาเลือกผู้จำหน่าย หรือระบุชื่อผู้ถูกหัก ณ ที่จ่าย')
      return
    }
    if (!cleanTaxId || cleanTaxId.length !== 13) {
      setFormError('กรุณาระบุเลขประจำตัวผู้เสียภาษีให้ครบ 13 หลัก')
      return
    }
    if (!taxType) {
      setFormError('กรุณาเลือกแบบฟอร์มภาษี (ภ.ง.ด.1 / 2 / 3 / 53)')
      return
    }
    if (summary.grandTotal <= 0) {
      setFormError('กรุณาระบุจำนวนเงินในตารางรายการอย่างน้อย 1 รายการ (มากกว่า 0)')
      return
    }

    setSaving(true)
    setShowSaveMenu(false)
    try {
      // same definition of complete as the certificate and the RD file
      const missing = resolveWhtRow(buildRows(docNo)[0]).missing
      if (missing.length) throw new Error(`ข้อมูลผู้รับเงินไม่ครบ: ${missing.join(', ')}`)
      // shortcut: a number is used up when the insert after it fails; save through one RPC if gaps matter
      let finalDocNo = docNo
      if (!editRows) {
        if (!(await confirmNoDuplicate(buildRows(docNo)[0]))) return
        const { data, error: noErr } = await supabase.rpc('next_wht_doc_no', { p_date: docDate })
        if (noErr) throw noErr
        finalDocNo = data
      }
      const rows = buildRows(finalDocNo)
      if (editRows) {
        if (!(await saveEdit(rows))) return
      } else {
        const { error: insErr } = await supabase.from('tax_records').insert(rows)
        if (insErr) throw insErr
      }

      if (onSuccess) await onSuccess()

      if (mode === 'new') {
        resetForm(docDate)
        showToast(`บันทึก ${finalDocNo} เรียบร้อยแล้ว พร้อมสร้างเอกสารใหม่`)
      } else if (mode === 'print') {
        printRows(rows.filter((r) => r.status !== 'ยกเลิก'))
        onClose()
      } else {
        onClose()
      }
    } catch (err) {
      setFormError(err?.message || 'เกิดข้อผิดพลาดในการบันทึกเอกสารหัก ณ ที่จ่าย')
    } finally {
      setSaving(false)
    }
  }

  const handleShare = async () => {
    const text = `เอกสารหัก ณ ที่จ่าย ${docNo || '(ยังไม่ออกเลข)'} | ผู้ถูกหัก: ${vendorName || '-'} | ยอดฐานภาษี: ${baht(summary.taxableTotal)} บาท | ภาษีที่หัก: ${baht(summary.whtTotal)} บาท`
    try {
      await navigator.clipboard.writeText(text)
      showToast('คัดลอกข้อมูลสรุปเอกสารไปยังคลิปบอร์ดแล้ว')
    } catch {
      showToast('พร้อมแชร์ข้อมูลเอกสาร')
    }
  }

  const handleCancelDraft = async () => {
    setShowMoreMenu(false)
    if (await confirmDanger('ต้องการล้างข้อมูลและปิดหน้าต่างเอกสารนี้หรือไม่?')) {
      onClose()
    }
  }

  if (!isOpen) return null

  const taxIdClean = vendorTaxId.replace(/\D/g, '')
  const isTaxIdValid = taxIdClean.length === 13

  return (
    <Modal size="xl" className="overflow-hidden flex flex-col max-h-[95vh] text-sm">
        {/* ส่วนที่ 1: แถบหัวเอกสารและปุ่มจัดการ (Top Header & Action Bar) */}
        <div className="px-5 sm:px-6 pt-4 pb-3 border-b border-slate-200 bg-white shrink-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            {/* ด้านซ้าย: Document Identity */}
            <div>
              <div className="flex items-center gap-1.5 text-slate-600 font-semibold text-sm mb-0.5">
                <FileText className="h-3.5 w-3.5 text-[#00AEEF]" />
                <span>{editRows ? 'แก้ไขหัก ณ ที่จ่าย' : 'สร้างหัก ณ ที่จ่าย'}</span>
              </div>
              <div className="flex items-center gap-2 relative">
                <span className="text-xl font-bold text-[#0077A8] tracking-tight font-mono">
                  {docNo || 'ออกเลขเมื่อบันทึก'}
                </span>

                <button
                  type="button"
                  onClick={() => setShowHistoryPopover((v) => !v)}
                  className="p-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
                  title="ประวัติเอกสาร (Audit Log)"
                >
                  <History className="h-4 w-4" />
                </button>

                {showHistoryPopover && (
                  <div className="absolute left-0 top-9 z-30 w-72 rounded-lg border border-slate-200 bg-white shadow-lg p-3 text-xs text-slate-600">
                    <div className="font-bold text-slate-800 mb-1">ประวัติเอกสาร (Audit Log)</div>
                    <div>• รูปแบบเลขที่อัตโนมัติ: WT-YL-YYYYMMXXXX (ออกเมื่อบันทึก)</div>
                    <div>• สถานะปัจจุบัน: เอกสารใหม่ (รอดำเนินการ)</div>
                    <div>• วันที่เอกสาร: {docDate}</div>
                  </div>
                )}
              </div>
            </div>

            {/* ด้านขวาบน: Primary Actions */}
            <div className="flex flex-col items-end gap-2">
              <div className="flex items-center gap-2 relative">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2 font-semibold text-slate-700 cursor-pointer transition-colors"
                >
                  ปิดหน้าต่าง
                </button>

                {/* Split Button: บันทึกเอกสาร */}
                <div className="inline-flex rounded-md shadow-sm relative">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSave('close')}
                    className="rounded-l-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-4 py-2 font-semibold text-white cursor-pointer disabled:opacity-50 transition-colors"
                  >
                    {saving ? 'กำลังบันทึก...' : 'บันทึกเอกสาร'}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setShowSaveMenu((v) => !v)}
                    className="rounded-r-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] border-l border-white/30 px-2 py-2 text-white cursor-pointer disabled:opacity-50"
                    aria-label="ตัวเลือกการบันทึก"
                  >
                    <ChevronDown className="h-4 w-4" />
                  </button>

                  {showSaveMenu && (
                    <div className="absolute right-0 top-10 z-30 w-44 rounded-lg border border-slate-200 bg-white shadow-xl py-1 text-slate-700">
                      {!editRows && (
                        <button
                          type="button"
                          onClick={() => handleSave('new')}
                          className="w-full text-left px-3 py-2 hover:bg-slate-50 font-medium cursor-pointer"
                        >
                          บันทึกและสร้างใหม่
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleSave('print')}
                        className="w-full text-left px-3 py-2 hover:bg-slate-50 font-medium cursor-pointer"
                      >
                        บันทึกและพิมพ์
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* แถบเครื่องมือรอง (Document Tools) */}
              <div className="flex items-center gap-4 text-xs text-slate-600 relative pt-0.5">
                <button
                  type="button"
                  onClick={handleShare}
                  className="flex flex-col items-center gap-0.5 hover:text-[#00AEEF] cursor-pointer"
                >
                  <Share2 className="h-4 w-4" />
                  <span>แชร์</span>
                </button>
                <button
                  type="button"
                  onClick={() => printRows(buildRows(docNo))}
                  className="flex flex-col items-center gap-0.5 hover:text-[#00AEEF] cursor-pointer"
                >
                  <Printer className="h-4 w-4" />
                  <span>พิมพ์</span>
                </button>
                <button
                  type="button"
                  onClick={() => printRows(buildRows(docNo))}
                  className="flex flex-col items-center gap-0.5 hover:text-[#00AEEF] cursor-pointer"
                >
                  <Download className="h-4 w-4" />
                  <span>ดาวน์โหลด</span>
                </button>
                <div className={editRows ? 'hidden' : 'relative'}>
                  <button
                    type="button"
                    onClick={() => setShowMoreMenu((v) => !v)}
                    className="flex flex-col items-center gap-0.5 hover:text-[#00AEEF] cursor-pointer"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                    <span>เพิ่มเติม</span>
                  </button>
                  {showMoreMenu && (
                    <div className="absolute right-0 top-10 z-30 w-40 rounded-lg border border-slate-200 bg-white shadow-xl py-1 text-slate-700">
                      <button
                        type="button"
                        onClick={handleCancelDraft}
                        className="w-full flex items-center gap-2 px-3 py-2 hover:bg-rose-50 text-rose-600 cursor-pointer"
                      >
                        <Ban className="h-3.5 w-3.5" />
                        <span>ยกเลิกเอกสาร</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Scrollable Document Body */}
        <div className="overflow-y-auto p-5 sm:p-6 space-y-5 flex-1 bg-white">
          {toastMsg && (
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-emerald-700 font-semibold">
              {toastMsg}
            </div>
          )}

          {formError && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-rose-700 font-semibold flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* ส่วนที่ 2: ข้อมูลผู้ถูกหัก ณ ที่จ่าย และสรุปยอดด่วน (50% / 50%) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {/* คอลัมน์ซ้าย: ข้อมูลผู้จำหน่าย */}
            <div className="space-y-2.5">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  ชื่อผู้จำหน่าย <span className="text-rose-500">*</span>
                </label>
                <div className="space-y-1.5">
                  <SearchableSelect
                    value={vendorId}
                    onChange={handleSelectVendor}
                    options={vendorOptions}
                    placeholder="เลือกผู้จำหน่าย หรือพิมพ์ชื่อใหม่ด้านล่าง..."
                  />
                  <input
                    type="text"
                    value={vendorName}
                    onChange={(e) => handleCustomVendorNameChange(e.target.value)}
                    placeholder="หรือพิมพ์ชื่อผู้จำหน่าย / ผู้รับเงินใหม่เพื่อสร้างทันที"
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-[#00AEEF] outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">ที่อยู่</label>
                <textarea
                  rows={2}
                  value={vendorAddress}
                  onChange={(e) => setVendorAddress(e.target.value)}
                  placeholder="รายละเอียดที่อยู่"
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-[#00AEEF] outline-none resize-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-2">
                <input
                  type="text"
                  value={vendorPostalCode}
                  onChange={(e) => setVendorPostalCode(e.target.value.replace(/\D/g, '').slice(0, 5))}
                  placeholder="รหัสไปรษณีย์"
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-[#00AEEF] outline-none"
                />
                <div className="relative">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={13}
                    value={vendorTaxId}
                    onChange={(e) => setVendorTaxId(e.target.value.replace(/\D/g, '').slice(0, 13))}
                    placeholder="เลขประจำตัวผู้เสียภาษี (13 หลัก) *"
                    className={`w-full rounded-md border px-3 py-1.5 text-sm font-mono outline-none ${
                      vendorTaxId && !isTaxIdValid
                        ? 'border-amber-400 focus:border-amber-500'
                        : 'border-slate-300 focus:border-[#00AEEF]'
                    }`}
                  />
                  {vendorTaxId && (
                    <span
                      className={`absolute right-2.5 top-1.5 text-xs font-semibold ${
                        isTaxIdValid ? 'text-emerald-600' : 'text-amber-600'
                      }`}
                    >
                      {taxIdClean.length}/13 หลัก
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  maxLength={5}
                  value={vendorBranchNo}
                  onChange={(e) => setVendorBranchNo(e.target.value.replace(/\D/g, '').slice(0, 5))}
                  placeholder="สำนักงาน/สาขาเลขที่ (เช่น 00000)"
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm font-mono focus:border-[#00AEEF] outline-none"
                />
              </div>
            </div>

            {/* คอลัมน์ขวา: ตัวเลขสรุป Real-time และวันที่ */}
            <div className="lg:pl-12 space-y-4">
              <div>
                <div className="text-xs font-semibold text-slate-600">จำนวนเงิน (ไม่รวมภาษี)</div>
                <div className="text-3xl font-light tabular-nums text-slate-800 tracking-tight mt-0.5">
                  {baht(summary.preVatTotal)}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-slate-600">ภาษีที่หัก</div>
                <div className="text-3xl font-light tabular-nums text-[#00AEEF] tracking-tight mt-0.5">
                  {baht(summary.whtTotal)}
                </div>
              </div>

              <div className="pt-2 space-y-2.5 max-w-sm">
                <div className="grid grid-cols-3 items-center gap-2">
                  <label className="font-semibold text-slate-700">วันที่:</label>
                  <input
                    type="date"
                    value={docDate}
                    onChange={(e) => setDocDate(e.target.value)}
                    className="col-span-2 rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-[#00AEEF] outline-none"
                  />
                </div>

                <div className="grid grid-cols-3 items-center gap-2">
                  <label className="text-slate-500">เลขที่อ้างอิง:</label>
                  <input
                    type="text"
                    value={refDocNo}
                    onChange={(e) => setRefDocNo(e.target.value)}
                    placeholder="EXP / INV (ถ้ามี)"
                    className="col-span-2 rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-[#00AEEF] outline-none"
                  />
                </div>

                {projects.length > 0 && (
                  <div className="grid grid-cols-3 items-center gap-2">
                    <label className="text-slate-500">โครงการ:</label>
                    <div className="col-span-2">
                      <SearchableSelect
                        size="sm"
                        value={projectId}
                        onChange={setProjectId}
                        options={projects.map((p) => ({
                          value: p.id,
                          label: `${p.project_code} - ${p.project_name}`,
                        }))}
                        placeholder="พิมพ์ค้นหา หรือเลือกโครงการ..."
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ส่วนที่ 3: เลือกแบบฟอร์มและตารางรายการเงินได้ */}
          <div className="space-y-3 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-3">
              <label className="font-semibold text-slate-700 w-20">
                แบบฟอร์ม: <span className="text-rose-500">*</span>
              </label>
              <Select
                value={taxType}
                onChange={(e) => { setTaxType(e.target.value); setTaxTypePicked(Boolean(e.target.value)) }}
                className="w-56 rounded-md border border-slate-300 px-3 py-1.5 text-sm bg-white font-semibold text-slate-800 focus:border-[#00AEEF] outline-none"
              >
                {FORM_OPTIONS.map((opt) => (
                  <option key={opt.id || 'empty'} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </Select>
              <label className="font-semibold text-slate-700">เงื่อนไข:</label>
              <Select
                value={whtCondition}
                onChange={(e) => setWhtCondition(Number(e.target.value))}
                aria-label="เงื่อนไขการหักภาษี"
                className="rounded-md border border-slate-300 px-3 py-1.5 text-sm bg-white font-semibold text-slate-800 focus:border-[#00AEEF] outline-none"
              >
                <option value={1}>หัก ณ ที่จ่าย</option>
                <option value={2}>ออกให้ตลอดไป</option>
                <option value={3}>ออกให้ครั้งเดียว</option>
              </Select>
              <span className="text-xs text-slate-400">
                ระบบเลือก ภ.ง.ด.3 (บุคคลธรรมดา) หรือ ภ.ง.ด.53 (นิติบุคคล) ให้อัตโนมัติตามชื่อผู้จำหน่าย
              </span>
            </div>

            {/* ตารางรายการเงินได้ */}
            <div className="rounded-lg border border-slate-200 overflow-x-auto">
              <table className="w-full min-w-[760px] text-left border-collapse">
                <thead className="erp-thead">
                  <tr>
                    <th className="py-2 px-3 w-14 text-center">ลำดับ</th>
                    <th className="py-2 px-3">ประเภทเงินได้ที่จ่าย</th>
                    <th className="py-2 px-3 w-36 text-center">อัตราภาษีที่หัก</th>
                    <th className="py-2 px-3 w-40 text-right">จำนวนเงิน</th>
                    <th className="py-2 px-3 w-52">ภาษีมูลค่าเพิ่ม</th>
                    <th className="py-2 px-2 w-10 text-center"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {items.map((row, idx) => (
                    <tr key={row.id} className="erp-input-row hover:bg-slate-50/70">
                      <td className="py-1.5 px-3 text-center text-slate-600 font-semibold">{idx + 1}</td>
                      <td className="py-1.5 px-3">
                        <SearchableSelect
                          size="sm"
                          allowCustom
                          value={row.income_type}
                          onChange={(val) => handleLineChange(row.id, 'income_type', val)}
                          onCustomChange={(txt) => handleLineChange(row.id, 'income_type', txt)}
                          options={WHT_INCOME_TYPES.map((t) => ({
                            value: t.label,
                            label: t.label,
                          }))}
                          placeholder="พิมพ์ค้นหา หรือระบุประเภทเงินได้..."
                        />
                        {needsIncomeSpec(row.income_base) && (
                          <input
                            value={row.income_spec || ''}
                            onChange={(e) => handleLineChange(row.id, 'income_spec', e.target.value)}
                            placeholder="ระบุรายละเอียดประเภทเงินได้"
                            aria-label="ระบุรายละเอียดประเภทเงินได้"
                            className="mt-1.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm focus:border-[#00AEEF] outline-none"
                          />
                        )}
                      </td>
                      <td className="py-1.5 px-3">
                        <WhtRateInput
                          value={row.wht_rate_input ?? whtRateToInput(row.wht_rate)}
                          onChange={(raw) => handleLineRateChange(row.id, raw)}
                          className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 pr-8 text-sm text-center font-semibold bg-white focus:border-[#00AEEF] outline-none"
                        />
                      </td>
                      <td className="py-1.5 px-3">
                        <CurrencyInput
                          value={row.amount}
                          onChange={(val) => handleLineChange(row.id, 'amount', val)}
                          placeholder="0.00"
                          className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-right font-mono tabular-nums focus:border-[#00AEEF] outline-none"
                        />
                      </td>
                      <td className="py-1.5 px-3">
                        <Select
                          value={row.vat_type}
                          onChange={(e) => handleLineChange(row.id, 'vat_type', e.target.value)}
                          className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm bg-white focus:border-[#00AEEF] outline-none"
                        >
                          {WHT_VAT_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </Select>
                      </td>
                      <td className="py-1.5 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveLine(row.id)}
                          disabled={items.length <= 1}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-30 cursor-pointer"
                          title="ลบแถว"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <button
                type="button"
                onClick={handleAddLine}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#00AEEF] bg-sky-50/70 hover:bg-sky-100 px-3 py-1.5 text-sm font-semibold text-[#0077A8] cursor-pointer transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>เพิ่มแถวรายการ</span>
              </button>
            </div>
          </div>

          {/* ส่วนที่ 4: ท้ายเอกสารและสรุปยอดชำระ 6 บรรทัด (55% / 45%) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-3 border-t border-slate-200 items-start">
            {/* ซ้าย 55% (7 cols) */}
            <div className="lg:col-span-7 space-y-3">
              <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeESignature}
                  onChange={(e) => setIncludeESignature(e.target.checked)}
                  className="rounded border-slate-300 text-[#00AEEF] focus:ring-[#00AEEF]"
                />
                <span>ลายเซ็นอิเล็กทรอนิกส์และตรายาง</span>
              </label>

              <div className="space-y-2">
                <CollapsibleDetailField value={notes} onChange={setNotes} addLabel="เพิ่มหมายเหตุ (แสดงบน 50 ทวิ)" editLabel="หมายเหตุ" rows={3} />
                <CollapsibleDetailField value={internalNotes} onChange={setInternalNotes} addLabel="เพิ่มโน้ตภายในบริษัท" editLabel="โน้ตภายในบริษัท" rows={3} />
              </div>
            </div>

            {/* ขวา 45% (5 cols): ตารางสรุปยอดเงิน 6 บรรทัด */}
            <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-2">
              <div className="flex justify-between text-[#0077A8]">
                <span>จำนวนเงินที่ไม่มี/ยกเว้นภาษี</span>
                <span className="tabular-nums font-medium text-slate-800">{baht(summary.exemptTotal)}</span>
              </div>
              <div className="flex justify-between text-[#0077A8]">
                <span>จำนวนเงินที่คำนวณภาษี</span>
                <span className="tabular-nums font-medium text-slate-800">{baht(summary.taxableTotal)}</span>
              </div>
              <div className="flex justify-between text-[#0077A8]">
                <span>ภาษีมูลค่าเพิ่ม 7%</span>
                <span className="tabular-nums font-medium text-slate-800">{baht(summary.vatTotal)}</span>
              </div>
              <div className="flex justify-between text-[#0077A8] border-t border-slate-200 pt-2 font-semibold">
                <span>จำนวนเงิน</span>
                <span className="tabular-nums text-slate-900">{baht(summary.grandTotal)}</span>
              </div>
              <div className="flex justify-between text-[#0077A8] font-semibold">
                <span>ภาษีที่หัก</span>
                <span className="tabular-nums text-[#68B92E]">{baht(summary.whtTotal)}</span>
              </div>
              <div className="flex justify-between items-baseline border-t border-slate-300 pt-2 font-bold text-[#0077A8] text-sm">
                <span>ยอดชำระ</span>
                <span className="tabular-nums text-base text-slate-900">{baht(summary.netPayable)}</span>
              </div>
            </div>
          </div>
        </div>
    </Modal>
  )
}
