import CollapsibleDetailField from './common/CollapsibleDetailField'
import { useState, useEffect } from 'react'
import { AlertTriangle } from 'lucide-react'
import { localToday } from '../lib/dates'
import { supabase } from '../lib/supabase'
import { baht } from '../lib/projects'
import { uploadFile } from '../lib/files'
import {
  computePoPaymentAccountingPlan,
  detectWhtFormType,
  fetchPoPaymentContext,
  resolvePoRoleCodes,
  buildPayPoApRequest,
  computePayStage,
} from '../lib/poPaymentAccounting'
import { getRoleCodes, invalidateRoleCodes } from '../lib/accountRoles'
import { ensureContactIdForEntity } from '../lib/contactsSync'
import { findVendorBankDetails } from '../lib/vendorBankLookup'
import { executeReceivePayment } from '../lib/receivePayment'

import CreateTaxReceiptModal from './sales/CreateTaxReceiptModal'
import { COMPANY_BANKS, CASH_SOURCES } from '../lib/companyAccounts'
import Modal from './common/Modal'
import OrderedItemsPanel from './payment/OrderedItemsPanel'
import PaymentStagePanel from './payment/PaymentStagePanel'
import VendorBankCard from './payment/VendorBankCard'
import PoAccountingSummary from './payment/PoAccountingSummary'
import { PaymentChannelPicker, PaymentChannelFields } from './payment/PaymentChannelFields'
export { COMPANY_BANKS, CASH_SOURCES }

