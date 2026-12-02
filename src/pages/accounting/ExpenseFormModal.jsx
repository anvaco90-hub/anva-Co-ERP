import { useState, useEffect } from 'react'
import {
  Receipt,
  Building2,
  UserCheck,
  Calendar,
  DollarSign,
  Paperclip,
  Upload,
  X,
  CheckCircle2,
  Clock,
  AlertTriangle,
  FileText,
  CreditCard,
  User,
} from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ensureLegacyVendorId } from '../../lib/contactsSync'
import { baht } from '../../lib/projects'
import { thaiBahtText, getThaiDigitScale } from '../../lib/accounting'
import { uploadFile } from '../../lib/files'
import { FieldError, fieldErrorClass } from '../../components/FieldError'
import SearchableSelect from '../../components/SearchableSelect'
import CurrencyInput from '../../components/CurrencyInput'
import { loadInternalCategories, syncInternalCategoriesFromDb, addInternalCategoryDb } from '../../lib/internalExpenseCategories'

export const EXPENSE_ACCOUNTS = [
  { code: '5110-01', name: 'ต้นทุนวัสดุก่อสร้างและอุปกรณ์', category: 'Cost of Materials' },
  { code: '5120-01', name: 'ต้นทุนค่าแรงงานก่อสร้างและหน้างาน', category: 'Direct Labor Cost' },
  { code: '5130-01', name: 'ต้นทุนค่าจ้างผู้รับเหมาช่วง', category: 'Subcontractor Cost' },
  { code: '5140-01', name: 'ต้นทุนค่าเช่าเครื่องจักรและยานพาหนะโครงการ', category: 'Machinery Rental' },
  { code: '5210-01', name: 'เงินเดือนและค่าตอบแทนพนักงาน', category: 'Salaries & Benefits' },
  { code: '5220-01', name: 'ค่าน้ำมันเชื้อเพลิงและค่าเดินทาง (Fleet Card)', category: 'Fuel & Travel' },
  { code: '5230-01', name: 'ค่าสาธารณูปโภค ค่าโทรศัพท์ และอินเทอร์เน็ต', category: 'Utilities' },
  { code: '5260-01', name: 'ค่าซ่อมแซมและบำรุงรักษา (Repairs & Maintenance)', category: 'Repairs & Maintenance' },
  { code: '5270-01', name: 'ค่าวัสดุสำนักงานและค่าใช้จ่ายเบ็ดเตล็ดภายใน', category: 'Office & Misc' },
  { code: '5240-01', name: 'ค่าเสื่อมราคาและค่าตัดจำหน่าย', category: 'Depreciation' },
  { code: '5250-01', name: 'ค่าธรรมเนียมธนาคารและค่าที่ปรึกษา', category: 'Bank Charges & Fees' },
  { code: '1520-01', name: 'ยานพาหนะและเครื่องจักรกลหนัก (สินทรัพย์ถาวร)', category: 'Fixed Asset' },
  { code: '1510-01', name: 'อาคารสำนักงานและสโตร์ (สินทรัพย์ถาวร)', category: 'Fixed Asset' },
]

export const WHT_RATES = [
  { rate: 0, label: 'ไม่หักภาษี ณ ที่จ่าย (0%)', formHint: '-' },
  { rate: 1, label: '1% - ค่าขนส่ง / ค่าเบี้ยประกันวินาศภัย', formHint: 'ภ.ง.ด.3 / ภ.ง.ด.53' },
  { rate: 2, label: '2% - ค่าโฆษณา', formHint: 'ภ.ง.ด.3 / ภ.ง.ด.53' },
  { rate: 3, label: '3% - ค่าจ้างทำของ / ค่าบริการ / ผู้รับเหมา', formHint: 'ภ.ง.ด.3 / ภ.ง.ด.53' },
  { rate: 5, label: '5% - ค่าเช่าทรัพย์สิน / ยานพาหนะ', formHint: 'ภ.ง.ด.3 / ภ.ง.ด.53' },
]

