import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../../lib/supabase'
import { formatBaht, formatThaiDate } from '../../lib/accounting'
import {
  calculateCreditNoteAmounts,
  createCreditNote,
  generateCreditNoteNo,
  creditNoteRevenueAccountCode,
  computeCreditNoteRefundSplit,
} from '../../lib/creditNoteAccounting'
import { usePaymentAccounts } from '../usePaymentAccounts'
import { paymentAccountLabel, NO_PAYMENT_ACCOUNTS_MSG } from '../../lib/paymentAccountOptions'
import { getRoleCodes, invalidateRoleCodes } from '../../lib/accountRoles'
import { fetchDocItems } from '../../lib/salesDocumentsApi'
import SearchableSelect from '../SearchableSelect'
import CurrencyInput from '../CurrencyInput'
import {
  FileText,
  Package,
  Wrench,
  Percent,
  Coins,
  AlertCircle,
  CheckCircle2,
  X,
  Building2,
  Calendar,
  ArrowRight,
  Receipt,
  Scale,
  Tag,
  MinusCircle,
} from 'lucide-react'
import { localToday } from '../../lib/dates'

// วิธีลดหนี้ (ตาม ม.86/10): ค่า mode เก็บลง credit_notes.mode (text ไม่มี check constraint)
const CN_MODES = [
  { mode: 'goods', scope: 'all', Icon: Package, label: 'คืนสินค้า', desc: 'รับของคืน หรือชำรุดเสียหาย', reason: 'ลดหนี้ตามข้อตกลง / คืนสินค้า' },
  { mode: 'qty', scope: 'itemized', Icon: MinusCircle, label: 'ลดจำนวน', desc: 'ส่งของ/เรียกเก็บเกินจำนวนจริง', reason: 'ลดจำนวนสินค้า/บริการที่เรียกเก็บเกินจำนวนจริง' },
  { mode: 'price', scope: 'itemized', Icon: Tag, label: 'ลดราคา', desc: 'ลดราคาต่อหน่วยหลังออกใบกำกับ', reason: 'ลดราคาสินค้า/บริการ ตามข้อตกลง' },
  { mode: 'vat', scope: 'all', Icon: Receipt, label: 'แก้ภาษี', desc: 'เรียกเก็บภาษีมูลค่าเพิ่มเกิน', reason: 'แก้ไขภาษีมูลค่าเพิ่มที่เรียกเก็บเกิน' },
  { mode: 'services', scope: 'all', Icon: Wrench, label: 'ลดค่าบริการ', desc: 'ลดค่างวดงาน เป็น % หรือจำนวนเงิน', reason: 'ลดค่าบริการตามข้อตกลง' },
]
import Modal from '../common/Modal'
import Select from '../common/Select'

const NO_INVOICES = [] // stable default: a fresh [] each render re-runs the load effect forever

