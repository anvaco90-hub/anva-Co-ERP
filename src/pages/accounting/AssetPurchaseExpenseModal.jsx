import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../../lib/supabase'
import { ensureLegacyVendorId } from '../../lib/contactsSync'
import { baht } from '../../lib/projects'
import { uploadFile } from '../../lib/files'
import {
  DEFAULT_ASSET_CATEGORIES,
  generateAssetCode,
} from '../../lib/assetManagementUtils'
import {
  calcDueDateFromCredit,
  calcExpenseLineTotal,
  computeExpenseTotals,
} from '../../lib/expenseFormUtils'
import SearchableSelect from '../../components/SearchableSelect'
import CurrencyInput from '../../components/CurrencyInput'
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
  Image as ImageIcon,
  CreditCard,
  Receipt,
} from 'lucide-react'

const CREDIT_OPTIONS = [0, 7, 15, 30, 45, 60, 90]
const WHT_RATE_OPTIONS = [1, 2, 3, 5]

const generateExpDocNo = (dateStr) => {
  const ym = String(dateStr || '').replace(/-/g, '').slice(0, 6) || new Date().toISOString().slice(0, 7).replace('-', '')
  const rand = Math.floor(1000 + Math.random() * 9000)
  return `EXP${ym}${rand}`
}

const createEmptyAssetRow = (defaultCategory) => ({
  id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  description: '',
  category_name: defaultCategory || '',
  quantity: 1,
  unit: 'เครื่อง',
  unit_price: '',
  discount_pct: 0,
})