export default function ExpenseFormModal({ isOpen, onClose, onSuccess, projects = [], vendors = [], initialInternalMode = false }) {
  if (!isOpen) return null

  const today = new Date().toISOString().slice(0, 10)
  const defaultDocNo = `EXP${today.replace(/-/g, '').slice(0, 6)}${Math.floor(1000 + Math.random() * 9000)}`

  const [categories, setCategories] = useState(loadInternalCategories)
  const [selectedCategoryLabel, setSelectedCategoryLabel] = useState('')
  const [showAddCat, setShowAddCat] = useState(false)
  const [newCatName, setNewCatName] = useState('')
  const [newCatAccount, setNewCatAccount] = useState('5270-01')

  useEffect(() => {
    syncInternalCategoriesFromDb().then((cats) => setCategories(cats))
  }, [])

  const [expenseNo, setExpenseNo] = useState(defaultDocNo)
  const [expenseDate, setExpenseDate] = useState(today)
  const [vendorId, setVendorId] = useState('')
  const [vendorNameCustom, setVendorNameCustom] = useState('')
  const [projectId, setProjectId] = useState('')
  const [accountCode, setAccountCode] = useState(initialInternalMode ? '5230-01' : '5110-01')
  const [description, setDescription] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('โอนเงิน')

  // แหล่งที่มาของเงิน (Payment Source)
  const [paymentSource, setPaymentSource] = useState('company_bank') // 'company_bank' | 'advance_payment'
  const [companyBankAccount, setCompanyBankAccount] = useState('1110-02') // KBANK
  const [companyBankSlipRef, setCompanyBankSlipRef] = useState('')
  const [advancePayerType, setAdvancePayerType] = useState('manager') // 'manager' | 'other'
  const [advancePayerName, setAdvancePayerName] = useState('')
  
  // State ไฟล์แนบเอกสาร (สลิป/บิล/ใบเสร็จ)
  const [attachedFile, setAttachedFile] = useState(null)
  const [uploadingAttachment, setUploadingAttachment] = useState(false)

  // Tax & Amount states
  const [subtotal, setSubtotal] = useState('')
  const [hasVat, setHasVat] = useState(!initialInternalMode)
  const [vendorTaxInvoiceNo, setVendorTaxInvoiceNo] = useState('')
  const [taxInvoiceDate, setTaxInvoiceDate] = useState(today)
  const [whtRate, setWhtRate] = useState(0)
  const [isAsset, setIsAsset] = useState(false)

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [errors, setErrors] = useState({})

  // Determine vendor name and juristic/natural person
  const selectedVendor = vendors.find((v) => v.id === vendorId)
  const effectiveVendorName = selectedVendor ? selectedVendor.vendor_name : vendorNameCustom
  const isJuristic = /บริษัท|บจก|หจก|ห้างหุ้นส่วน|จำกัด|มหาชน/i.test(effectiveVendorName)
  const whtFormType = whtRate > 0 ? (isJuristic ? 'ภ.ง.ด.53 (นิติบุคคล)' : 'ภ.ง.ด.3 (บุคคลธรรมดา)') : null

  // Auto-switch account code if marked as asset
  useEffect(() => {
    if (isAsset) {
      if (!accountCode.startsWith('15')) {
        setAccountCode('1520-01')
      }
    } else {
      if (accountCode.startsWith('15')) {
        setAccountCode('5110-01')
      }
    }
  }, [isAsset])

  // Calculations
  const numericSubtotal = Number(subtotal) || 0
  const vatAmount = hasVat ? Math.round(numericSubtotal * 0.07 * 100) / 100 : 0
  const whtAmount = whtRate > 0 ? Math.round(numericSubtotal * (whtRate / 100) * 100) / 100 : 0
  const totalAmount = Math.round((numericSubtotal + vatAmount) * 100) / 100
  const netPayable = Math.round((totalAmount - whtAmount) * 100) / 100

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    const newErrors = {}

    if (numericSubtotal <= 0) {
      newErrors.subtotal = 'ช่องนี้ยังไม่กรอก ช่องว่างนะ (ระบุมูลค่าก่อนภาษี)'
    }
    if (!description.trim()) {
      newErrors.description = 'ช่องนี้ยังไม่กรอก ช่องว่างนะ (ระบุรายละเอียดค่าใช้จ่าย)'
    }
    if (hasVat && !vendorTaxInvoiceNo.trim()) {
      newErrors.vendorTaxInvoiceNo = 'ช่องนี้ยังไม่กรอก ช่องว่างนะ (ระบุเลขที่ใบกำกับภาษีสำหรับ VAT 7%)'
    }
    if (paymentSource === 'advance_payment' && advancePayerType === 'other' && !advancePayerName.trim()) {
      newErrors.advancePayerName = 'ช่องนี้ยังไม่กรอก ช่องว่างนะ (ระบุชื่อผู้สำรองจ่าย)'
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors)
      setError('ไม่สามารถบันทึกได้: มีช่องที่ยังไม่ได้กรอก (กรุณาตรวจสอบช่องที่มีข้อความเตือนสีแดง)')
      return
    }

    setSaving(true)
    try {
      // 0. อัปโหลดไฟล์แนบหลักฐาน (ถ้ามี)
      let uploadedAttachmentUrl = null
      if (attachedFile) {
        setUploadingAttachment(true)
        try {
          const upRes = await uploadFile(attachedFile, 'delivery-notes')
          if (upRes?.r2Key) {
            uploadedAttachmentUrl = upRes.r2Key
          } else if (upRes?.name) {
            uploadedAttachmentUrl = upRes.name
          }
        } catch (upErr) {
          console.warn('Expense attachment upload fallback:', upErr)
          uploadedAttachmentUrl = attachedFile.name
        } finally {
          setUploadingAttachment(false)
        }
      }

      const isAdvance = paymentSource === 'advance_payment'
      const expStatus = isAdvance ? 'รอคืนเงินสำรองจ่าย' : 'จ่ายเงินแล้ว'
      const accStatus = isAdvance ? 'รอดำเนินการ' : 'อนุมัติแล้ว'
      const payerName = isAdvance ? (advancePayerType === 'manager' ? 'หัวหน้างานโครงการ (Project Manager)' : advancePayerName.trim()) : null

      const resolvedVendorId = selectedVendor
        ? await ensureLegacyVendorId(selectedVendor)
        : vendorId
        ? await ensureLegacyVendorId(vendorId)
        : null

      let payload = {
        expense_no: expenseNo,
        expense_date: expenseDate,
        vendor_id: resolvedVendorId || null,
        project_id: projectId || null,
        expense_category: isAsset
          ? 'สินทรัพย์ถาวร'
          : selectedCategoryLabel || (initialInternalMode ? 'ค่าใช้จ่ายสำนักงานและดำเนินงาน' : 'งานก่อสร้างและดำเนินงาน'),
        account_code: accountCode,
        description: description.trim(),
        payment_method: paymentMethod,
        payment_source: paymentSource,
        company_bank_account: !isAdvance ? companyBankAccount : null,
        advance_payer_type: isAdvance ? advancePayerType : null,
        advance_payer_name: payerName,
        reimbursement_status: isAdvance ? 'รอคืนเงินสำรองจ่าย' : 'none',
        subtotal: numericSubtotal,
        vat_rate: hasVat ? 7.0 : 0.0,
        vat_amount: vatAmount,
        wht_rate: whtRate,
        wht_amount: whtAmount,
        total_amount: totalAmount,
        vendor_tax_invoice_no: hasVat ? vendorTaxInvoiceNo.trim() : null,
        tax_invoice_date: hasVat ? taxInvoiceDate : null,
        is_asset: isAsset,
        status: expStatus,
        accounting_status: accStatus,
      }

      let expData = null
      let activePayload = { ...payload }
      for (let attempt = 0; attempt < 5; attempt++) {
        const { data, error: insertError } = await supabase
          .from('expenses')
          .insert(activePayload)
          .select()
          .single()

        if (!insertError && data) {
          expData = data
          break
        }
        const colMatch =
          insertError?.message?.match(/column "(.*?)" of relation "expenses" does not exist/i) ||
          insertError?.message?.match(/Could not find the '(.*?)' column of 'expenses'/i)
        if (colMatch && colMatch[1]) {
          delete activePayload[colMatch[1]]
          continue
        }
        throw insertError
      }

      // บันทึกสมุดรายวันอัตโนมัติ (GL Posting)
      let currentJvId = null
      try {
        const jvDate = expenseDate || new Date().toISOString().slice(0, 10)
        const dateCompact = jvDate.replace(/-/g, '').slice(0, 6)
        const jvNo = `EXP${dateCompact}${Math.floor(1000 + Math.random() * 9000)}`

        const creditAccCode = !isAdvance ? companyBankAccount : '2160-01' // 2160-01 ค่าใช้จ่ายค้างจ่าย/เงินทดรอง
        const neededCoa = [accountCode, '1150-01', '2140-01', creditAccCode]
        const { data: coaData } = await supabase
          .from('chart_of_accounts')
          .select('id, account_code')
          .in('account_code', neededCoa)

        const coaMap = (coaData || []).reduce((acc, c) => ({ ...acc, [c.account_code]: c.id }), {})
        const attachNote = attachedFile ? ` [หลักฐาน: ${attachedFile.name}]` : ''

        const { data: jvRow } = await supabase
          .from('journal_entries')
          .insert({
            entry_no: jvNo,
            entry_date: jvDate,
            source_module: 'manual',
            reference_type: 'EXP',
            reference_id: expData.id,
            project_id: projectId || null,
            description: `บันทึกค่าใช้จ่าย ${expenseNo}: ${description.trim()} (${!isAdvance ? 'ตัดบัญชีบริษัท' : `สำรองจ่ายโดย ${payerName}`})${attachNote}`,
            accounting_status: 'รอดำเนินการ',
          })
          .select()
          .single()

        if (jvRow?.id) {
          currentJvId = jvRow.id
          const lines = []
          // Dr. ค่าใช้จ่าย (หรือสินทรัพย์ถาวร)
          if (coaMap[accountCode]) {
            lines.push({
              journal_entry_id: jvRow.id,
              account_id: coaMap[accountCode],
              debit: numericSubtotal,
              credit: 0,
              line_description: `${description.trim()} - ${expenseNo}`,
            })
          }
          // Dr. ภาษีซื้อ (ถ้ามี)
          if (hasVat && vatAmount > 0 && coaMap['1150-01']) {
            lines.push({
              journal_entry_id: jvRow.id,
              account_id: coaMap['1150-01'],
              debit: vatAmount,
              credit: 0,
              line_description: `ภาษีซื้อ 7% - ใบกำกับภาษี ${vendorTaxInvoiceNo}`,
            })
          }
          // Cr. ภาษีเงินได้หัก ณ ที่จ่ายค้างจ่าย (ถ้ามี)
          if (whtRate > 0 && whtAmount > 0 && coaMap['2140-01']) {
            lines.push({
              journal_entry_id: jvRow.id,
              account_id: coaMap['2140-01'],
              debit: 0,
              credit: whtAmount,
              line_description: `หัก ณ ที่จ่าย ${whtRate}% (${whtFormType?.split(' ')[0] || ''})`,
            })
          }
          // Cr. บัญชีธนาคารบริษัท หรือ ค่าใช้จ่ายค้างจ่าย
          if (coaMap[creditAccCode]) {
            lines.push({
              journal_entry_id: jvRow.id,
              account_id: coaMap[creditAccCode],
              debit: 0,
              credit: netPayable,
              line_description: !isAdvance ? `ตัดเงินจากบัญชีบริษัท (${creditAccCode})` : `เงินสำรองจ่ายรอคืน (${payerName})`,
            })
          }
          if (lines.length > 0) {
            const { error: linesErr } = await supabase.from('journal_entry_lines').insert(lines)
            if (!linesErr && accStatus === 'อนุมัติแล้ว') {
              await supabase
                .from('journal_entries')
                .update({ accounting_status: 'อนุมัติแล้ว' })
                .eq('id', jvRow.id)
            }
          }
        }
      } catch (jvErr) {
        console.warn('Auto JV warning for expense:', jvErr)
      }

      // บันทึกลงตาราง payment_transactions สำหรับกรณีโอนตัดบัญชีบริษัททันที
      if (!isAdvance && expData?.id) {
        try {
          const ptPayload = {
            transaction_no: `PV-${expenseNo}`,
            document_type: 'EXP',
            document_id: expData.id,
            document_no: expenseNo,
            project_id: projectId || null,
            payment_stage: 'full',
            payment_channel: paymentMethod === 'โอนเงิน' ? (companyBankAccount || 'โอนเงิน') : paymentMethod,
            amount_paid: netPayable,
            payment_date: expenseDate,
            company_bank_account: companyBankAccount,
            slip_reference_no: companyBankSlipRef || uploadedAttachmentUrl || null,
            notes: `จ่ายค่าใช้จ่าย ${expenseNo}: ${description.trim()}${attachedFile?.name ? ` [ไฟล์แนบ: ${attachedFile.name}]` : ''}`,
            journal_entry_id: currentJvId || null,
          }
          await supabase.from('payment_transactions').insert(ptPayload)
        } catch (ptErr) {
          console.warn('Payment transaction notice for expense:', ptErr)
        }
      }

      if (onSuccess) onSuccess(expData)
      onClose()
    } catch (err) {
      console.error('Error creating expense:', err)
      setError(err.message || 'บันทึกค่าใช้จ่ายไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4 backdrop-blur-xs overflow-y-auto">
      <div className="w-full max-w-4xl rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-800 my-4 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-600 dark:text-amber-400">
              <Receipt className="h-5 w-5" />
            </span>
            <div>
              <h3 className="font-bold text-slate-900 dark:text-white text-base">
                {initialInternalMode ? 'บันทึกค่าใช้จ่ายสำนักงานและดำเนินงาน' : 'บันทึกค่าใช้จ่ายใหม่ (EXP)'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {initialInternalMode
                  ? 'กรอกค่าสาธารณูปโภค ค่าซ่อมแซม ค่าเดินทาง หรือค่าใช้จ่ายสำนักงานใน 3 ขั้นตอน'
                  : 'กรอกข้อมูลรายการ ยอดเงิน/ภาษี และการชำระเงิน'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg p-1.5 transition cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-5 sm:p-6 overflow-y-auto space-y-5 text-xs flex-1">
            {error && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
                {error}
              </div>
            )}

            {/* Quick Categories + Add Category */}
            <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/50 dark:bg-amber-950/20 px-3.5 py-2.5 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold text-amber-900 dark:text-amber-300 mr-1">
                  หมวดหมู่ค่าใช้จ่าย:
                </span>
                {categories.map((cat) => {
                  const active = selectedCategoryLabel === cat.label
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      onClick={() => {
                        setProjectId('')
                        setAccountCode(cat.accountCode)
                        setSelectedCategoryLabel(cat.label)
                      }}
                      className={`rounded-full px-3 py-1 text-[11px] font-medium border transition cursor-pointer ${
                        active
                          ? 'bg-amber-500 text-slate-950 border-amber-600 font-semibold shadow-2xs'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-amber-200 dark:border-slate-700 hover:bg-amber-100'
                      }`}
                    >
                      {cat.label}
                    </button>
                  )
                })}
                <button
                  type="button"
                  onClick={() => setShowAddCat((prev) => !prev)}
                  className="rounded-full px-2.5 py-1 text-[11px] font-semibold border border-dashed border-amber-400 text-amber-800 dark:text-amber-300 hover:bg-amber-100 transition cursor-pointer"
                >
                  + เพิ่มหมวดหมู่
                </button>
              </div>

              {showAddCat && (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-amber-200/80">
                  <input
                    type="text"
                    placeholder="ชื่อหมวดหมู่ใหม่ เช่น ค่ารับรอง, ค่าเช่าคลัง..."
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    className="flex-1 min-w-[200px] px-2.5 py-1.5 border border-amber-300 rounded-lg text-xs bg-white text-slate-900"
                  />
                  <div className="min-w-[240px]">
                    <SearchableSelect
                      value={newCatAccount}
                      onChange={(val) => setNewCatAccount(val)}
                      size="sm"
                      options={EXPENSE_ACCOUNTS.map((acc) => ({
                        value: acc.code,
                        label: acc.name,
                        badge: acc.code,
                        keywords: `${acc.code} ${acc.name}`,
                      }))}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!newCatName.trim()) return
                      const updated = await addInternalCategoryDb({ label: newCatName, accountCode: newCatAccount })
                      setCategories(updated)
                      setSelectedCategoryLabel(newCatName.trim())
                      setAccountCode(newCatAccount)
                      setNewCatName('')
                      setShowAddCat(false)
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
                  >
                    บันทึกหมวดหมู่
                  </button>
                </div>
              )}
            </div>

            {/* Step 1: ข้อมูลรายการ */}
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-900 text-white text-[11px] font-bold">1</span>
                <h4 className="font-bold text-slate-900 dark:text-white text-xs">ข้อมูลรายการค่าใช้จ่าย</h4>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-6">
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    รายละเอียดค่าใช้จ่าย <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    placeholder="เช่น ค่าไฟฟ้าสำนักงานเดือน ธ.ค., ค่าซ่อมแอร์..."
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value)
                      if (errors.description) setErrors((prev) => ({ ...prev, description: '' }))
                    }}
                    className={fieldErrorClass(errors.description, 'w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500')}
                  />
                  <FieldError error={errors.description} />
                </div>

                <div className="md:col-span-3">
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    วันที่จ่าย <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={expenseDate}
                    onChange={(e) => setExpenseDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>

                <div className="md:col-span-3">
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    เลขที่เอกสาร
                  </label>
                  <input
                    type="text"
                    required
                    value={expenseNo}
                    onChange={(e) => setExpenseNo(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-800 font-semibold text-slate-900 dark:text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    ผู้รับเงิน / ร้านค้า
                  </label>
                  <SearchableSelect
                    value={vendorId}
                    onChange={(val, opt) => {
                      setVendorId(val)
                      if (opt?.label) setVendorNameCustom('')
                    }}
                    options={[
                      { value: '', label: '-- เลือกจากทะเบียน หรือพิมพ์ชื่อด้านล่าง --' },
                      ...vendors.map((v) => ({
                        value: v.id,
                        label: v.vendor_name,
                        badge: v.vendor_code || 'คู่ค้า',
                        keywords: `${v.vendor_name} ${v.vendor_code || ''}`,
                      })),
                    ]}
                    placeholder="พิมพ์ค้นหาร้านค้า..."
                    allowCustom={true}
                    customPlaceholder="กด Enter เพื่อใช้ชื่อนี้"
                    onCustomChange={(customVal) => {
                      setVendorId('')
                      setVendorNameCustom(customVal)
                    }}
                  />
                  {!vendorId && (
                    <input
                      type="text"
                      placeholder="หรือพิมพ์ชื่อร้านค้า / การไฟฟ้า / การประปา..."
                      value={vendorNameCustom}
                      onChange={(e) => setVendorNameCustom(e.target.value)}
                      className="w-full mt-1.5 px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg text-xs bg-white dark:bg-slate-800"
                    />
                  )}
                </div>

                <div className="space-y-2">
                  <div>
                    <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                      หมวดบัญชี <span className="text-rose-500">*</span>
                    </label>
                    <SearchableSelect
                      value={accountCode}
                      onChange={(val) => setAccountCode(val)}
                      options={EXPENSE_ACCOUNTS.map((acc) => ({
                        value: acc.code,
                        label: acc.name,
                        badge: acc.code,
                        keywords: `${acc.code} ${acc.name} ${acc.category}`,
                      }))}
                      placeholder="เลือกหมวดบัญชี..."
                    />
                  </div>
                  {!initialInternalMode && projects.length > 0 && (
                    <div>
                      <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                        โครงการ (เว้นว่าง = ส่วนกลางบริษัท)
                      </label>
                      <SearchableSelect
                        value={projectId}
                        onChange={(val) => setProjectId(val)}
                        options={[
                          { value: '', label: 'ค่าใช้จ่ายส่วนกลางบริษัท (HQ)', badge: 'HQ' },
                          ...projects.map((p) => ({
                            value: p.id,
                            label: p.project_name,
                            badge: p.project_code,
                            keywords: `${p.project_code} ${p.project_name}`,
                          })),
                        ]}
                        placeholder="เลือกโครงการ..."
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Step 2: ยอดเงินและภาษี */}
            <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-900 text-white text-[11px] font-bold">2</span>
                  <h4 className="font-bold text-slate-900 dark:text-white text-xs">ยอดเงินและภาษี</h4>
                </div>
                {!initialInternalMode && (
                  <label className="flex items-center gap-1.5 cursor-pointer text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={isAsset}
                      onChange={(e) => setIsAsset(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600"
                    />
                    <span>บันทึกเป็นสินทรัพย์ถาวร</span>
                  </label>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-start">
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    จำนวนเงิน (บาท) <span className="text-rose-500">*</span>
                  </label>
                  <CurrencyInput
                    placeholder="0.00"
                    value={subtotal}
                    onChange={(val) => {
                      setSubtotal(val)
                      if (errors.subtotal) setErrors((prev) => ({ ...prev, subtotal: '' }))
                    }}
                    color="sky"
                    className={fieldErrorClass(errors.subtotal, 'w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg font-sans tabular-nums font-bold text-slate-900 dark:text-white bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500')}
                  />
                  <FieldError error={errors.subtotal} />
                </div>

                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    ภาษีมูลค่าเพิ่ม (VAT 7%)
                  </label>
                  <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 w-full">
                    <button
                      type="button"
                      onClick={() => setHasVat(false)}
                      className={`flex-1 py-1.5 rounded-md text-xs font-medium transition cursor-pointer ${
                        !hasVat ? 'bg-slate-900 text-white font-semibold' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      ไม่มี VAT
                    </button>
                    <button
                      type="button"
                      onClick={() => setHasVat(true)}
                      className={`flex-1 py-1.5 rounded-md text-xs font-medium transition cursor-pointer ${
                        hasVat ? 'bg-sky-600 text-white font-semibold' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      มี VAT 7%
                    </button>
                  </div>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    หัก ณ ที่จ่าย (ถ้ามี)
                  </label>
                  <select
                    value={whtRate}
                    onChange={(e) => setWhtRate(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  >
                    {WHT_RATES.map((w) => (
                      <option key={w.rate} value={w.rate}>
                        {w.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {hasVat && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-700">
                  <div>
                    <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                      เลขที่ใบกำกับภาษี <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="เช่น INV-2026-98765"
                      value={vendorTaxInvoiceNo}
                      onChange={(e) => {
                        setVendorTaxInvoiceNo(e.target.value)
                        if (errors.vendorTaxInvoiceNo) setErrors((prev) => ({ ...prev, vendorTaxInvoiceNo: '' }))
                      }}
                      className={fieldErrorClass(errors.vendorTaxInvoiceNo, 'w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-900 tabular-nums')}
                    />
                    <FieldError error={errors.vendorTaxInvoiceNo} />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                      วันที่ใบกำกับภาษี <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="date"
                      required={hasVat}
                      value={taxInvoiceDate}
                      onChange={(e) => setTaxInvoiceDate(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-900"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Step 3: การจ่ายเงิน & แนบหลักฐาน */}
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-900 text-white text-[11px] font-bold">3</span>
                <h4 className="font-bold text-slate-900 dark:text-white text-xs">การจ่ายเงินและหลักฐาน</h4>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentSource('company_bank')
                        setPaymentMethod('โอนเงิน')
                      }}
                      className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold border transition cursor-pointer flex items-center justify-center gap-1.5 ${
                        paymentSource === 'company_bank'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <Building2 className="h-3.5 w-3.5" />
                      <span>จ่ายจากบริษัท</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentSource('advance_payment')}
                      className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold border transition cursor-pointer flex items-center justify-center gap-1.5 ${
                        paymentSource === 'advance_payment'
                          ? 'bg-amber-500 text-slate-950 border-amber-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      <span>พนักงานสำรองจ่าย</span>
                    </button>
                  </div>

                  {paymentSource === 'company_bank' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <select
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value)}
                        className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs bg-white"
                      >
                        <option value="โอนเงิน">โอนเงินผ่านธนาคาร</option>
                        <option value="เงินสด">เงินสด / เงินสดย่อย</option>
                        <option value="เจ้าหนี้การค้า">ตั้งเจ้าหนี้ (AP)</option>
                      </select>
                      <select
                        value={companyBankAccount}
                        onChange={(e) => setCompanyBankAccount(e.target.value)}
                        className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs bg-white"
                      >
                        <option value="1110-02">กสิกรไทย (1110-02)</option>
                        <option value="1110-03">ไทยพาณิชย์ (1110-03)</option>
                      </select>
                      <input
                        type="text"
                        placeholder="เลขที่สลิป / อ้างอิง (ถ้ามี)"
                        value={companyBankSlipRef}
                        onChange={(e) => setCompanyBankSlipRef(e.target.value)}
                        className="sm:col-span-2 px-3 py-1.5 border border-slate-200 rounded-lg text-xs"
                      />
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center gap-3 text-xs">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="radio"
                            name="advancePayer"
                            checked={advancePayerType === 'manager'}
                            onChange={() => setAdvancePayerType('manager')}
                          />
                          <span>ผู้จัดการ / หัวหน้างาน</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="radio"
                            name="advancePayer"
                            checked={advancePayerType === 'other'}
                            onChange={() => setAdvancePayerType('other')}
                          />
                          <span>พนักงาน (ระบุชื่อ)</span>
                        </label>
                      </div>
                      {advancePayerType === 'other' && (
                        <input
                          type="text"
                          required
                          placeholder="ระบุชื่อผู้สำรองจ่าย..."
                          value={advancePayerName}
                          onChange={(e) => setAdvancePayerName(e.target.value)}
                          className="w-full px-3 py-1.5 border border-amber-300 rounded-lg text-xs bg-white"
                        />
                      )}
                    </div>
                  )}
                </div>

                {/* แนบหลักฐาน */}
                <div>
                  {attachedFile ? (
                    <div className="flex items-center justify-between p-3 rounded-xl bg-sky-50 border border-sky-200">
                      <div className="flex items-center gap-2 min-w-0">
                        <Paperclip className="h-4 w-4 text-sky-700 shrink-0" />
                        <div className="min-w-0">
                          <div className="font-semibold text-xs text-slate-900 truncate">{attachedFile.name}</div>
                          <div className="text-[10px] text-slate-500">{(attachedFile.size / 1024).toFixed(1)} KB</div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAttachedFile(null)}
                        className="p-1 rounded-md text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <label className="flex flex-col items-center justify-center gap-1 p-3.5 rounded-xl border-2 border-dashed border-slate-200 hover:border-amber-400 hover:bg-amber-50/30 bg-white transition cursor-pointer h-full min-h-[76px]">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                        <Upload className="h-4 w-4 text-slate-400" />
                        <span>แนบรูปบิล / สลิปโอน (ไม่บังคับ)</span>
                      </div>
                      <span className="text-[10px] text-slate-400">JPG, PNG, PDF ไม่เกิน 15MB</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files && e.target.files[0]) {
                            setAttachedFile(e.target.files[0])
                          }
                        }}
                      />
                    </label>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Sticky Footer Summary + Actions */}
          <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/80 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <div>
                <span className="text-slate-500 block text-[10px]">ก่อน VAT</span>
                <strong className="font-sans tabular-nums text-slate-800 dark:text-slate-200">฿{baht(numericSubtotal)}</strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">VAT 7%</span>
                <strong className="font-sans tabular-nums text-sky-700">+฿{baht(vatAmount)}</strong>
              </div>
              {whtAmount > 0 && (
                <div>
                  <span className="text-slate-500 block text-[10px]">หัก ณ ที่จ่าย</span>
                  <strong className="font-sans tabular-nums text-amber-700">-฿{baht(whtAmount)}</strong>
                </div>
              )}
              <div className="pl-3 border-l border-slate-300 dark:border-slate-700">
                <span className="text-emerald-700 dark:text-emerald-400 block text-[10px] font-semibold">ยอดสุทธิจ่ายชำระ</span>
                <strong className="font-sans tabular-nums text-base font-bold text-emerald-700 dark:text-emerald-300">
                  ฿{baht(netPayable)} บาท
                </strong>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 transition cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-2xs flex items-center gap-1.5 disabled:opacity-50 transition cursor-pointer"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>{saving ? 'กำลังบันทึก...' : 'บันทึกค่าใช้จ่าย'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}