export default function CreditNoteModal({
  isOpen,
  onClose,
  onSuccess,
  targetInvoice: targetInvoiceProp = null,
  taxReceipt = null, // INV source (tax_receipts row): refund cash/bank only, CN number from DB
  invoicesList = NO_INVOICES,
}) {
  if (!isOpen) return null
  // the INV is shown/calculated like an invoice; remaining = INV total - active CNs (loaded below)
  const targetInvoice = useMemo(
    () => (taxReceipt ? { ...taxReceipt, invoice_no: taxReceipt.receipt_no } : targetInvoiceProp),
    [taxReceipt, targetInvoiceProp]
  )

  const today = localToday()

  // Invoice selection state
  const [selectedInvoiceId, setSelectedInvoiceId] = useState(
    targetInvoice?.id || (invoicesList.length > 0 ? invoicesList[0].id : '')
  )
  const [selectedInvoice, setSelectedInvoice] = useState(targetInvoice || null)
  const [invoiceItems, setInvoiceItems] = useState([])
  const [loadingItems, setLoadingItems] = useState(false)
  const [existingCreditNote, setExistingCreditNote] = useState(null)
  const [checkingExistingCn, setCheckingExistingCn] = useState(false)

  // Credit Note Form State
  const [creditNoteNo, setCreditNoteNo] = useState(generateCreditNoteNo(today))
  const [issueDate, setIssueDate] = useState(today)
  const [mode, setMode] = useState('goods') // 'goods' | 'services'
  const [returnScope, setReturnScope] = useState('all') // 'all' | 'itemized' (goods) | 'partial' (services)
  const [partialType, setPartialType] = useState('percentage') // 'percentage' | 'amount'
  const [partialValue, setPartialValue] = useState(10)
  const [refundMethod, setRefundMethod] = useState(taxReceipt ? 'bank' : 'ar') // 'ar' | 'cash' | 'bank'
  const [refundAccountCode, setRefundAccountCode] = useState('')
  const payAccounts = usePaymentAccounts()
  // accounts come from account settings; preselect the first (bank, else cash) once loaded
  useEffect(() => {
    if (payAccounts.loading || !taxReceipt) return
    const first = payAccounts.banks[0] || payAccounts.cash[0]
    if (!first) return
    setRefundAccountCode((v) => v || first.code)
    setRefundMethod(first.kind === 'cash' ? 'cash' : 'bank')
  }, [payAccounts.loading, payAccounts.banks, payAccounts.cash, taxReceipt])
  const [revenueCode, setRevenueCode] = useState('4110-01')
  const [reason, setReason] = useState('ลดหนี้ตามข้อตกลง / คืนสินค้า')
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  // account roles: reload fresh on open; no fallback to default codes if it fails (submit stays blocked)
  const [roleCodes, setRoleCodes] = useState(null)
  const [roleErr, setRoleErr] = useState(false)
  const loadRoles = () => {
    invalidateRoleCodes()
    setRoleErr(false)
    getRoleCodes().then(setRoleCodes).catch(() => { setRoleCodes(null); setRoleErr(true) })
  }
  useEffect(() => { if (isOpen) loadRoles() }, [isOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  // Sync selected invoice if targetInvoice changes
  useEffect(() => {
    if (targetInvoice) {
      setSelectedInvoiceId(targetInvoice.id)
      setSelectedInvoice(targetInvoice)
    }
  }, [targetInvoice])

  // When selectedInvoiceId changes, update selectedInvoice and load its quotation items
  useEffect(() => {
    if (!selectedInvoiceId) return

    const matched = (invoicesList || []).find((i) => i.id === selectedInvoiceId)
    const inv = matched || targetInvoice
    setSelectedInvoice(inv)

    // ตรวจสอบว่าใบแจ้งหนี้นี้เคยออกใบลดหนี้ไปแล้วหรือไม่ (กฎความปลอดภัย: ออกใบลดหนี้ได้เพียง 1 ครั้ง)
    setCheckingExistingCn(true)
    const checkCn = async () => {
      try {
        if (taxReceipt) {
          const roleCodes = await getRoleCodes() // failure: caught below; submit is blocked without roleCodes
          const [{ data: cns, error: cnErr }, { data: qt }, { data: bl }] = await Promise.all([
            supabase.from('credit_notes').select('total_amount').eq('tax_receipt_id', taxReceipt.id).neq('status', 'ยกเลิก'),
            supabase.from('quotations').select('type').eq('id', taxReceipt.quotation_id).maybeSingle(),
            supabase.from('sales_invoices').select('is_legacy, sale_type').eq('id', taxReceipt.billing_id).maybeSingle(),
          ])
          if (cnErr) throw cnErr
          const credited = (cns || []).reduce((s, c) => s + Number(c.total_amount || 0), 0)
          setSelectedInvoice({ ...inv, remaining_amount: Math.max(0, Number(inv.total_amount || 0) - credited) })
          // same source order as createCreditNote: QT type, else the BL / INV sale_type (cash INV has neither QT nor BL)
          setRevenueCode(creditNoteRevenueAccountCode({
            quotationType: qt?.type ?? bl?.sale_type ?? taxReceipt.sale_type,
            isLegacy: Boolean(bl?.is_legacy),
          }, roleCodes))
          setExistingCreditNote(null) // several partial CNs allowed; createCreditNote caps at the remaining amount
          return
        }
        if (inv.notes && inv.notes.includes('ออกใบลดหนี้')) {
          const match = inv.notes.match(/ออกใบลดหนี้\s+([A-Za-z0-9-]+)/)
          setExistingCreditNote({
            cn_no: match ? match[1] : 'CN-RECORDED',
            total_amount: Number(inv.total_amount || 0) - Number(inv.remaining_amount || 0),
          })
          return
        }

        if (inv.status === 'ลดหนี้ครบถ้วน') {
          setExistingCreditNote({
            cn_no: 'CN-COMPLETED',
            total_amount: Number(inv.total_amount || 0),
          })
          return
        }

        const cnMissing = typeof window !== 'undefined' && window.__anvaCreditNotesMissing
        if (!cnMissing) {
          const { data: cns, error: cnErr } = await supabase
            .from('credit_notes')
            .select('id, cn_no, total_amount, issue_date, reason')
            .eq('invoice_id', inv.id)
            .limit(1)

          if (cnErr) {
            if (cnErr.code === 'PGRST205' || String(cnErr.message || '').includes('404') || cnErr.status === 404) {
              if (typeof window !== 'undefined') window.__anvaCreditNotesMissing = true
            }
          } else if (cns && cns.length > 0) {
            setExistingCreditNote(cns[0])
            return
          }
        }

        setExistingCreditNote(null)
      } catch {
        if (inv.notes && inv.notes.includes('ออกใบลดหนี้')) {
          setExistingCreditNote({ cn_no: 'CN-RECORDED' })
        } else {
          setExistingCreditNote(null)
        }
      } finally {
        setCheckingExistingCn(false)
      }
    }
    checkCn()

    // an INV is credited against its own lines, not the whole QT (an installment INV bills only part of it)
    if (inv?.quotation_id && !taxReceipt) {
      setLoadingItems(true)
      supabase
        .from('quotation_items')
        .select('*')
        .eq('quotation_id', inv.quotation_id)
        .order('id', { ascending: true })
        .then(({ data, error }) => {
          if (!error && Array.isArray(data) && data.length > 0) {
            setInvoiceItems(
              data.map((it) => ({
                id: it.id,
                item_name: it.item_name || it.description || 'รายการสินค้า',
                quantity: Number(it.quantity || 1),
                unit: it.unit || 'ชิ้น',
                unit_price: Number(it.unit_price || 0),
                return_qty: 0,
                selected: false,
              }))
            )
          } else {
            // Fallback synthetic single item if quotation_items doesn't exist
            setInvoiceItems([
              {
                id: 'syn-1',
                item_name: inv.notes || `สินค้าตามใบแจ้งหนี้ ${inv.invoice_no}`,
                quantity: 1,
                unit: 'รายการ',
                unit_price: Number(inv.subtotal || 0),
                return_qty: 0,
                selected: false,
              },
            ])
          }
        })
        .finally(() => setLoadingItems(false))
    } else if (taxReceipt) {
      // INV: its own items, else its BL's (fetchDocItems falls back to one line of the subtotal)
      setLoadingItems(true)
      fetchDocItems('INV', taxReceipt)
        .then((rows) =>
          setInvoiceItems(
            rows.map((it, i) => ({
              id: it.id || `syn-${i + 1}`,
              item_name: it.item_name || 'รายการสินค้า',
              quantity: Number(it.quantity || 1),
              unit: it.unit || 'รายการ',
              // net of the line discount, so returning every unit credits exactly the line total
              unit_price: it.total_amount != null && Number(it.quantity) > 0
                ? Number(it.total_amount) / Number(it.quantity)
                : Number(it.unit_price || 0),
              return_qty: 0,
              selected: false,
            }))
          )
        )
        .catch(() =>
          setInvoiceItems([
            { id: 'syn-1', item_name: `สินค้าตามใบกำกับภาษี ${inv.invoice_no}`, quantity: 1, unit: 'รายการ',
              unit_price: Number(inv.subtotal || 0), return_qty: 0, selected: false },
          ])
        )
        .finally(() => setLoadingItems(false))
    } else if (inv) {
      setInvoiceItems([
        {
          id: 'syn-1',
          item_name: inv.notes || `สินค้าตามใบแจ้งหนี้ ${inv.invoice_no}`,
          quantity: 1,
          unit: 'รายการ',
          unit_price: Number(inv.subtotal || 0),
          return_qty: 0,
          selected: false,
        },
      ])
    }
  }, [selectedInvoiceId, targetInvoice, invoicesList])

  // Auto-switch mode depending on user choice or default
  const handleItemReturnQtyChange = (itemId, val) => {
    const num = Math.max(0, Number(val) || 0)
    setInvoiceItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it
        const clamped = Math.min(it.quantity, num)
        return {
          ...it,
          return_qty: clamped,
          selected: clamped > 0,
        }
      })
    )
  }

  const handleToggleItemSelect = (itemId) => {
    setInvoiceItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it
        const newSel = !it.selected
        return {
          ...it,
          selected: newSel,
          return_qty: newSel ? it.quantity : 0,
        }
      })
    )
  }

  // Real-time calculation of Credit Note amounts
  const amounts = useMemo(() => {
    if (!selectedInvoice) {
      return {
        subtotal: 0,
        vatRate: 7,
        vatAmount: 0,
        totalAmount: 0,
        remainingAfterCn: 0,
      }
    }

    const effectiveItems = mode === 'price' ? invoiceItems : invoiceItems.map((it) => ({
      ...it,
      return_qty: it.selected ? it.return_qty : 0,
    }))

    return calculateCreditNoteAmounts({
      mode,
      returnScope,
      invoice: selectedInvoice,
      items: effectiveItems,
      partialType,
      partialValue,
    })
  }, [selectedInvoice, mode, returnScope, partialType, partialValue, invoiceItems])

  const refundSplit = taxReceipt
    ? computeCreditNoteRefundSplit({ cnTotal: amounts.totalAmount, invTotal: taxReceipt.total_amount, invWht: taxReceipt.wht_amount })
    : { whtReversal: 0, cashRefund: amounts.totalAmount }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!roleCodes) {
      setErrorMsg('โหลดการตั้งค่าบัญชีไม่สำเร็จ ไม่สามารถออกใบลดหนี้ได้ กรุณากด "ลองใหม่"')
      return
    }
    if (!selectedInvoice) {
      setErrorMsg('กรุณาเลือกใบแจ้งหนี้/ใบกำกับภาษีต้นทาง')
      return
    }

    if (existingCreditNote) {
      setErrorMsg(`ใบแจ้งหนี้นี้เคยออกใบลดหนี้แล้ว (${existingCreditNote.cn_no}) ระบบจำกัดให้ออกได้เพียง 1 ครั้ง เพื่อป้องกันการลดยอดหนี้เกิน`)
      return
    }

    if (taxReceipt && (!payAccounts.all.length || !refundAccountCode)) {
      setErrorMsg(payAccounts.all.length ? 'กรุณาเลือกบัญชีที่คืนเงินลูกค้า' : NO_PAYMENT_ACCOUNTS_MSG)
      return
    }

    if (amounts.totalAmount <= 0) {
      setErrorMsg('ยอดเงินใบลดหนี้ต้องมากกว่า 0.00 บาท กรุณาระบุจำนวนสินค้าที่คืนหรือระบุจำนวนเงินที่ต้องการลดหนี้')
      return
    }

    setSubmitting(true)
    setErrorMsg('')

    try {
      const result = await createCreditNote({
        roleCodes,
        invoice: selectedInvoice,
        taxReceipt,
        refundAccountCode: taxReceipt ? refundAccountCode : null,
        creditNoteNo,
        issueDate,
        mode,
        returnScope,
        reason,
        refundMethod,
        partialType,
        partialValue,
        items: mode === 'price'
          ? invoiceItems.filter((it) => it.new_unit_price != null && Number(it.new_unit_price) < Number(it.unit_price))
          : invoiceItems.filter((it) => it.selected && it.return_qty > 0),
      })

      if (onSuccess) {
        onSuccess(result)
      }
      onClose()
    } catch (err) {
      console.error('Error creating credit note:', err)
      setErrorMsg(err.message || 'ไม่สามารถออกใบลดหนี้ได้ กรุณาลองใหม่อีกครั้ง')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal onClose={onClose} size="md" className="overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-rose-950 via-slate-900 to-sky-950 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center dark:bg-slate-900">
              <Receipt className="w-5 h-5 text-rose-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-white">ออกใบลดหนี้ / ใบกำกับภาษี (Credit Note)</h3>
                <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-rose-500/30 text-rose-300 border border-rose-400/30">
                  ลดหนี้ &amp; ภ.พ.30
                </span>
              </div>
              <p className="text-xs text-slate-300">
                ลดมูลค่าหนี้ลูกหนี้ (AR) พร้อมปรับปรุงภาษีขายและลงบัญชีแยกประเภทอัตโนมัติ
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer dark:text-slate-500"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body Form */}
        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-5 text-sm text-slate-700 dark:text-slate-300">
          {roleErr && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>โหลดการตั้งค่าบัญชีไม่สำเร็จ ไม่สามารถออกใบลดหนี้ได้</span>
              <button type="button" onClick={loadRoles} className="ml-auto underline font-semibold">ลองใหม่</button>
            </div>
          )}
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {existingCreditNote && (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs space-y-1">
              <div className="font-bold flex items-center gap-1.5 text-amber-800 dark:text-amber-300">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>ใบแจ้งหนี้นี้เคยออกใบลดหนี้แล้ว (จำกัด 1 ครั้งต่อเอกสาร)</span>
              </div>
              <p className="text-xs leading-relaxed">
                เอกสารนี้มีใบลดหนี้เลขที่ <b className="font-mono text-amber-950 dark:text-amber-100">{existingCreditNote.cn_no}</b> อยู่ในระบบแล้ว เพื่อป้องกันการลดยอดหนี้ซ้ำซ้อนและการออกใบลดหนี้เกิน ระบบจึงไม่อนุญาตให้ออกใบลดหนี้ซ้ำอีก
              </p>
            </div>
          )}

          {/* Section 1: Target Invoice Selection */}
          <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3">
            <div className="flex items-center justify-between">
              <label className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-sky-600" />
                ใบแจ้งหนี้ / ใบกำกับภาษีต้นทาง (Original Invoice) *
              </label>
              {selectedInvoice && (
                <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                  {taxReceipt ? 'ยอดลดหนี้ได้คงเหลือ' : 'ยอดค้างรับปัจจุบัน'}: {formatBaht(selectedInvoice.remaining_amount ?? selectedInvoice.total_amount)}
                </span>
              )}
            </div>

            {targetInvoice ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-white dark:bg-slate-800 p-3 rounded-lg border border-slate-200 dark:border-slate-700">
                <div>
                  <span className="text-xs text-slate-500 block dark:text-slate-400">เลขที่เอกสาร</span>
                  <span className="font-bold font-mono text-sky-800 dark:text-sky-400">{selectedInvoice.invoice_no}</span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 block dark:text-slate-400">ลูกค้า / โครงการ</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200 truncate block">
                    {selectedInvoice.customers?.company_name || selectedInvoice.customer_name || 'ลูกค้าทั่วไป'}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 block dark:text-slate-400">ยอดรวมทั้งสิ้น (รวม VAT)</span>
                  <span className="font-bold font-mono text-slate-900 dark:text-white">
                    {formatBaht(selectedInvoice.total_amount)}
                  </span>
                </div>
              </div>
            ) : (
              <SearchableSelect
                value={selectedInvoiceId}
                onChange={(val) => setSelectedInvoiceId(val)}
                options={(invoicesList || []).map((inv) => ({
                  value: inv.id,
                  label: `${inv.invoice_no} · ${inv.customers?.company_name || inv.customer_name || 'ลูกค้าทั่วไป'}`,
                  badge: inv.invoice_no,
                  subLabel: `ยอดรวม: ${formatBaht(inv.total_amount)} | คงค้าง: ${formatBaht(inv.remaining_amount ?? inv.total_amount)}`,
                  keywords: `${inv.invoice_no} ${inv.customers?.company_name || inv.customer_name || ''}`,
                }))}
                placeholder="พิมพ์ค้นหาเลขที่ใบแจ้งหนี้ หรือชื่อลูกค้า..."
              />
            )}
          </div>

          {/* Section 2: Mode Selection (ขายของ vs จ้างบริการทำของ) */}
          <div>
            <label className="font-bold text-slate-900 dark:text-white block mb-2">
              ประเภทการลดหนี้ (Credit Note Mode)
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {CN_MODES.map(({ mode: m, scope, Icon, label, desc, reason: defReason }) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  onClick={() => {
                    setMode(m)
                    setReturnScope(scope)
                    // แก้ภาษี: เริ่มที่ภาษีเดิม (ลดหนี้ 0) ให้ผู้ใช้กรอกภาษีที่ถูกต้องเอง
                    setPartialValue(m === 'vat' ? Number(selectedInvoice?.vat_amount || 0) : 10)
                    setReason(defReason)
                  }}
                  className={`p-2.5 rounded-lg border flex items-center gap-2.5 transition cursor-pointer text-left ${
                    mode === m
                      ? 'border-[var(--primary)] bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-300 ring-2 ring-emerald-500/20'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div className={`p-1.5 rounded-lg ${mode === m ? 'bg-[var(--primary)] text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400'}`}>
                    <Icon className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="font-semibold text-sm">{label}</div>
                    <div className="text-xs opacity-75">{desc}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Section 3: Sub-mode Breakdown */}
          {(mode === 'goods' || mode === 'qty') && (
            /* คืนสินค้า / ลดจำนวน */
            <div className="bg-slate-50 dark:bg-slate-800/40 p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3">
              {mode === 'goods' && <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800 dark:text-slate-200">
                  <input
                    type="radio"
                    name="returnScope"
                    checked={returnScope === 'all'}
                    onChange={() => setReturnScope('all')}
                    className="text-sky-600 focus:ring-sky-500"
                  />
                  <span>ทำยอดทั้งหมด (Full Return / ยกเลิกทั้งใบ)</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800 dark:text-slate-200">
                  <input
                    type="radio"
                    name="returnScope"
                    checked={returnScope === 'itemized'}
                    onChange={() => setReturnScope('itemized')}
                    className="text-sky-600 focus:ring-sky-500"
                  />
                  <span>ทำยอดเฉพาะของที่คืน (Item-Level Return)</span>
                </label>
              </div>}

              {returnScope === 'itemized' && (
                <div className="mt-3 space-y-2 border-t border-slate-200 dark:border-slate-700 pt-3">
                  <div className="text-xs text-slate-600 dark:text-slate-400 font-medium flex items-center justify-between">
                    <span>{mode === 'qty' ? 'เลือกรายการและระบุจำนวนที่ต้องการลด:' : 'เลือกรายการและระบุจำนวนที่ต้องการรับคืน:'}</span>
                    <button
                      type="button"
                      onClick={() => {
                        const allSelected = invoiceItems.every((it) => it.selected)
                        setInvoiceItems((prev) =>
                          prev.map((it) => ({
                            ...it,
                            selected: !allSelected,
                            return_qty: !allSelected ? it.quantity : 0,
                          }))
                        )
                      }}
                      className="text-sky-600 hover:underline cursor-pointer"
                    >
                      {invoiceItems.every((it) => it.selected) ? 'ยกเลิกการเลือกทั้งหมด' : 'เลือกทั้งหมด'}
                    </button>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-lg">
                    <table className="w-full text-left">
                      <thead className="erp-thead">
                        <tr>
                          <th className="p-2 w-8 text-center">เลือก</th>
                          <th className="p-2">รายการสินค้า</th>
                          <th className="p-2 text-center w-24">ขายเดิม</th>
                          <th className="p-2 text-center w-28">{mode === 'qty' ? 'จำนวนที่ลด' : 'จำนวนที่คืน'}</th>
                          <th className="p-2 text-right w-28">ราคา/หน่วย</th>
                          <th className="p-2 text-right w-32">ยอดลดหนี้</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-700 bg-white dark:bg-slate-900">
                        {loadingItems ? (
                          <tr>
                            <td colSpan="6" className="p-4 text-center text-slate-400 dark:text-slate-500">
                              กำลังโหลดรายการสินค้า...
                            </td>
                          </tr>
                        ) : invoiceItems.length === 0 ? (
                          <tr>
                            <td colSpan="6" className="p-4 text-center text-slate-400 dark:text-slate-500">
                              ไม่พบรายการสินค้าย่อยในใบแจ้งหนี้
                            </td>
                          </tr>
                        ) : (
                          invoiceItems.map((item) => (
                            <tr key={item.id} className={item.selected ? 'bg-sky-50/40 dark:bg-sky-950/20' : ''}>
                              <td className="p-2 text-center">
                                <input
                                  type="checkbox"
                                  checked={item.selected}
                                  onChange={() => handleToggleItemSelect(item.id)}
                                  className="rounded text-sky-600 focus:ring-sky-500"
                                />
                              </td>
                              <td className="p-2 font-medium text-slate-800 dark:text-slate-200">
                                {item.item_name}
                              </td>
                              <td className="p-2 text-center font-mono text-slate-600 dark:text-slate-400">
                                {item.quantity} {item.unit}
                              </td>
                              <td className="p-2 text-center">
                                <input
                                  type="number"
                                  min="0"
                                  max={item.quantity}
                                  step="any"
                                  disabled={!item.selected}
                                  value={item.selected ? item.return_qty : 0}
                                  onChange={(e) => handleItemReturnQtyChange(item.id, e.target.value)}
                                  className="w-20 px-2 py-1 text-center font-mono font-bold border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-white bg-white dark:bg-slate-800 disabled:opacity-40"
                                />
                              </td>
                              <td className="p-2 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                                {formatBaht(item.unit_price)}
                              </td>
                              <td className="p-2 text-right font-mono font-bold text-rose-700 dark:text-rose-400 tabular-nums">
                                {formatBaht(item.selected ? item.return_qty * item.unit_price : 0)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {mode === 'price' && (
            /* ลดราคาต่อหน่วย */
            <div className="bg-slate-50 dark:bg-slate-800/40 p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="text-xs text-slate-600 dark:text-slate-400 font-medium">ระบุราคาต่อหน่วยใหม่ของรายการที่ลดราคา (เว้นว่าง = ราคาเดิม):</div>
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-lg">
                <table className="w-full text-left">
                  <thead className="erp-thead">
                    <tr>
                      <th className="p-2">รายการ</th>
                      <th className="p-2 text-center w-24">จำนวน</th>
                      <th className="p-2 text-right w-28">ราคาเดิม/หน่วย</th>
                      <th className="p-2 text-right w-32">ราคาใหม่/หน่วย</th>
                      <th className="p-2 text-right w-32">ยอดลดหนี้</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-700 bg-white dark:bg-slate-900">
                    {loadingItems ? (
                      <tr><td colSpan="5" className="p-4 text-center text-slate-400 dark:text-slate-500">กำลังโหลดรายการสินค้า...</td></tr>
                    ) : invoiceItems.length === 0 ? (
                      <tr><td colSpan="5" className="p-4 text-center text-slate-400 dark:text-slate-500">ไม่พบรายการสินค้าย่อยในใบแจ้งหนี้</td></tr>
                    ) : (
                      invoiceItems.map((item) => {
                        const line = amounts.processedItems?.find((p) => p.id === item.id)
                        return (
                          <tr key={item.id}>
                            <td className="p-2 font-medium text-slate-800 dark:text-slate-200">{item.item_name}</td>
                            <td className="p-2 text-center font-mono text-slate-600 dark:text-slate-400">{item.quantity} {item.unit}</td>
                            <td className="p-2 text-right font-mono tabular-nums">{formatBaht(item.unit_price)}</td>
                            <td className="p-2 text-right tabular-nums">
                              <input
                                type="number"
                                min="0"
                                max={item.unit_price}
                                step="any"
                                aria-label={`ราคาใหม่ต่อหน่วย ${item.item_name}`}
                                value={item.new_unit_price ?? ''}
                                placeholder={String(item.unit_price ?? '')}
                                onChange={(e) => setInvoiceItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, new_unit_price: e.target.value === '' ? undefined : e.target.value } : it)))}
                                className="w-28 px-2 py-1 text-right font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800"
                              />
                            </td>
                            <td className="p-2 text-right font-mono font-semibold text-rose-700 dark:text-rose-400 tabular-nums">{formatBaht(line?.return_amount || 0)}</td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {mode === 'vat' && (
            /* แก้ภาษี: ลดเฉพาะ VAT ที่เรียกเก็บเกิน */
            <div className="bg-slate-50 dark:bg-slate-800/40 p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">ภาษีที่เรียกเก็บไปแล้ว</div>
                  <div className="font-mono font-semibold text-sm tabular-nums">{formatBaht(selectedInvoice?.vat_amount || 0)}</div>
                </div>
                <label className="block">
                  <span className="text-xs text-slate-500 dark:text-slate-400">ภาษีที่ถูกต้อง (บาท)</span>
                  <CurrencyInput value={partialValue} onChange={(val) => setPartialValue(val)} placeholder="0.00" max={selectedInvoice?.vat_amount || 0} />
                </label>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">ลดหนี้เฉพาะภาษี</div>
                  <div className="font-mono font-semibold text-sm text-rose-700 dark:text-rose-400 tabular-nums">{formatBaht(amounts.vatAmount)}</div>
                </div>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">มูลค่าสินค้า/บริการก่อนภาษีไม่เปลี่ยน ลงบัญชีลดภาษีขายกับลูกหนี้/เงินคืนเท่านั้น</p>
            </div>
          )}

          {mode === 'services' && (
            /* Mode 2: Services (จ้างบริการทำของ) */
            <div className="bg-slate-50 dark:bg-slate-800/40 p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-4">
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800 dark:text-slate-200">
                  <input
                    type="radio"
                    name="serviceScope"
                    checked={returnScope === 'all'}
                    onChange={() => setReturnScope('all')}
                    className="text-amber-600 focus:ring-amber-500"
                  />
                  <span>ทำยอดทั้งหมด (Full Cancellation / ยกเลิกทั้งใบ)</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800 dark:text-slate-200">
                  <input
                    type="radio"
                    name="serviceScope"
                    checked={returnScope === 'partial'}
                    onChange={() => setReturnScope('partial')}
                    className="text-amber-600 focus:ring-amber-500"
                  />
                  <span>ทำยอดบางจำนวน (Partial Credit)</span>
                </label>
              </div>

              {returnScope === 'partial' && (
                <div className="border-t border-slate-200 dark:border-slate-700 pt-3 space-y-3">
                  {/* Toggle between Percentage and Baht */}
                  <div className="flex items-center gap-3">
                    <span className="font-bold text-slate-700 dark:text-slate-300">รูปแบบการระบุ:</span>
                    <button
                      type="button"
                      onClick={() => setPartialType('percentage')}
                      className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold transition cursor-pointer ${
                        partialType === 'percentage'
                          ? 'bg-[var(--primary)] text-white shadow'
                          : 'bg-white dark:bg-slate-800 border border-slate-300 text-slate-700 dark:text-slate-300 dark:border-slate-700'
                      }`}
                    >
                      <Percent className="w-3.5 h-3.5" />
                      <span>ระบุเป็นเปอร์เซ็นต์ (%)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPartialType('amount')}
                      className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold transition cursor-pointer ${
                        partialType === 'amount'
                          ? 'bg-[var(--primary)] text-white shadow'
                          : 'bg-white dark:bg-slate-800 border border-slate-300 text-slate-700 dark:text-slate-300 dark:border-slate-700'
                      }`}
                    >
                      <Coins className="w-3.5 h-3.5" />
                      <span>ระบุเป็นตัวเลข (บาท)</span>
                    </button>
                  </div>

                  {partialType === 'percentage' ? (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="any"
                          value={partialValue}
                          onChange={(e) => setPartialValue(e.target.value)}
                          className="w-32 px-3 py-2 text-right font-mono font-bold border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white bg-white dark:bg-slate-800 text-sm focus:ring-2 focus:ring-amber-500"
                        />
                        <span className="font-bold text-slate-700 dark:text-slate-300">% ของยอดบริการ</span>
                        <div className="flex items-center gap-1.5 ml-3">
                          {[5, 10, 15, 20, 50].map((pct) => (
                            <button
                              key={pct}
                              type="button"
                              onClick={() => setPartialValue(pct)}
                              className="px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 font-semibold hover:bg-amber-200 transition cursor-pointer"
                            >
                              {pct}%
                            </button>
                          ))}
                        </div>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        ระบบคำนวณจากยอดก่อน VAT ({formatBaht(selectedInvoice?.subtotal || 0)}) = ลดหนี้ก่อน VAT {formatBaht(amounts.subtotal)}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <div className="w-56">
                          <CurrencyInput
                            value={partialValue}
                            onChange={(val) => setPartialValue(val)}
                            color="amber"
                            placeholder="0.00"
                            max={selectedInvoice?.subtotal || 0}
                          />
                        </div>
                        <span className="font-bold text-slate-700 dark:text-slate-300">บาท (ก่อน VAT)</span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        ระบุยอดเงินที่ลดหนี้ก่อน VAT สูงสุดไม่เกิน {formatBaht(selectedInvoice?.subtotal || 0)}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Section 4: Document Meta (Date, CN No, Reason, Settlement) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                เลขที่ใบลดหนี้ (CN No.) *
              </label>
              <input
                type="text"
                required={!taxReceipt}
                disabled={Boolean(taxReceipt)}
                placeholder={taxReceipt ? 'ออกเลขอัตโนมัติ (CNYYYYMMNNNN)' : undefined}
                value={taxReceipt ? '' : creditNoteNo}
                onChange={(e) => setCreditNoteNo(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg font-mono font-bold text-slate-900 dark:text-white bg-white dark:bg-slate-800"
              />
            </div>

            <div>
              <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                วันที่ออกใบลดหนี้ (Issue Date) *
              </label>
              <input
                type="date"
                required
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg font-medium text-slate-900 dark:text-white bg-white dark:bg-slate-800"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                เหตุผลในการออกใบลดหนี้ (Reason) *
              </label>
              <input
                type="text"
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="เช่น สินค้าชำรุดเสียหาย, คืนสินค้าไม่ตรงสเปก, ปรับลดราคาค่างวดงานบริการตามข้อตกลง"
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg font-medium text-slate-900 dark:text-white bg-white dark:bg-slate-800"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                วิธีการจัดการยอดลดหนี้ (Settlement &amp; Accounting Treatment)
              </label>
              {taxReceipt ? (
                !payAccounts.loading && !payAccounts.all.length ? (
                <div className="p-2 rounded-lg border border-rose-300 bg-rose-50 text-sm text-rose-800">{NO_PAYMENT_ACCOUNTS_MSG}</div>
                ) : (
                <Select
                  value={refundAccountCode}
                  onChange={(e) => {
                    setRefundAccountCode(e.target.value)
                    setRefundMethod(payAccounts.cash.some((c) => c.code === e.target.value) ? 'cash' : 'bank')
                  }}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg font-medium text-slate-900 dark:text-white bg-white dark:bg-slate-800"
                >
                  <optgroup label="โอนเงินคืนลูกค้า (ธนาคาร)">
                    {payAccounts.banks.map((b) => <option key={b.code} value={b.code}>{paymentAccountLabel(b)}</option>)}
                  </optgroup>
                  <optgroup label="จ่ายคืนเงินสด">
                    {payAccounts.cash.map((c) => <option key={c.code} value={c.code}>{paymentAccountLabel(c)}</option>)}
                  </optgroup>
                </Select>
                )
              ) : (
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setRefundMethod('ar')}
                  className={`p-2.5 rounded-lg border text-center transition cursor-pointer ${
                    refundMethod === 'ar'
                      ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/40 text-sky-900 dark:text-sky-300 font-semibold'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <div className="text-xs">ลดยอดหนี้ค้างชำระ</div>
                  <div className="text-xs opacity-75 font-mono">Cr. 1130-01 ลูกหนี้การค้า</div>
                </button>

                <button
                  type="button"
                  onClick={() => setRefundMethod('bank')}
                  className={`p-2.5 rounded-lg border text-center transition cursor-pointer ${
                    refundMethod === 'bank'
                      ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-300 font-semibold'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <div className="text-xs">โอนเงินคืนลูกค้า</div>
                  <div className="text-xs opacity-75 font-mono">Cr. 1110-02 เงินฝากธนาคาร</div>
                </button>

                <button
                  type="button"
                  onClick={() => setRefundMethod('cash')}
                  className={`p-2.5 rounded-lg border text-center transition cursor-pointer ${
                    refundMethod === 'cash'
                      ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 font-semibold'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <div className="text-xs">จ่ายคืนเงินสด</div>
                  <div className="text-xs opacity-75 font-mono">Cr. 1110-01 เงินสด</div>
                </button>
              </div>
              )}
            </div>
          </div>

          {/* Section 5: Financial Calculation & GL Preview Card */}
          <div className="p-4 rounded-xl bg-gradient-to-br from-rose-50/70 via-white to-slate-50 dark:from-slate-800 dark:to-slate-900 border border-rose-200 dark:border-slate-700 space-y-3">
            <div className="flex items-center justify-between border-b border-rose-100 dark:border-slate-700 pb-2">
              <span className="font-bold text-rose-950 dark:text-rose-300 flex items-center gap-1.5">
                <Scale className="w-4 h-4 text-rose-600" />
                สรุปยอดใบลดหนี้ &amp; การบันทึกบัญชีแยกประเภท (GL Balance)
              </span>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                VAT {amounts.vatRate}%
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-2.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <span className="text-xs text-slate-500 block dark:text-slate-400">มูลค่าลดหนี้ก่อน VAT</span>
                <span className="text-sm font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                  {formatBaht(amounts.subtotal)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <span className="text-xs text-slate-500 block dark:text-slate-400">ภาษีขายที่ปรับลด (VAT 7%)</span>
                <span className="text-sm font-bold font-mono text-rose-700 dark:text-rose-400 tabular-nums">
                  {formatBaht(amounts.vatAmount)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800">
                <span className="text-xs text-rose-700 dark:text-rose-300 block font-bold">ยอดรวมใบลดหนี้สุทธิ</span>
                <span className="text-base font-bold font-mono text-rose-800 dark:text-rose-200 tabular-nums">
                  {formatBaht(amounts.totalAmount)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                <span className="text-xs text-emerald-700 dark:text-emerald-300 block font-bold">ยอดหนี้คงเหลือหลังลดหนี้</span>
                <span className="text-sm font-bold font-mono text-emerald-800 dark:text-emerald-200 tabular-nums">
                  {formatBaht(amounts.remainingAfterCn)}
                </span>
              </div>
            </div>

            {/* Double-Entry GL Ledger Lines */}
            <div className="bg-slate-900 text-slate-100 p-3 rounded-lg font-mono text-xs space-y-1">
              <div className="text-slate-400 text-xs border-b border-slate-800 pb-1 flex justify-between font-sans dark:text-slate-500">
                <span>บันทึกบัญชีแยกประเภทอัตโนมัติ (Double-Entry GL):</span>
                <span className="text-emerald-400 font-bold">Debit == Credit (สมดุล)</span>
              </div>
              <div className="flex justify-between pt-1">
                <span>Dr. {taxReceipt ? revenueCode : '4110-01'} รายได้จากสัญญาและงานขาย</span>
                <span className="text-sky-300 font-bold tabular-nums">{formatBaht(amounts.subtotal)}</span>
              </div>
              {amounts.vatAmount > 0 && (
                <div className="flex justify-between">
                  <span>Dr. 2130-03 ภาษีขาย (ปรับลดรายงาน ภ.พ.30)</span>
                  <span className="text-rose-300 font-bold tabular-nums">{formatBaht(amounts.vatAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-emerald-300">
                <span className="pl-4">
                  Cr. {taxReceipt ? `${refundAccountCode} คืนเงินลูกค้า` : refundMethod === 'cash' ? '1110-01 เงินสด' : refundMethod === 'bank' ? '1110-02 เงินฝากธนาคาร' : '1130-01 ลูกหนี้การค้า'}
                </span>
                <span className="font-bold tabular-nums">{formatBaht(refundSplit.cashRefund)}</span>
              </div>
              {refundSplit.whtReversal > 0 && (
                <div className="flex justify-between text-emerald-300">
                  <span className="pl-4">Cr. 1160-01 กลับรายการภาษีถูกหัก ณ ที่จ่าย</span>
                  <span className="font-bold tabular-nums">{formatBaht(refundSplit.whtReversal)}</span>
                </div>
              )}
            </div>
          </div>

          {/* Footer Action Buttons */}
          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 transition cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={submitting || !roleCodes || amounts.totalAmount <= 0 || Boolean(existingCreditNote)}
              className="flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg shadow-md transition disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {existingCreditNote
                  ? 'ออกใบลดหนี้ไปแล้ว (ล็อกไม่ให้ออกซ้ำ)'
                  : submitting
                  ? 'กำลังบันทึกใบลดหนี้...'
                  : 'ยืนยันออกใบลดหนี้'}
              </span>
            </button>
          </div>
        </form>
    </Modal>
  )
}
