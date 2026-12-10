import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import { confirmDanger } from '../../lib/confirmDialog'
import { vendorFormFields } from '../../lib/contactsUtils'
import { useState, useEffect, useMemo } from 'react'
import { localToday } from '../../lib/dates'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import SearchableSelect from '../../components/SearchableSelect'
import CurrencyInput from '../../components/CurrencyInput'
import {
  WHT_INCOME_TYPES,
  applyIncomeSpec,
  needsIncomeSpec,
  WHT_VAT_TYPE_OPTIONS,
  generateWtDocNo,
  resolveWhtTaxType,
  computeWhtDocumentSummary,
} from '../../lib/whtUtils'
import {
  FileText,
  Pencil,
  History,
  ChevronDown,
  Share2,
  Printer,
  Download,
  MoreHorizontal,
  Plus,
  Trash2,
  Check,
  Copy,
  Ban,
  AlertCircle,
} from 'lucide-react'
import Modal from '../../components/common/Modal'

const FORM_OPTIONS = [
  { value: '', label: '-- กรุณาเลือก --', formCode: '' },
  { value: 'WHT_1', label: 'ภ.ง.ด.1', formCode: 'PND1' },
  { value: 'WHT_2', label: 'ภ.ง.ด.2', formCode: 'PND2' },
  { value: 'WHT_3', label: 'ภ.ง.ด.3', formCode: 'PND3' },
  { value: 'WHT_53', label: 'ภ.ง.ด.53', formCode: 'PND53' },
]