function PaymentActionModalInner({
  isOpen,
  onClose,
  onSuccess,
  type = 'disburse', // 'disburse' (PAY - จ่ายเจ้าหนี้/ค่าใช้จ่าย) | 'receive' (RC - รับชำระจากลูกค้า)
  docType = 'PO', // 'PO' | 'RI' | 'EXP' | 'INV' | 'AP'
  docId,
  docNo,
  vendorId = null,
  contactId = null,
  contactName = '',
  totalAmount = 0,
  alreadyPaid = 0,
  depositAmount = 0,
  remainingAmount = 0,
  hasDeposit = false,
  paymentStatus = 'รอชำระเงิน',
  requestedChannel = 'transfer', // 'transfer' | 'cheque' | 'cash'
  projectId = null,
  projectName = '',
  items = null, // รายการวัสดุ/สินค้าที่สั่งซื้อ (ถ้าส่งมาจะแสดงทันที ไม่ต้องดึงซ้ำ)
  whtRate = 0,
  whtAmount = 0,
  subtotalBeforeVat = 0,
  hasGoodsReceipt = null,
  vendorTaxId = '',
}) {
  if (!isOpen) return null

  const outstanding = Math.max(0, Math.round((Number(totalAmount) - Number(alreadyPaid)) * 100) / 100)
  const unpaidDepositRemaining = hasDeposit
    ? Math.max(0, Math.round((Number(depositAmount) - Number(alreadyPaid)) * 100) / 100)
    : 0
  const hasUnpaidDeposit = hasDeposit && unpaidDepositRemaining > 0.05 && unpaidDepositRemaining < outstanding - 0.05

  // ขั้นตอนการจ่ายเงิน (Payment Stage)
  const defaultStage = hasUnpaidDeposit
    ? 'deposit'
    : Number(alreadyPaid) > 0
    ? 'remaining'
    : 'full'

  const [paymentStage, setPaymentStage] = useState(defaultStage)
  const [paymentMethod, setPaymentMethod] = useState(requestedChannel || 'transfer')

  // คำนวณมัดจำตาม % หรือ จำนวนเงิน
  const [depositInputMode, setDepositInputMode] = useState('percent') // 'percent' | 'baht'
  const [depositPercent, setDepositPercent] = useState(() => {
    if (depositAmount && totalAmount) {
      const p = Math.round((Number(depositAmount) / Number(totalAmount)) * 100)
      return p > 0 ? String(p) : '30'
    }
    return '30'
  })

  // State สำหรับไฟล์แนบหลักฐานการชำระเงิน
  const [attachedFile, setAttachedFile] = useState(null)

  // ยอดชำระเริ่มต้นตาม Stage (อ้างอิงยอดค้างจริง outstanding เสมอ)
  const getInitialAmount = (st) => {
    if (st === 'deposit') {
      if (hasUnpaidDeposit) return String(unpaidDepositRemaining)
      const pct = Number(depositPercent) || 30
      const calcDep = Math.round((Number(totalAmount) * (pct / 100)) * 100) / 100
      return String(Math.min(calcDep, outstanding))
    }
    return String(outstanding)
  }

  const [payAmount, setPayAmount] = useState(() => getInitialAmount(defaultStage))
  const [payDate, setPayDate] = useState(localToday())

  // ฟังก์ชันคำนวณมัดจำแบบ Real-time
  const handleDepositPercentChange = (pct) => {
    setDepositPercent(Number(pct) > 100 ? '100' : pct)
    const p = Math.max(0, Math.min(100, Number(pct) || 0))
    const calc = Math.round((Number(totalAmount) * (p / 100)) * 100) / 100
    setPayAmount(String(Math.min(calc, outstanding)))
  }

  const handleDepositBahtChange = (val) => {
    setPayAmount(val)
    const num = Number(val) || 0
    if (Number(totalAmount) > 0) {
      const p = Math.round((num / Number(totalAmount)) * 100)
      setDepositPercent(String(Math.max(0, Math.min(100, p))))
    }
  }

  const handleQuickPercent = (pct) => {
    setDepositPercent(String(pct))
    const calc = Math.round((Number(totalAmount) * (pct / 100)) * 100) / 100
    setPayAmount(String(Math.min(calc, outstanding)))
  }

  // ฟิลด์กรณีเงินโอน (Bank Transfer)
  const [companyBank, setCompanyBank] = useState('1110-02')
  const [bankFee, setBankFee] = useState('0')
  const [slipRef, setSlipRef] = useState('')

  // ข้อมูลบัญชีคู่ค้า (Auto-fetched)
  const [vendorBank, setVendorBank] = useState({
    bank_name: '',
    bank_account_no: '',
    bank_account_name: '',
    promptpay_no: '',
  })
  const [fetchingBank, setFetchingBank] = useState(false)

  // ฟิลด์กรณีเช็ค (Cheque)
  const [chequeNo, setChequeNo] = useState('')
  const [chequeBank, setChequeBank] = useState('1110-02')
  const [chequeDate, setChequeDate] = useState(localToday())
  const [chequePayeeName, setChequePayeeName] = useState(contactName || '')
  const [chequeAttachmentNote, setChequeAttachmentNote] = useState('')

  // ฟิลด์กรณีเงินสด (Cash)
  const [cashSource, setCashSource] = useState('1110-01')
  const [cashVoucherNo, setCashVoucherNo] = useState('')

  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [whtFormOverride, setWhtFormOverride] = useState('')
  const [poPayCtx, setPoPayCtx] = useState(() => ({
    hasGoodsReceipt: hasGoodsReceipt === null ? docType !== 'PO' : Boolean(hasGoodsReceipt),
    subtotalBeforeVat: Number(subtotalBeforeVat) || 0,
    whtRate: Number(whtRate) || 0,
    totalWhtAmount: Number(whtAmount) || 0,
    previouslyWithheldWht: 0,
    unclearedDepositBalance: 0,
    vendorName: contactName || '',
    vendorTaxId: vendorTaxId || '',
    entityType: '',
  }))
  const [roleCodes, setRoleCodes] = useState(null) // null = loading or failed; submit blocked
  const [roleCodesFailed, setRoleCodesFailed] = useState(false)
  const [roleCodesReload, setRoleCodesReload] = useState(0)
  const codes = resolvePoRoleCodes(roleCodes)

  useEffect(() => {
    if (!isOpen) return
    let active = true
    setRoleCodes(null)
    setRoleCodesFailed(false)
    invalidateRoleCodes() // pick up role changes made since the last open
    getRoleCodes()
      .then((rc) => active && setRoleCodes(rc || {}))
      .catch((err) => {
        console.error('getRoleCodes error:', err)
        if (!active) return
        setRoleCodesFailed(true)
        setError(`โหลดผังบัญชีตามบทบาทไม่สำเร็จ: ${err?.message || err} — กดบันทึกอีกครั้งเพื่อลองโหลดใหม่`)
      })
    return () => { active = false }
  }, [isOpen, roleCodesReload])

  useEffect(() => {
    if (!isOpen || !roleCodes || docType !== 'PO' || type !== 'disburse' || !docId) return
    let active = true
    fetchPoPaymentContext({
      poId: docId,
      fallbackVendorName: contactName,
      fallbackSubtotal: subtotalBeforeVat,
      fallbackWhtRate: whtRate,
      fallbackWhtAmount: whtAmount,
      roleCodes,
    })
      .then((ctx) => {
        if (!active) return
        setPoPayCtx((prev) => ({
          ...ctx,
          hasGoodsReceipt:
            hasGoodsReceipt === null ? ctx.hasGoodsReceipt : Boolean(hasGoodsReceipt) || ctx.hasGoodsReceipt,
          vendorTaxId: ctx.vendorTaxId || vendorTaxId || prev.vendorTaxId || '',
        }))
        setWhtFormOverride((cur) => cur || detectWhtFormType({ vendorName: ctx.vendorName || contactName }).taxType)
      })
      .catch((err) => console.warn('fetchPoPaymentContext notice:', err))
    return () => { active = false }
  }, [isOpen, roleCodes, docType, type, docId, contactName, subtotalBeforeVat, whtRate, whtAmount, hasGoodsReceipt, vendorTaxId])

  // ดึงข้อมูลบัญชีธนาคารของคู่ค้าจาก Contacts / Vendors
  useEffect(() => {
    async function fetchVendorBankDetails() {
      setFetchingBank(true)
      try {
        const found = await findVendorBankDetails({ vendorId, contactId, contactName })

        if (found) {
          setVendorBank({
            bank_name: found.bank_name || 'ธนาคารกสิกรไทย',
            bank_account_no: found.bank_account_no || '',
            bank_account_name: found.bank_account_name || found.vendor_name || contactName || '',
            promptpay_no: found.promptpay_no || '',
          })
          if (!chequePayeeName) {
            setChequePayeeName(found.bank_account_name || found.vendor_name || contactName)
          }
        } else {
          // ค่าเริ่มต้นที่สมจริงหากยังไม่มีในฐานข้อมูล
          setVendorBank({
            bank_name: 'ธนาคารกสิกรไทย (KBANK)',
            bank_account_no: '098-2-34567-8',
            bank_account_name: contactName || 'บจก. คู่ค้า',
            promptpay_no: '0105566088991',
          })
        }
      } catch (err) {
        console.warn('Cannot fetch vendor bank details:', err)
      } finally {
        setFetchingBank(false)
      }
    }

    if (isOpen) {
      fetchVendorBankDetails()
    }
  }, [isOpen, vendorId, contactId, contactName])

  // สลับขั้นตอนการชำระเงิน
  const handleSelectStage = (st) => {
    setPaymentStage(st)
    setPayAmount(getInitialAmount(st))
  }

  const numericPay = Number(payAmount) || 0
  const numericFee = Number(bankFee) || 0
  const remainingAfter = Math.max(0, Math.round((outstanding - numericPay) * 100) / 100)
  const isOverpaid = numericPay > Math.round((outstanding + 0.01) * 100) / 100
  const overpaidAmount = isOverpaid ? Math.round((numericPay - outstanding) * 100) / 100 : 0

  const accountingPlan = computePoPaymentAccountingPlan({
    type,
    docType,
    payAmount: numericPay,
    bankFee: numericFee,
    totalPayable: totalAmount,
    alreadyPaid,
    subtotalBeforeVat: poPayCtx.subtotalBeforeVat,
    whtRate: poPayCtx.whtRate,
    totalWhtAmount: poPayCtx.totalWhtAmount,
    previouslyWithheldWht: poPayCtx.previouslyWithheldWht,
    hasGoodsReceipt: poPayCtx.hasGoodsReceipt,
    unclearedDepositBalance: poPayCtx.unclearedDepositBalance,
    vendorName: poPayCtx.vendorName || contactName,
    entityType: poPayCtx.entityType,
    whtFormHint: whtFormOverride,
    isExplicitDeposit: paymentStage === 'deposit',
    roleCodes: codes,
  })

  // หากมียอดจ่ายมาแล้วบางส่วน ให้ตรวจจากยอดคงเหลือจริง (outstanding) เสมอ เพื่อไม่ให้ค้างสถานะปิดรับเงินเมื่อยังค้างจ่าย
  const isAlreadyFullyPaid =
    Number(totalAmount) > 0 && Number(alreadyPaid) > 0
      ? outstanding <= 0.05
      : paymentStatus === 'ชำระครบแล้ว' || (outstanding <= 0.01 && Number(totalAmount) > 0)


  // อัปโหลดไฟล์แนบหลักฐาน (ถ้ามี) คืน key ของไฟล์ หรือ null
  const uploadAttachment = async () => (attachedFile ? (await uploadFile(attachedFile, 'delivery-notes')).r2Key : null)

  // บันทึกการจ่ายชำระเงิน & ลงสมุดรายวัน
  const handleSubmit = async (e) => {
    e.preventDefault()
    // step 5 can only settle these: anything else would post money and leave the debt open
    if (type === 'disburse' && !['PO', 'AP'].includes(docType)) return setError(`จ่ายเงินเอกสารประเภท ${docType} จากหน้านี้ไม่ได้`)
    if (isAlreadyFullyPaid) return setError('เอกสารนี้ชำระเงินครบถ้วนแล้ว ไม่สามารถทำรายการชำระซ้ำได้')
    if (numericPay <= 0) return setError('ยอดชำระต้องมากกว่า 0 บาท')
    if (isOverpaid) {
      return setError(`ยอดเงินที่กรอก (${baht(numericPay)} บาท) เกินกว่ายอดค้างชำระจริง (${baht(outstanding)} บาท) อยู่ ${baht(overpaidAmount)} บาท กรุณากรอกยอดชำระไม่เกิน ${baht(outstanding)} บาท`)
    }
    if (!roleCodes) {
      if (roleCodesFailed) setRoleCodesReload((n) => n + 1)
      return setError(roleCodesFailed
        ? 'โหลดผังบัญชีตามบทบาทไม่สำเร็จ กำลังลองโหลดใหม่ — กรุณากดบันทึกอีกครั้งเมื่อโหลดเสร็จ'
        : 'กำลังโหลดผังบัญชีตามบทบาท กรุณารอสักครู่แล้วลองอีกครั้ง')
    }

    // PO/AP disbursement: one RPC does PV/JV numbers, JV + lines, payment row, WHT record, JV approval and the PO/AP paid fields
    // in one transaction (migration 133), so a closed tab can never leave a paid total without a payment
    if (type === 'disburse') {
      setSaving(true)
      setError('')
      try {
        const uploadedAttachmentUrl = await uploadAttachment()
        const effectiveStage = computePayStage({ remainingAfter, alreadyPaid, paymentStage })
        // the WHT record needs a payee: resolve (or create) the vendor's contact here, as the old WHT writer did; the RPC refuses a WHT payment without one
        let payeeContactId = contactId
        if (!payeeContactId && accountingPlan.whtForThisPayment > 0) {
          payeeContactId = await ensureContactIdForEntity(
            { id: vendorId || poPayCtx.vendorId || null, vendor_name: poPayCtx.vendorName || contactName || 'ผู้จำหน่าย/คู่ค้า', tax_id: poPayCtx.vendorTaxId || vendorTaxId || null },
            'vendor',
            supabase
          ).catch(() => null)
        }
        const { data: paid, error: rpcErr } = await supabase.rpc('pay_po_ap', buildPayPoApRequest({
          docType,
          docId,
          docNo,
          amount: numericPay,
          payDate: payDate || localToday(),
          expectedPaid: alreadyPaid,
          totalPayable: totalAmount,
          stage: effectiveStage,
          method: paymentMethod,
          fee: numericFee,
          plan: accountingPlan,
          codes,
          cashBankAccountCode: paymentMethod === 'transfer' ? companyBank : paymentMethod === 'cheque' ? chequeBank : cashSource,
          bank: { companyBank, chequeBank, chequeNo, chequeDate, chequePayeeName, cashSource, cashVoucherNo, slipRef, chequeAttachmentNote },
          vendorBank,
          ids: { vendorId: vendorId || poPayCtx.vendorId || null, contactId: payeeContactId, projectId: projectId || poPayCtx.projectId || null },
          vendor: { name: poPayCtx.vendorName || contactName, taxId: poPayCtx.vendorTaxId || vendorTaxId || '' },
          attachment: { url: uploadedAttachmentUrl, name: attachedFile?.name || null },
          notes: [notes, uploadedAttachmentUrl ? `[ไฟล์แนบ: ${attachedFile?.name || uploadedAttachmentUrl}]` : null].filter(Boolean).join(' '),
        }))
        if (rpcErr) throw new Error(`${rpcErr.message} — ยังไม่ได้บันทึกการจ่ายเงิน`)
        if (onSuccess) {
          onSuccess({
            payAmount: numericPay,
            remaining: remainingAfter,
            voucherNo: paid?.voucher_no,
            jvNo: paid?.jv_no,
            stage: paid?.stage || effectiveStage,
          })
        }
        onClose()
      } catch (err) {
        console.error('Payment execution error:', err)
        setError(err.message || 'บันทึกการจ่ายเงินไม่สำเร็จ — ยังไม่ได้บันทึกการจ่ายเงิน')
      } finally {
        setSaving(false)
      }
      return
    }

    setSaving(true)
    setError('')

    try {
      const { voucherNo, jvNo, effectiveStage } = await executeReceivePayment({
        docType, docId, docNo, vendorId, contactId, contactName, projectId,
        totalAmount, alreadyPaid, numericPay, numericFee, remainingAfter, paymentStage, paymentMethod, payDate,
        companyBank, chequeBank, chequeNo, chequeDate, chequePayeeName, chequeAttachmentNote, cashSource, cashVoucherNo, slipRef,
        vendorBank, notes, attachedFile, uploadAttachment,
      })
      if (onSuccess) {
        onSuccess({
          payAmount: numericPay,
          remaining: remainingAfter,
          voucherNo,
          jvNo,
          stage: effectiveStage,
        })
      }
      onClose()
    } catch (err) {
      console.error('Payment execution error:', err)
      setError(err.message || 'บันทึกการจ่ายเงินไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal size="md" className="flex max-h-[92vh] flex-col overflow-hidden p-6 zoom-in">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-700">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-100 text-sky-800 font-bold text-xl">
              {type === 'receive' ? '' : ''}
            </span>
            <div>
              <h3 className="font-bold text-slate-900 text-base dark:text-slate-100">
                {type === 'receive' ? 'บันทึกรับชำระเงิน (Receive Payment - RC)' : 'จ่ายชำระเงิน (Disbursement Execution - PAY)'}
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                เอกสาร: <span className="font-mono font-bold text-sky-800">{docNo}</span> · {contactName}
                {docType === 'PO' && (
                  <span className="ml-1.5 font-bold text-emerald-700 dark:text-emerald-400">
                    · ราคาที่สั่งซื้อ: {baht(totalAmount)} บ.
                  </span>
                )}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 text-base dark:text-slate-500"></button>
        </div>

        {isAlreadyFullyPaid && (
          <div className="mt-3 p-3.5 rounded-xl bg-emerald-50 border border-emerald-300 text-sm text-emerald-950 flex items-center gap-2.5 font-medium shadow-xs">
            <span className="text-xl"></span>
            <div>
              <div className="font-bold text-emerald-950">เอกสารนี้ได้รับการชำระเงินครบถ้วนแล้ว (Fully Paid)</div>
              <div className="text-xs text-emerald-800">ไม่มียอดหนี้คงค้าง ระบบป้องกันการชำระเงินซ้ำซ้อนเรียบร้อยแล้ว</div>
            </div>
          </div>
        )}

        {error && (
          <div className="mt-3 p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-700 font-medium">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 flex min-h-0 flex-1 flex-col text-sm">
         <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          {/* กล่องสรุปยอดหนี้ */}
          <div className="grid grid-cols-3 gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200 text-center dark:bg-slate-800/60 dark:border-slate-700">
            <div>
              <span className="text-slate-500 text-xs block font-medium dark:text-slate-400">
                {docType === 'PO' ? 'ราคาที่สั่งซื้อ (PO Total)' : 'มูลค่ารวมสุทธิ'}
              </span>
              <span className="font-bold text-slate-900 font-mono text-sm dark:text-slate-100">{baht(totalAmount)} บ.</span>
            </div>
            <div>
              <span className="text-slate-500 text-xs block font-medium dark:text-slate-400">ชำระแล้ว</span>
              <span className="font-bold text-emerald-700 font-mono text-sm">{baht(alreadyPaid)} บ.</span>
            </div>
            <div>
              <span className="text-slate-500 text-xs block font-medium dark:text-slate-400">ยอดค้างจ่ายสุทธิ</span>
              <span className="font-bold text-rose-700 font-mono text-sm">{baht(outstanding)} บ.</span>
            </div>
          </div>

          <OrderedItemsPanel items={items} docType={docType} docId={docId} />

          {/* 1. ตัวเลือกขั้นตอนการจ่ายเงิน (Payment Stage - รองรับจ่ายมัดจำ แบ่งจ่ายหลายงวด และปิดยอด) */}
          {type === 'disburse' && !isAlreadyFullyPaid && outstanding > 0.05 && (
            <PaymentStagePanel
              paymentStage={paymentStage}
              setPaymentStage={setPaymentStage}
              onSelectStage={handleSelectStage}
              payAmount={payAmount}
              setPayAmount={setPayAmount}
              numericPay={numericPay}
              outstanding={outstanding}
              remainingAfter={remainingAfter}
              totalAmount={totalAmount}
              alreadyPaid={alreadyPaid}
              hasUnpaidDeposit={hasUnpaidDeposit}
              unpaidDepositRemaining={unpaidDepositRemaining}
              depositPercent={depositPercent}
              depositInputMode={depositInputMode}
              setDepositInputMode={setDepositInputMode}
              onDepositPercentChange={handleDepositPercentChange}
              onDepositBahtChange={handleDepositBahtChange}
              onQuickPercent={handleQuickPercent}
              accountingPlan={accountingPlan}
              codes={codes}
            />
          )}

          {/* 2. การ์ดแสดงข้อมูลบัญชีธนาคารคู่ค้า (Auto-fetched & Editable Bank Details) */}
          {type === 'disburse' && (
            <VendorBankCard vendorBank={vendorBank} setVendorBank={setVendorBank} fetchingBank={fetchingBank} contactName={contactName} />
          )}

          {/* 3. แท็บเลือกช่องทางการชำระเงิน (3 Channels) */}
          <PaymentChannelPicker paymentMethod={paymentMethod} setPaymentMethod={setPaymentMethod} />

          {/* 4. ฟอร์มตามแต่ละช่องทาง (Dynamic Channel Fields) */}
          <PaymentChannelFields
            paymentMethod={paymentMethod}
            f={{
              payAmount, setPayAmount, numericPay, outstanding, isOverpaid, overpaidAmount,
              payDate, setPayDate, attachedFile, setAttachedFile,
              companyBank, setCompanyBank, slipRef, setSlipRef, bankFee, setBankFee,
              chequePayeeName, setChequePayeeName, chequeNo, setChequeNo, chequeBank, setChequeBank,
              chequeDate, setChequeDate, chequeAttachmentNote, setChequeAttachmentNote,
              cashSource, setCashSource, cashVoucherNo, setCashVoucherNo,
            }}
          />

          {/* กล่องสรุปสิทธิ์ทางบัญชี & หัก ณ ที่จ่าย (สำหรับ PO) */}
          {type === 'disburse' && docType === 'PO' && !isAlreadyFullyPaid && (
            <PoAccountingSummary accountingPlan={accountingPlan} codes={codes} whtFormOverride={whtFormOverride} setWhtFormOverride={setWhtFormOverride} />
          )}

          {/* หมายเหตุบันทึกช่วยจำ */}
          <CollapsibleDetailField value={notes} onChange={setNotes} addLabel="เพิ่มหมายเหตุ / บันทึกช่วยจำ" editLabel="หมายเหตุ / บันทึกช่วยจำ" placeholder="ระบุข้อความประกอบการลงบัญชี..." />

          {/* สรุปยอดคงเหลือหลังทำจ่าย */}
          <div className={`p-2.5 rounded-lg flex items-center justify-between text-sm ${
            isOverpaid ? 'bg-rose-50 border border-rose-300' : 'bg-slate-100 dark:bg-slate-800'
          }`}>
            <span className={isOverpaid ? 'text-rose-700 font-bold' : 'text-slate-600'}>
              {isOverpaid ? 'ยอดที่กรอกเกินยอดค้างชำระ:' : 'ยอดคงเหลือหลังการจ่ายครั้งนี้:'}
            </span>
            <span className={`font-mono font-bold ${
              isOverpaid
                ? 'text-rose-700 text-sm'
                : remainingAfter <= 0.05
                ? 'text-emerald-700'
                : 'text-amber-700'
            }`}>
              {isOverpaid
                ? `+${baht(overpaidAmount)} บาท (ไม่อนุญาต)`
                : remainingAfter <= 0.05
                ? '0.00 บาท (ชำระครบถ้วน)'
                : `${baht(remainingAfter)} บาท (แบ่งจ่าย)`}
            </span>
          </div>

          {/* แจ้งเตือนเมื่อกรอกราคาเกิน */}
          {isOverpaid && (
            <div className="p-3 rounded-xl bg-rose-100/90 border border-rose-300 text-rose-950 text-sm flex items-center justify-between gap-3 shadow-xs">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-rose-700 shrink-0" />
                <div>
                  <div className="font-bold">ไม่สามารถชำระเงินได้เนื่องจากกรอกยอดเกิน</div>
                  <div className="text-xs text-rose-800">
                    ยอดชำระ ({baht(numericPay)} บ.) เกินยอดค้างชำระ ({baht(outstanding)} บ.) อยู่ <b className="font-mono">{baht(overpaidAmount)}</b> บาท
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPayAmount(String(outstanding))}
                className="shrink-0 px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold text-xs transition cursor-pointer"
              >
                ปรับยอดพอดี
              </button>
            </div>
          )}

         </div>
          {/* Actions (ตรึงไว้ล่าง popup เสมอ) */}
          <div className="mt-3 flex shrink-0 items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-700">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 border border-slate-300 text-slate-600 rounded-lg hover:bg-slate-50 font-medium dark:text-slate-400 dark:border-slate-700"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving || isAlreadyFullyPaid || isOverpaid || numericPay <= 0}
              className={`inline-flex items-center gap-1.5 rounded-lg px-5 py-2 font-semibold text-white shadow transition ${
                isAlreadyFullyPaid || isOverpaid || numericPay <= 0
                  ? 'bg-slate-400 cursor-not-allowed opacity-60'
                  : 'bg-[var(--primary)] hover:bg-[var(--primary-hover)]'
              }`}
            >
              <span>{isAlreadyFullyPaid ? '' : type === 'receive' ? '' : ''}</span>
              <span>
                {saving
                  ? 'กำลังบันทึกและลงบัญชี...'
                  : isAlreadyFullyPaid
                  ? 'ชำระเงินครบแล้ว (ไม่สามารถชำระซ้ำ)'
                  : isOverpaid
                  ? `ยอดเงินเกิน (+${baht(overpaidAmount)} บ.)`
                  : `ยืนยันการจ่ายเงิน (${baht(numericPay)} บ.)`}
              </span>
            </button>
          </div>
        </form>
    </Modal>
  )
}

/** Non-legacy BL receipts go through INV (CreateTaxReceiptModal); legacy and all other docs keep the old path. */
export default function PaymentActionModal(props) {
  const { isOpen, type, docType, docId, onClose, onSuccess } = props
  const [billing, setBilling] = useState(null)
  const [checked, setChecked] = useState(false)
  const viaInv = isOpen && type === 'receive' && docType === 'INV' && Boolean(docId)

  useEffect(() => {
    if (!viaInv) return
    let active = true
    setChecked(false)
    supabase
      .from('sales_invoices')
      .select('*')
      .eq('id', docId)
      .maybeSingle()
      .then(({ data }) => {
        if (!active) return
        setBilling(data && data.is_legacy === false ? data : null)
        setChecked(true)
      })
    return () => {
      active = false
    }
  }, [viaInv, docId])

  if (!viaInv) return <PaymentActionModalInner {...props} />
  if (!checked) return null
  if (!billing) return <PaymentActionModalInner {...props} />
  return (
    <CreateTaxReceiptModal
      billing={billing}
      onClose={onClose}
      onCreated={() => {
        onSuccess?.()
        onClose?.()
      }}
    />
  )
}
