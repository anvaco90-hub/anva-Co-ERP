import { useState, useEffect, useMemo } from 'react'
import { vendorFormFields } from '../../lib/contactsUtils'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import { uploadFile } from '../../lib/files'
import { fetchPaymentAccounts } from '../../lib/accountRoles'
import { payPaymentPreparation } from '../../lib/expensesApi'
import { EXPENSE_ACCOUNTS } from './ExpenseFormModal'
import SearchableSelect from '../../components/SearchableSelect'
import CurrencyInput from '../../components/CurrencyInput'
import {
  generatePayDocNo,
  computePayFormSummary,
  computePayBatchTotals,
  expensePayRow,
  buildPayLine,
} from '../../lib/paymentPrepUtils'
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
  Info,
  CreditCard,
  Receipt,
} from 'lucide-react'

const ACCOUNT_OPTIONS = [
  { code: '2110-01', name: '2110-01 เจ้าหนี้การค้า / ชำระหนี้ค้างจ่าย' },
  { code: '2160-01', name: '2160-01 ค่าใช้จ่ายค้างจ่าย / คืนเงินทดรอง' },
  { code: '2210-01', name: '2210-01 เงินกู้ยืมระยะสั้น / ชำระคืนหนี้เงินกู้' },
  { code: '3110-01', name: '3110-01 จ่ายคืนเงินทุน / เงินปันผล' },
  ...EXPENSE_ACCOUNTS.map((a) => ({ code: a.code, name: `${a.code} ${a.name}` })),
]

const WHT_RATE_OPTIONS = [1, 2, 3, 5, 10, 15]

const createEmptyRow = () => ({
  id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  expense_id: null,
  description: '',
  account_code: '',
  quantity: 1,
  unit: '',
  unit_price: '',
})

