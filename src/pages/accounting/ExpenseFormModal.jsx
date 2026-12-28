import { toast } from '../../lib/toast'
import { usePaymentAccounts } from '../../components/usePaymentAccounts'
import { paymentAccountLabel, NO_PAYMENT_ACCOUNTS_MSG } from '../../lib/paymentAccountOptions'
import { useState, useEffect, useMemo } from 'react'
import {
  Receipt,
  Building2,
  UserCheck,
  Calendar,
  Paperclip,
  Upload,
  X,
  CheckCircle2,
  Clock,
  AlertTriangle,
  FileText,
  CreditCard,
  Plus,
  Trash2,
  Percent,
} from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { localToday } from '../../lib/dates'
import { ensureLegacyVendorId, ensureVendorByName } from '../../lib/contactsSync'
import { baht } from '../../lib/projects'
import { thaiBahtText } from '../../lib/accounting'
import { uploadFile } from '../../lib/files'
import { createExpense, payExpense, fetchChartAccounts, savePaymentSchedule } from '../../lib/expensesApi'
import { confirmWhtPayment } from '../../lib/whtDuplicateCheck'
import { REMINDER_CHANNELS, validatePaymentSchedule } from '../../lib/paymentReminders'
import { fetchPaymentAccounts } from '../../lib/accountRoles'
import { whtFormOf, whtFormWarning } from '../../lib/contactsUtils'
import { FieldError, fieldErrorClass } from '../../components/FieldError'
import SearchableSelect from '../../components/SearchableSelect'
import WhtRateInput from '../../components/WhtRateInput'
import { parseWhtRate } from '../../lib/whtRate'
import CurrencyInput from '../../components/CurrencyInput'
import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import { loadInternalCategories, syncInternalCategoriesFromDb, addInternalCategoryDb } from '../../lib/internalExpenseCategories'
import {
  EXPENSE_PRICE_TYPES,
  calcDueDateFromCredit,
  calcExpenseLineTotal,
  computeExpenseTotals,
  pickExpenseAccounts,
  resolveExpenseAccount,
} from '../../lib/expenseFormUtils'
import InlineNote from '../../components/common/InlineNote'
import Select from '../../components/common/Select'
import WarningLine from '../../components/common/WarningLine'

const createEmptyItem = (defaultAccount = '5110-01') => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  description: '',
  account_code: defaultAccount,
  quantity: 1,
  unit: 'รายการ',
  unit_price: '',
  discount_pct: 0,
})

