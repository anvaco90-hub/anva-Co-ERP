import { useState, useEffect } from 'react'
import { localToday } from '../lib/dates'
import { supabase } from '../lib/supabase'
import { baht } from '../lib/projects'
import { uploadFile } from '../lib/files'
import { confirmWhtPayment } from '../lib/whtDuplicateCheck'
import {
  computePoPaymentAccountingPlan,
  detectWhtFormType,
  fetchPoPaymentContext,
  resolvePoRoleCodes,
  buildPayPoApRequest,
  computePayStage,
} from '../lib/poPaymentAccounting'
import { getRoleCodes, invalidateRoleCodes } from '../lib/accountRoles'
import { ensureContactIdForEntity, fetchEntityType } from '../lib/contactsSync'
import { findVendorBankDetails } from '../lib/vendorBankLookup'

import { usePaymentAccounts } from './usePaymentAccounts'
import { NO_PAYMENT_ACCOUNTS_MSG } from '../lib/paymentAccountOptions'
import Modal from './common/Modal'
import OrderedItemsPanel from './payment/OrderedItemsPanel'
import PaymentStagePanel from './payment/PaymentStagePanel'
import VendorBankCard from './payment/VendorBankCard'
import PoAccountingSummary from './payment/PoAccountingSummary'
import { PaymentChannelFields } from './payment/PaymentChannelFields'
import { PayFooter, PayHeader, PaySummary, PayTotals } from './payment/PaymentWindow'
import InlineNote from './common/InlineNote'

