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
import { ensureLegacyVendorId } from '../../lib/contactsSync'
import { baht } from '../../lib/projects'
import { thaiBahtText } from '../../lib/accounting'
import { uploadFile } from '../../lib/files'
import { FieldError, fieldErrorClass } from '../../components/FieldError'
import SearchableSelect from '../../components/SearchableSelect'
import CurrencyInput from '../../components/CurrencyInput'
import { loadInternalCategories, syncInternalCategoriesFromDb, addInternalCategoryDb } from '../../lib/internalExpenseCategories'
import {
  EXPENSE_PRICE_TYPES,
  calcDueDateFromCredit,
  detectWhtFormType,
  calcExpenseLineTotal,
  computeExpenseTotals,
} from '../../lib/expenseFormUtils'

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
  { rate: 1, label: '1% - ค่าขนส่ง / ค่าเบี้ยประกันวินาศภัย' },
  { rate: 2, label: '2% - ค่าโฆษณา' },
  { rate: 3, label: '3% - ค่าจ้างทำของ / ค่าบริการ / ผู้รับเหมา' },
  { rate: 5, label: '5% - ค่าเช่าทรัพย์สิน / ยานพาหนะ' },
]

const CURRENCY_OPTIONS = ['THB', 'USD', 'EUR', 'JPY', 'CNY']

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
  initialExpense = null,
}) {
  if (!isOpen) return null

  const isEdit = Boolean(initialExpense?.id)
  const today = new Date().toISOString().slice(0, 10)
  const defaultDocNo = `EXP${today.replace(/-/g, '').slice(0, 6)}${Math.floor(1000 + Math.random() * 9000)}`
  const defaultAcc = initialInternalMode ? '5230-01' : '5110-01'

  const [categories, setCategories] = useState(loadInternalCategories)
  const [selectedCategoryLabel, setSelectedCategoryLabel] = useState(initialExpense?.expense_category || '')
  const [showAddCat, setShowAddCat] = useState(false)
  const [newCatName, setNewCatName] = useState('')
  const [newCatAccount, setNewCatAccount] = useState('5270-01')

  useEffect(() => {
    syncInternalCategoriesFromDb().then((cats) => setCategories(cats))
  }, [])

  // Header states
  const [expenseNo, setExpenseNo] = useState(initialExpense?.expense_no || defaultDocNo)
  const [expenseDate, setExpenseDate] = useState(initialExpense?.expense_date || today)
  const [creditDays, setCreditDays] = useState(Number(initialExpense?.credit_days || 0))
  const [dueDate, setDueDate] = useState(
    initialExpense?.due_date || calcDueDateFromCredit(initialExpense?.expense_date || today, initialExpense?.credit_days || 0)
  )
  const [currency, setCurrency] = useState(initialExpense?.currency || 'THB')
  const [referenceNo, setReferenceNo] = useState(initialExpense?.reference_no || '')
  const [priceType, setPriceType] = useState(initialExpense?.price_type || (initialInternalMode ? 'no_vat' : 'exclude_vat'))

  const [vendorId, setVendorId] = useState(initialExpense?.vendor_id || initialExpense?.contact_id || '')
  const [vendorNameCustom, setVendorNameCustom] = useState('')
  const [projectId, setProjectId] = useState(initialExpense?.project_id || '')

  // Line items table
  const [items, setItems] = useState(() => {
    if (initialExpense) {
      return [
        {
          id: 'init-1',
          description: initialExpense.description || '',
          account_code: initialExpense.account_code || defaultAcc,
          quantity: 1,
          unit: 'รายการ',
          unit_price: Number(initialExpense.subtotal || 0),
          discount_pct: 0,
        },
      ]
    }
    return [createEmptyItem(defaultAcc)]
  })

  // Load existing expense_items if editing
  useEffect(() => {
    if (!isEdit || !initialExpense?.id) return
    supabase
      .from('expense_items')
      .select('*')
      .eq('expense_id', initialExpense.id)
      .order('line_no', { ascending: true })
      .then(({ data, error: itemsErr }) => {
        if (!itemsErr && Array.isArray(data) && data.length > 0) {
          setItems(
            data.map((it) => ({
              id: it.id,
              description: it.item_name || '',
              account_code: it.account_code || defaultAcc,
              quantity: Number(it.quantity || 1),
              unit: it.unit || 'รายการ',
              unit_price: Number(it.unit_price || 0),
              discount_pct: Number(it.discount_percent || 0),
            }))
          )
        }
      })
      .catch(() => {})
  }, [isEdit, initialExpense?.id])

  // Auto-update dueDate when expenseDate or creditDays changes
  useEffect(() => {
    setDueDate(calcDueDateFromCredit(expenseDate, creditDays))
  }, [expenseDate, creditDays])

  // Payment & Tax Invoice states
  const [activeBottomTab, setActiveBottomTab] = useState('payment') // 'payment' | 'tax_invoice'
  const [paymentMethod, setPaymentMethod] = useState(initialExpense?.payment_method || 'โอนเงิน')
  const [paymentSource, setPaymentSource] = useState(
    initialExpense?.status === 'รอชำระเงิน'
      ? 'credit_ap'
      : initialExpense?.payment_source || 'company_bank'
  ) // 'company_bank' | 'credit_ap' | 'advance_payment'
  const [companyBankAccount, setCompanyBankAccount] = useState(initialExpense?.company_bank_account || '1110-02')
  const [companyBankSlipRef, setCompanyBankSlipRef] = useState('')
  const [advancePayerType, setAdvancePayerType] = useState(initialExpense?.advance_payer_type || 'manager')
  const [advancePayerName, setAdvancePayerName] = useState(initialExpense?.advance_payer_name || '')

  // 2-Box Attachments (max 10 files each)
  const [docAttachments, setDocAttachments] = useState(
    Array.isArray(initialExpense?.doc_attachments) ? initialExpense.doc_attachments : []
  )
  const [paymentAttachments, setPaymentAttachments] = useState(
    Array.isArray(initialExpense?.payment_attachments) ? initialExpense.payment_attachments : []
  )
  const [uploadingBox, setUploadingBox] = useState('') // '' | 'doc' | 'payment'

  // Tax & Asset states
  const [vatEnabled, setVatEnabled] = useState(
    initialExpense ? Number(initialExpense.vat_rate || 0) > 0 : !initialInternalMode
  )
  const [vatOverride, setVatOverride] = useState(
    initialExpense && Number(initialExpense.vat_amount || 0) > 0 ? String(initialExpense.vat_amount) : ''
  )
  const [vendorTaxInvoiceNo, setVendorTaxInvoiceNo] = useState(initialExpense?.vendor_tax_invoice_no || '')
  const [taxInvoiceDate, setTaxInvoiceDate] = useState(initialExpense?.tax_invoice_date || today)
  const [whtEnabled, setWhtEnabled] = useState(Number(initialExpense?.wht_rate || 0) > 0)
  const [whtRate, setWhtRate] = useState(Number(initialExpense?.wht_rate || 0) || 3)
  const [isAsset, setIsAsset] = useState(Boolean(initialExpense?.is_asset))
  const [notes, setNotes] = useState(initialExpense?.notes || '')
  const [internalNotes, setInternalNotes] = useState('')

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [errors, setErrors] = useState({})

  const selectedVendor = vendors.find((v) => v.id === vendorId)
  const effectiveVendorName = selectedVendor ? (selectedVendor.vendor_name || selectedVendor.name || '') : vendorNameCustom
  const whtFormCode = whtEnabled ? detectWhtFormType(effectiveVendorName, selectedVendor?.entity_type) : null
  const whtFormLabel = whtFormCode === 'ภ.ง.ด.53' ? 'ภ.ง.ด.53 (นิติบุคคล)' : whtFormCode === 'ภ.ง.ด.3' ? 'ภ.ง.ด.3 (บุคคลธรรมดา)' : null

  const totals = useMemo(
    () =>
      computeExpenseTotals({
        items,
        priceType,
        vatEnabled,
        vatRate: 7,
        vatOverride: vatOverride !== '' ? vatOverride : null,
        whtEnabled,
        whtRate,
      }),
    [items, priceType, vatEnabled, vatOverride, whtEnabled, whtRate]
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
        } catch {
          uploaded.push({
            name: file.name,
            size: file.size,
            type: file.type || '',
            url: file.name,
            uploadedAt: new Date().toISOString(),
          })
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
    if (vatEnabled && priceType !== 'no_vat' && !vendorTaxInvoiceNo.trim()) {
      newErrors.vendorTaxInvoiceNo = 'กรุณาระบุเลขที่ใบกำกับภาษีของผู้ขายสำหรับ VAT 7%'
    }
    if (paymentSource === 'advance_payment' && advancePayerType === 'other' && !advancePayerName.trim()) {
      newErrors.advancePayerName = 'กรุณาระบุชื่อผู้สำรองจ่าย'
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors)
      setError('ไม่สามารถบันทึกได้: กรุณาตรวจสอบช่องที่มีข้อความเตือนสีแดง')
      if (newErrors.vendorTaxInvoiceNo) setActiveBottomTab('tax_invoice')
      return
    }

    setSaving(true)
    try {
      const isAdvance = paymentSource === 'advance_payment'
      const isCreditAp = paymentSource === 'credit_ap'
      const expStatus = isAdvance
        ? 'รอคืนเงินสำรองจ่าย'
        : isCreditAp
          ? 'รอชำระเงิน'
          : 'จ่ายเงินแล้ว'
      const accStatus = isAdvance || isCreditAp ? 'รอดำเนินการ' : 'อนุมัติแล้ว'
      const payerName = isAdvance
        ? advancePayerType === 'manager'
          ? 'หัวหน้างานโครงการ (Project Manager)'
          : advancePayerName.trim()
        : null

      const resolvedVendorId = selectedVendor
        ? await ensureLegacyVendorId(selectedVendor)
        : vendorId
          ? await ensureLegacyVendorId(vendorId)
          : null

      const primaryDescription =
        validItems.length === 1
          ? validItems[0].description.trim()
          : `${validItems[0].description.trim()} (+อีก ${validItems.length - 1} รายการ)`
      const primaryAccountCode = isAsset
        ? '1520-01'
        : validItems[0]?.account_code || defaultAcc

      let payload = {
        expense_no: expenseNo.trim(),
        expense_date: expenseDate,
        due_date: dueDate || expenseDate,
        credit_days: Number(creditDays) || 0,
        currency,
        reference_no: referenceNo.trim() || null,
        price_type: priceType,
        discount_amount: totals.totalDiscount,
        vendor_id: resolvedVendorId || null,
        project_id: projectId || null,
        expense_category: isAsset
          ? 'สินทรัพย์ถาวร'
          : selectedCategoryLabel || (initialInternalMode ? 'ค่าใช้จ่ายสำนักงานและดำเนินงาน' : 'งานก่อสร้างและดำเนินงาน'),
        account_code: primaryAccountCode,
        description: primaryDescription,
        payment_method: isCreditAp ? 'เครดิต (รอชำระ)' : paymentMethod,
        payment_source: isCreditAp ? 'credit_ap' : paymentSource,
        company_bank_account: !isAdvance && !isCreditAp ? companyBankAccount : null,
        advance_payer_type: isAdvance ? advancePayerType : null,
        advance_payer_name: payerName,
        reimbursement_status: isAdvance ? 'รอคืนเงินสำรองจ่าย' : 'none',
        subtotal: totals.subtotal,
        vat_rate: totals.vatRate,
        vat_amount: totals.vatAmount,
        wht_rate: totals.whtRate,
        wht_amount: totals.whtAmount,
        wht_form_type: whtFormCode,
        total_amount: totals.totalAmount,
        vendor_tax_invoice_no: totals.vatAmount > 0 ? vendorTaxInvoiceNo.trim() : null,
        tax_invoice_date: totals.vatAmount > 0 ? taxInvoiceDate : null,
        is_asset: isAsset,
        doc_attachments: docAttachments,
        payment_attachments: paymentAttachments,
        notes: [notes.trim(), internalNotes.trim() ? `[Internal: ${internalNotes.trim()}]` : ''].filter(Boolean).join(' ') || null,
        status: expStatus,
        accounting_status: accStatus,
      }

      let expData = null
      // modal docs are status-driven; is_legacy keeps expenses_with_payment reading pay status from status (058)
      let activePayload = isEdit ? { ...payload } : { ...payload, is_legacy: true }
      for (let attempt = 0; attempt < 12; attempt++) {
        const query = isEdit
          ? supabase.from('expenses').update(activePayload).eq('id', initialExpense.id).select().single()
          : supabase.from('expenses').insert(activePayload).select().single()
        const { data, error: saveError } = await query

        if (!saveError && data) {
          expData = data
          break
        }
        const colMatch =
          saveError?.message?.match(/column "(.*?)" of relation "expenses" does not exist/i) ||
          saveError?.message?.match(/Could not find the '(.*?)' column of 'expenses'/i)
        if (colMatch && colMatch[1]) {
          delete activePayload[colMatch[1]]
          continue
        }
        throw saveError
      }

      // Save multi-line items into expense_items (graceful fallback if migration not yet applied)
      if (expData?.id) {
        try {
          if (isEdit) {
            await supabase.from('expense_items').delete().eq('expense_id', expData.id)
          }
          const itemRows = validItems.map((it, idx) => ({
            expense_id: expData.id,
            // expense_items columns come from 058_expenses_documents
            line_no: idx + 1,
            item_name: String(it.description || '').trim() || primaryDescription,
            account_code: isAsset ? '1520-01' : it.account_code || primaryAccountCode,
            quantity: Number(it.quantity) > 0 ? Number(it.quantity) : 1,
            unit: it.unit || 'รายการ',
            unit_price: Math.max(0, Number(it.unit_price) || 0),
            discount_percent: Math.min(100, Math.max(0, Number(it.discount_pct) || 0)),
            line_total: calcExpenseLineTotal(it),
          }))
          if (itemRows.length > 0) {
            const { error: insItemsErr } = await supabase.from('expense_items').insert(itemRows)
            if (insItemsErr) throw insItemsErr
          }
        } catch (itemsErr) {
          console.warn('expense_items save notice:', itemsErr)
          // header is already saved; tell the user instead of losing the lines silently
          alert(`บันทึกค่าใช้จ่ายแล้ว แต่บันทึกรายการย่อยไม่สำเร็จ: ${itemsErr?.message || itemsErr}`)
        }
      }

      // Create/Sync Auto WHT Tax Record if WHT enabled
      if (!isEdit && whtEnabled && totals.whtAmount > 0 && expData?.id) {
        try {
          const wtNo = `WT${expenseDate.replace(/-/g, '').slice(0, 6)}${Math.floor(1000 + Math.random() * 9000)}`
          const d = new Date(`${expenseDate}T00:00:00`)
          const whtTaxType = whtFormCode === 'ภ.ง.ด.3' ? 'WHT_3' : 'WHT_53'
          let wtPayload = {
            tax_type: whtTaxType,
            tax_month: Number.isNaN(d.getTime()) ? new Date().getMonth() + 1 : d.getMonth() + 1,
            tax_year: Number.isNaN(d.getTime()) ? new Date().getFullYear() : d.getFullYear(),
            document_date: expenseDate,
            document_no: wtNo,
            vendor_tax_invoice_no: vendorTaxInvoiceNo.trim() || expenseNo,
            contact_id: selectedVendor?.contact_id || selectedVendor?.id || null,
            project_id: projectId || null,
            base_amount: totals.subtotal,
            vat_amount: 0,
            wht_rate: totals.whtRate,
            wht_amount: totals.whtAmount,
            status: 'รอยื่นภาษี',
            income_type: primaryDescription,
            recipient_name: effectiveVendorName || null,
            recipient_tax_id: selectedVendor?.tax_id || null,
            source_expense_id: expData.id,
          }
          for (let i = 0; i < 6; i++) {
            const { error: wtInsErr } = await supabase.from('tax_records').insert(wtPayload)
            if (!wtInsErr) break
            const colMatch =
              wtInsErr?.message?.match(/column "(.*?)" of relation "tax_records" does not exist/i) ||
              wtInsErr?.message?.match(/Could not find the '(.*?)' column of 'tax_records'/i)
            if (colMatch && colMatch[1]) {
              delete wtPayload[colMatch[1]]
              continue
            }
            break
          }
        } catch (wtErr) {
          console.warn('Auto WHT record notice:', wtErr)
        }
      }

      // Auto GL Journal Entry on create
      let currentJvId = null
      if (!isEdit && expData?.id) {
        try {
          const jvDate = expenseDate || today
          const dateCompact = jvDate.replace(/-/g, '').slice(0, 6)
          const jvNo = `JV-${expenseNo}-${Math.floor(100 + Math.random() * 900)}`
          const creditAccCode = !isAdvance && !isCreditAp ? companyBankAccount : '2160-01'

          // Aggregate debit per account_code
          const rawLineTotalSum = validItems.reduce((s, it) => s + calcExpenseLineTotal(it), 0) || 1
          const accountTotals = {}
          validItems.forEach((it) => {
            const code = isAsset ? '1520-01' : it.account_code || primaryAccountCode
            const share = calcExpenseLineTotal(it) / rawLineTotalSum
            accountTotals[code] = (accountTotals[code] || 0) + Math.round(totals.subtotal * share * 100) / 100
          })
          // Adjust rounding diff on first code
          const acctKeys = Object.keys(accountTotals)
          if (acctKeys.length > 0) {
            const sumAllocated = acctKeys.reduce((s, k) => s + accountTotals[k], 0)
            accountTotals[acctKeys[0]] = Math.round((accountTotals[acctKeys[0]] + (totals.subtotal - sumAllocated)) * 100) / 100
          }

          const neededCoa = [...new Set([...acctKeys, '1150-01', '2140-01', creditAccCode])]
          const { data: coaData } = await supabase
            .from('chart_of_accounts')
            .select('id, account_code')
            .in('account_code', neededCoa)

          const coaMap = (coaData || []).reduce((acc, c) => ({ ...acc, [c.account_code]: c.id }), {})

          const { data: jvRow } = await supabase
            .from('journal_entries')
            .insert({
              entry_no: jvNo || `EXP${dateCompact}`,
              entry_date: jvDate,
              source_module: 'manual',
              reference_type: 'EXP',
              reference_id: expData.id,
              project_id: projectId || null,
              description: `บันทึกค่าใช้จ่าย ${expenseNo}: ${primaryDescription}`,
              accounting_status: 'รอดำเนินการ',
            })
            .select()
            .single()

          if (jvRow?.id) {
            currentJvId = jvRow.id
            const lines = []
            acctKeys.forEach((code) => {
              if (coaMap[code] && accountTotals[code] > 0) {
                lines.push({
                  journal_entry_id: jvRow.id,
                  account_id: coaMap[code],
                  debit: accountTotals[code],
                  credit: 0,
                  line_description: `${primaryDescription} - ${expenseNo}`,
                })
              }
            })
            if (totals.vatAmount > 0 && coaMap['1150-01']) {
              lines.push({
                journal_entry_id: jvRow.id,
                account_id: coaMap['1150-01'],
                debit: totals.vatAmount,
                credit: 0,
                line_description: `ภาษีซื้อ 7% - ใบกำกับภาษี ${vendorTaxInvoiceNo}`,
              })
            }
            if (totals.whtAmount > 0 && coaMap['2140-01']) {
              lines.push({
                journal_entry_id: jvRow.id,
                account_id: coaMap['2140-01'],
                debit: 0,
                credit: totals.whtAmount,
                line_description: `หัก ณ ที่จ่าย ${totals.whtRate}% (${whtFormCode || ''})`,
              })
            }
            if (coaMap[creditAccCode]) {
              lines.push({
                journal_entry_id: jvRow.id,
                account_id: coaMap[creditAccCode],
                debit: 0,
                credit: totals.netPayable,
                line_description: isCreditAp
                  ? `ตั้งเจ้าหนี้ค้างชำระ (${expenseNo})`
                  : isAdvance
                    ? `เงินสำรองจ่ายรอคืน (${payerName})`
                    : `ตัดเงินจากบัญชีบริษัท (${creditAccCode})`,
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
      }

      // Payment transaction when paid immediately from company bank
      if (!isEdit && !isAdvance && !isCreditAp && expData?.id) {
        try {
          await supabase.from('payment_transactions').insert({
            transaction_no: `PV-${expenseNo}`,
            document_type: 'EXP',
            document_id: expData.id,
            document_no: expenseNo,
            project_id: projectId || null,
            payment_stage: 'full',
            payment_channel: paymentMethod === 'โอนเงิน' ? (companyBankAccount || 'โอนเงิน') : paymentMethod,
            amount_paid: totals.netPayable,
            payment_date: expenseDate,
            company_bank_account: companyBankAccount,
            slip_reference_no: companyBankSlipRef || paymentAttachments[0]?.url || null,
            notes: `จ่ายค่าใช้จ่าย ${expenseNo}: ${primaryDescription}`,
            journal_entry_id: currentJvId || null,
          })
        } catch (ptErr) {
          console.warn('Payment transaction notice:', ptErr)
        }
      }

      if (onSuccess) onSuccess(expData)
      onClose()
    } catch (err) {
      console.error('Error saving expense:', err)
      setError(err.message || 'บันทึกค่าใช้จ่ายไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4 backdrop-blur-xs overflow-y-auto">
      <div className="w-full max-w-5xl rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-800 my-4 overflow-hidden flex flex-col max-h-[93vh]">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E3F2FD] text-[#1E88E5]">
              <Receipt className="h-5 w-5" />
            </span>
            <div>
              <h3 className="font-bold text-slate-900 dark:text-white text-base">
                {isEdit
                  ? `แก้ไขเอกสารค่าใช้จ่าย ${expenseNo}`
                  : initialInternalMode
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
              <div className="text-[11px] font-semibold text-slate-400">จำนวนเงินรวมทั้งสิ้น</div>
              <div className="text-xl font-bold tabular-nums text-[#1E88E5]">
                {baht(totals.totalAmount)} <span className="text-xs font-medium text-slate-500">{currency}</span>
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

        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 sm:p-6 space-y-6">
          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 flex items-center gap-2 font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {/* Section 1: Document Header */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 space-y-4">
            <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <FileText className="h-3.5 w-3.5 text-[#1E88E5]" />
              <span>ข้อมูลหัวเอกสารค่าใช้จ่าย</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">เลขที่เอกสาร (รันอัตโนมัติ/แก้ไขได้)</label>
                <input
                  type="text"
                  value={expenseNo}
                  onChange={(e) => setExpenseNo(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono font-bold text-slate-800 focus:border-[#1E88E5] outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">วันที่ออกเอกสาร</label>
                <input
                  type="date"
                  value={expenseDate}
                  onChange={(e) => setExpenseDate(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">เครดิต (วัน)</label>
                <input
                  type="number"
                  min="0"
                  value={creditDays}
                  onChange={(e) => setCreditDays(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums text-slate-800"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">วันครบกำหนดชำระ</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  ผู้จำหน่าย / คู่ค้า
                </label>
                <SearchableSelect
                  value={vendorId}
                  onChange={(val) => setVendorId(val)}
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
                    className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  />
                ) : selectedVendor && (
                  <div className="mt-2 rounded-lg bg-white border border-slate-200 px-3 py-1.5 text-[11px] text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                    <span>เลขผู้เสียภาษี: <strong className="font-mono text-slate-800">{selectedVendor.tax_id || '-'}</strong></span>
                    <span>สาขา: <strong>{selectedVendor.branch_code || '00000'}</strong></span>
                    <span className="truncate max-w-full">ที่อยู่: {selectedVendor.address || '-'}</span>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">โครงการ (Project)</label>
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
                <label className="block text-xs font-semibold text-slate-700 mb-1">เลขที่อ้างอิง / สกุลเงิน</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="เลขที่บิล / PO"
                    value={referenceNo}
                    onChange={(e) => setReferenceNo(e.target.value)}
                    className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                  />
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs font-semibold"
                  >
                    {CURRENCY_OPTIONS.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-semibold text-slate-700">ประเภทราคาสินค้า:</span>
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
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold border transition cursor-pointer ${
                      priceType === pt.value
                        ? 'bg-[#1E88E5] text-white border-[#1E88E5]'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {pt.label}
                  </button>
                ))}
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isAsset}
                  onChange={(e) => setIsAsset(e.target.checked)}
                  className="h-3.5 w-3.5 rounded text-amber-600"
                />
                <span>บันทึกเป็นสินทรัพย์ถาวร (Fixed Asset)</span>
              </label>
            </div>

            {initialInternalMode && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-amber-900">หมวดหมู่ด่วน (ค่าใช้จ่ายสำนักงาน)</span>
                  <button
                    type="button"
                    onClick={() => setShowAddCat((v) => !v)}
                    className="text-[11px] font-semibold text-sky-700 hover:underline cursor-pointer"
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
                        updateItem(0, 'account_code', cat.accountCode)
                        if (!items[0]?.description) updateItem(0, 'description', cat.label)
                      }}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-semibold border transition cursor-pointer ${
                        selectedCategoryLabel === cat.label
                          ? 'bg-amber-600 text-white border-amber-700'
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
                      className="flex-1 min-w-[160px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <select
                      value={newCatAccount}
                      onChange={(e) => setNewCatAccount(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    >
                      {EXPENSE_ACCOUNTS.map((acc) => (
                        <option key={acc.code} value={acc.code}>{acc.code} - {acc.name}</option>
                      ))}
                    </select>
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
                      className="rounded-lg bg-[#68B92E] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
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
                <div className="text-xs font-bold text-slate-800">รายการค่าใช้จ่าย (เลือกหมวดหมู่บัญชีแยกตามรายบรรทัด)</div>
              </div>
              <button
                type="button"
                onClick={addItemRow}
                className="inline-flex items-center gap-1 rounded-lg bg-[#E3F2FD] hover:bg-[#1E88E5] text-[#1E88E5] hover:text-white px-3 py-1.5 text-xs font-semibold transition cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>เพิ่มรายการ</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50/70 text-[11px] font-semibold text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 w-10 text-center">#</th>
                    <th className="py-2.5 px-3 min-w-[200px]">รายละเอียด</th>
                    <th className="py-2.5 px-3 min-w-[210px]">หมวดหมู่บัญชี</th>
                    <th className="py-2.5 px-2 w-20 text-right">จำนวน</th>
                    <th className="py-2.5 px-2 w-20">หน่วย</th>
                    <th className="py-2.5 px-2 w-28 text-right">ราคา/หน่วย</th>
                    <th className="py-2.5 px-2 w-20 text-right">ส่วนลด %</th>
                    <th className="py-2.5 px-3 w-28 text-right">ราคารวม</th>
                    <th className="py-2.5 px-2 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((it, idx) => (
                    <tr key={it.id} className="hover:bg-slate-50/60">
                      <td className="py-2 px-3 text-center text-slate-400 font-mono">{idx + 1}</td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          placeholder="ระบุรายละเอียดค่าใช้จ่าย..."
                          value={it.description}
                          onChange={(e) => {
                            updateItem(idx, 'description', e.target.value)
                            if (errors.description) setErrors((p) => ({ ...p, description: '' }))
                          }}
                          className={`w-full rounded-lg border px-2.5 py-1.5 text-xs ${
                            idx === 0 && errors.description ? fieldErrorClass(errors.description) : 'border-slate-200'
                          }`}
                        />
                      </td>
                      <td className="py-2 px-2">
                        <select
                          value={isAsset ? '1520-01' : it.account_code}
                          disabled={isAsset}
                          onChange={(e) => updateItem(idx, 'account_code', e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs disabled:bg-amber-50"
                        >
                          {EXPENSE_ACCOUNTS.map((acc) => (
                            <option key={acc.code} value={acc.code}>
                              {acc.code} - {acc.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={it.quantity}
                          onChange={(e) => updateItem(idx, 'quantity', e.target.value)}
                          className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-right text-xs tabular-nums"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          value={it.unit}
                          onChange={(e) => updateItem(idx, 'unit', e.target.value)}
                          className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <CurrencyInput
                          value={it.unit_price}
                          onChange={(val) => {
                            updateItem(idx, 'unit_price', val)
                            if (errors.subtotal) setErrors((p) => ({ ...p, subtotal: '' }))
                          }}
                          placeholder="0.00"
                          className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-right text-xs font-semibold tabular-nums"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="any"
                          value={it.discount_pct}
                          onChange={(e) => updateItem(idx, 'discount_pct', e.target.value)}
                          className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-right text-xs tabular-nums"
                        />
                      </td>
                      <td className="py-2 px-3 text-right font-semibold tabular-nums text-slate-900">
                        {baht(calcExpenseLineTotal(it))}
                      </td>
                      <td className="py-2 px-2 text-center">
                        {items.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeItemRow(idx)}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            title="ลบแถว"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-2 border-b border-slate-200/80">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">หมายเหตุ (แสดงบนเอกสาร)</label>
                  <textarea
                    rows={2}
                    placeholder="ระบุหมายเหตุสำหรับพิมพ์/แชร์..."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">โน้ตภายในบริษัท (Internal Note)</label>
                  <textarea
                    rows={2}
                    placeholder="บันทึกช่วยจำภายในทีม..."
                    value={internalNotes}
                    onChange={(e) => setInternalNotes(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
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
                    <span className="text-[11px] text-slate-500">ปรับยอด VAT เอง:</span>
                    <input
                      type="number"
                      step="0.01"
                      placeholder={String(totals.vatAmount)}
                      value={vatOverride}
                      onChange={(e) => setVatOverride(e.target.value)}
                      className="w-28 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-right text-xs tabular-nums"
                    />
                  </div>
                )}
              </div>

              <div className="border-t border-slate-200/80 pt-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={whtEnabled}
                      onChange={(e) => setWhtEnabled(e.target.checked)}
                      className="h-4 w-4 rounded text-purple-600"
                    />
                    <Percent className="h-3.5 w-3.5 text-purple-600" />
                    <span>หักภาษี ณ ที่จ่าย (สร้างข้อมูล WT อัตโนมัติ)</span>
                  </label>

                  {whtFormLabel && (
                    <span className="rounded-full bg-purple-100 text-purple-800 px-2.5 py-0.5 text-[11px] font-semibold">
                      {whtFormLabel}
                    </span>
                  )}
                </div>

                {whtEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <select
                      value={whtRate}
                      onChange={(e) => setWhtRate(Number(e.target.value))}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    >
                      {WHT_RATES.map((w) => (
                        <option key={w.rate} value={w.rate}>{w.label}</option>
                      ))}
                    </select>
                    <div className="rounded-lg bg-purple-50 border border-purple-200 px-3 py-1.5 text-xs flex items-center justify-between">
                      <span className="text-purple-700">ภาษีหัก (จากฐานก่อน VAT):</span>
                      <span className="font-bold tabular-nums text-purple-900">-{baht(totals.whtAmount)} {currency}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right: Summary Box */}
            <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-xs">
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
                  <span className="font-semibold tabular-nums">-{baht(totals.whtAmount)} {currency}</span>
                </div>
              )}
              <div className="flex justify-between items-baseline border-t border-slate-200 pt-2.5 text-sm font-bold text-[#1E88E5]">
                <span>ยอดชำระสุทธิ</span>
                <span className="text-lg tabular-nums">{baht(totals.netPayable)} {currency}</span>
              </div>
              <div className="text-[11px] text-slate-400 text-right">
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
                className={`px-3 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition cursor-pointer ${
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
                className={`px-3 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition cursor-pointer ${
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
                            <div className="text-xs font-bold text-slate-800">{opt.label}</div>
                            <div className="text-[11px] text-slate-500">{opt.desc}</div>
                          </div>
                        </button>
                      )
                    })}
                  </div>

                  {paymentSource === 'company_bank' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">วิธีการชำระ</label>
                        <select
                          value={paymentMethod}
                          onChange={(e) => setPaymentMethod(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                        >
                          <option value="โอนเงิน">โอนเงินธนาคาร</option>
                          <option value="เงินสด">เงินสดย่อย</option>
                          <option value="เช็ค">เช็คสั่งจ่าย</option>
                          <option value="บัตรเครดิต">บัตรเครดิตบริษัท</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">ตัดบัญชีบริษัท</label>
                        <select
                          value={companyBankAccount}
                          onChange={(e) => setCompanyBankAccount(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                        >
                          <option value="1110-02">1110-02 ธนาคารกสิกรไทย (KBANK)</option>
                          <option value="1110-03">1110-03 ธนาคารไทยพาณิชย์ (SCB)</option>
                          <option value="1110-01">1110-01 เงินสดในมือ</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">เลขที่อ้างอิงสลิป</label>
                        <input
                          type="text"
                          placeholder="Ref / เลขสลิป"
                          value={companyBankSlipRef}
                          onChange={(e) => setCompanyBankSlipRef(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                  )}

                  {paymentSource === 'advance_payment' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">ผู้สำรองจ่าย</label>
                        <select
                          value={advancePayerType}
                          onChange={(e) => setAdvancePayerType(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                        >
                          <option value="manager">หัวหน้างานโครงการ (Project Manager)</option>
                          <option value="other">ระบุชื่อผู้สำรองจ่ายเอง</option>
                        </select>
                      </div>
                      {advancePayerType === 'other' && (
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">ชื่อ-สกุล ผู้สำรองจ่าย</label>
                          <input
                            type="text"
                            value={advancePayerName}
                            onChange={(e) => {
                              setAdvancePayerName(e.target.value)
                              if (errors.advancePayerName) setErrors((p) => ({ ...p, advancePayerName: '' }))
                            }}
                            className={`w-full rounded-lg border px-3 py-1.5 text-xs ${fieldErrorClass(errors.advancePayerName)}`}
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
                    <label className="block text-xs font-semibold text-slate-700 mb-1">เลขที่ใบกำกับภาษีของผู้ขาย</label>
                    <input
                      type="text"
                      placeholder="เช่น IV-2026-0012"
                      value={vendorTaxInvoiceNo}
                      onChange={(e) => {
                        setVendorTaxInvoiceNo(e.target.value)
                        if (errors.vendorTaxInvoiceNo) setErrors((p) => ({ ...p, vendorTaxInvoiceNo: '' }))
                      }}
                      className={`w-full rounded-lg border px-3 py-1.5 text-xs font-mono ${fieldErrorClass(errors.vendorTaxInvoiceNo)}`}
                    />
                    <FieldError error={errors.vendorTaxInvoiceNo} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">วันที่บนใบกำกับภาษี</label>
                    <input
                      type="date"
                      value={taxInvoiceDate}
                      onChange={(e) => setTaxInvoiceDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                  </div>
                </div>
              )}

              {/* 2-Box Attachments (max 10 files each) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                {/* Box 1: General Docs */}
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-700 flex items-center gap-1.5">
                      <Paperclip className="h-3.5 w-3.5 text-[#1E88E5]" />
                      ไฟล์เอกสารทั่วไป (ใบแจ้งหนี้ / ใบกำกับภาษี)
                    </span>
                    <span className="text-[11px] text-slate-400">{docAttachments.length}/10 ไฟล์</span>
                  </div>
                  <label className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer">
                    <Upload className="h-3.5 w-3.5 text-[#1E88E5]" />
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
                        <div key={`${f.name}-${idx}`} className="flex items-center justify-between text-[11px] bg-white rounded-lg px-2.5 py-1 border border-slate-200">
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
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-700 flex items-center gap-1.5">
                      <CreditCard className="h-3.5 w-3.5 text-[#68B92E]" />
                      ไฟล์หลักฐานการเงิน (สลิปโอนเงิน)
                    </span>
                    <span className="text-[11px] text-slate-400">{paymentAttachments.length}/10 ไฟล์</span>
                  </div>
                  <label className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer">
                    <Upload className="h-3.5 w-3.5 text-[#68B92E]" />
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
                        <div key={`${f.name}-${idx}`} className="flex items-center justify-between text-[11px] bg-white rounded-lg px-2.5 py-1 border border-slate-200">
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
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving || uploadingBox !== ''}
              className="rounded-xl bg-[#68B92E] hover:bg-[#529622] px-5 py-2 text-xs font-bold text-white shadow-sm transition inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>{saving ? 'กำลังบันทึก...' : isEdit ? 'บันทึกการแก้ไข' : 'บันทึกเอกสารค่าใช้จ่าย'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