export default function ExpenseFormModal({
  isOpen,
  onClose,
  onSuccess,
  projects = [],
  vendors = [],
  initialInternalMode = false,
  asPage = false, // render inline as a page instead of a fixed overlay
}) {
  if (!isOpen) return null

  const today = localToday()
  const defaultAcc = initialInternalMode ? '5270-01' : '5110-01'

  const [categories, setCategories] = useState(loadInternalCategories)
  const [selectedCategoryLabel, setSelectedCategoryLabel] = useState('')
  const [showAddCat, setShowAddCat] = useState(false)
  const [newCatName, setNewCatName] = useState('')
  const [newCatAccount, setNewCatAccount] = useState('5270-01')

  const [accounts, setAccounts] = useState([])
  useEffect(() => {
    fetchChartAccounts()
      .then((rows) => setAccounts(pickExpenseAccounts(rows)))
      .catch((err) => toast(`โหลดผังบัญชีไม่สำเร็จ: ${err.message}`, 'error'))
  }, [])

  useEffect(() => {
    syncInternalCategoriesFromDb().then((cats) => setCategories(cats))
  }, [])

  // Header states
  const [expenseNo, setExpenseNo] = useState('') // '' = the server numbers it
  const [expenseDate, setExpenseDate] = useState(today)
  const [creditDays, setCreditDays] = useState(0)
  const [dueDate, setDueDate] = useState(() => calcDueDateFromCredit(today, 0))
  // THB only: create_expense has no currency or exchange rate
  const currency = 'THB'
  const [referenceNo, setReferenceNo] = useState('')
  const [priceType, setPriceType] = useState(initialInternalMode ? 'no_vat' : 'exclude_vat')

  const [vendorId, setVendorId] = useState('')
  const [vendorNameCustom, setVendorNameCustom] = useState('')
  const [projectId, setProjectId] = useState('')

  // Line items table
  const [items, setItems] = useState(() => [createEmptyItem(defaultAcc)])

  // Auto-update dueDate when expenseDate or creditDays changes
  useEffect(() => {
    setDueDate(calcDueDateFromCredit(expenseDate, creditDays))
  }, [expenseDate, creditDays])

  // Payment & Tax Invoice states
  const [activeBottomTab, setActiveBottomTab] = useState('payment') // 'payment' | 'tax_invoice'
  const [paymentMethod, setPaymentMethod] = useState('โอนเงิน')
  const [paymentSource, setPaymentSource] = useState('company_bank') // 'company_bank' | 'credit_ap' | 'advance_payment'
  const [companyBankAccount, setCompanyBankAccount] = useState('')
  const payAccounts = usePaymentAccounts()
  useEffect(() => {
    if (!payAccounts.loading) setCompanyBankAccount((v) => v || (payAccounts.banks[0] || payAccounts.cash[0])?.code || '')
  }, [payAccounts.loading, payAccounts.banks, payAccounts.cash])
  const [companyBankSlipRef, setCompanyBankSlipRef] = useState('')
  const [advancePayerType, setAdvancePayerType] = useState('manager')
  const [advancePayerName, setAdvancePayerName] = useState('')
  // credit (pay later): reminder channel + optional planned installments
  const [payReminder, setPayReminder] = useState('transfer')
  const [contractorTrade, setContractorTrade] = useState('')
  const [payee, setPayee] = useState({ payee_bank_name: '', payee_bank_account_no: '', billing_date: '' })
  const [schedRows, setSchedRows] = useState([])
  const patchSched = (i, patch) => setSchedRows((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  // 2-Box Attachments (max 10 files each)
  const [docAttachments, setDocAttachments] = useState([])
  const [paymentAttachments, setPaymentAttachments] = useState([])
  const [uploadingBox, setUploadingBox] = useState('') // '' | 'doc' | 'payment'

  // Tax & Asset states
  const [vatEnabled, setVatEnabled] = useState(!initialInternalMode)
  const [vatOverride, setVatOverride] = useState('')
  const [vendorTaxInvoiceNo, setVendorTaxInvoiceNo] = useState('')
  const [taxInvoiceDate, setTaxInvoiceDate] = useState(today)
  const [whtEnabled, setWhtEnabled] = useState(false)
  const [whtRate, setWhtRate] = useState('3') // free input string
  const [whtFormPick, setWhtFormPick] = useState('') // chosen by the user; empty = follow the vendor
  const [isAsset, setIsAsset] = useState(false)
  const [notes, setNotes] = useState('')
  const [internalNotes, setInternalNotes] = useState('')

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [errors, setErrors] = useState({})

  const selectedVendor = vendors.find((v) => v.id === vendorId)
  const effectiveVendorName = selectedVendor ? (selectedVendor.vendor_name || selectedVendor.name || '') : vendorNameCustom
  const whtForm = whtFormPick || whtFormOf({ name: effectiveVendorName, taxId: selectedVendor?.tax_id, entityType: selectedVendor?.entity_type })

  const whtWarning = whtEnabled ? whtFormWarning(whtForm, selectedVendor?.tax_id) : ''

  const whtParsed = parseWhtRate(whtRate)

  const totals = useMemo(
    () =>
      computeExpenseTotals({
        items,
        priceType,
        vatEnabled,
        vatRate: 7,
        vatOverride: vatOverride !== '' ? vatOverride : null,
        whtEnabled,
        whtRate: whtParsed.rate,
      }),
    [items, priceType, vatEnabled, vatOverride, whtEnabled, whtParsed.rate]
  )

  // Item table helpers
  const updateItem = (idx, field, val) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, [field]: val } : it)))
  }
  const addItemRow = () => setItems((prev) => [...prev, createEmptyItem(items[0]?.account_code || defaultAcc)])
  const removeItemRow = (idx) => {
    if (items.length <= 1) return
    setItems((prev) => prev.filter((_, i) => i !== idx))
  }

  const handleMultiFileUpload = async (filesList, boxType) => {
    const incoming = Array.from(filesList || [])
    if (incoming.length === 0) return
    const current = boxType === 'doc' ? docAttachments : paymentAttachments
    const availableSlots = Math.max(0, 10 - current.length)
    const slice = incoming.slice(0, availableSlots)
    if (slice.length === 0) return

    setUploadingBox(boxType)
    try {
      const uploaded = []
      for (const file of slice) {
        try {
          const res = await uploadFile(file, 'delivery-notes')
          uploaded.push({
            name: file.name,
            size: file.size,
            type: file.type || '',
            url: res?.r2Key || res?.url || file.name,
            uploadedAt: new Date().toISOString(),
          })
        } catch (err) {
          toast(`${file.name}: ${err.message}`, 'error')
        }
      }
      if (boxType === 'doc') setDocAttachments((prev) => [...prev, ...uploaded].slice(0, 10))
      else setPaymentAttachments((prev) => [...prev, ...uploaded].slice(0, 10))
    } finally {
      setUploadingBox('')
    }
  }

  const removeAttachment = (boxType, idx) => {
    if (boxType === 'doc') setDocAttachments((prev) => prev.filter((_, i) => i !== idx))
    else setPaymentAttachments((prev) => prev.filter((_, i) => i !== idx))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    const newErrors = {}

    if (totals.subtotal <= 0) {
      newErrors.subtotal = 'กรุณาระบุราคาหรือจำนวนในตารางรายการให้มียอดมากกว่า 0'
    }
    const validItems = items.filter((it) => String(it.description || '').trim() || Number(it.unit_price || 0) > 0)
    if (validItems.length === 0 || !String(validItems[0]?.description || '').trim()) {
      newErrors.description = 'กรุณาระบุรายละเอียดรายการค่าใช้จ่ายอย่างน้อย 1 บรรทัด'
    }
    const vatTyped = vatEnabled && priceType !== 'no_vat' && vatOverride !== ''
    if (vatTyped) {
      const auto = computeExpenseTotals({ items, priceType, vatEnabled, vatRate: 7 }).vatAmount
      if (Math.abs(totals.vatAmount - auto) > 1) newErrors.vatOverride = `ยอด VAT ที่ปรับต้องต่างจาก ${baht(auto)} ไม่เกิน 1 บาท`
    }
    if (vatEnabled && priceType !== 'no_vat' && !vendorTaxInvoiceNo.trim()) {
      newErrors.vendorTaxInvoiceNo = 'กรุณาระบุเลขที่ใบกำกับภาษีของผู้ขายสำหรับ VAT 7%'
    }
    if (paymentSource === 'advance_payment' && advancePayerType === 'other' && !advancePayerName.trim()) {
      newErrors.advancePayerName = 'กรุณาระบุชื่อผู้สำรองจ่าย'
    }
    if (paymentSource === 'credit_ap' && payReminder === 'contractor' && !contractorTrade) newErrors.schedule = 'กรุณาเลือกประเภทผู้รับเหมา (โยธา / โซล่าเซลล์)'
    if (paymentSource === 'credit_ap' && schedRows.length) {
      const sc = validatePaymentSchedule(schedRows, totals.totalAmount)
      if (!sc.ok) newErrors.schedule = sc.errors.join(', ')
    }

    if (paymentSource !== 'advance_payment' && paymentSource !== 'credit_ap' && !companyBankAccount) {
      newErrors.companyBankAccount = payAccounts.all.length ? 'กรุณาเลือกบัญชีที่ตัดจ่าย' : NO_PAYMENT_ACCOUNTS_MSG
    }

    if (whtEnabled && !whtParsed.ok) newErrors.whtRate = whtParsed.error

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors)
      setError(newErrors.vatOverride || newErrors.schedule || newErrors.companyBankAccount || 'ไม่สามารถบันทึกได้: กรุณาตรวจสอบช่องที่มีข้อความเตือนสีแดง')
      if (newErrors.vendorTaxInvoiceNo) setActiveBottomTab('tax_invoice')
      return
    }

    setSaving(true)
    try {
      const isAdvance = paymentSource === 'advance_payment'
      const isCreditAp = paymentSource === 'credit_ap'
      const payerName = isAdvance
        ? advancePayerType === 'manager'
          ? 'หัวหน้างานโครงการ (Project Manager)'
          : advancePayerName.trim()
        : null

      // paid on save: ask before anything is written
      if (!isCreditAp && !(await confirmWhtPayment({
        whtAmount: totals.whtAmount, payDate: expenseDate, docNos: [referenceNo], contactId: selectedVendor?.contactId || null,
        name: selectedVendor?.vendor_name || vendorNameCustom.trim(), taxId: selectedVendor?.tax_id,
      }))) return

      const typedVendor = !vendorId && vendorNameCustom.trim() ? await ensureVendorByName(vendorNameCustom) : null
      const resolvedVendorId = selectedVendor
        ? await ensureLegacyVendorId(selectedVendor)
        : vendorId
          ? await ensureLegacyVendorId(vendorId)
          : typedVendor?.legacyVendorId || null
      if (vendorId && !resolvedVendorId) throw new Error('ไม่พบผู้ขายที่เลือกในทะเบียน กรุณาเลือกผู้ขายใหม่')

      const primaryDescription =
        validItems.length === 1
          ? validItems[0].description.trim()
          : `${validItems[0].description.trim()} (+อีก ${validItems.length - 1} รายการ)`
      const primaryAccountCode = isAsset
        ? '1520-01'
        : validItems[0]?.account_code || defaultAcc

      // create_expense posts the AP journal atomically (account roles), pay_expense books each payment.
      let payAccount = null
      if (!isAdvance && !isCreditAp) {
        const accounts = await fetchPaymentAccounts()
        payAccount = accounts.find((a) => a.account_code === companyBankAccount)
        if (!payAccount) throw new Error(`บัญชีจ่ายเงิน ${companyBankAccount} ยังไม่ได้ตั้งค่าในหน้า "ตั้งค่าบัญชี"`)
      }
      const hasVat = vatEnabled && priceType !== 'no_vat'
      const saved = await createExpense(
        {
          expense_no: expenseNo.trim() || null,
          expense_date: expenseDate,
          due_date: dueDate || expenseDate,
          vendor_id: resolvedVendorId || null,
          contact_id: selectedVendor?.contactId || typedVendor?.contactId || null,
          project_id: projectId || null,
          reference_no: referenceNo.trim() || null,
          tax_type: !hasVat ? 'vat_exempt' : priceType === 'include_vat' ? 'vat_included' : 'vat_excluded',
          vat_rate: 7,
          vat_override: vatTyped ? totals.vatAmount : null,
          wht_rate: totals.whtAmount > 0 ? totals.whtRate : 0,
          wht_form: totals.whtAmount > 0 ? whtForm : null,
          vendor_tax_invoice_no: hasVat ? vendorTaxInvoiceNo.trim() || null : null,
          tax_invoice_date: hasVat ? taxInvoiceDate || null : null,
          expense_category: isAsset
            ? 'สินทรัพย์ถาวร'
            : selectedCategoryLabel || (initialInternalMode ? 'ค่าใช้จ่ายสำนักงานและดำเนินงาน' : 'งานก่อสร้างและดำเนินงาน'),
          description: primaryDescription,
          internal_note: [notes.trim(), internalNotes.trim()].filter(Boolean).join(' | ') || null,
          attachment_keys: docAttachments.map((a) => a.url),
          evidence_keys: paymentAttachments.map((a) => a.url),
          expense_kind: initialInternalMode ? 'internal' : 'general',
        },
        validItems.map((it) => ({
          item_name: String(it.description || '').trim() || primaryDescription,
          quantity: Number(it.quantity) > 0 ? Number(it.quantity) : 1,
          unit: it.unit || null,
          unit_price: Math.max(0, Number(it.unit_price) || 0),
          discount_percent: Math.min(100, Math.max(0, Number(it.discount_pct) || 0)),
          account_code: isAsset ? '1520-01' : it.account_code || primaryAccountCode,
        }))
      )
      if (isAsset) {
        const { error: flagErr } = await supabase.from('expenses').update({ is_asset: true }).eq('id', saved.id)
        if (flagErr) toast(`สร้างเอกสาร ${saved.expense_no} แล้ว แต่ติดป้ายสินทรัพย์ไม่สำเร็จ: ${flagErr.message}`, 'error')
      }
      if (isCreditAp) {
        try {
          await savePaymentSchedule(saved.id, { channel: payReminder, rows: schedRows, contractorTrade: contractorTrade || null, payee })
        } catch (schedErr) {
          toast(`สร้างเอกสาร ${saved.expense_no} แล้ว แต่บันทึกงวดจ่าย/การแจ้งเตือนไม่สำเร็จ: ${schedErr.message}`)
        }
      }
      if (!isCreditAp) {
        try {
          await payExpense({
            expenseId: saved.id,
            amount: saved.total_amount,
            payDate: expenseDate,
            method: isAdvance ? 'employee_advance' : payAccount.kind === 'cash' ? 'cash' : 'transfer',
            paymentAccountId: isAdvance ? null : payAccount.id,
            reference: companyBankSlipRef || null,
            advancePayer: isAdvance ? payerName : null,
          })
        } catch (payErr) {
          // doc exists already: close so a second save cannot create a duplicate
          toast(`สร้างเอกสาร ${saved.expense_no} แล้ว แต่บันทึกการจ่ายเงินไม่สำเร็จ: ${payErr.message} (จ่ายต่อได้ที่หน้ารายการ)`)
        }
      }
      if (onSuccess) onSuccess(saved)
      onClose()
    } catch (err) {
      console.error('Error saving expense:', err)
      setError(err.message || 'บันทึกค่าใช้จ่ายไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className={asPage ? '' : 'fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4 backdrop-blur-xs overflow-y-auto'}>
      <div className={`w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col ${asPage ? 'shadow-xs' : 'max-w-5xl shadow-2xl my-4 max-h-[93vh]'}`}>
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E3F2FD] text-[#1E88E5]">
              <Receipt className="h-5 w-5" />
            </span>
            <div>
              <h3 className="font-bold text-slate-900 dark:text-white text-base">
                {initialInternalMode
                    ? 'บันทึกค่าใช้จ่ายสำนักงานและดำเนินงาน'
                    : 'สร้างเอกสารค่าใช้จ่ายใหม่'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                รองรับรายการหลายบรรทัด คำนวณเครดิต/วันครบกำหนด ภาษีซื้อ 7% หัก ณ ที่จ่าย และไฟล์แนบแยก 2 กล่อง
              </p>
            </div>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-right hidden sm:block">
              <div className="text-xs font-semibold text-slate-400">จำนวนเงินรวมทั้งสิ้น</div>
              <div className="text-xl font-bold tabular-nums text-[#1E88E5]">
                {baht(totals.totalAmount)} <span className="text-sm font-medium text-slate-500">{currency}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className={`${asPage ? '' : 'overflow-y-auto '}p-5 sm:p-6 space-y-6`}>
          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-sm text-rose-700 flex items-center gap-2 font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {/* Section 1: Document Header */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 space-y-4">
            <div className="text-sm font-bold text-slate-700 flex items-center gap-1.5">
              <FileText className="h-4 w-4 text-[#1E88E5]" />
              <span>ข้อมูลหัวเอกสารค่าใช้จ่าย</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">เลขที่เอกสาร (รันอัตโนมัติ/แก้ไขได้)</label>
                <input
                  type="text"
                  value={expenseNo}
                  onChange={(e) => setExpenseNo(e.target.value)}
                  maxLength={40}
                  placeholder="อัตโนมัติ (พิมพ์เพื่อกำหนดเอง)"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono font-bold text-slate-800 focus:border-[#1E88E5] outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">วันที่ออกเอกสาร</label>
                <input
                  type="date"
                  value={expenseDate}
                  onChange={(e) => setExpenseDate(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">เครดิต (วัน)</label>
                <input
                  type="number"
                  min="0"
                  value={creditDays}
                  onChange={(e) => setCreditDays(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums text-slate-800"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">วันครบกำหนดชำระ</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-sm font-semibold text-slate-700 mb-1">
                  ผู้จำหน่าย / คู่ค้า
                </label>
                <SearchableSelect
                  value={vendorId}
                  onChange={(val) => { setVendorId(val); setWhtFormPick('') }}
                  options={[
                    { value: '', label: '-- ระบุชื่อเอง / ร้านค้าทั่วไป --' },
                    ...vendors.map((v) => ({
                      value: v.id,
                      label: v.vendor_name || v.name,
                      badge: v.tax_id ? 'มีเลขผู้เสียภาษี' : undefined,
                      keywords: `${v.vendor_name || v.name} ${v.tax_id || ''}`,
                    })),
                  ]}
                  size="md"
                />
                {!vendorId ? (
                  <input
                    type="text"
                    placeholder="พิมพ์ชื่อผู้ขาย/ร้านค้า (ระบบจะตรวจ ภ.ง.ด.3 / ภ.ง.ด.53 ให้อัตโนมัติ)"
                    value={vendorNameCustom}
                    onChange={(e) => setVendorNameCustom(e.target.value)}
                    className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                ) : selectedVendor && (
                  <div className="mt-2 rounded-lg bg-white border border-slate-200 px-3 py-2 text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                    <span>เลขผู้เสียภาษี: <strong className="font-mono text-slate-800">{selectedVendor.tax_id || '-'}</strong></span>
                    <span>สาขา: <strong>{selectedVendor.branch_code || '00000'}</strong></span>
                    <span className="truncate max-w-full">ที่อยู่: {selectedVendor.address || '-'}</span>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">โครงการ (Project)</label>
                <SearchableSelect
                  value={projectId}
                  onChange={(val) => setProjectId(val)}
                  options={[
                    { value: '', label: '-- ค่าใช้จ่ายสำนักงาน (ส่วนกลาง) --' },
                    ...projects.map((p) => ({
                      value: p.id,
                      label: p.project_name,
                      badge: p.project_code,
                      keywords: `${p.project_code} ${p.project_name}`,
                    })),
                  ]}
                  size="md"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">เลขที่อ้างอิง</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="เลขที่บิล / PO"
                    value={referenceNo}
                    onChange={(e) => setReferenceNo(e.target.value)}
                    className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-semibold text-slate-700">ประเภทราคาสินค้า:</span>
                {EXPENSE_PRICE_TYPES.map((pt) => (
                  <button
                    key={pt.value}
                    type="button"
                    onClick={() => {
                      setPriceType(pt.value)
                      setVatOverride('')
                      if (pt.value === 'no_vat') setVatEnabled(false)
                      else setVatEnabled(true)
                    }}
                    className={`rounded-lg px-2.5 py-1 text-sm font-semibold border transition cursor-pointer ${
                      priceType === pt.value
                        ? 'bg-[var(--primary)] text-white border-[#1E88E5]'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {pt.label}
                  </button>
                ))}
              </div>

              <label className="flex items-center gap-2 text-sm font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isAsset}
                  onChange={(e) => setIsAsset(e.target.checked)}
                  className="h-4 w-4 rounded text-amber-600"
                />
                <span>บันทึกเป็นสินทรัพย์ถาวร (Fixed Asset)</span>
              </label>
            </div>

            {initialInternalMode && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-amber-900">หมวดหมู่ด่วน (ค่าใช้จ่ายสำนักงาน)</span>
                  <button
                    type="button"
                    onClick={() => setShowAddCat((v) => !v)}
                    className="text-xs font-semibold text-sky-700 hover:underline cursor-pointer"
                  >
                    {showAddCat ? 'ปิด' : '+ เพิ่มหมวดหมู่ใหม่'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {categories.map((cat) => (
                    <button
                      key={cat.id || cat.label}
                      type="button"
                      onClick={() => {
                        setSelectedCategoryLabel(cat.label)
                        updateItem(0, 'account_code', resolveExpenseAccount(cat.accountCode, accounts))
                        if (!items[0]?.description) updateItem(0, 'description', cat.label)
                      }}
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold border transition cursor-pointer ${
                        selectedCategoryLabel === cat.label
                          ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                          : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-100'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
                {showAddCat && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      placeholder="ชื่อหมวดหมู่ใหม่..."
                      value={newCatName}
                      onChange={(e) => setNewCatName(e.target.value)}
                      className="flex-1 min-w-[160px] rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
                    />
                    <Select
                      value={newCatAccount}
                      onChange={(e) => setNewCatAccount(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm"
                    >
                      {accounts.map((acc) => (
                        <option key={acc.code} value={acc.code}>{acc.code} - {acc.name}</option>
                      ))}
                    </Select>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!newCatName.trim()) return
                        const updated = await addInternalCategoryDb({ label: newCatName.trim(), accountCode: newCatAccount })
                        setCategories(updated)
                        setSelectedCategoryLabel(newCatName.trim())
                        setNewCatName('')
                        setShowAddCat(false)
                      }}
                      className="rounded-lg bg-[var(--primary)] px-3 py-2 text-sm font-semibold text-white cursor-pointer"
                    >
                      เพิ่ม
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Section 2: Multi-Line Items Table */}
          <div className="rounded-xl border border-slate-200/90 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div>
                <div className="text-sm font-bold text-slate-800">รายการค่าใช้จ่าย (เลือกหมวดหมู่บัญชีแยกตามรายบรรทัด)</div>
              </div>
              <button
                type="button"
                onClick={addItemRow}
                className="inline-flex items-center gap-1 rounded-lg bg-[#E3F2FD] hover:bg-[#1E88E5] text-[#1E88E5] hover:text-white px-3 py-2 text-sm font-semibold transition cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>เพิ่มรายการ</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="erp-thead">
                  <tr>
                    <th className="py-2 px-3 w-10 text-center">#</th>
                    <th className="py-2 px-3 min-w-[200px]">รายละเอียด</th>
                    <th className="py-2 px-3 min-w-[210px]">หมวดหมู่บัญชี</th>
                    <th className="py-2 px-2 w-20 text-right">จำนวน</th>
                    <th className="py-2 px-2 w-20">หน่วย</th>
                    <th className="py-2 px-2 w-28 text-right">ราคา/หน่วย</th>
                    <th className="py-2 px-2 w-20 text-right">ส่วนลด %</th>
                    <th className="py-2 px-3 w-28 text-right">ราคารวม</th>
                    <th className="py-2 px-2 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((it, idx) => (
                    <tr key={it.id} className="erp-input-row hover:bg-slate-50/60">
                      <td className="py-1.5 px-3 text-center text-slate-400 font-mono">{idx + 1}</td>
                      <td className="py-1.5 px-2">
                        <input
                          type="text"
                          placeholder="ระบุรายละเอียดค่าใช้จ่าย..."
                          value={it.description}
                          onChange={(e) => {
                            updateItem(idx, 'description', e.target.value)
                            if (errors.description) setErrors((p) => ({ ...p, description: '' }))
                          }}
                          className={`w-full rounded-lg border px-2.5 py-2 text-sm ${
                            idx === 0 && errors.description ? fieldErrorClass(errors.description) : 'border-slate-200'
                          }`}
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <Select
                          value={isAsset ? '1520-01' : it.account_code}
                          disabled={isAsset}
                          onChange={(e) => updateItem(idx, 'account_code', e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm disabled:bg-amber-50"
                        >
                          {accounts.map((acc) => (
                            <option key={acc.code} value={acc.code}>
                              {acc.code} - {acc.name}
                            </option>
                          ))}
                        </Select>
                      </td>
                      <td className="py-1.5 px-2">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={it.quantity}
                          onChange={(e) => updateItem(idx, 'quantity', e.target.value)}
                          className="w-full rounded-lg border border-slate-200 px-2 py-2 text-right text-sm tabular-nums"
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <input
                          type="text"
                          value={it.unit}
                          onChange={(e) => updateItem(idx, 'unit', e.target.value)}
                          className="w-full rounded-lg border border-slate-200 px-2 py-2 text-sm"
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <CurrencyInput
                          value={it.unit_price}
                          onChange={(val) => {
                            updateItem(idx, 'unit_price', val)
                            if (errors.subtotal) setErrors((p) => ({ ...p, subtotal: '' }))
                          }}
                          placeholder="0.00"
                          className="w-full rounded-lg border border-slate-200 px-2 !py-2 text-right !text-sm font-semibold tabular-nums"
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="any"
                          value={it.discount_pct}
                          onChange={(e) => updateItem(idx, 'discount_pct', e.target.value)}
                          className="w-full rounded-lg border border-slate-200 px-2 py-2 text-right text-sm tabular-nums"
                        />
                      </td>
                      <td className="py-1.5 px-3 text-right font-semibold tabular-nums text-slate-900">
                        {baht(calcExpenseLineTotal(it))}
                      </td>
                      <td className="py-1.5 px-2 text-center">
                        {items.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeItemRow(idx)}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            title="ลบแถว"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {(errors.description || errors.subtotal) && (
              <div className="px-4 py-2 bg-rose-50/70 border-t border-rose-100 space-y-1">
                <FieldError error={errors.description} />
                <FieldError error={errors.subtotal} />
              </div>
            )}
          </div>

          {/* Section 3: Totals + VAT + WHT */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left: Notes + Tax Options (VAT & WHT) */}
            <div className="lg:col-span-7 space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/50 p-4">
              <div className="space-y-2 pb-3 border-b border-slate-200/80">
                <CollapsibleDetailField
                  value={notes}
                  onChange={setNotes}
                  addLabel="เพิ่มหมายเหตุ (แสดงบนเอกสาร)"
                  editLabel="หมายเหตุ (แสดงบนเอกสาร)"
                  placeholder="ระบุหมายเหตุสำหรับพิมพ์/แชร์..."
                />
                <CollapsibleDetailField
                  value={internalNotes}
                  onChange={setInternalNotes}
                  addLabel="เพิ่มโน้ตภายในบริษัท"
                  editLabel="โน้ตภายในบริษัท"
                  placeholder="บันทึกช่วยจำภายในทีม..."
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-sm font-bold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={vatEnabled && priceType !== 'no_vat'}
                    disabled={priceType === 'no_vat'}
                    onChange={(e) => {
                      setVatEnabled(e.target.checked)
                      if (!e.target.checked) setVatOverride('')
                    }}
                    className="h-4 w-4 rounded text-[#1E88E5]"
                  />
                  <span>คิดภาษีมูลค่าเพิ่ม (VAT 7%)</span>
                </label>

                {vatEnabled && priceType !== 'no_vat' && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500">ปรับยอด VAT เอง:</span>
                    <div className="w-28">
                      <CurrencyInput
                        placeholder={String(totals.vatAmount)}
                        value={vatOverride}
                        onChange={setVatOverride}
                        showScaleHelper={false}
                        ariaLabel="ปรับยอด VAT เอง"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="border-t border-slate-200/80 pt-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="flex items-center gap-2 text-sm font-bold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={whtEnabled}
                      onChange={(e) => setWhtEnabled(e.target.checked)}
                      className="h-4 w-4 rounded text-purple-600"
                    />
                    <Percent className="h-4 w-4 text-purple-600" />
                    <span>หักภาษี ณ ที่จ่าย (สร้างข้อมูล WT อัตโนมัติ)</span>
                  </label>

                  {whtEnabled && (
                    <Select
                      aria-label="แบบ ภ.ง.ด."
                      value={whtForm}
                      onChange={(e) => setWhtFormPick(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-sm font-semibold"
                    >
                      <option value="WHT_3">ภ.ง.ด.3 (บุคคลธรรมดา)</option>
                      <option value="WHT_53">ภ.ง.ด.53 (นิติบุคคล)</option>
                    </Select>
                  )}
                </div>

                <WarningLine text={whtWarning} />

                {whtEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <WhtRateInput
                      value={whtRate}
                      onChange={setWhtRate}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 pr-8 text-sm"
                    />
                    <div className="rounded-lg bg-purple-50 border border-purple-200 px-3 py-2 text-sm flex items-center justify-between">
                      <span className="text-purple-700">ภาษีหัก (จากฐานก่อน VAT):</span>
                      <span className="font-bold tabular-nums text-purple-900">{baht(totals.whtAmount)} {currency}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right: Summary Box */}
            <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>รวมเป็นเงิน (ก่อน VAT)</span>
                <span className="font-semibold tabular-nums">{baht(totals.subtotal)} {currency}</span>
              </div>
              {totals.totalDiscount > 0 && (
                <div className="flex justify-between text-slate-500">
                  <span>ส่วนลดรวม</span>
                  <span className="tabular-nums">-{baht(totals.totalDiscount)} {currency}</span>
                </div>
              )}
              <div className="flex justify-between text-slate-600">
                <span>ภาษีมูลค่าเพิ่ม (VAT {totals.vatRate}%)</span>
                <span className="font-semibold tabular-nums">{baht(totals.vatAmount)} {currency}</span>
              </div>
              <div className="flex justify-between font-bold text-slate-800 border-t border-slate-100 pt-2">
                <span>จำนวนเงินรวมทั้งสิ้น</span>
                <span className="tabular-nums">{baht(totals.totalAmount)} {currency}</span>
              </div>
              {totals.whtAmount > 0 && (
                <div className="flex justify-between text-purple-700">
                  <span>หัก ณ ที่จ่าย ({totals.whtRate}%)</span>
                  <span className="font-semibold tabular-nums">{baht(totals.whtAmount)} {currency}</span>
                </div>
              )}
              <div className="flex justify-between items-baseline border-t border-slate-200 pt-2.5 text-sm font-bold text-[#1E88E5]">
                <span>ยอดชำระสุทธิ</span>
                <span className="text-lg tabular-nums">{baht(totals.netPayable)} {currency}</span>
              </div>
              <div className="text-xs text-slate-400 text-right">
                ({thaiBahtText(totals.netPayable)})
              </div>
            </div>
          </div>

          {/* Section 4: Payment & Tax Invoice Tabs + 2-Box Attachments */}
          <div className="rounded-xl border border-slate-200/90 bg-white overflow-hidden">
            <div className="flex border-b border-slate-200 bg-slate-50/70 px-4 pt-2 gap-2">
              <button
                type="button"
                onClick={() => setActiveBottomTab('payment')}
                className={`px-3 py-2 text-sm font-semibold rounded-t-lg border-b-2 transition cursor-pointer ${
                  activeBottomTab === 'payment'
                    ? 'border-[#1E88E5] text-[#1E88E5] bg-white'
                    : 'border-transparent text-slate-500 hover:text-slate-700'
                }`}
              >
                การชำระเงิน / แหล่งเงิน
              </button>
              <button
                type="button"
                onClick={() => setActiveBottomTab('tax_invoice')}
                className={`px-3 py-2 text-sm font-semibold rounded-t-lg border-b-2 transition cursor-pointer ${
                  activeBottomTab === 'tax_invoice'
                    ? 'border-[#1E88E5] text-[#1E88E5] bg-white'
                    : 'border-transparent text-slate-500 hover:text-slate-700'
                }`}
              >
                ข้อมูลใบกำกับภาษีที่ได้รับ
              </button>
            </div>

            <div className="p-4 space-y-4">
              {activeBottomTab === 'payment' ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {[
                      { id: 'company_bank', label: 'โอนจ่ายทันที (บัญชีบริษัท)', desc: 'ตัดเงินและบันทึกจ่ายแล้วทันที', icon: Building2 },
                      { id: 'credit_ap', label: 'รอชำระเงิน (เครดิต)', desc: 'ตั้งค้างชำระตามวันครบกำหนด', icon: Clock },
                      { id: 'advance_payment', label: 'สำรองจ่าย (รอคืนเงิน)', desc: 'ผู้บริหาร/พนักงานจ่ายก่อน', icon: UserCheck },
                    ].map((opt) => {
                      const Icon = opt.icon
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPaymentSource(opt.id)}
                          className={`rounded-xl border p-3 text-left transition cursor-pointer flex items-start gap-2.5 ${
                            paymentSource === opt.id
                              ? 'border-[#1E88E5] bg-[#E3F2FD]/50'
                              : 'border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Icon className="h-4 w-4 text-[#1E88E5] mt-0.5 shrink-0" />
                          <div>
                            <div className="text-sm font-bold text-slate-800">{opt.label}</div>
                            <div className="text-xs text-slate-500">{opt.desc}</div>
                          </div>
                        </button>
                      )
                    })}
                  </div>

                  {paymentSource === 'company_bank' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-1">วิธีการชำระ</label>
                        <Select
                          value={paymentMethod}
                          onChange={(e) => setPaymentMethod(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        >
                          <option value="โอนเงิน">โอนเงินธนาคาร</option>
                          <option value="เงินสด">เงินสดย่อย</option>
                          <option value="เช็ค">เช็คสั่งจ่าย</option>
                          <option value="บัตรเครดิต">บัตรเครดิตบริษัท</option>
                        </Select>
                      </div>
                      <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-1">ตัดบัญชีบริษัท</label>
                        {!payAccounts.loading && !payAccounts.all.length ? (
                          <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800">{NO_PAYMENT_ACCOUNTS_MSG}</div>
                        ) : (
                          <Select
                            value={companyBankAccount}
                            onChange={(e) => setCompanyBankAccount(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                          >
                            {payAccounts.all.map((a) => <option key={a.code} value={a.code}>{paymentAccountLabel(a)}</option>)}
                          </Select>
                        )}
                      </div>
                      <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-1">เลขที่อ้างอิงสลิป</label>
                        <input
                          type="text"
                          placeholder="Ref / เลขสลิป"
                          value={companyBankSlipRef}
                          onChange={(e) => setCompanyBankSlipRef(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        />
                      </div>
                    </div>
                  )}

                  {paymentSource === 'credit_ap' && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-sm font-semibold text-slate-700 mb-1">ประเภทการจ่าย (กำหนดการแจ้งเตือน)</label>
                          <Select
                            value={payReminder}
                            onChange={(e) => setPayReminder(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                          >
                            {Object.entries(REMINDER_CHANNELS).map(([k, c]) => (
                              <option key={k} value={k}>
                                {c.label} — เตือนก่อน {c.offsets.map((o) => (o === 0 ? 'วันครบกำหนด' : `${o} วัน`)).join(' และ ')}
                              </option>
                            ))}
                          </Select>
                        </div>
                        {payReminder === 'contractor' && (
                          <div>
                            <label className="block text-sm font-semibold text-slate-700 mb-1">ประเภทผู้รับเหมา *</label>
                            <Select
                              value={contractorTrade}
                              onChange={(e) => setContractorTrade(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                            >
                              <option value="">-- เลือก --</option>
                              <option value="โยธา">ผู้รับเหมาโยธา</option>
                              <option value="โซล่าเซลล์">ผู้รับเหมาโซล่าเซลล์</option>
                            </Select>
                          </div>
                        )}
                        <div>
                          <label className="block text-sm font-semibold text-slate-700 mb-1">วันที่ใบวางบิล / ใบแจ้งหนี้</label>
                          <input
                            type="date"
                            value={payee.billing_date}
                            onChange={(e) => setPayee((p) => ({ ...p, billing_date: e.target.value }))}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-slate-700 mb-1">ธนาคารของผู้รับเงิน</label>
                          <input
                            value={payee.payee_bank_name}
                            placeholder="เช่น กสิกรไทย"
                            onChange={(e) => setPayee((p) => ({ ...p, payee_bank_name: e.target.value }))}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-slate-700 mb-1">เลขบัญชีของผู้รับเงิน (ร้าน / ช่าง)</label>
                          <input
                            value={payee.payee_bank_account_no}
                            placeholder="xxx-x-xxxxx-x"
                            onChange={(e) => setPayee((p) => ({ ...p, payee_bank_account_no: e.target.value }))}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                          />
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-200 p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-semibold text-slate-700">
                            งวดจ่าย <span className="font-normal text-slate-400">(ไม่ใส่ = จ่ายครั้งเดียวตามวันครบกำหนด)</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setSchedRows((rows) => [...rows, { due_date: rows.at(-1)?.due_date || dueDate, amount: '', note: '' }])}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Plus className="h-4 w-4" /> เพิ่มงวด
                          </button>
                        </div>
                        {schedRows.map((r, i) => (
                          <div key={i} className="grid grid-cols-[2rem_9rem_8rem_1fr_2rem] items-center gap-2">
                            <span className="text-center text-sm font-mono text-slate-500">{i + 1}</span>
                            <input
                              type="date"
                              value={r.due_date}
                              onChange={(e) => patchSched(i, { due_date: e.target.value })}
                              className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm"
                            />
                            <CurrencyInput className="!py-2 !text-sm" value={r.amount} showScaleHelper={false} onChange={(v) => patchSched(i, { amount: v })} />
                            <InlineNote ariaLabel={`หมายเหตุงวดที่ ${i + 1}`} placeholder="หมายเหตุ เช่น มัดจำ / เลขเช็ค" value={r.note} onChange={(v) => patchSched(i, { note: v })} />
                            <button
                              type="button"
                              onClick={() => setSchedRows((rows) => rows.filter((_, j) => j !== i))}
                              className="text-rose-600"
                              title="ลบงวด"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        ))}
                        {schedRows.length > 0 && (
                          <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-semibold text-slate-700">
                            <span>รวมทุกงวด / ยอดเอกสาร</span>
                            <span className="tabular-nums">
                              {baht(schedRows.reduce((s, r) => s + (Number(r.amount) || 0), 0))} / {baht(totals.totalAmount)}
                            </span>
                          </div>
                        )}
                        <FieldError error={errors.schedule} />
                      </div>
                    </div>
                  )}

                  {paymentSource === 'advance_payment' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-1">ผู้สำรองจ่าย</label>
                        <Select
                          value={advancePayerType}
                          onChange={(e) => setAdvancePayerType(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        >
                          <option value="manager">หัวหน้างานโครงการ (Project Manager)</option>
                          <option value="other">ระบุชื่อผู้สำรองจ่ายเอง</option>
                        </Select>
                      </div>
                      {advancePayerType === 'other' && (
                        <div>
                          <label className="block text-sm font-semibold text-slate-700 mb-1">ชื่อ-สกุล ผู้สำรองจ่าย</label>
                          <input
                            type="text"
                            value={advancePayerName}
                            onChange={(e) => {
                              setAdvancePayerName(e.target.value)
                              if (errors.advancePayerName) setErrors((p) => ({ ...p, advancePayerName: '' }))
                            }}
                            className={`w-full rounded-lg border px-3 py-2 text-sm ${fieldErrorClass(errors.advancePayerName)}`}
                          />
                          <FieldError error={errors.advancePayerName} />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1">เลขที่ใบกำกับภาษีของผู้ขาย</label>
                    <input
                      type="text"
                      placeholder="เช่น IV-2026-0012"
                      value={vendorTaxInvoiceNo}
                      onChange={(e) => {
                        setVendorTaxInvoiceNo(e.target.value)
                        if (errors.vendorTaxInvoiceNo) setErrors((p) => ({ ...p, vendorTaxInvoiceNo: '' }))
                      }}
                      className={`w-full rounded-lg border px-3 py-2 text-sm font-mono ${fieldErrorClass(errors.vendorTaxInvoiceNo)}`}
                    />
                    <FieldError error={errors.vendorTaxInvoiceNo} />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1">วันที่บนใบกำกับภาษี</label>
                    <input
                      type="date"
                      value={taxInvoiceDate}
                      onChange={(e) => setTaxInvoiceDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              )}

              {/* 2-Box Attachments (max 10 files each) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                {/* Box 1: General Docs */}
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-bold text-slate-700 flex items-center gap-1.5">
                      <Paperclip className="h-4 w-4 text-[#1E88E5]" />
                      ไฟล์เอกสารทั่วไป (ใบแจ้งหนี้ / ใบกำกับภาษี)
                    </span>
                    <span className="text-xs text-slate-400">{docAttachments.length}/10 ไฟล์</span>
                  </div>
                  <label className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer">
                    <Upload className="h-4 w-4 text-[#1E88E5]" />
                    <span>{uploadingBox === 'doc' ? 'กำลังอัปโหลด...' : 'เลือกไฟล์เอกสาร'}</span>
                    <input
                      type="file"
                      multiple
                      disabled={docAttachments.length >= 10 || uploadingBox !== ''}
                      onChange={(e) => handleMultiFileUpload(e.target.files, 'doc')}
                      className="hidden"
                    />
                  </label>
                  {docAttachments.length > 0 && (
                    <div className="space-y-1 max-h-24 overflow-y-auto">
                      {docAttachments.map((f, idx) => (
                        <div key={`${f.name}-${idx}`} className="flex items-center justify-between text-xs bg-white rounded-lg px-2.5 py-1 border border-slate-200">
                          <span className="truncate pr-2">{f.name}</span>
                          <button type="button" onClick={() => removeAttachment('doc', idx)} className="text-rose-500 hover:text-rose-700 cursor-pointer">
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Box 2: Financial Proof */}
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-bold text-slate-700 flex items-center gap-1.5">
                      <CreditCard className="h-4 w-4 text-[#68B92E]" />
                      ไฟล์หลักฐานการเงิน (สลิปโอนเงิน)
                    </span>
                    <span className="text-xs text-slate-400">{paymentAttachments.length}/10 ไฟล์</span>
                  </div>
                  <label className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer">
                    <Upload className="h-4 w-4 text-[#68B92E]" />
                    <span>{uploadingBox === 'payment' ? 'กำลังอัปโหลด...' : 'เลือกไฟล์สลิป'}</span>
                    <input
                      type="file"
                      multiple
                      accept="image/*,.pdf"
                      disabled={paymentAttachments.length >= 10 || uploadingBox !== ''}
                      onChange={(e) => handleMultiFileUpload(e.target.files, 'payment')}
                      className="hidden"
                    />
                  </label>
                  {paymentAttachments.length > 0 && (
                    <div className="space-y-1 max-h-24 overflow-y-auto">
                      {paymentAttachments.map((f, idx) => (
                        <div key={`${f.name}-${idx}`} className="flex items-center justify-between text-xs bg-white rounded-lg px-2.5 py-1 border border-slate-200">
                          <span className="truncate pr-2">{f.name}</span>
                          <button type="button" onClick={() => removeAttachment('payment', idx)} className="text-rose-500 hover:text-rose-700 cursor-pointer">
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Submit Footer */}
          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving || uploadingBox !== ''}
              className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-5 py-2 text-sm font-semibold text-white shadow-sm transition inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>{saving ? 'กำลังบันทึก...' : 'บันทึกเอกสารค่าใช้จ่าย'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