export default function PaymentActionModal({
  isOpen,
  onClose,
  onSuccess,
  docType = 'PO', // 'PO' | 'AP' (disbursement only)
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
  const [companyBank, setCompanyBank] = useState('')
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
  const [chequeBank, setChequeBank] = useState('')
  const [chequeDate, setChequeDate] = useState(localToday())
  const [chequePayeeName, setChequePayeeName] = useState(contactName || '')
  const [chequeAttachmentNote, setChequeAttachmentNote] = useState('')

  // ฟิลด์กรณีเงินสด (Cash)
  const [cashSource, setCashSource] = useState('')
  const [cashVoucherNo, setCashVoucherNo] = useState('')

  // accounts come from account settings; preselect the first one once loaded
  const payAccounts = usePaymentAccounts()
  useEffect(() => {
    if (payAccounts.loading) return
    const firstBank = payAccounts.banks[0]?.code || ''
    setCompanyBank((v) => v || firstBank)
    setChequeBank((v) => v || firstBank)
    setCashSource((v) => v || payAccounts.cash[0]?.code || '')
  }, [payAccounts.loading, payAccounts.banks, payAccounts.cash])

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
    if (!isOpen || !roleCodes || docType !== 'PO' || !docId) return
    let active = true
    fetchPoPaymentContext({
      poId: docId,
      fallbackVendorName: contactName,
      fallbackSubtotal: subtotalBeforeVat,
      fallbackWhtRate: whtRate,
      fallbackWhtAmount: whtAmount,
      roleCodes,
    })
      .then(async (ctx) => {
        const entityType = await fetchEntityType(ctx.vendorName || contactName)
        if (!active) return
        setPoPayCtx((prev) => ({
          ...ctx,
          entityType,
          hasGoodsReceipt:
            hasGoodsReceipt === null ? ctx.hasGoodsReceipt : Boolean(hasGoodsReceipt) || ctx.hasGoodsReceipt,
          vendorTaxId: ctx.vendorTaxId || vendorTaxId || prev.vendorTaxId || '',
        }))
        setWhtFormOverride((cur) => cur || detectWhtFormType({ vendorName: ctx.vendorName || contactName, taxId: ctx.vendorTaxId || vendorTaxId, entityType }).taxType)
      })
      .catch((err) => console.warn('fetchPoPaymentContext notice:', err))
    return () => { active = false }
  }, [isOpen, roleCodes, docType, docId, contactName, subtotalBeforeVat, whtRate, whtAmount, hasGoodsReceipt, vendorTaxId])

  // ดึงข้อมูลบัญชีธนาคารของคู่ค้าจาก Contacts / Vendors
  useEffect(() => {
    async function fetchVendorBankDetails() {
      setFetchingBank(true)
      try {
        const found = await findVendorBankDetails({ vendorId, contactId, contactName })

        if (found) {
          setVendorBank({
            bank_name: found.bank_name || '',
            bank_account_no: found.bank_account_no || '',
            bank_account_name: found.bank_account_name || found.vendor_name || contactName || '',
            promptpay_no: found.promptpay_no || '',
          })
          if (!chequePayeeName) {
            setChequePayeeName(found.bank_account_name || found.vendor_name || contactName)
          }
        } else {
          // ไม่มีข้อมูลในฐานข้อมูล: เว้นว่าง ห้ามใส่บัญชีสมมติ เพราะค่านี้ถูกบันทึกเป็นบัญชีผู้รับเงินจริง
          setVendorBank({ bank_name: '', bank_account_no: '', bank_account_name: contactName || '', promptpay_no: '' })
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
    // the pay_po_ap RPC can only settle these: anything else would post money and leave the debt open
    if (!['PO', 'AP'].includes(docType)) return setError(`จ่ายเงินเอกสารประเภท ${docType} จากหน้านี้ไม่ได้`)
    if (isAlreadyFullyPaid) return setError('เอกสารนี้ชำระเงินครบถ้วนแล้ว ไม่สามารถทำรายการชำระซ้ำได้')
    if (numericPay <= 0) return setError('ยอดชำระต้องมากกว่า 0 บาท')
    const payAccountList = paymentMethod === 'cash' ? payAccounts.cash : payAccounts.banks
    if (!payAccounts.loading && payAccountList.length === 0) return setError(NO_PAYMENT_ACCOUNTS_MSG)
    if (!(paymentMethod === 'transfer' ? companyBank : paymentMethod === 'cheque' ? chequeBank : cashSource)) {
      return setError('กรุณาเลือกบัญชีที่ใช้จ่ายเงิน')
    }
    if (isOverpaid) {
      return setError(`ยอดเงินที่กรอก (${baht(numericPay)} บาท) เกินกว่ายอดค้างชำระจริง (${baht(outstanding)} บาท) อยู่ ${baht(overpaidAmount)} บาท กรุณากรอกยอดชำระไม่เกิน ${baht(outstanding)} บาท`)
    }
    if (!roleCodes) {
      if (roleCodesFailed) setRoleCodesReload((n) => n + 1)
      return setError(roleCodesFailed
        ? 'โหลดผังบัญชีตามบทบาทไม่สำเร็จ กำลังลองโหลดใหม่ — กรุณากดบันทึกอีกครั้งเมื่อโหลดเสร็จ'
        : 'กำลังโหลดผังบัญชีตามบทบาท กรุณารอสักครู่แล้วลองอีกครั้ง')
    }

    // one RPC does PV/JV numbers, JV + lines, payment row, WHT record, JV approval and the PO/AP paid fields
    // in one transaction (migration 133), so a closed tab can never leave a paid total without a payment
    setSaving(true)
    setError('')
    try {
      const go = await confirmWhtPayment({
        whtAmount: accountingPlan.whtForThisPayment, payDate: payDate || localToday(), docNos: [docNo],
        vendorId: vendorId || poPayCtx.vendorId || null, contactId,
        name: poPayCtx.vendorName || contactName, taxId: poPayCtx.vendorTaxId || vendorTaxId,
      })
      if (!go) return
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
  }

  return (
    <Modal size="md" labelledBy="pay-po-title" onClose={saving ? undefined : onClose} className="flex max-h-[92vh] flex-col overflow-hidden p-5">
        <PayHeader id="pay-po-title" docNo={docNo} party={contactName} onClose={onClose} disabled={saving} />

        <form onSubmit={handleSubmit} className="mt-3 flex min-h-0 flex-1 flex-col gap-3 text-sm">
         <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          <PayTotals total={totalAmount} paid={alreadyPaid} remaining={outstanding} />

          <OrderedItemsPanel items={items} docType={docType} docId={docId} />

          {/* 1. ตัวเลือกขั้นตอนการจ่ายเงิน (Payment Stage - รองรับจ่ายมัดจำ แบ่งจ่ายหลายงวด และปิดยอด) */}
          {!isAlreadyFullyPaid && outstanding > 0.05 && (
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

          <PaymentChannelFields
            paymentMethod={paymentMethod}
            setPaymentMethod={setPaymentMethod}
            notesField={<InlineNote className="self-end min-h-9" value={notes} onChange={setNotes} />}
            f={{
              payAmount, setPayAmount,
              payDate, setPayDate, attachedFile, setAttachedFile,
              companyBank, setCompanyBank, slipRef, setSlipRef, bankFee, setBankFee,
              chequePayeeName, setChequePayeeName, chequeNo, setChequeNo, chequeBank, setChequeBank,
              chequeDate, setChequeDate, chequeAttachmentNote, setChequeAttachmentNote,
              cashSource, setCashSource, cashVoucherNo, setCashVoucherNo, payAccounts,
            }}
          />

          {/* การ์ดแสดงข้อมูลบัญชีธนาคารคู่ค้า (Auto-fetched & Editable Bank Details) */}
          <VendorBankCard vendorBank={vendorBank} setVendorBank={setVendorBank} fetchingBank={fetchingBank} contactName={contactName} />

          {/* กล่องสรุปสิทธิ์ทางบัญชี & หัก ณ ที่จ่าย (สำหรับ PO) */}
          {docType === 'PO' && !isAlreadyFullyPaid && (
            <PoAccountingSummary accountingPlan={accountingPlan} codes={codes} whtFormOverride={whtFormOverride} setWhtFormOverride={setWhtFormOverride} vendorTaxId={poPayCtx.vendorTaxId || vendorTaxId} />
          )}

          <PaySummary rows={[
            { k: 'ยอดตัดหนี้', v: numericPay + accountingPlan.whtForThisPayment },
            { k: 'หัก ณ ที่จ่าย', v: -accountingPlan.whtForThisPayment },
            ...(numericFee > 0 ? [{ k: 'ค่าธรรมเนียมการโอน', v: numericFee }] : []),
            { k: numericFee > 0 ? 'ยอดจ่ายสุทธิรวมค่าธรรมเนียม' : 'ยอดจ่ายสุทธิ', v: numericPay + numericFee, bold: true },
            { k: 'คงเหลือหลังจ่าย', v: remainingAfter },
          ]} />
         </div>
          {/* ตรึงไว้ล่าง popup เสมอ */}
          <PayFooter
            type="submit"
            busy={saving}
            onClose={onClose}
            error={error || (isAlreadyFullyPaid
              ? 'เอกสารนี้ชำระเงินครบแล้ว'
              : isOverpaid
                ? `ยอดชำระเกินยอดคงเหลือ (${baht(outstanding)})`
                : numericPay <= 0 ? 'ยอดชำระต้องมากกว่า 0' : '')}
            disabled={saving || isAlreadyFullyPaid || isOverpaid || numericPay <= 0}
          />
        </form>
    </Modal>
  )
}