export default function PaymentPreparationFormModal({
  isOpen,
  onClose,
  onSuccess,
  onPrint,
  vendors = [],
  unpaidExpenses = [],
}) {
  const today = new Date().toISOString().slice(0, 10)

  // Document Identity & Dates
  const [payNo, setPayNo] = useState(() => generatePayDocNo(today))
  const [editingPayNo, setEditingPayNo] = useState(false)
  const [payDate, setPayDate] = useState(today)
  const [dueDate, setDueDate] = useState(today)
  const [preparedBy, setPreparedBy] = useState('ฝ่ายบัญชี / การเงิน')
  const [showHistoryPopover, setShowHistoryPopover] = useState(false)

  // Payee Info
  const [vendorId, setVendorId] = useState('')
  const [vendorName, setVendorName] = useState('')
  const [vendorAddress, setVendorAddress] = useState('')
  const [vendorPostalCode, setVendorPostalCode] = useState('')
  const [vendorTaxId, setVendorTaxId] = useState('')
  const [vendorBranchNo, setVendorBranchNo] = useState('00000')

  // Approval / Request Info
  const [requestedBy, setRequestedBy] = useState('')
  const [approversText, setApproversText] = useState('')
  const [requestReason, setRequestReason] = useState('')

  // Line Items (Default 1 row)
  const [items, setItems] = useState(() => [createEmptyRow()])
  const [showExpPicker, setShowExpPicker] = useState(false)
  const [selectedExpIds, setSelectedExpIds] = useState([])

  // Notes & Vendor Bank Info
  const [notes, setNotes] = useState('')
  const [internalNotes, setInternalNotes] = useState('')
  const [showBankSection, setShowBankSection] = useState(false)
  const [bankName, setBankName] = useState('KBANK')
  const [bankAccountNo, setBankAccountNo] = useState('')
  const [bankAccountName, setBankAccountName] = useState('')

  // Totals & Discount & WHT
  const [discountMode, setDiscountMode] = useState('percent') // 'percent' | 'amount'
  const [discountValue, setDiscountValue] = useState('0.00')
  const [enableWht, setEnableWht] = useState(false)
  const [whtRate, setWhtRate] = useState(3)

  // Attachments (0/10 files)
  const [attachments, setAttachments] = useState([])
  const [uploading, setUploading] = useState(false)

  // Immediate Payment Section
  const [recordPaymentNow, setRecordPaymentNow] = useState(false)
  const [paymentKind, setPaymentKind] = useState('bank') // company_payment_accounts.kind
  const [payAccounts, setPayAccounts] = useState([])
  const [payAccountId, setPayAccountId] = useState('')
  const [whtForm, setWhtForm] = useState('WHT_3')
  const [paymentDate, setPaymentDate] = useState(today)
  const payOptions = payAccounts.filter((a) => a.kind === paymentKind)
  // the picked account must match the chosen kind; fall back to the first one
  const payAccount = payOptions.some((a) => a.id === payAccountId) ? payAccountId : payOptions[0]?.id || ''
  useEffect(() => {
    if (isOpen && recordPaymentNow && payAccounts.length === 0) fetchPaymentAccounts().then(setPayAccounts).catch(() => setPayAccounts([]))
  }, [isOpen, recordPaymentNow, payAccounts.length])

  // UI Controls
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [toastMsg, setToastMsg] = useState('')
  const [showSaveMenu, setShowSaveMenu] = useState(false)
  const [showMoreMenu, setShowMoreMenu] = useState(false)

  const resetForm = (nextDate = today) => {
    setPayNo(generatePayDocNo(nextDate))
    setEditingPayNo(false)
    setPayDate(nextDate)
    setDueDate(nextDate)
    setPreparedBy('ฝ่ายบัญชี / การเงิน')
    setVendorId('')
    setVendorName('')
    setVendorAddress('')
    setVendorPostalCode('')
    setVendorTaxId('')
    setVendorBranchNo('00000')
    setRequestedBy('')
    setApproversText('')
    setRequestReason('')
    setItems([createEmptyRow()])
    setShowExpPicker(false)
    setSelectedExpIds([])
    setNotes('')
    setInternalNotes('')
    setShowBankSection(false)
    setBankName('KBANK')
    setBankAccountNo('')
    setBankAccountName('')
    setDiscountMode('percent')
    setDiscountValue('0.00')
    setEnableWht(false)
    setWhtRate(3)
    setAttachments([])
    setRecordPaymentNow(false)
    setPaymentKind('bank')
    setPaymentDate(nextDate)
    setFormError('')
    setShowSaveMenu(false)
    setShowMoreMenu(false)
  }

  useEffect(() => {
    if (isOpen) resetForm(today)
  }, [isOpen])

  useEffect(() => {
    if (!showSaveMenu && !showMoreMenu) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') { setShowSaveMenu(false); setShowMoreMenu(false) }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [showSaveMenu, showMoreMenu])

  const summary = useMemo(
    () =>
      computePayFormSummary({
        items,
        discountMode,
        discountValue,
        enableWht,
        whtRate,
      }),
    [items, discountMode, discountValue, enableWht, whtRate]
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
      setVendorName(f.name)
      setVendorAddress(f.address)
      setVendorPostalCode(f.postalCode)
      setVendorTaxId(f.taxId)
      setVendorBranchNo(f.branchNo)
      if (v.bank_name) setBankName(v.bank_name)
      if (v.bank_account_no) {
        setBankAccountNo(v.bank_account_no)
        setBankAccountName(name)
        setShowBankSection(true)
      }
    }
  }

  const handleRowChange = (rowId, field, value) => {
    setItems((prev) => prev.map((r) => (r.id === rowId ? { ...r, [field]: value } : r)))
  }

  const handleAddRow = () => {
    setItems((prev) => [...prev, createEmptyRow()])
  }

  const handleRemoveRow = (rowId) => {
    setItems((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== rowId) : prev))
  }

  const handleImportExpenses = async () => {
    const picked = unpaidExpenses.filter(
      (e) => selectedExpIds.includes(e.id) && !items.some((r) => r.expense_id === e.id)
    )
    if (picked.length === 0) {
      setShowExpPicker(false)
      return
    }
    const { data: pays, error: payErr } = await supabase
      .from('payment_transactions')
      .select('document_id, wht_amount')
      .eq('document_type', 'EXP')
      .in('document_id', picked.map((e) => e.id))
      .or('status.is.null,status.neq.cancelled')
    if (payErr) return setFormError(payErr.message)
    const whtPaid = (id) => (pays || []).filter((p) => p.document_id === id).reduce((s, p) => s + (Number(p.wht_amount) || 0), 0)
    const importedRows = picked.map((e) => expensePayRow(e, whtPaid(e.id)))
    setItems((prev) => {
      const nonEmpty = prev.filter((r) => String(r.description || '').trim() || Number(r.unit_price || 0) > 0)
      return [...nonEmpty, ...importedRows]
    })
    if (!vendorName && picked[0]?.resolved_vendor) {
      setVendorName(picked[0].resolved_vendor)
    }
    setShowExpPicker(false)
    setSelectedExpIds([])
  }

  const handleUploadAttachments = async (files) => {
    const remaining = Math.max(0, 10 - attachments.length)
    const arr = Array.from(files || []).slice(0, remaining)
    if (arr.length === 0) return
    setUploading(true)
    try {
      const uploaded = []
      for (const f of arr) {
        try {
          const res = await uploadFile(f, 'delivery-notes')
          uploaded.push({ name: f.name, url: res?.r2Key || res?.url || f.name })
        } catch {
          uploaded.push({ name: f.name, url: f.name })
        }
      }
      setAttachments((prev) => [...prev, ...uploaded].slice(0, 10))
    } finally {
      setUploading(false)
    }
  }

  const showToast = (msg) => {
    setToastMsg(msg)
    setTimeout(() => setToastMsg(''), 2600)
  }

  const buildActiveItemPayloads = () => {
    const active = items.filter(
      (r) => String(r.description || '').trim() || (Number(r.quantity || 0) * Number(r.unit_price || 0)) > 0
    )
    return active.map((r, idx) => {
      return {
        seq: idx + 1,
        expense_id: r.expense_id || null,
        description: String(r.description || '').trim() || 'ชำระหนี้ / จ่ายเงินทุน',
        account_code: r.account_code || (r.expense_id ? '2110-01' : null),
        vendor_name: vendorName.trim() || 'ผู้รับเงินทั่วไป',
        bank_name: bankName,
        bank_account_no: bankAccountNo.trim() || null,
        unit: r.unit?.trim() || null,
        ...buildPayLine(r, { enableWht, whtRate }),
      }
    })
  }

  // the RPC rejects a header that differs from the sum of its lines; a discounted doc keeps the form summary
  const lineTotals = computePayBatchTotals(buildActiveItemPayloads())
  const totals =
    summary.discountAmount > 0
      ? { totalGross: summary.afterDiscount, totalWht: summary.whtAmount, netAmount: summary.netPayable }
      : lineTotals

  const buildPrintPreview = (finalPayNo, lineItems) => ({
    pay_no: finalPayNo,
    pay_date: payDate,
    mode: lineItems.some((i) => i.expense_id) ? 'bill_batch' : 'direct_payment',
    batch_scope: 'single_vendor',
    recipient_name: vendorName.trim() || 'ผู้รับเงินทั่วไป',
    bank_name: bankName,
    bank_account_no: bankAccountNo,
    request_reason: requestReason.trim() || '-',
    prepared_by: preparedBy.trim() || 'ฝ่ายบัญชี / การเงิน',
    requested_by: requestedBy.trim() || '-',
    approvers: approversText.split(',').map((s) => s.trim()).filter(Boolean),
    total_gross: totals.totalGross,
    total_wht: totals.totalWht,
    net_amount: totals.netAmount,
    payment_preparation_items: lineItems,
  })

  const insertWithFallback = async (table, payloadOrArray) => {
    const isArr = Array.isArray(payloadOrArray)
    let current = isArr ? payloadOrArray.map((x) => ({ ...x })) : { ...payloadOrArray }
    for (let attempt = 0; attempt < 12; attempt++) {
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
    const linePayloads = buildActiveItemPayloads()
    if (linePayloads.length === 0 || totals.netAmount <= 0) {
      setFormError('กรุณากรอกรายละเอียดและจำนวนเงินอย่างน้อย 1 รายการ (มากกว่า 0)')
      return
    }
    const badExp = items.find((r) => {
      if (!r.expense) return false
      const { gross_amount: gross } = buildPayLine(r)
      return gross <= 0 || gross > Number(r.expense.remaining_amount) + 0.005
    })
    if (badExp) {
      setFormError(`${badExp.expense.expense_no}: ยอดจ่ายต้องมากกว่า 0 และไม่เกินยอดคงค้าง ${baht(badExp.expense.remaining_amount)}`)
      return
    }
    if (summary.discountAmount > 0 && linePayloads.some((it) => it.expense_id)) {
      setFormError('ใบที่ดึงบิลค้างจ่ายใส่ส่วนลดท้ายบิลไม่ได้')
      return
    }
    // no default: a direct payment booked to 2110-01 debits AP with no payable behind it
    if (linePayloads.some((it) => !it.expense_id && !it.account_code)) {
      setFormError('กรุณาเลือกผังบัญชีให้ครบทุกรายการ')
      return
    }
    if (recordPaymentNow && !payAccount) {
      setFormError('กรุณาเลือกบัญชีจ่ายเงินก่อนบันทึกจ่ายทันที')
      return
    }
    const directWhtAmount = linePayloads.filter((it) => !it.expense_id).reduce((s, it) => s + Number(it.wht_amount || 0), 0)

    setSaving(true)
    setShowSaveMenu(false)
    try {
      const finalPayNo = payNo.trim() || generatePayDocNo(payDate)
      const approvers = approversText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)

      const headerPayload = {
        pay_no: finalPayNo,
        pay_date: payDate,
        due_date: dueDate || payDate,
        mode: linePayloads.some((i) => i.expense_id) ? 'bill_batch' : 'direct_payment',
        batch_scope: 'single_vendor',
        vendor_id: vendorId || null,
        recipient_name: vendorName.trim() || 'ผู้รับเงินทั่วไป',
        vendor_tax_id: vendorTaxId.trim() || null,
        vendor_address: vendorAddress.trim() || null,
        vendor_postal_code: vendorPostalCode.trim() || null,
        vendor_branch_no: vendorBranchNo.trim() || '00000',
        bank_name: bankName,
        bank_account_no: bankAccountNo.trim() || null,
        bank_account_name: bankAccountName.trim() || null,
        request_reason: requestReason.trim() || notes.trim() || 'ชำระหนี้ / จ่ายเงินทุน',
        prepared_by: preparedBy.trim() || 'ฝ่ายบัญชี / การเงิน',
        requested_by: requestedBy.trim() || 'ผู้ขออนุมัติ',
        approvers,
        discount_percent: summary.discountPercent,
        discount_amount: summary.discountAmount,
        wht_rate: summary.whtRate,
        total_gross: totals.totalGross,
        total_wht: totals.totalWht,
        net_amount: totals.netAmount,
        status: 'รอดำเนินการ',
        attachments,
        notes: notes.trim() || null,
        internal_notes: internalNotes.trim() || null,
        currency: 'THB',
      }

      const { data: docRow } = await insertWithFallback('payment_preparations', headerPayload)

      if (docRow?.id) {
        try {
          await insertWithFallback(
            'payment_preparation_items',
            linePayloads.map((it) => ({
              payment_preparation_id: docRow.id,
              ...it,
            }))
          )

          if (recordPaymentNow) {
            // one atomic RPC: PV + JV + WHT record + status. Pay now = the creator approves and pays in the same call
            await payPaymentPreparation({
              id: docRow.id,
              payDate: paymentDate || payDate,
              paymentAccountId: payAccount,
              whtForm: directWhtAmount > 0 ? whtForm : null,
              approver: (preparedBy || '').trim() || 'ฝ่ายบัญชี / การเงิน',
            })
          }
        } catch (innerErr) {
          await supabase.from('payment_preparation_items').delete().eq('payment_preparation_id', docRow.id)
          await supabase.from('payment_preparations').delete().eq('id', docRow.id)
          throw innerErr
        }
      }

      if (onSuccess) await onSuccess()

      if (mode === 'new') {
        resetForm(payDate)
        showToast(`บันทึก ${finalPayNo} เรียบร้อยแล้ว พร้อมสร้างเอกสารใหม่`)
      } else if (mode === 'print') {
        if (onPrint) onPrint(buildPrintPreview(finalPayNo, linePayloads))
        onClose()
      } else {
        onClose()
      }
    } catch (err) {
      setFormError(err?.message || 'บันทึกใบเตรียมจ่ายไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  const handleShare = async () => {
    const text = `ใบเตรียมจ่าย ${payNo} | ผู้จำหน่าย: ${vendorName || '-'} | ยอดสุทธิ: ${baht(totals.netAmount)} บาท`
    try {
      await navigator.clipboard.writeText(text)
      showToast('คัดลอกข้อมูลสรุปเอกสารไปยังคลิปบอร์ดแล้ว')
    } catch {
      showToast('พร้อมแชร์ข้อมูลเอกสาร')
    }
  }

  const handleDuplicate = () => {
    setPayNo(generatePayDocNo(payDate))
    setShowMoreMenu(false)
    showToast('ทำสำเนาและออกเลขที่เอกสารใหม่แล้ว')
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
                <span>สร้างรายการชำระหนี้/จ่ายเงินทุน</span>
              </div>
              <div className="flex items-center gap-2 relative">
                {editingPayNo ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={payNo}
                      onChange={(e) => setPayNo(e.target.value.toUpperCase())}
                      onBlur={() => setEditingPayNo(false)}
                      onKeyDown={(e) => e.key === 'Enter' && setEditingPayNo(false)}
                      autoFocus
                      className="rounded-md border border-[#00AEEF] px-2 py-0.5 text-lg font-bold text-[#0077A8] font-mono outline-none w-44"
                    />
                    <button
                      type="button"
                      onClick={() => setEditingPayNo(false)}
                      className="p-1 rounded bg-emerald-50 text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                    >
                      <Check className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <span className="text-xl font-bold text-[#0077A8] tracking-tight font-mono">
                    {payNo}
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => setEditingPayNo((v) => !v)}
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
                    <div className="font-bold text-slate-800 mb-1">ประวัติเอกสาร (Audit Log)</div>
                    <div>• รูปแบบเลขที่อัตโนมัติ: PAYYYYYMMXXXX</div>
                    <div>• สถานะปัจจุบัน: {recordPaymentNow ? 'โอนจ่ายแล้ว' : 'รอดำเนินการ'}</div>
                    <div>• วันที่เอกสาร: {payDate}</div>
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

              {/* แถบเครื่องมือรอง */}
              <div className="flex items-center gap-4 text-[11px] text-slate-600 relative pt-0.5">
                <button type="button" onClick={handleShare} className="flex flex-col items-center gap-0.5 hover:text-[#00AEEF] cursor-pointer">
                  <Share2 className="h-4 w-4" />
                  <span>แชร์</span>
                </button>
                <button
                  type="button"
                  onClick={() => onPrint && onPrint(buildPrintPreview(payNo, buildActiveItemPayloads()))}
                  className="flex flex-col items-center gap-0.5 hover:text-[#00AEEF] cursor-pointer"
                >
                  <Printer className="h-4 w-4" />
                  <span>พิมพ์</span>
                </button>
                <button
                  type="button"
                  onClick={() => onPrint && onPrint(buildPrintPreview(payNo, buildActiveItemPayloads()))}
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

        {/* Scrollable Body */}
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

          {/* ส่วนที่ 2: ข้อมูลผู้จำหน่าย และสรุปยอด/วันที่ */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* ซ้าย: ผู้จำหน่าย */}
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
                    placeholder="หรือพิมพ์ชื่อผู้จำหน่าย / ผู้รับเงิน"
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

            {/* กลาง: ที่ตั้งธุรกิจ */}
            <div className="lg:col-span-3 pt-16 hidden lg:block">
              <div className="text-xs text-slate-700">
                <span className="font-semibold">ที่ตั้งธุรกิจ:</span>{' '}
                <span className="text-slate-600 ml-2">ไทย</span>
              </div>
            </div>

            {/* ขวา: จำนวนเงินรวมทั้งสิ้น & วันที่ */}
            <div className="lg:col-span-4 space-y-3">
              <div>
                <div className="text-[11px] font-semibold text-slate-600">จำนวนเงินรวมทั้งสิ้น</div>
                <div className="text-3xl font-light tabular-nums text-[#00AEEF] tracking-tight mt-0.5">
                  {baht(totals.netAmount)}
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <div className="grid grid-cols-3 items-center gap-2">
                  <label className="font-semibold text-slate-700">วันที่:</label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="col-span-2 rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
                  />
                </div>
                <div className="grid grid-cols-3 items-center gap-2">
                  <label className="font-semibold text-slate-700">ชำระภายในวันที่:</label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="col-span-2 rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
                  />
                </div>
                <div className="grid grid-cols-3 items-center gap-2">
                  <label className="font-semibold text-slate-700">ผู้จัดเตรียม:</label>
                  <input
                    type="text"
                    value={preparedBy}
                    onChange={(e) => setPreparedBy(e.target.value)}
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

          {/* ส่วนที่ 3: ผู้ขอ / ผู้อนุมัติ / สาเหตุที่ขอ */}
          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
              <div className="md:col-span-4 flex items-center gap-2">
                <label className="font-semibold text-slate-700 w-16 shrink-0">ผู้ขอ:</label>
                <input
                  type="text"
                  value={requestedBy}
                  onChange={(e) => setRequestedBy(e.target.value)}
                  placeholder="ชื่อผู้ขออนุมัติ"
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
                />
              </div>
              <div className="md:col-span-8 flex items-center gap-2">
                <label className="font-semibold text-slate-700 w-16 shrink-0">ผู้อนุมัติ:</label>
                <input
                  type="text"
                  value={approversText}
                  onChange={(e) => setApproversText(e.target.value)}
                  placeholder="ผู้อนุมัติสามารถมีได้มากกว่า 1 คน (คั่นด้วยจุลภาค , )"
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <label className="font-semibold text-slate-700 w-16 shrink-0">สาเหตุที่ขอ:</label>
              <input
                type="text"
                value={requestReason}
                onChange={(e) => setRequestReason(e.target.value)}
                placeholder="ระบุวัตถุประสงค์หรือสาเหตุการขออนุมัติจ่ายเงิน"
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
              />
            </div>
          </div>

          {/* ตารางรายการสินค้า / รายละเอียด (#00AEEF) */}
          <div className="space-y-2.5">
            <div className="rounded-lg border border-slate-200 overflow-x-auto">
              <table className="w-full min-w-[820px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#00AEEF] text-white text-xs font-semibold">
                    <th className="py-2.5 px-3 w-12 text-center">ลำดับ</th>
                    <th className="py-2.5 px-3">ชื่อสินค้า / รายละเอียด</th>
                    <th className="py-2.5 px-3 w-52">ผังบัญชี</th>
                    <th className="py-2.5 px-3 w-24 text-right">จำนวน</th>
                    <th className="py-2.5 px-3 w-24 text-center">หน่วย</th>
                    <th className="py-2.5 px-3 w-32 text-right">ราคาต่อหน่วย</th>
                    <th className="py-2.5 px-3 w-32 text-right">ราคารวม</th>
                    <th className="py-2.5 px-2 w-10 text-center"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {items.map((row, idx) => {
                    const qty = Math.max(0, Number(row.quantity) || 0)
                    const price = Math.max(0, Number(row.unit_price) || 0)
                    const lineTotal = Math.round(qty * price * 100) / 100
                    return (
                      <tr key={row.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 text-center text-slate-600 font-semibold">{idx + 1}</td>
                        <td className="py-2 px-3">
                          <input
                            type="text"
                            value={row.description}
                            onChange={(e) => handleRowChange(row.id, 'description', e.target.value)}
                            placeholder="รายละเอียดรายการชำระหนี้ / จ่ายเงินทุน"
                            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-[#00AEEF] outline-none"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <SearchableSelect
                            size="sm"
                            value={row.account_code}
                            onChange={(val) => handleRowChange(row.id, 'account_code', val)}
                            options={ACCOUNT_OPTIONS.map((acc) => ({
                              value: acc.code,
                              label: acc.name,
                            }))}
                            placeholder="พิมพ์รหัส หรือชื่อผังบัญชี..."
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={row.quantity}
                            disabled={Boolean(row.expense_id)}
                            onChange={(e) => handleRowChange(row.id, 'quantity', e.target.value)}
                            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-right font-mono tabular-nums focus:border-[#00AEEF] outline-none"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="text"
                            value={row.unit}
                            onChange={(e) => handleRowChange(row.id, 'unit', e.target.value)}
                            placeholder="หน่วย"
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
                        <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums text-slate-800">
                          {baht(lineTotal)}
                        </td>
                        <td className="py-2 px-2 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveRow(row.id)}
                            disabled={items.length <= 1}
                            className="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-30 cursor-pointer"
                            title="ลบแถว"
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

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleAddRow}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#00AEEF] bg-sky-50/70 hover:bg-sky-100 px-3 py-1.5 text-xs font-semibold text-[#0077A8] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>เพิ่มแถวรายการ</span>
              </button>

              {unpaidExpenses.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowExpPicker((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <Receipt className="h-3.5 w-3.5 text-[#00AEEF]" />
                  <span>ดึงบิลค้างจ่ายจากระบบ ({unpaidExpenses.length})</span>
                </button>
              )}
            </div>

            {showExpPicker && (
              <div className="rounded-lg border border-sky-200 bg-sky-50/40 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">เลือกบิลค่าใช้จ่ายค้างชำระเพื่อดึงเข้าตาราง</span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setShowExpPicker(false)}
                      className="px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-600 cursor-pointer"
                    >
                      ปิด
                    </button>
                    <button
                      type="button"
                      onClick={handleImportExpenses}
                      className="px-3 py-1 rounded bg-[#00AEEF] text-white font-semibold cursor-pointer"
                    >
                      นำเข้า ({selectedExpIds.length})
                    </button>
                  </div>
                </div>
                <div className="max-h-40 overflow-y-auto divide-y divide-slate-200 bg-white rounded border border-slate-200">
                  {unpaidExpenses.map((exp) => {
                    const checked = selectedExpIds.includes(exp.id)
                    return (
                      <label
                        key={exp.id}
                        className="flex items-center justify-between px-3 py-2 hover:bg-slate-50 cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedExpIds((prev) =>
                                checked ? prev.filter((id) => id !== exp.id) : [...prev, exp.id]
                              )
                            }
                          />
                          <span className="font-mono font-semibold text-slate-800">{exp.expense_no}</span>
                          <span className="text-slate-600">{exp.resolved_vendor} — {exp.description}</span>
                        </div>
                        <span className="font-mono font-bold tabular-nums">{baht(exp.remaining_amount)}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          {/* ส่วนที่ 4: ท้ายเอกสารและสรุปยอดเงิน */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-3 border-t border-slate-200 items-start">
            {/* ซ้าย: หมายเหตุ & ข้อมูลชำระเงินผู้จำหน่าย */}
            <div className="lg:col-span-7 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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

              <div className="space-y-2">
                <div className="flex items-center gap-3">
                  <span className="font-semibold text-slate-700">ข้อมูลชำระเงินของผู้จำหน่าย:</span>
                  <button
                    type="button"
                    onClick={() => setShowBankSection((v) => !v)}
                    className="text-[#00AEEF] hover:underline font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{showBankSection ? 'ซ่อนข้อมูลการชำระเงิน' : 'เพิ่มข้อมูลการชำระเงิน'}</span>
                  </button>
                </div>

                {showBankSection && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">ธนาคาร</label>
                      <select
                        value={bankName}
                        onChange={(e) => setBankName(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="KBANK">กสิกรไทย (KBANK)</option>
                        <option value="SCB">ไทยพาณิชย์ (SCB)</option>
                        <option value="BBL">กรุงเทพ (BBL)</option>
                        <option value="KTB">กรุงไทย (KTB)</option>
                        <option value="BAY">กรุงศรี (BAY)</option>
                        <option value="TTB">ทหารไทยธนชาต (TTB)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">เลขที่บัญชี</label>
                      <input
                        type="text"
                        value={bankAccountNo}
                        onChange={(e) => setBankAccountNo(e.target.value)}
                        placeholder="xxx-x-xxxxx-x"
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">ชื่อบัญชี</label>
                      <input
                        type="text"
                        value={bankAccountName}
                        onChange={(e) => setBankAccountName(e.target.value)}
                        placeholder="ชื่อบัญชีผู้รับเงิน"
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* ขวา: สรุปยอดเงิน */}
            <div className="lg:col-span-5 space-y-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-4 space-y-2">
                <div className="flex justify-between text-[#0077A8]">
                  <span>รวมเป็นเงิน</span>
                  <span className="tabular-nums font-medium text-slate-800">{baht(summary.subtotal)}</span>
                </div>

                <div className="flex items-center justify-between text-[#0077A8] gap-2">
                  <div className="flex items-center gap-1.5">
                    <span>ส่วนลด</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={discountValue}
                      onChange={(e) => setDiscountValue(e.target.value)}
                      className="w-16 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-right text-slate-800 font-mono tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => setDiscountMode((m) => (m === 'percent' ? 'amount' : 'percent'))}
                      className="px-1.5 py-0.5 rounded border border-slate-200 bg-white text-[11px] font-bold text-slate-700 cursor-pointer"
                      title="สลับ % / บาท"
                    >
                      {discountMode === 'percent' ? '%' : '฿'}
                    </button>
                  </div>
                  <span className="tabular-nums font-medium text-slate-800">{baht(summary.discountAmount)}</span>
                </div>

                <div className="flex justify-between text-[#0077A8]">
                  <span>ราคาหลังหักส่วนลด</span>
                  <span className="tabular-nums font-medium text-slate-800">{baht(summary.afterDiscount)}</span>
                </div>

                <div className="flex justify-between items-baseline border-t border-slate-200 pt-2 font-bold text-[#0077A8]">
                  <span>จำนวนเงินรวมทั้งสิ้น</span>
                  <span className="tabular-nums text-base text-slate-900">{baht(summary.grandTotal)}</span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enableWht}
                      onChange={(e) => setEnableWht(e.target.checked)}
                      className="rounded border-slate-300 text-[#00AEEF]"
                    />
                    <span>หักภาษี ณ ที่จ่าย</span>
                  </label>

                  {(enableWht || totals.totalWht > 0) && (
                    <div className="flex items-center gap-2">
                      {enableWht && (
                        <select
                          value={whtRate}
                          onChange={(e) => setWhtRate(Number(e.target.value))}
                          className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold bg-white"
                        >
                          {WHT_RATE_OPTIONS.map((r) => (
                            <option key={r} value={r}>
                              {r}%
                            </option>
                          ))}
                        </select>
                      )}
                      <span className="font-mono font-bold text-rose-600 tabular-nums">
                        -{baht(totals.totalWht)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="rounded-lg bg-slate-100 border border-slate-200 px-3 py-2 text-[11px] text-slate-600 flex items-start gap-2">
                  <Info className="h-4 w-4 text-[#00AEEF] shrink-0 mt-0.5" />
                  <span>ถ้าต้องการเปิดเอกสารที่มีภาษีมูลค่าเพิ่ม 7% กรุณาสร้างเอกสารค่าใช้จ่าย</span>
                </div>
              </div>
            </div>
          </div>

          {/* ส่วนที่ 5: แนบไฟล์เอกสารทั่วไป (0/10 ไฟล์) */}
          <div className="space-y-2 pt-3 border-t border-slate-200">
            <div className="font-semibold text-slate-700">
              แนบไฟล์เอกสารทั่วไป <span className="text-slate-400 font-normal">{attachments.length}/10 ไฟล์</span>
            </div>
            <label className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 hover:border-[#00AEEF] bg-slate-50/50 py-6 px-4 cursor-pointer transition-colors">
              <ImageIcon className="h-6 w-6 text-slate-400 mb-1.5" />
              <span className="text-xs font-semibold text-slate-600">
                {uploading ? 'กำลังอัปโหลดไฟล์...' : 'เลือกไฟล์ หรือลากมาวางที่นี่'}
              </span>
              <span className="text-[11px] text-slate-400 mt-0.5">JPG, JPEG, PNG, XLS, XLSX และ PDF</span>
              <input
                type="file"
                multiple
                accept=".jpg,.jpeg,.png,.xls,.xlsx,.pdf"
                onChange={(e) => handleUploadAttachments(e.target.files)}
                className="hidden"
              />
            </label>

            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {attachments.map((file, idx) => (
                  <span
                    key={`${file.name}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-700"
                  >
                    <span className="truncate max-w-[180px]">{file.name}</span>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* ส่วนที่ 6: บันทึกการชำระเงิน */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-sm font-bold text-[#68B92E]">บันทึกการชำระเงิน</span>
              <button
                type="button"
                onClick={() => setRecordPaymentNow((v) => !v)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold border cursor-pointer transition-colors ${
                  recordPaymentNow
                    ? 'bg-[#68B92E] text-white border-[#68B92E]'
                    : 'bg-slate-200/70 hover:bg-slate-200 text-slate-700 border-slate-300'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <CreditCard className="h-3.5 w-3.5" />
                  <span>{recordPaymentNow ? 'บันทึกจ่ายเงินทันที (โอนจ่ายแล้ว)' : 'เพิ่มการชำระเงิน'}</span>
                </span>
              </button>
            </div>

            {recordPaymentNow && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={paymentKind}
                  onChange={(e) => setPaymentKind(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="bank">โอนเงินผ่านธนาคาร</option>
                  <option value="cash">เงินสด</option>
                </select>
                <select
                  value={payAccount}
                  onChange={(e) => setPayAccountId(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  {payOptions.length === 0 && <option value="">— ไม่มีบัญชี{paymentKind === 'cash' ? 'เงินสด' : 'ธนาคาร'} —</option>}
                  {payOptions.map((a) => (
                    <option key={a.id} value={a.id}>{a.display_name}{a.account_no ? ` (${a.account_no})` : ''}</option>
                  ))}
                </select>
                {buildActiveItemPayloads().some((it) => !it.expense_id && it.wht_amount > 0) && (
                  <select
                    value={whtForm}
                    onChange={(e) => setWhtForm(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="WHT_3">ภ.ง.ด.3</option>
                    <option value="WHT_53">ภ.ง.ด.53</option>
                  </select>
                )}
                <input
                  type="date"
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