const WHT_RATE_OPTIONS = [1, 2, 3, 5, 10, 15]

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
  initialData = null,
}) {
  const today = localToday()

  // Header & Document State
  const [docNo, setDocNo] = useState(() => generateWtDocNo(today))
  const [editingDocNo, setEditingDocNo] = useState(false)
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
    setDocNo(generateWtDocNo(nextDate))
    setEditingDocNo(false)
    setDocDate(nextDate)
    setVendorId('')
    setVendorName('')
    setVendorAddress('')
    setVendorPostalCode('')
    setVendorTaxId('')
    setVendorBranchNo('00000')
    setTaxType('')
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
    if (initialData) {
      setDocNo(initialData.document_no || generateWtDocNo(initialData.document_date || today))
      setDocDate(initialData.document_date || today)
      setVendorId(initialData.contact_id || '')
      setVendorName(initialData.recipient_name || initialData.resolved_name || '')
      setVendorAddress(initialData.recipient_address || initialData.resolved_address || '')
      setVendorPostalCode(initialData.vendor_postal_code || '')
      setVendorTaxId(initialData.recipient_tax_id || initialData.resolved_tax_id || '')
      setVendorBranchNo(initialData.vendor_branch_no || '00000')
      setTaxType(initialData.tax_type || 'WHT_53')
      setProjectId(initialData.project_id || '')
      setRefDocNo(initialData.vendor_tax_invoice_no || '')
      setItems([
        {
          id: `${Date.now()}_init`,
          income_type: initialData.income_type || WHT_INCOME_TYPES[0].label,
          wht_rate: Number(initialData.wht_rate || 3),
          amount: String(initialData.base_amount || ''),
          vat_type: Number(initialData.vat_amount || 0) > 0 ? 'exclude' : 'none',
        },
      ])
      setIncludeESignature(initialData.include_e_signature !== false)
      setNotes(initialData.income_description || '')
      setInternalNotes('')
    } else {
      resetForm(today)
    }
  }, [isOpen, initialData])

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
    }
  }

  const handleCustomVendorNameChange = (val) => {
    setVendorName(val)
    if (vendorId) setVendorId('')
    if (val.trim()) {
      setTaxType((prev) => prev || resolveWhtTaxType(val))
    }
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
          }
        }
        if (field === 'income_spec') {
          return { ...row, income_spec: value, income_type: applyIncomeSpec(row.income_base || row.income_type, value) }
        }
        return { ...row, [field]: value }
      })
    )
  }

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

  const buildPrintRowPreview = (savedDocNo) => ({
    document_no: savedDocNo || docNo,
    document_date: docDate,
    tax_type: taxType || 'WHT_53',
    resolved_name: vendorName.trim() || 'ผู้รับเงินทั่วไป',
    resolved_tax_id: vendorTaxId.trim() || '-',
    resolved_address: `${vendorAddress.trim()}${vendorPostalCode ? ` ${vendorPostalCode}` : ''}`.trim() || '-',
    income_type: items.map((i) => i.income_type).filter(Boolean).join(', '),
    base_amount: summary.taxableTotal,
    wht_rate: items[0]?.wht_rate || 3,
    wht_amount: summary.whtTotal,
    include_e_signature: includeESignature,
    income_description: notes.trim() || null,
  })

  const handleSave = async (mode = 'close') => {
    setFormError('')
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
      const finalDocNo = docNo.trim() || generateWtDocNo(docDate)
      const d = new Date(`${docDate}T00:00:00`)
      const taxMonth = Number.isNaN(d.getTime()) ? new Date().getMonth() + 1 : d.getMonth() + 1
      const taxYear = Number.isNaN(d.getTime()) ? new Date().getFullYear() : d.getFullYear()
      const formOption = FORM_OPTIONS.find((f) => f.value === taxType) || FORM_OPTIONS[4]

      // 1) Save Header + Detail to withholding_taxes & withholding_tax_items (if migrated)
      const headerPayload = {
        document_no: finalDocNo,
        document_date: docDate,
        contact_id: selectedVendorObj?.contact_id || selectedVendorObj?.id || null,
        vendor_name: cleanName,
        vendor_address: vendorAddress.trim() || null,
        vendor_postal_code: vendorPostalCode.trim() || null,
        vendor_tax_id: cleanTaxId,
        vendor_branch_no: vendorBranchNo.trim() || '00000',
        tax_form_type: formOption.formCode || 'PND53',
        project_id: projectId || null,
        ref_doc_no: refDocNo.trim() || null,
        exempt_amount: summary.exemptTotal,
        taxable_amount: summary.taxableTotal,
        vat_amount: summary.vatTotal,
        total_amount: summary.grandTotal,
        wht_amount: summary.whtTotal,
        net_payable: summary.netPayable,
        include_e_signature: includeESignature,
        notes: notes.trim() || null,
        internal_notes: internalNotes.trim() || null,
        status: 'ดำเนินการแล้ว',
      }

      const { data: wtHeader, error: wtErr } = await supabase
        .from('withholding_taxes')
        .insert(headerPayload)
        .select('id')
        .single()

      if (!wtErr && wtHeader?.id) {
        const linePayloads = items
          .map((item, idx) => {
            const calc = summary.lineResults[idx]
            if (!calc || calc.amount <= 0) return null
            return {
              wht_id: wtHeader.id,
              line_order: idx + 1,
              income_type: item.income_type,
              wht_rate: Number(item.wht_rate) || 0,
              amount: calc.amount,
              vat_type: item.vat_type,
              vat_amount: calc.vatAmount,
              wht_line_amount: calc.whtLineAmount,
            }
          })
          .filter(Boolean)

        if (linePayloads.length > 0) {
          const { error: itemsErr } = await supabase.from('withholding_tax_items').insert(linePayloads)
          if (itemsErr) {
            await supabase.from('withholding_tax_items').delete().eq('wht_id', wtHeader.id)
            await supabase.from('withholding_taxes').delete().eq('id', wtHeader.id)
            throw itemsErr
          }
        }
      }

      // 2) Sync summary record into tax_records so WithholdingTaxPage / TaxReportsPage stay unified
      const combinedIncomeLabel =
        items.length === 1
          ? items[0].income_type
          : `${items[0].income_type} (+${items.length - 1} รายการ)`
      const weightedRate =
        summary.taxableTotal > 0
          ? Math.round((summary.whtTotal / summary.taxableTotal) * 10000) / 100
          : Number(items[0]?.wht_rate || 3)

      let taxPayload = {
        tax_type: taxType,
        tax_month: taxMonth,
        tax_year: taxYear,
        document_date: docDate,
        document_no: finalDocNo,
        vendor_tax_invoice_no: refDocNo.trim() || null,
        contact_id: selectedVendorObj?.contact_id || selectedVendorObj?.id || null,
        project_id: projectId || null,
        base_amount: summary.taxableTotal,
        vat_amount: summary.vatTotal,
        wht_rate: weightedRate,
        wht_amount: summary.whtTotal,
        status: 'ดำเนินการแล้ว',
        income_type: combinedIncomeLabel,
        income_description:
          [notes.trim(), internalNotes.trim() ? `[Internal: ${internalNotes.trim()}]` : '']
            .filter(Boolean)
            .join(' ') || null,
        include_e_signature: includeESignature,
        recipient_name: cleanName,
        recipient_tax_id: cleanTaxId,
        recipient_address: `${vendorAddress.trim()}${vendorPostalCode ? ` ${vendorPostalCode}` : ''}`.trim() || null,
      }

      for (let attempt = 0; attempt < 8; attempt++) {
        const { error: insErr } = await supabase.from('tax_records').insert(taxPayload)
        if (!insErr) break
        const colMatch =
          insErr?.message?.match(/column "(.*?)" of relation "tax_records" does not exist/i) ||
          insErr?.message?.match(/Could not find the '(.*?)' column of 'tax_records'/i)
        if (colMatch && colMatch[1]) {
          delete taxPayload[colMatch[1]]
          continue
        }
        throw insErr
      }

      if (onSuccess) await onSuccess()

      if (mode === 'new') {
        resetForm(docDate)
        showToast(`บันทึก ${finalDocNo} เรียบร้อยแล้ว พร้อมสร้างเอกสารใหม่`)
      } else if (mode === 'print') {
        if (onPrint) onPrint(buildPrintRowPreview(finalDocNo), includeESignature)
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
    const text = `เอกสารหัก ณ ที่จ่าย ${docNo} | ผู้ถูกหัก: ${vendorName || '-'} | ยอดฐานภาษี: ${baht(summary.taxableTotal)} บาท | ภาษีที่หัก: ${baht(summary.whtTotal)} บาท`
    try {
      await navigator.clipboard.writeText(text)
      showToast('คัดลอกข้อมูลสรุปเอกสารไปยังคลิปบอร์ดแล้ว')
    } catch {
      showToast('พร้อมแชร์ข้อมูลเอกสาร')
    }
  }

  const handleDuplicate = () => {
    setDocNo(generateWtDocNo(docDate))
    setShowMoreMenu(false)
    showToast('ทำสำเนาและออกเลขที่เอกสารใหม่แล้ว')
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
                <span>สร้างหัก ณ ที่จ่าย</span>
              </div>
              <div className="flex items-center gap-2 relative">
                {editingDocNo ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={docNo}
                      onChange={(e) => setDocNo(e.target.value.toUpperCase())}
                      onBlur={() => setEditingDocNo(false)}
                      onKeyDown={(e) => e.key === 'Enter' && setEditingDocNo(false)}
                      autoFocus
                      className="rounded-md border border-[#00AEEF] px-2 py-0.5 text-lg font-bold text-[#0077A8] font-mono outline-none w-44"
                    />
                    <button
                      type="button"
                      onClick={() => setEditingDocNo(false)}
                      className="p-1 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                      title="ยืนยันเลขที่เอกสาร"
                    >
                      <Check className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <span className="text-xl font-bold text-[#0077A8] tracking-tight font-mono">
                    {docNo}
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => setEditingDocNo((v) => !v)}
                  className="p-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
                  title="แก้ไขเลขที่เอกสาร"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>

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
                    <div>• รูปแบบเลขที่อัตโนมัติ: WTYYYYMMXXXX</div>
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
                      <button
                        type="button"
                        onClick={() => handleSave('new')}
                        className="w-full text-left px-3 py-2 hover:bg-slate-50 font-medium cursor-pointer"
                      >
                        บันทึกและสร้างใหม่
                      </button>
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
                  onClick={() => onPrint && onPrint(buildPrintRowPreview(docNo), includeESignature)}
                  className="flex flex-col items-center gap-0.5 hover:text-[#00AEEF] cursor-pointer"
                >
                  <Printer className="h-4 w-4" />
                  <span>พิมพ์</span>
                </button>
                <button
                  type="button"
                  onClick={() => onPrint && onPrint(buildPrintRowPreview(docNo), includeESignature)}
                  className="flex flex-col items-center gap-0.5 hover:text-[#00AEEF] cursor-pointer"
                >
                  <Download className="h-4 w-4" />
                  <span>ดาวน์โหลด</span>
                </button>
                <div className="relative">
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
                        onClick={handleDuplicate}
                        className="w-full flex items-center gap-2 px-3 py-2 hover:bg-slate-50 cursor-pointer"
                      >
                        <Copy className="h-3.5 w-3.5 text-slate-500" />
                        <span>ทำสำเนา</span>
                      </button>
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
              <select
                value={taxType}
                onChange={(e) => setTaxType(e.target.value)}
                className="w-56 rounded-md border border-slate-300 px-3 py-1.5 text-sm bg-white font-semibold text-slate-800 focus:border-[#00AEEF] outline-none"
              >
                {FORM_OPTIONS.map((opt) => (
                  <option key={opt.value || 'empty'} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <span className="text-xs text-slate-400">
                ระบบเลือก ภ.ง.ด.3 (บุคคลธรรมดา) หรือ ภ.ง.ด.53 (นิติบุคคล) ให้อัตโนมัติตามชื่อผู้จำหน่าย
              </span>
            </div>

            {/* ตารางรายการเงินได้ */}
            <div className="rounded-lg border border-slate-200 overflow-x-auto">
              <table className="w-full min-w-[760px] text-left border-collapse">
                <thead className="erp-thead">
                  <tr>
                    <th className="py-2.5 px-3 w-14 text-center">ลำดับ</th>
                    <th className="py-2.5 px-3">ประเภทเงินได้ที่จ่าย</th>
                    <th className="py-2.5 px-3 w-36 text-center">อัตราภาษีที่หัก</th>
                    <th className="py-2.5 px-3 w-40 text-right">จำนวนเงิน</th>
                    <th className="py-2.5 px-3 w-52">ภาษีมูลค่าเพิ่ม</th>
                    <th className="py-2.5 px-2 w-10 text-center"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {items.map((row, idx) => (
                    <tr key={row.id} className="hover:bg-slate-50/70">
                      <td className="py-2 px-3 text-center text-slate-600 font-semibold">{idx + 1}</td>
                      <td className="py-2 px-3">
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
                      <td className="py-2 px-3">
                        <select
                          value={row.wht_rate}
                          onChange={(e) => handleLineChange(row.id, 'wht_rate', Number(e.target.value))}
                          className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-center font-semibold bg-white focus:border-[#00AEEF] outline-none"
                        >
                          {WHT_RATE_OPTIONS.map((rate) => (
                            <option key={rate} value={rate}>
                              {rate}%
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-3">
                        <CurrencyInput
                          value={row.amount}
                          onChange={(val) => handleLineChange(row.id, 'amount', val)}
                          placeholder="0.00"
                          className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-right font-mono tabular-nums focus:border-[#00AEEF] outline-none"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <select
                          value={row.vat_type}
                          onChange={(e) => handleLineChange(row.id, 'vat_type', e.target.value)}
                          className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm bg-white focus:border-[#00AEEF] outline-none"
                        >
                          {WHT_VAT_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-2 text-center">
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