export default function AssetPurchaseExpenseModal({
  isOpen,
  onClose,
  onSuccess,
  vendors = [],
  projects = [],
  categories = DEFAULT_ASSET_CATEGORIES,
}) {
  const today = new Date().toISOString().slice(0, 10)
  const defaultCat = categories[0]?.name || DEFAULT_ASSET_CATEGORIES[0].name

  // Header
  const [expenseNo, setExpenseNo] = useState(() => generateExpDocNo(today))
  const [editingDocNo, setEditingDocNo] = useState(false)
  const [expenseDate, setExpenseDate] = useState(today)
  const [creditDays, setCreditDays] = useState(0)
  const [dueDate, setDueDate] = useState(today)
  const [showHistoryPopover, setShowHistoryPopover] = useState(false)

  // Vendor
  const [vendorId, setVendorId] = useState('')
  const [vendorName, setVendorName] = useState('')
  const [vendorAddress, setVendorAddress] = useState('')
  const [vendorPostalCode, setVendorPostalCode] = useState('')
  const [vendorTaxId, setVendorTaxId] = useState('')
  const [vendorBranchNo, setVendorBranchNo] = useState('00000')

  // Middle Row
  const [projectId, setProjectId] = useState('')
  const [refDocNo, setRefDocNo] = useState('')
  const [priceType, setPriceType] = useState('exclude_vat') // 'exclude_vat' | 'include_vat'
  const [headerDesc, setHeaderDesc] = useState('')

  // Items (default 3 rows matching screenshot)
  const [items, setItems] = useState(() => [
    createEmptyAssetRow(''),
    createEmptyAssetRow(''),
    createEmptyAssetRow(''),
  ])

  // Footer Notes & Tax
  const [notes, setNotes] = useState('')
  const [internalNotes, setInternalNotes] = useState('')
  const [vatEnabled, setVatEnabled] = useState(true)
  const [whtEnabled, setWhtEnabled] = useState(false)
  const [whtRate, setWhtRate] = useState(3)

  // Attachments
  const [generalAttachments, setGeneralAttachments] = useState([])
  const [financeAttachments, setFinanceAttachments] = useState([])
  const [uploading, setUploading] = useState(false)

  // Bottom Tabs: Payment & Tax Invoice
  const [bottomTab, setBottomTab] = useState('payment') // 'payment' | 'tax_invoice'
  const [recordPaymentNow, setRecordPaymentNow] = useState(false)
  const [paymentChannel, setPaymentChannel] = useState('โอนเงินผ่านธนาคาร')
  const [paymentDate, setPaymentDate] = useState(today)
  const [taxInvoiceNo, setTaxInvoiceNo] = useState('')
  const [taxInvoiceDate, setTaxInvoiceDate] = useState(today)

  // UI
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [toastMsg, setToastMsg] = useState('')
  const [showSaveMenu, setShowSaveMenu] = useState(false)
  const [showMoreMenu, setShowMoreMenu] = useState(false)

  const resetForm = (nextDate = today) => {
    setExpenseNo(generateExpDocNo(nextDate))
    setEditingDocNo(false)
    setExpenseDate(nextDate)
    setCreditDays(0)
    setDueDate(nextDate)
    setVendorId('')
    setVendorName('')
    setVendorAddress('')
    setVendorPostalCode('')
    setVendorTaxId('')
    setVendorBranchNo('00000')
    setProjectId('')
    setRefDocNo('')
    setPriceType('exclude_vat')
    setHeaderDesc('')
    setItems([createEmptyAssetRow(''), createEmptyAssetRow(''), createEmptyAssetRow('')])
    setNotes('')
    setInternalNotes('')
    setVatEnabled(true)
    setWhtEnabled(false)
    setWhtRate(3)
    setGeneralAttachments([])
    setFinanceAttachments([])
    setBottomTab('payment')
    setRecordPaymentNow(false)
    setPaymentChannel('โอนเงินผ่านธนาคาร')
    setPaymentDate(nextDate)
    setTaxInvoiceNo('')
    setTaxInvoiceDate(nextDate)
    setFormError('')
    setShowSaveMenu(false)
    setShowMoreMenu(false)
  }

  useEffect(() => {
    if (isOpen) resetForm(today)
  }, [isOpen])

  useEffect(() => {
    setDueDate(calcDueDateFromCredit(expenseDate, creditDays))
  }, [expenseDate, creditDays])

  const totals = useMemo(
    () =>
      computeExpenseTotals({
        items,
        priceType,
        vatEnabled,
        whtEnabled,
        whtRate,
      }),
    [items, priceType, vatEnabled, whtEnabled, whtRate]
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
      setVendorName(v.name || v.vendor_name || '')
      setVendorAddress(v.address || '')
      setVendorPostalCode(v.postal_code || '')
      setVendorTaxId((v.tax_id || '').replace(/\D/g, '').slice(0, 13))
      setVendorBranchNo(v.branch_no || '00000')
    }
  }

  const handleRowChange = (rowId, field, value) => {
    setItems((prev) => prev.map((r) => (r.id === rowId ? { ...r, [field]: value } : r)))
  }

  const handleUpload = async (files, target) => {
    const current = target === 'general' ? generalAttachments : financeAttachments
    const remaining = Math.max(0, 10 - current.length)
    const arr = Array.from(files || []).slice(0, remaining)
    if (arr.length === 0) return
    setUploading(true)
    try {
      const list = []
      for (const f of arr) {
        try {
          const res = await uploadFile(f, 'delivery-notes')
          list.push({ name: f.name, url: res?.r2Key || res?.url || f.name })
        } catch {
          list.push({ name: f.name, url: f.name })
        }
      }
      if (target === 'general') {
        setGeneralAttachments((prev) => [...prev, ...list].slice(0, 10))
      } else {
        setFinanceAttachments((prev) => [...prev, ...list].slice(0, 10))
      }
    } finally {
      setUploading(false)
    }
  }

  const showToast = (msg) => {
    setToastMsg(msg)
    setTimeout(() => setToastMsg(''), 2600)
  }

  const insertWithFallback = async (table, payloadOrArray) => {
    const isArr = Array.isArray(payloadOrArray)
    let current = isArr ? payloadOrArray.map((x) => ({ ...x })) : { ...payloadOrArray }
    for (let attempt = 0; attempt < 14; attempt++) {
      const q = supabase.from(table).insert(current)
      const res = isArr ? await q : await q.select().single()
      if (!res.error) return res
      const colMatch =
        res.error?.message?.match(/column "(.*?)" of relation/i) ||
        res.error?.message?.match(/Could not find the '(.*?)' column of/i)
      if (colMatch && colMatch[1]) {
        const missing = colMatch[1]
        if (isArr) {
          current = current.map((row) => {
            const copy = { ...row }
            delete copy[missing]
            return copy
          })
        } else {
          delete current[missing]
        }
        continue
      }
      throw res.error
    }
    throw new Error(`ไม่สามารถบันทึกข้อมูลลงตาราง ${table} ได้`)
  }

  const handleSave = async (mode = 'close') => {
    setFormError('')
    const activeRows = items.filter(
      (r) => String(r.description || '').trim() || Number(r.unit_price || 0) > 0
    )
    if (activeRows.length === 0 || totals.grandTotal <= 0) {
      setFormError('กรุณากรอกรายละเอียดสินทรัพย์และราคาต่อหน่วยอย่างน้อย 1 รายการ')
      return
    }

    setSaving(true)
    setShowSaveMenu(false)
    try {
      const finalExpNo = expenseNo.trim() || generateExpDocNo(expenseDate)
      const firstCatObj =
        categories.find((c) => c.name === activeRows[0]?.category_name) ||
        categories[0] ||
        DEFAULT_ASSET_CATEGORIES[0]

      const resolvedVendorObj = vendors.find((v) => v.id === vendorId)
      const legacyVendorId = resolvedVendorObj
        ? await ensureLegacyVendorId(resolvedVendorObj).catch(() => null)
        : null

      const expDesc =
        headerDesc.trim() ||
        activeRows.map((r) => r.description).filter(Boolean).join(', ') ||
        'ซื้อสินทรัพย์ถาวร'

      const expensePayload = {
        expense_no: finalExpNo,
        expense_date: expenseDate,
        due_date: dueDate || expenseDate,
        credit_days: Number(creditDays) || 0,
        project_id: projectId || null,
        vendor_id: legacyVendorId || null,
        contact_id: resolvedVendorObj?.contact_id || resolvedVendorObj?.id || null,
        vendor_name: vendorName.trim() || null,
        description: expDesc,
        account_code: firstCatObj.asset_account_code || '1520-01',
        expense_category: firstCatObj.name,
        reference_no: refDocNo.trim() || null,
        price_type: priceType,
        subtotal: totals.subtotal,
        discount_total: totals.discountTotal,
        vat_amount: totals.vatAmount,
        total_amount: totals.grandTotal,
        wht_rate: whtEnabled ? Number(whtRate) : 0,
        wht_amount: totals.whtAmount,
        net_payable: totals.netPayable,
        is_asset: true,
        status: recordPaymentNow ? 'จ่ายเงินแล้ว' : 'รอชำระเงิน',
        accounting_status: recordPaymentNow ? 'อนุมัติแล้ว' : 'รอดำเนินการ',
        tax_invoice_no: taxInvoiceNo.trim() || null,
        tax_invoice_date: taxInvoiceDate || null,
        notes: [notes.trim(), internalNotes.trim() ? `[Internal: ${internalNotes.trim()}]` : ''].filter(Boolean).join(' ') || null,
        attachments: [...generalAttachments, ...financeAttachments],
      }

      const { data: expRow } = await insertWithFallback('expenses', expensePayload)

      // Automatically register each line item into company_assets
      const assetPayloads = activeRows.map((row, idx) => {
        const catObj =
          categories.find((c) => c.name === row.category_name) ||
          categories[0] ||
          DEFAULT_ASSET_CATEGORIES[0]
        const lineSubtotal = calcExpenseLineTotal(row)
        const preVatCost =
          priceType === 'include_vat' && vatEnabled
            ? Math.round((lineSubtotal / 1.07) * 100) / 100
            : lineSubtotal
        const yearsNum = Math.max(0.1, Number(catObj.useful_life_years) || 5)
        const codeSuffix = activeRows.length > 1 ? `-${idx + 1}` : ''

        return {
          asset_code: `${generateAssetCode(expenseDate)}${codeSuffix}`,
          asset_name: String(row.description || '').trim() || `สินทรัพย์จาก ${finalExpNo}`,
          description: notes.trim() || null,
          category: catObj.name,
          quantity: Math.max(1, Number(row.quantity) || 1),
          unit: row.unit?.trim() || 'เครื่อง',
          vendor_name: vendorName.trim() || null,
          purchase_date: expenseDate,
          start_use_date: expenseDate,
          purchase_cost: preVatCost,
          depreciate_enabled: catObj.depreciate_enabled !== false,
          salvage_value: 1,
          useful_life_years: yearsNum,
          depreciation_rate: Math.round((100 / yearsNum) * 100) / 100,
          brought_forward_depreciation: 0,
          source_type: 'expense_purchase',
          source_expense_id: expRow?.id || null,
          asset_account_code: catObj.asset_account_code || '1520-01',
          depreciation_account_code: catObj.depreciation_account_code || '5240-01',
          accum_depr_account_code: catObj.accum_depr_account_code || '1590-01',
          status: 'in_use',
          attachments: generalAttachments,
        }
      })

      if (assetPayloads.length > 0) {
        await insertWithFallback('company_assets', assetPayloads)
      }

      if (onSuccess) await onSuccess()

      if (mode === 'new') {
        resetForm(expenseDate)
        showToast(`บันทึกเอกสาร ${finalExpNo} และขึ้นทะเบียนสินทรัพย์ ${assetPayloads.length} รายการแล้ว`)
      } else {
        onClose()
      }
    } catch (err) {
      setFormError(err?.message || 'บันทึกเอกสารซื้อสินทรัพย์ไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-6xl rounded-xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[95vh] text-xs">
        {/* ส่วนที่ 1: แถบหัวเอกสารและปุ่มจัดการ */}
        <div className="px-5 sm:px-6 pt-4 pb-3 border-b border-slate-200 bg-white shrink-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-1.5 text-slate-600 font-semibold text-xs mb-0.5">
                <FileText className="h-3.5 w-3.5 text-[#00AEEF]" />
                <span>สร้างค่าใช้จ่าย (ซื้อสินทรัพย์มาใหม่)</span>
              </div>
              <div className="flex items-center gap-2 relative">
                {editingDocNo ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={expenseNo}
                      onChange={(e) => setExpenseNo(e.target.value.toUpperCase())}
                      onBlur={() => setEditingDocNo(false)}
                      onKeyDown={(e) => e.key === 'Enter' && setEditingDocNo(false)}
                      autoFocus
                      className="rounded-md border border-[#00AEEF] px-2 py-0.5 text-lg font-bold text-[#0077A8] font-mono outline-none w-44"
                    />
                    <button
                      type="button"
                      onClick={() => setEditingDocNo(false)}
                      className="p-1 rounded bg-emerald-50 text-emerald-700 cursor-pointer"
                    >
                      <Check className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <span className="text-xl font-bold text-[#0077A8] tracking-tight font-mono">
                    {expenseNo}
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => setEditingDocNo((v) => !v)}
                  className="p-1 rounded text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
                  title="แก้ไขเลขที่เอกสาร"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setShowHistoryPopover((v) => !v)}
                  className="p-1 rounded text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
                  title="ประวัติเอกสาร"
                >
                  <History className="h-4 w-4" />
                </button>

                {showHistoryPopover && (
                  <div className="absolute left-0 top-9 z-30 w-72 rounded-lg border border-slate-200 bg-white shadow-lg p-3 text-[11px] text-slate-600">
                    <div className="font-bold text-slate-800 mb-1">ประวัติเอกสาร (EXP -&gt; Asset)</div>
                    <div>• เลขที่อัตโนมัติ: EXPYYYYMMXXXX</div>
                    <div>• เมื่อบันทึก ระบบจะลงทะเบียนสินทรัพย์ถาวรให้อัตโนมัติ</div>
                  </div>
                )}
              </div>
            </div>

            {/* ปุ่มขวาบน */}
            <div className="flex flex-col items-end gap-2">
              <div className="flex items-center gap-2 relative">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-md border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2 font-semibold text-slate-700 cursor-pointer"
                >
                  ปิดหน้าต่าง
                </button>

                <div className="inline-flex rounded-md shadow-sm relative">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSave('close')}
                    className="rounded-l-md bg-[#8CC63F] hover:bg-[#76AD2E] px-4 py-2 font-bold text-white cursor-pointer disabled:opacity-50"
                  >
                    {saving ? 'กำลังบันทึก...' : 'บันทึกเอกสาร'}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setShowSaveMenu((v) => !v)}
                    className="rounded-r-md bg-[#7FB834] hover:bg-[#6DA129] border-l border-white/30 px-2 py-2 text-white cursor-pointer disabled:opacity-50"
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
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-4 text-[11px] text-slate-600 relative pt-0.5">
                <button
                  type="button"
                  onClick={() => showToast(`คัดลอกข้อมูลเอกสาร ${expenseNo} แล้ว`)}
                  className="flex flex-col items-center gap-0.5 hover:text-[#00AEEF] cursor-pointer"
                >
                  <Share2 className="h-4 w-4" />
                  <span>แชร์</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex flex-col items-center gap-0.5 hover:text-[#00AEEF] cursor-pointer"
                >
                  <Printer className="h-4 w-4" />
                  <span>พิมพ์</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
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
                        onClick={() => {
                          setExpenseNo(generateExpDocNo(expenseDate))
                          setShowMoreMenu(false)
                          showToast('ทำสำเนาเลขที่เอกสารใหม่แล้ว')
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 hover:bg-slate-50 cursor-pointer"
                      >
                        <Copy className="h-3.5 w-3.5 text-slate-500" />
                        <span>ทำสำเนา</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowMoreMenu(false)
                          onClose()
                        }}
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

        {/* Body */}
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

          {/* Payee & Right Summary */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 space-y-2.5">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">ชื่อผู้จำหน่าย</label>
                <div className="space-y-1.5">
                  <SearchableSelect
                    value={vendorId}
                    onChange={handleSelectVendor}
                    options={vendorOptions}
                    placeholder="เลือกผู้จำหน่าย หรือพิมพ์เพื่อสร้างใหม่"
                  />
                  <input
                    type="text"
                    value={vendorName}
                    onChange={(e) => {
                      setVendorName(e.target.value)
                      if (vendorId) setVendorId('')
                    }}
                    placeholder="หรือพิมพ์ชื่อผู้จำหน่าย"
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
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
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#00AEEF] outline-none resize-none"
                />
              </div>

              <div className="space-y-1.5">
                <input
                  type="text"
                  value={vendorPostalCode}
                  onChange={(e) => setVendorPostalCode(e.target.value.replace(/\D/g, '').slice(0, 5))}
                  placeholder="รหัสไปรษณีย์"
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
                />
                <input
                  type="text"
                  maxLength={13}
                  value={vendorTaxId}
                  onChange={(e) => setVendorTaxId(e.target.value.replace(/\D/g, '').slice(0, 13))}
                  placeholder="เลขประจำตัวผู้เสียภาษี"
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs font-mono focus:border-[#00AEEF] outline-none"
                />
                <input
                  type="text"
                  maxLength={5}
                  value={vendorBranchNo}
                  onChange={(e) => setVendorBranchNo(e.target.value.replace(/\D/g, '').slice(0, 5))}
                  placeholder="สำนักงาน/สาขาเลขที่"
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs font-mono focus:border-[#00AEEF] outline-none"
                />
              </div>
            </div>

            <div className="lg:col-span-3 hidden lg:block" />

            <div className="lg:col-span-4 space-y-3">
              <div>
                <div className="text-[11px] font-semibold text-slate-600">จำนวนเงินรวมทั้งสิ้น</div>
                <div className="text-3xl font-light tabular-nums text-[#00AEEF] tracking-tight mt-0.5">
                  {baht(totals.grandTotal)}
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <div className="grid grid-cols-3 items-center gap-2">
                  <label className="font-semibold text-slate-700">วันที่:</label>
                  <input
                    type="date"
                    value={expenseDate}
                    onChange={(e) => setExpenseDate(e.target.value)}
                    className="col-span-2 rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
                  />
                </div>
                <div className="grid grid-cols-3 items-center gap-2">
                  <label className="font-semibold text-slate-700">เครดิต (วัน):</label>
                  <select
                    value={creditDays}
                    onChange={(e) => setCreditDays(Number(e.target.value))}
                    className="col-span-2 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
                  >
                    {CREDIT_OPTIONS.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-3 items-center gap-2">
                  <label className="font-semibold text-slate-700">ครบกำหนด:</label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="col-span-2 rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
                  />
                </div>
                <div className="grid grid-cols-3 items-center gap-2">
                  <label className="font-semibold text-slate-700">สกุลเงิน:</label>
                  <div className="col-span-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700">
                    🇹🇭 THB - ไทย
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Middle Row: Project / Ref / Price Type / Description */}
          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
              <div className="md:col-span-5 flex items-center gap-2">
                <label className="font-semibold text-slate-700 w-16 shrink-0">โปรเจ็ค:</label>
                <select
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
                >
                  <option value="">-- ไม่ระบุโปรเจ็ค --</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.project_code} - {p.project_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-3 flex items-center gap-2">
                <label className="font-semibold text-slate-700 w-20 shrink-0">เลขที่อ้างอิง:</label>
                <input
                  type="text"
                  value={refDocNo}
                  onChange={(e) => setRefDocNo(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
                />
              </div>
              <div className="md:col-span-4 flex items-center gap-2">
                <label className="font-semibold text-slate-700 w-20 shrink-0">ราคาสินค้า:</label>
                <select
                  value={priceType}
                  onChange={(e) => setPriceType(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
                >
                  <option value="exclude_vat">ราคาไม่รวมภาษี</option>
                  <option value="include_vat">ราคารวมภาษี</option>
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <label className="font-semibold text-slate-700 w-16 shrink-0">รายละเอียด:</label>
              <input
                type="text"
                value={headerDesc}
                onChange={(e) => setHeaderDesc(e.target.value)}
                placeholder="รายละเอียดภาพรวมการซื้อสินทรัพย์"
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
              />
            </div>
          </div>

          {/* Items Table (#00AEEF) */}
          <div className="space-y-2.5">
            <div className="rounded-lg border border-slate-200 overflow-x-auto">
              <table className="w-full min-w-[860px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#00AEEF] text-white text-xs font-semibold">
                    <th className="py-2.5 px-3 w-12 text-center">ลำดับ</th>
                    <th className="py-2.5 px-3">รายละเอียด (ชื่อสินทรัพย์ที่จะขึ้นทะเบียน)</th>
                    <th className="py-2.5 px-3 w-48">หมวดหมู่สินทรัพย์</th>
                    <th className="py-2.5 px-3 w-20 text-right">จำนวน</th>
                    <th className="py-2.5 px-3 w-24 text-center">หน่วย</th>
                    <th className="py-2.5 px-3 w-32 text-right">ราคาต่อหน่วย</th>
                    <th className="py-2.5 px-3 w-24 text-right">ส่วนลด (%)</th>
                    <th className="py-2.5 px-3 w-28 text-right">ราคารวม</th>
                    <th className="py-2.5 px-2 w-10 text-center"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {items.map((row, idx) => {
                    const lineTotal = calcExpenseLineTotal(row)
                    return (
                      <tr key={row.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 text-center text-slate-600 font-semibold">{idx + 1}</td>
                        <td className="py-2 px-3">
                          <input
                            type="text"
                            value={row.description}
                            onChange={(e) => handleRowChange(row.id, 'description', e.target.value)}
                            placeholder="ระบุชื่อ/รายละเอียดสินทรัพย์"
                            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <select
                            value={row.category_name || defaultCat}
                            onChange={(e) => handleRowChange(row.id, 'category_name', e.target.value)}
                            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs bg-white focus:border-[#00AEEF] outline-none"
                          >
                            <option value="">กรุณาเลือก</option>
                            {categories.map((c) => (
                              <option key={c.id || c.name} value={c.name}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            min="1"
                            step="1"
                            value={row.quantity}
                            onChange={(e) => handleRowChange(row.id, 'quantity', e.target.value)}
                            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-right font-mono tabular-nums focus:border-[#00AEEF] outline-none"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="text"
                            value={row.unit}
                            onChange={(e) => handleRowChange(row.id, 'unit', e.target.value)}
                            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-center focus:border-[#00AEEF] outline-none"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <CurrencyInput
                            value={row.unit_price}
                            onChange={(val) => handleRowChange(row.id, 'unit_price', val)}
                            placeholder="0.00"
                            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-right font-mono tabular-nums focus:border-[#00AEEF] outline-none"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.01"
                            value={row.discount_pct}
                            onChange={(e) => handleRowChange(row.id, 'discount_pct', e.target.value)}
                            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-right font-mono tabular-nums focus:border-[#00AEEF] outline-none"
                          />
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums text-slate-800">
                          {baht(lineTotal)}
                        </td>
                        <td className="py-2 px-2 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setItems((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== row.id) : prev))
                            }
                            disabled={items.length <= 1}
                            className="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-30 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <button
              type="button"
              onClick={() => setItems((prev) => [...prev, createEmptyAssetRow(defaultCat)])}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#00AEEF] bg-sky-50/70 hover:bg-sky-100 px-3 py-1.5 text-xs font-semibold text-[#0077A8] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>เพิ่มแถวรายการ</span>
            </button>
          </div>

          {/* Footer Notes & Totals */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-3 border-t border-slate-200 items-start">
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">หมายเหตุ:</label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-[#00AEEF] outline-none resize-none"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">โน้ตภายในบริษัท:</label>
                <textarea
                  rows={3}
                  value={internalNotes}
                  onChange={(e) => setInternalNotes(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-[#00AEEF] outline-none resize-none"
                />
              </div>
            </div>

            <div className="lg:col-span-5 space-y-2.5">
              <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-4 space-y-2">
                <div className="flex justify-between text-[#0077A8]">
                  <span>รวมเป็นเงิน</span>
                  <span className="tabular-nums font-medium text-slate-800">{baht(totals.subtotal + totals.discountTotal)}</span>
                </div>
                <div className="flex justify-between text-[#0077A8]">
                  <span>ส่วนลดรวม</span>
                  <span className="tabular-nums font-medium text-slate-800">{baht(totals.discountTotal)}</span>
                </div>
                <div className="flex justify-between text-[#0077A8]">
                  <span>ราคาหลังหักส่วนลด</span>
                  <span className="tabular-nums font-medium text-slate-800">{baht(totals.subtotal)}</span>
                </div>
                <div className="flex items-center justify-between text-[#0077A8]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={vatEnabled}
                      onChange={(e) => setVatEnabled(e.target.checked)}
                      className="rounded border-slate-300 text-[#00AEEF]"
                    />
                    <span>ภาษีมูลค่าเพิ่ม 7%</span>
                  </label>
                  <span className="tabular-nums font-medium text-slate-800">{baht(totals.vatAmount)}</span>
                </div>
                <div className="flex justify-between items-baseline border-t border-slate-200 pt-2 font-bold text-[#0077A8]">
                  <span>จำนวนเงินรวมทั้งสิ้น</span>
                  <span className="tabular-nums text-base text-slate-900">{baht(totals.grandTotal)}</span>
                </div>
              </div>

              <div className="flex items-center justify-between px-1">
                <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={whtEnabled}
                    onChange={(e) => setWhtEnabled(e.target.checked)}
                    className="rounded border-slate-300 text-[#00AEEF]"
                  />
                  <span>หักภาษี ณ ที่จ่าย</span>
                </label>

                {whtEnabled && (
                  <div className="flex items-center gap-2">
                    <select
                      value={whtRate}
                      onChange={(e) => setWhtRate(Number(e.target.value))}
                      className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold bg-white"
                    >
                      {WHT_RATE_OPTIONS.map((r) => (
                        <option key={r} value={r}>{r}%</option>
                      ))}
                    </select>
                    <span className="font-mono font-bold text-rose-600 tabular-nums">
                      -{baht(totals.whtAmount)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Attachments: 2 boxes */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-200">
            <div>
              <div className="font-semibold text-slate-700 mb-1.5">
                แนบไฟล์เอกสารทั่วไป <span className="text-slate-400 font-normal">{generalAttachments.length}/10 ไฟล์</span>
              </div>
              <label className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 hover:border-[#00AEEF] bg-slate-50/50 py-5 px-4 cursor-pointer">
                <ImageIcon className="h-5 w-5 text-slate-400 mb-1" />
                <span className="text-xs font-semibold text-slate-600">
                  {uploading ? 'กำลังอัปโหลด...' : 'เลือกไฟล์ หรือลากมาวางที่นี่'}
                </span>
                <span className="text-[10px] text-slate-400">JPG, JPEG, PNG, XLS, XLSX และ PDF</span>
                <input
                  type="file"
                  multiple
                  accept=".jpg,.jpeg,.png,.xls,.xlsx,.pdf"
                  onChange={(e) => handleUpload(e.target.files, 'general')}
                  className="hidden"
                />
              </label>
            </div>

            <div>
              <div className="font-semibold text-slate-700 mb-1.5">
                แนบไฟล์หลักฐานการเงิน <span className="text-slate-400 font-normal">{financeAttachments.length}/10 ไฟล์</span>
              </div>
              <label className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 hover:border-[#00AEEF] bg-slate-50/50 py-5 px-4 cursor-pointer">
                <Receipt className="h-5 w-5 text-slate-400 mb-1" />
                <span className="text-xs font-semibold text-slate-600">
                  {uploading ? 'กำลังอัปโหลด...' : 'เลือกไฟล์ หรือลากมาวางที่นี่'}
                </span>
                <span className="text-[10px] text-slate-400">JPG, JPEG, PNG, XLS, XLSX และ PDF</span>
                <input
                  type="file"
                  multiple
                  accept=".jpg,.jpeg,.png,.xls,.xlsx,.pdf"
                  onChange={(e) => handleUpload(e.target.files, 'finance')}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {/* Bottom Tabs: บันทึกการชำระเงิน | ข้อมูลใบกำกับภาษีที่ได้รับ */}
          <div className="rounded-lg border border-slate-200 overflow-hidden">
            <div className="flex border-b border-slate-200 bg-slate-50">
              <button
                type="button"
                onClick={() => setBottomTab('payment')}
                className={`px-4 py-2 font-semibold text-xs cursor-pointer border-b-2 ${
                  bottomTab === 'payment'
                    ? 'border-[#68B92E] text-[#68B92E] bg-white'
                    : 'border-transparent text-slate-600'
                }`}
              >
                บันทึกการชำระเงิน
              </button>
              <button
                type="button"
                onClick={() => setBottomTab('tax_invoice')}
                className={`px-4 py-2 font-semibold text-xs cursor-pointer border-b-2 ${
                  bottomTab === 'tax_invoice'
                    ? 'border-[#00AEEF] text-[#0077A8] bg-white'
                    : 'border-transparent text-slate-600'
                }`}
              >
                ข้อมูลใบกำกับภาษีที่ได้รับ
              </button>
            </div>

            {bottomTab === 'payment' ? (
              <div className="p-4 flex flex-wrap items-center justify-between gap-3 bg-white">
                <div className="flex items-center gap-3">
                  <span className="text-sm font-bold text-[#68B92E]">บันทึกการชำระเงิน</span>
                  <button
                    type="button"
                    onClick={() => setRecordPaymentNow((v) => !v)}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold border cursor-pointer ${
                      recordPaymentNow
                        ? 'bg-[#68B92E] text-white border-[#68B92E]'
                        : 'bg-slate-200/70 hover:bg-slate-200 text-slate-700 border-slate-300'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <CreditCard className="h-3.5 w-3.5" />
                      <span>{recordPaymentNow ? 'ชำระเงินแล้ว (จ่ายทันที)' : 'เพิ่มการชำระเงิน'}</span>
                    </span>
                  </button>
                </div>

                {recordPaymentNow && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={paymentChannel}
                      onChange={(e) => setPaymentChannel(e.target.value)}
                      className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                    >
                      <option value="โอนเงินผ่านธนาคาร">โอนเงินผ่านธนาคาร</option>
                      <option value="เงินสด">เงินสด</option>
                      <option value="เช็คสั่งจ่าย">เช็คสั่งจ่าย</option>
                    </select>
                    <input
                      type="date"
                      value={paymentDate}
                      onChange={(e) => setPaymentDate(e.target.value)}
                      className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">เลขที่ใบกำกับภาษี</label>
                  <input
                    type="text"
                    value={taxInvoiceNo}
                    onChange={(e) => setTaxInvoiceNo(e.target.value)}
                    placeholder="ระบุเลขที่ใบกำกับภาษีที่ได้รับ"
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">วันที่บนใบกำกับภาษี</label>
                  <input
                    type="date"
                    value={taxInvoiceDate}
                    onChange={(e) => setTaxInvoiceDate(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
