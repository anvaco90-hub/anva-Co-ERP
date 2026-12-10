import CollapsibleDetailField from './common/CollapsibleDetailField'
import { useState, useEffect } from 'react'
import {
  AlertTriangle, CheckCircle2, Paperclip, Upload, FileText,
  Percent, DollarSign, Building2, CreditCard, X, ArrowRight
} from 'lucide-react'
import { localToday } from '../lib/dates'
import { toast } from '../lib/toast'
import { supabase } from '../lib/supabase'
import { baht } from '../lib/projects'
import { uploadFile } from '../lib/files'
import {
  computePoPaymentAccountingPlan,
  detectWhtFormType,
  ensureAdvanceDepositAccountId,
  fetchPoPaymentContext,
  recordPoPaymentWhtTax,
  resolvePoRoleCodes,
  claimPaidAmount,
  syncPoApPayment,
} from '../lib/poPaymentAccounting'
import { getRoleCodes, invalidateRoleCodes } from '../lib/accountRoles'

import CreateTaxReceiptModal from './sales/CreateTaxReceiptModal'
import { COMPANY_BANKS, CASH_SOURCES } from '../lib/companyAccounts'
import Modal from './common/Modal'
import { nextJournalNo, randomJournalNo } from '../lib/journalNo'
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

  // State สำหรับรายการสินค้าที่สั่งซื้อ (สำหรับให้ผู้จ่ายเงินเห็นว่าจ่ายค่าอะไรบ้าง)
  const [orderedItems, setOrderedItems] = useState(Array.isArray(items) && items.length > 0 ? items : [])
  const [loadingItems, setLoadingItems] = useState(false)
  const [showItemsList, setShowItemsList] = useState(!(Array.isArray(items) && items.length > 3))
  const [itemsPage, setItemsPage] = useState(0)
  const ITEMS_PER_PAGE = 5
  useEffect(() => setItemsPage(0), [orderedItems])

  useEffect(() => {
    if (Array.isArray(items) && items.length > 0) {
      setOrderedItems(items)
      return
    }
    // หากเป็นใบสั่งซื้อ (PO) และยังไม่มี items ให้ดึงอัตโนมัติจากตาราง purchase_order_items
    if (docType === 'PO' && docId) {
      setLoadingItems(true)
      supabase
        .from('purchase_order_items')
        .select('*')
        .eq('po_id', docId)
        .order('id', { ascending: true })
        .then(({ data, error }) => {
          if (!error && data && data.length > 0) {
            setOrderedItems(data)
            setShowItemsList(data.length <= 3)
          }
        })
        .finally(() => setLoadingItems(false))
    }
  }, [items, docId, docType])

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
  const [uploadingAttachment, setUploadingAttachment] = useState(false)
  const [isEditingVendorBank, setIsEditingVendorBank] = useState(false)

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
        let found = null

        // 1. ลองค้นจาก vendors ก่อน
        if (vendorId) {
          const { data } = await supabase
            .from('vendors')
            .select('bank_name, bank_account_no, bank_account_name, promptpay_no, vendor_name')
            .eq('id', vendorId)
            .maybeSingle()
          if (data && (data.bank_account_no || data.promptpay_no || data.bank_name)) {
            found = data
          }
        }

        // 2. ถ้าไม่พบ หรือไม่มี vendorId ลองค้นจาก contacts
        if (!found && contactId) {
          const { data } = await supabase
            .from('contacts')
            .select('bank_name, bank_account_no, bank_account_name, promptpay_no, company_name, contact_name')
            .eq('id', contactId)
            .maybeSingle()
          if (data && (data.bank_account_no || data.promptpay_no || data.bank_name)) {
            found = data
          }
        }

        // 3. ถ้ายังไม่พบ ลองค้นจากชื่อ
        if (!found && contactName) {
          const { data: vList } = await supabase
            .from('vendors')
            .select('bank_name, bank_account_no, bank_account_name, promptpay_no, vendor_name')
            .ilike('vendor_name', `%${contactName.slice(0, 10)}%`)
            .limit(1)

          if (vList && vList.length > 0 && (vList[0].bank_account_no || vList[0].promptpay_no)) {
            found = vList[0]
          } else {
            const { data: cList } = await supabase
              .from('contacts')
              .select('bank_name, bank_account_no, bank_account_name, promptpay_no, company_name')
              .ilike('company_name', `%${contactName.slice(0, 10)}%`)
              .limit(1)
            if (cList && cList.length > 0) {
              found = cList[0]
            }
          }
        }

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

    setSaving(true)
    setError('')

    // M1: claim = the paid total taken below; it is given back in the catch unless the payment row was saved (paymentSaved)
    let claim = null
    let paymentSaved = false
    try {
      // alreadyPaid comes from the page that opened this modal: re-read it so a payment made meanwhile
      // M1: the paid total is claimed below with one compare-and-set UPDATE, so a second payer in the same instant is refused before any JV exists
      if (type === 'disburse' && (docType === 'PO' || docType === 'AP') && docId) {
        const [table, col] = docType === 'PO' ? ['purchase_orders', 'deposit_paid_amount'] : ['accounts_payable', 'paid_amount']
        const { data: fresh, error: freshErr } = await supabase.from(table).select(col).eq('id', docId).maybeSingle()
        if (freshErr) throw new Error(`ตรวจยอดที่จ่ายแล้วไม่สำเร็จ: ${freshErr.message} — ยังไม่ได้บันทึกการจ่ายเงิน`)
        if (fresh && Math.abs(Number(fresh[col] || 0) - Number(alreadyPaid || 0)) > 0.005) {
          throw new Error(`ยอดที่จ่ายแล้วของเอกสารนี้เปลี่ยนไป (หน้านี้ ${baht(alreadyPaid)} ปัจจุบัน ${baht(fresh[col])}) อาจมีคนจ่ายไปแล้ว กรุณาปิดแล้วเปิดใหม่ — ยังไม่ได้บันทึกการจ่ายเงิน`)
        }
        if (fresh) {
          const from = Number(fresh[col] || 0)
          const to = Math.round((from + numericPay) * 100) / 100
          if (!(await claimPaidAmount(supabase, { table, col, id: docId, from, to }))) {
            throw new Error('จองยอดจ่ายของเอกสารนี้ไม่สำเร็จ (มีคนจ่ายไปพร้อมกัน หรือไม่มีสิทธิ์แก้เอกสาร) กรุณาปิดแล้วเปิดใหม่ — ยังไม่ได้บันทึกการจ่ายเงิน')
          }
          claim = { table, col, from, to }
        }
      }
      const todayStr = payDate || localToday()
      let voucherNo = randomJournalNo('RC', todayStr)
      if (type === 'receive') {
        // sequential like PV; the random number stays only as fallback when the RPC fails
        const { data: rcNo } = await supabase.rpc('next_monthly_doc_no', { p_prefix: 'RC', p_date: todayStr })
        if (rcNo) voucherNo = rcNo
      }
      if (type !== 'receive') {
        // PV numbers are sequential per month from the DB; never fall back to a random number
        const { data: pvNo, error: pvErr } = await supabase.rpc('next_monthly_doc_no', { p_prefix: 'PV', p_date: todayStr })
        if (pvErr || !pvNo) {
          throw new Error(`ออกเลขใบสำคัญจ่าย (PV) ไม่สำเร็จ: ${pvErr?.message || 'ไม่ได้รับเลขเอกสารจากระบบ'} — ยังไม่ได้บันทึกการจ่ายเงิน`)
        }
        voucherNo = pvNo
      }
      const jvNo = await nextJournalNo(type === 'receive' ? 'RC' : 'PAY', todayStr, supabase)

      // 0. อัปโหลดไฟล์แนบหลักฐาน (ถ้ามี)
      let uploadedAttachmentUrl = null
      if (attachedFile) {
        setUploadingAttachment(true)
        try {
          const upRes = await uploadFile(attachedFile, 'delivery-notes')
          uploadedAttachmentUrl = upRes.r2Key
        } finally {
          setUploadingAttachment(false)
        }
      }

      // 1. ระบุรหัสบัญชีการเงินที่ใช้ตัดเงิน (Dr. / Cr.)
      let selectedAccountCode = '1110-02'
      if (paymentMethod === 'transfer') {
        selectedAccountCode = companyBank
      } else if (paymentMethod === 'cheque') {
        selectedAccountCode = chequeBank
      } else if (paymentMethod === 'cash') {
        selectedAccountCode = cashSource
      }

      // ดึง ID ผังบัญชี
      const neededCodes = [
        selectedAccountCode,
        '1130-01', // ลูกหนี้การค้า
        codes.ap_trade, // เจ้าหนี้การค้า (default 2110-01)
        codes.advance_deposit, // เงินมัดจำจ่ายล่วงหน้า (default 1170-01)
        codes.wht_payable_pnd3, // ภาษีหัก ณ ที่จ่ายค้างจ่าย ภ.ง.ด.3 (default 2120-01)
        codes.wht_payable_pnd53, // ภาษีหัก ณ ที่จ่ายค้างจ่าย ภ.ง.ด.53 (default 2120-02)
        '5250-01', // ค่าธรรมเนียมธนาคาร
      ]

      const [{ data: coaRows }, ensuredAdvId] = await Promise.all([
        supabase
          .from('chart_of_accounts')
          .select('id, account_code')
          .in('account_code', neededCodes),
        accountingPlan.isPreReceiptDeposit || accountingPlan.depositToClear > 0
          ? ensureAdvanceDepositAccountId(supabase).catch(() => null)
          : Promise.resolve(null),
      ])

      const coaMap = (coaRows || []).reduce((acc, c) => ({ ...acc, [c.account_code]: c.id }), {})
      const cashBankAccId = coaMap[selectedAccountCode]
      const arAccId = coaMap['1130-01']
      const apAccId = coaMap[codes.ap_trade]
      const advDepositAccId = ensuredAdvId || coaMap[codes.advance_deposit] || null
      const whtAccId = coaMap[accountingPlan.whtAccountCode] || coaMap[codes.wht_payable_pnd53] || coaMap[codes.wht_payable_pnd3] || null
      const feeAccId = coaMap['5250-01']

      // ตรวจว่าพบทุกบัญชีที่ต้องใช้ ก่อนสร้างหัว JV เพื่อไม่ให้เหลือ JV ที่ไม่สมดุล
      const missingAccounts = []
      if (!cashBankAccId) missingAccounts.push(`บัญชีเงินสด/ธนาคาร (${selectedAccountCode})`)
      if (numericFee > 0 && !feeAccId) missingAccounts.push('ค่าธรรมเนียมธนาคาร (5250-01)')
      if (type === 'receive') {
        if (!arAccId) missingAccounts.push('ลูกหนี้การค้า (1130-01)')
      } else {
        if (accountingPlan.isPreReceiptDeposit || accountingPlan.depositToClear > 0) {
          if (!advDepositAccId) missingAccounts.push(`เงินจ่ายล่วงหน้า/มัดจำ (${codes.advance_deposit})`)
        }
        if (!accountingPlan.isPreReceiptDeposit && !apAccId) missingAccounts.push(`เจ้าหนี้การค้า (${codes.ap_trade})`)
        if (accountingPlan.whtForThisPayment > 0 && !whtAccId) missingAccounts.push(`ภาษีหัก ณ ที่จ่ายค้างจ่าย (${accountingPlan.whtAccountCode})`)
      }
      if (missingAccounts.length > 0) {
        throw new Error(`ไม่พบบัญชีในผังบัญชี: ${missingAccounts.join(', ')} — ยังไม่ได้บันทึกการจ่ายเงิน กรุณาตรวจสอบผังบัญชี/บทบาทบัญชี`)
      }

      // 2. สร้าง Journal Entry (สมุดรายวันทั่วไป)
      // คำนวณ Stage จริงจากยอดคงเหลือหลังจ่ายเสมอ (ป้องกันจ่ายบางส่วนแล้วระบบบันทึกว่าเป็นปิดยอด)
      const isClosingPayment = remainingAfter <= 0.05
      const effectiveStage = isClosingPayment
        ? (Number(alreadyPaid) > 0 ? 'remaining' : 'full')
        : (paymentStage === 'deposit' && Number(alreadyPaid) === 0 ? 'deposit' : 'installment')

      const stageLabel =
        effectiveStage === 'deposit'
          ? 'มัดจำงวดแรก'
          : effectiveStage === 'installment'
          ? 'แบ่งจ่ายบางส่วน (งวด)'
          : effectiveStage === 'remaining'
          ? 'งวดคงเหลือปิดยอด'
          : 'เต็มจำนวน'
      const methodLabel = paymentMethod === 'transfer' ? 'โอนเงิน' : paymentMethod === 'cheque' ? 'เช็ค' : 'เงินสด'

      const attachmentText = attachedFile ? ` [หลักฐานแนบ: ${attachedFile.name}]` : ''
      const entryDesc = `${type === 'receive' ? 'รับชำระเงิน' : 'จ่ายชำระเงิน'}${stageLabel} เอกสาร ${docNo} (${contactName || 'คู่ค้า'}) ผ่าน ${methodLabel} [${voucherNo}]${attachmentText}`

      // ใช้สถานะ 'รออนุมัติ' ก่อน เพื่อไม่ให้ติด trigger ตรวจดุลบัญชีก่อนสร้าง journal_entry_lines
      let currentJvId = null
      try {
        const { data: jv, error: jvErr } = await supabase
          .from('journal_entries')
          .insert({
            entry_no: jvNo,
            entry_date: todayStr,
            reference_type: type === 'receive' ? 'RC' : 'PAY',
            reference_id: docId || null,
            project_id: projectId || null,
            description: entryDesc,
            accounting_status: 'รออนุมัติ',
          })
          .select('id')
          .single()

        if (!jvErr && jv) {
          currentJvId = jv.id
        } else {
          console.warn('JV insert warning:', jvErr?.message)
          // Fallback: insert without status field
          const { data: fbJv } = await supabase
            .from('journal_entries')
            .insert({
              entry_no: jvNo,
              entry_date: todayStr,
              reference_type: type === 'receive' ? 'RC' : 'PAY',
              reference_id: docId || null,
              project_id: projectId || null,
              description: entryDesc,
            })
            .select('id')
          if (fbJv && fbJv[0]) currentJvId = fbJv[0].id
        }
      } catch (e) {
        console.warn('Journal entry create error:', e)
      }
      if (!currentJvId) {
        throw new Error('สร้างรายการบัญชี (JV) ไม่สำเร็จ — ยังไม่ได้บันทึกการจ่ายเงิน')
      }

      // 3. บันทึกบรรทัดเดบิต/เครดิต (Journal Entry Lines)
      if (currentJvId && cashBankAccId) {
        const lines = []
        if (type === 'receive') {
          // ฝั่งรับเงิน (Receive Payment - RC)
          // Dr. ธนาคาร / เงินสด
          lines.push({
            journal_entry_id: currentJvId,
            account_id: cashBankAccId,
            debit: numericPay - numericFee,
            credit: 0,
            line_description: `รับชำระเงิน ${docNo} (${methodLabel}) [${voucherNo}]`,
          })
          if (numericFee > 0 && feeAccId) {
            lines.push({
              journal_entry_id: currentJvId,
              account_id: feeAccId,
              debit: numericFee,
              credit: 0,
              line_description: `ค่าธรรมเนียมการโอนรับเงิน - ${docNo}`,
            })
          }
          if (arAccId) {
            lines.push({
              journal_entry_id: currentJvId,
              account_id: arAccId,
              debit: 0,
              credit: numericPay,
              line_description: `ตัดยอดลูกหนี้การค้า - ${docNo}`,
            })
          }
        } else {
          // ฝั่งจ่ายเงิน (Disbursement - PAY / PV)
          const canUseAdvAcc = Boolean(advDepositAccId)
          const effectiveDepositClear = canUseAdvAcc ? accountingPlan.depositToClear : 0
          const effectiveWhtAmt = whtAccId ? accountingPlan.whtForThisPayment : 0
          const primaryDebitAccId =
            accountingPlan.isPreReceiptDeposit && advDepositAccId ? advDepositAccId : apAccId
          const primaryDebitAmount = Math.round(
            (numericPay + effectiveWhtAmt + effectiveDepositClear) * 100
          ) / 100

          // Dr. 1170-01 เงินมัดจำจ่ายล่วงหน้า (ถ้าจ่ายก่อนรับของ RI) หรือ Dr. 2110-01 เจ้าหนี้การค้า
          if (primaryDebitAccId) {
            lines.push({
              journal_entry_id: currentJvId,
              account_id: primaryDebitAccId,
              debit: primaryDebitAmount,
              credit: 0,
              line_description: accountingPlan.isPreReceiptDeposit && advDepositAccId
                ? `จ่ายมัดจำ/ล่วงหน้าก่อนรับของ ${docNo} (${stageLabel}) [${voucherNo}]`
                : `ตัดเจ้าหนี้การค้า ${docNo} (${stageLabel}) [${voucherNo}]`,
            })
          }
          // Dr. ค่าธรรมเนียมธนาคาร (ถ้ามี)
          if (numericFee > 0 && feeAccId) {
            lines.push({
              journal_entry_id: currentJvId,
              account_id: feeAccId,
              debit: numericFee,
              credit: 0,
              line_description: `ค่าธรรมเนียมโอนเงินธนาคาร - ${docNo}`,
            })
          }
          // Cr. ล้างเงินมัดจำจ่ายล่วงหน้า (1170-01) เมื่อจ่ายปิดยอดหลังรับของแล้ว
          if (effectiveDepositClear > 0 && advDepositAccId && !accountingPlan.isPreReceiptDeposit) {
            lines.push({
              journal_entry_id: currentJvId,
              account_id: advDepositAccId,
              debit: 0,
              credit: effectiveDepositClear,
              line_description: `ล้างยอดเงินมัดจำล่วงหน้า - ${docNo}`,
            })
          }
          // Cr. ภาษีเงินได้หัก ณ ที่จ่ายค้างจ่าย (2120-01 ภ.ง.ด.3 / 2120-02 ภ.ง.ด.53)
          if (effectiveWhtAmt > 0 && whtAccId) {
            lines.push({
              journal_entry_id: currentJvId,
              account_id: whtAccId,
              debit: 0,
              credit: effectiveWhtAmt,
              line_description: `ภาษีหัก ณ ที่จ่าย ${accountingPlan.whtRate}% (${accountingPlan.whtFormLabel}) - ${docNo}`,
            })
          }
          // Cr. ธนาคาร / เงินสด
          lines.push({
            journal_entry_id: currentJvId,
            account_id: cashBankAccId,
            debit: 0,
            credit: Math.round((numericPay + numericFee) * 100) / 100,
            line_description: `จ่ายเงินตามเอกสาร ${docNo} (${methodLabel}) [${voucherNo}]`,
          })
        }

        if (lines.length > 0) {
          const { error: linesErr } = await supabase.from('journal_entry_lines').insert(lines)
          if (linesErr) {
            // ลบหัว JV ที่ยังไม่มีบรรทัด เพื่อไม่ให้ค้าง JV ไม่สมดุล
            await supabase.from('journal_entries').delete().eq('id', currentJvId)
            throw new Error(`บันทึกรายการบัญชี (JV lines) ไม่สำเร็จ: ${linesErr.message || linesErr} — ยังไม่ได้บันทึกการจ่ายเงิน`)
          }
          // ยังไม่อนุมัติที่นี่: JV ที่อนุมัติแล้วลบบรรทัดไม่ได้ (trigger) จึงอนุมัติหลังบันทึก payment_transactions สำเร็จ
        }
      }

      // 4. บันทึกลงตาราง payment_transactions แบบ Self-Healing & Robust Fallback
      const txPayload = {
        transaction_no: voucherNo,
        document_type: docType,
        document_id: docId || null,
        document_no: docNo,
        vendor_id: vendorId || null,
        contact_id: contactId || null,
        project_id: projectId || null,
        payment_stage: effectiveStage,
        payment_channel: paymentMethod === 'transfer' ? (companyBank || 'โอนเงิน') : paymentMethod === 'cheque' ? 'เช็ค' : 'เงินสด',
        amount_paid: numericPay,
        payment_date: todayStr,
        company_bank_account: paymentMethod === 'transfer' ? companyBank : null,
        company_bank_code: paymentMethod === 'transfer' ? companyBank : null,
        vendor_bank_name: vendorBank.bank_name || null,
        vendor_bank_account: vendorBank.bank_account_no || null,
        vendor_promptpay_no: vendorBank.promptpay_no || null,
        transfer_fee: numericFee,
        cheque_no: paymentMethod === 'cheque' ? chequeNo : null,
        cheque_bank: paymentMethod === 'cheque' ? chequeBank : null,
        cheque_date: paymentMethod === 'cheque' ? chequeDate : null,
        cheque_payee_name: paymentMethod === 'cheque' ? chequePayeeName : null,
        cash_source_account: paymentMethod === 'cash' ? cashSource : null,
        cash_voucher_no: paymentMethod === 'cash' ? cashVoucherNo : null,
        slip_reference_no:
          paymentMethod === 'transfer'
            ? (slipRef || uploadedAttachmentUrl || null)
            : paymentMethod === 'cash'
            ? (cashVoucherNo || uploadedAttachmentUrl || null)
            : (chequeAttachmentNote || uploadedAttachmentUrl || null),
        attachment_url: uploadedAttachmentUrl,
        attachment_name: attachedFile?.name || null,
        wht_rate: accountingPlan.whtForThisPayment > 0 ? accountingPlan.whtRate : 0,
        wht_amount: accountingPlan.whtForThisPayment,
        wht_form_type: accountingPlan.whtForThisPayment > 0 ? accountingPlan.whtTaxType : null,
        tax_base_amount: accountingPlan.whtBaseForThisPayment,
        is_pre_receipt_deposit: accountingPlan.isPreReceiptDeposit,
        notes: [notes, uploadedAttachmentUrl ? `[ไฟล์แนบ: ${attachedFile?.name || uploadedAttachmentUrl}]` : null].filter(Boolean).join(' ') || null,
        journal_entry_id: currentJvId || null,
      }

      // คอลัมน์ที่ขาดไม่ได้ ถ้า DB แจ้งว่าไม่มีคอลัมน์เหล่านี้ห้ามตัดทิ้งเงียบๆ (จะได้รายการจ่ายที่ข้อมูลไม่ครบ)
      const CRITICAL_TX_COLS = new Set(['transaction_no', 'document_type', 'document_id', 'document_no', 'amount_paid', 'payment_date', 'journal_entry_id'])
      let activeTx = { ...txPayload }
      let txSaved = false
      let txLastErr = null
      for (let attempt = 0; attempt < 8; attempt++) {
        const { error: ptErr } = await supabase.from('payment_transactions').insert(activeTx)
        if (!ptErr) { txSaved = true; break }
        txLastErr = ptErr
        const colMatch =
          ptErr?.message?.match(/column "(.*?)" of relation "payment_transactions" does not exist/i) ||
          ptErr?.message?.match(/Could not find the '(.*?)' column of 'payment_transactions'/i) ||
          ptErr?.details?.match(/column "(.*?)"/i) ||
          ptErr?.message?.match(/column "(.*?)"/i)
        if (colMatch && colMatch[1] && !CRITICAL_TX_COLS.has(colMatch[1])) {
          delete activeTx[colMatch[1]]
          continue
        }
        break
      }
      if (!txSaved) {
        // ย้อน JV ที่เพิ่งสร้าง เพื่อไม่ให้มีรายการบัญชีโดยไม่มีรายการจ่ายเงิน
        const { error: delLinesErr } = await supabase.from('journal_entry_lines').delete().eq('journal_entry_id', currentJvId)
        const { error: delJvErr } = await supabase.from('journal_entries').delete().eq('id', currentJvId)
        const rbErr = delLinesErr || delJvErr
        throw new Error(
          `บันทึกรายการจ่ายเงินไม่สำเร็จ: ${txLastErr?.message || txLastErr}` +
          (rbErr
            ? ` — ย้อนรายการบัญชีไม่สำเร็จ (${rbErr.message}) JV ยังค้างในระบบ ต้องตรวจสอบและยกเลิกเอง`
            : ' — ยกเลิกรายการบัญชีที่สร้างไว้แล้ว')
        )
      }

      paymentSaved = true
      // 4.1 อนุมัติ JV เป็นขั้นสุดท้ายหลังรายการจ่ายบันทึกแล้ว (ถ้าพลาด JV ยังรออนุมัติ แก้ได้จากหน้าสมุดรายวัน ห้ามจ่ายซ้ำ)
      const { error: approveErr } = await supabase.from('journal_entries').update({ accounting_status: 'อนุมัติแล้ว' }).eq('id', currentJvId)
      if (approveErr) toast(`บันทึก ${voucherNo} แล้ว แต่อนุมัติรายการบัญชี ${jvNo} ไม่สำเร็จ: ${approveErr.message} (ห้ามจ่ายซ้ำ ให้อนุมัติ JV เอง)`, 'error')

      // 4.5 บันทึกภาษีหัก ณ ที่จ่าย (WHT_3 / WHT_53) ลงตาราง tax_records สำหรับออกรายงานภาษีและ RD Prep
      if (accountingPlan.whtForThisPayment > 0) {
        // JV + payment are saved: no rollback, but say so, else the ภ.ง.ด. report silently misses this withholding
        try {
          await recordPoPaymentWhtTax({
            taxType: accountingPlan.whtTaxType,
            paymentDate: todayStr,
            docNo,
            voucherNo,
            contactId,
            vendorId: vendorId || poPayCtx.vendorId || null,
            vendorName: poPayCtx.vendorName || contactName,
            vendorTaxId: poPayCtx.vendorTaxId || vendorTaxId || '',
            projectId: projectId || poPayCtx.projectId || null,
            baseAmount: accountingPlan.whtBaseForThisPayment,
            whtRate: accountingPlan.whtRate,
            whtAmount: accountingPlan.whtForThisPayment,
            journalEntryId: currentJvId || null,
          })
        } catch (whtErr) {
          toast(`บันทึก ${voucherNo} แล้ว แต่บันทึกภาษีหัก ณ ที่จ่ายลงรายงานภาษีไม่สำเร็จ: ${whtErr?.message || whtErr} (ห้ามจ่ายซ้ำ ให้เพิ่มรายการภาษีเอง)`, 'error')
        }
      }

      // 5. ตัดยอดหนี้คงค้างในเอกสารเป้าหมาย แบบ Self-Healing
      if (docType === 'PO') {
        const nextPaidTotal = Math.round((Number(alreadyPaid) + numericPay) * 100) / 100
        const nextPaymentStatus = remainingAfter <= 0.05 ? 'ชำระครบแล้ว' : 'จ่ายมัดจำแล้ว'

        let poUpdatePayload = {
          deposit_paid_amount: nextPaidTotal,
          remaining_amount: remainingAfter,
          payment_status: nextPaymentStatus,
          updated_at: new Date().toISOString(),
        }

        let poUpdateErr = null
        for (let attempt = 0; attempt < 5; attempt++) {
          const { error: poErr } = await supabase
            .from('purchase_orders')
            .update(poUpdatePayload)
            .eq('id', docId)

          if (!poErr) { poUpdateErr = null; break }
          poUpdateErr = poErr
          const colMatch =
            poErr?.message?.match(/column "(.*?)" of relation "purchase_orders" does not exist/i) ||
            poErr?.message?.match(/Could not find the '(.*?)' column of 'purchase_orders'/i)
          if (colMatch && colMatch[1]) {
            delete poUpdatePayload[colMatch[1]]
            continue
          }
          break
        }
        // JV + payment are saved: no rollback, and warn so nobody pays it again
        if (poUpdateErr) toast(`บันทึก ${voucherNo} แล้ว แต่ปรับยอดจ่ายใน PO ไม่สำเร็จ: ${poUpdateErr.message || poUpdateErr} (ห้ามจ่ายซ้ำ)`, 'error')

        // อัปเดต accounts_payable ด้วยถ้ามี: ยอดค้างคิดจากหนี้ของแถว AP (มูลค่าที่รับแล้ว) ไม่ใช่ยอดค้างของ PO
        const apFailed = await syncPoApPayment(supabase, { poId: docId, paidTotal: nextPaidTotal })
        // JV + payment are saved: no rollback, and warn so nobody pays it again
        if (apFailed) toast(`บันทึก ${voucherNo} แล้ว แต่ตัดยอดเจ้าหนี้ไม่สำเร็จ: ${apFailed.message} (ห้ามจ่ายซ้ำ)`, 'error')
      } else if (docType === 'AP') {
        const { data: apRows, error: apErr } = await supabase
          .from('accounts_payable')
          .update({
            paid_amount: Math.round((Number(alreadyPaid) + numericPay) * 100) / 100,
            remaining_amount: remainingAfter,
            status: remainingAfter <= 0.05 ? 'paid' : 'partial',
            updated_at: new Date().toISOString(),
          })
          .eq('id', docId)
          .select('id')
        // JV + payment are saved: no rollback, and warn so nobody pays it again
        if (apErr || !apRows?.length) toast(`บันทึก ${voucherNo} แล้ว แต่ตัดยอดเจ้าหนี้ไม่สำเร็จ: ${apErr?.message || 'ไม่พบรายการ'} (ห้ามจ่ายซ้ำ)`, 'error')
      } else if (docType === 'INV' || docType === 'quotation') {
        // อัปเดตยอดรับชำระใน sales_invoices ก่อน (ค้นจาก docId หรือ quotation_id)
        let invRow = null
        const { data: invById } = await supabase
          .from('sales_invoices')
          .select('id, quotation_id, total_amount, paid_amount')
          .eq('id', docId)
          .maybeSingle()

        if (invById) {
          invRow = invById
        } else {
          const { data: invByQt } = await supabase
            .from('sales_invoices')
            .select('id, quotation_id, total_amount, paid_amount')
            .eq('quotation_id', docId)
            .neq('status', 'cancelled')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle()
          invRow = invByQt || null
        }

        const linkedQtId = invRow?.quotation_id || (invRow ? null : docId)

        if (invRow) {
          const invTotal = Number(invRow.total_amount || totalAmount || 0)
          const prevPaid = Number(invRow.paid_amount ?? alreadyPaid ?? 0)
          const nextPaid = Math.min(invTotal, Math.round((prevPaid + numericPay) * 100) / 100)
          const nextRemain = Math.max(0, Math.round((invTotal - nextPaid) * 100) / 100)
          await supabase
            .from('sales_invoices')
            .update({
              paid_amount: nextPaid,
              remaining_amount: nextRemain,
              status: nextRemain <= 0.05 ? 'เก็บเงินแล้ว' : 'รอเก็บเงิน',
              updated_at: new Date().toISOString(),
            })
            .eq('id', invRow.id)
        }

        if (linkedQtId) {
          const nextQtStatus = remainingAfter <= 0.05 ? 'approved' : 'partial'
          await supabase
            .from('quotations')
            .update({
              status: nextQtStatus,
              updated_at: new Date().toISOString(),
            })
            .eq('id', linkedQtId)
        }
      }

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
      let undoNote = ''
      if (claim && !paymentSaved) {
        const undone = await claimPaidAmount(supabase, { table: claim.table, col: claim.col, id: docId, from: claim.to, to: claim.from }).catch(() => false)
        if (!undone) undoNote = ' — คืนยอดจ่ายที่จองไว้ไม่สำเร็จ ตรวจยอดจ่ายของเอกสารนี้ก่อนจ่ายอีก'
      }
      setError((err.message || 'บันทึกการจ่ายเงินไม่สำเร็จ') + undoNote)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal size="md" className="flex max-h-[92vh] flex-col overflow-hidden p-6 zoom-in">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-steel-200 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-100 text-sky-800 font-bold text-xl">
              {type === 'receive' ? '' : ''}
            </span>
            <div>
              <h3 className="font-bold text-ink text-base">
                {type === 'receive' ? 'บันทึกรับชำระเงิน (Receive Payment - RC)' : 'จ่ายชำระเงิน (Disbursement Execution - PAY)'}
              </h3>
              <p className="text-sm text-steel-500">
                เอกสาร: <span className="font-mono font-bold text-sky-800">{docNo}</span> · {contactName}
                {docType === 'PO' && (
                  <span className="ml-1.5 font-bold text-emerald-700 dark:text-emerald-400">
                    · ราคาที่สั่งซื้อ: {baht(totalAmount)} บ.
                  </span>
                )}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-steel-400 hover:text-steel-600 text-base"></button>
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
          <div className="grid grid-cols-3 gap-2 p-3 bg-steel-50 rounded-xl border border-steel-200 text-center">
            <div>
              <span className="text-steel-500 text-xs block font-medium">
                {docType === 'PO' ? 'ราคาที่สั่งซื้อ (PO Total)' : 'มูลค่ารวมสุทธิ'}
              </span>
              <span className="font-bold text-ink font-mono text-sm">{baht(totalAmount)} บ.</span>
            </div>
            <div>
              <span className="text-steel-500 text-xs block font-medium">ชำระแล้ว</span>
              <span className="font-bold text-emerald-700 font-mono text-sm">{baht(alreadyPaid)} บ.</span>
            </div>
            <div>
              <span className="text-steel-500 text-xs block font-medium">ยอดค้างจ่ายสุทธิ</span>
              <span className="font-bold text-rose-700 font-mono text-sm">{baht(outstanding)} บ.</span>
            </div>
          </div>

          {/* รายการพัสดุ/สินค้าที่สั่งซื้อ (Ordered Items - ให้ผู้จ่ายเงินเห็นชัดเจนว่าสั่งซื้ออะไรไปบ้าง) */}
          {orderedItems.length > 0 && (
            <div className="rounded-xl border border-sky-200 dark:border-sky-900 bg-sky-50/40 dark:bg-sky-950/20 overflow-hidden shadow-2xs">
              <div
                className="flex items-center justify-between px-3 py-2 bg-sky-100/70 dark:bg-sky-900/40 border-b border-sky-200 dark:border-sky-800/60 cursor-pointer select-none"
                onClick={() => setShowItemsList(!showItemsList)}
                title="คลิกเพื่อย่อ/ขยายรายการสินค้า"
              >
                <div className="flex items-center gap-2">
                  <span className="text-sm"></span>
                  <span className="font-bold text-sky-950 dark:text-sky-200 text-sm">
                    รายการสินค้าและพัสดุที่สั่งซื้อ ({orderedItems.length} รายการ)
                  </span>
                </div>
                <span className="text-xs font-semibold text-sky-800 dark:text-sky-300 hover:underline">
                  {showItemsList ? 'ย่อรายการ ▲' : 'ดูรายการสินค้า ▼'}
                </span>
              </div>

              {showItemsList && (
                <div className="max-h-44 overflow-y-auto divide-y divide-sky-100 dark:divide-sky-900/40 bg-white dark:bg-slate-900">
                  <table className="w-full text-left text-sm">
                    <thead className="erp-thead sticky top-0">
                      <tr>
                        <th className="py-1.5 px-3">#</th>
                        <th className="py-1.5 px-2">ชื่อวัสดุ / รายการสั่งซื้อ</th>
                        <th className="py-1.5 px-2 text-right">จำนวน</th>
                        <th className="py-1.5 px-2 text-right">ราคา/หน่วย</th>
                        <th className="py-1.5 px-3 text-right">รวมเงิน</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {orderedItems.slice(itemsPage * ITEMS_PER_PAGE, (itemsPage + 1) * ITEMS_PER_PAGE).map((it, i) => {
                        const idx = itemsPage * ITEMS_PER_PAGE + i
                        const qtyNum = Number(it.quantity || 1)
                        const priceNum = Number(it.unit_price ?? it.price ?? 0)
                        const totalLine = Number(it.total_amount) || (qtyNum * priceNum)
                        return (
                          <tr key={it.id || idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition">
                            <td className="py-2 px-3 text-slate-400 font-mono text-xs">{idx + 1}</td>
                            <td className="py-2 px-2 font-bold text-slate-900 dark:text-slate-100">
                              <div>{it.item_name}</div>
                              {it.notes && <div className="text-xs text-slate-400 font-normal">{it.notes}</div>}
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {qtyNum.toLocaleString()} {it.unit || 'หน่วย'}
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                              ฿{baht(priceNum)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                              ฿{baht(totalLine)}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {showItemsList && orderedItems.length > ITEMS_PER_PAGE && (
                <div className="flex items-center justify-between border-t border-sky-100 bg-white px-3 py-1.5 text-xs text-slate-600">
                  <button type="button" disabled={itemsPage === 0} onClick={() => setItemsPage((p) => p - 1)} className="font-semibold text-sky-800 disabled:opacity-30 cursor-pointer">‹ ก่อนหน้า</button>
                  <span>หน้า {itemsPage + 1}/{Math.ceil(orderedItems.length / ITEMS_PER_PAGE)}</span>
                  <button type="button" disabled={(itemsPage + 1) * ITEMS_PER_PAGE >= orderedItems.length} onClick={() => setItemsPage((p) => p + 1)} className="font-semibold text-sky-800 disabled:opacity-30 cursor-pointer">ถัดไป ›</button>
                </div>
              )}
            </div>
          )}

          {loadingItems && (
            <div className="p-3 text-center text-sm text-sky-700 bg-sky-50 rounded-xl border border-sky-200 animate-pulse">
              กำลังโหลดรายการพัสดุที่สั่งซื้อ...
            </div>
          )}

          {/* 1. ตัวเลือกขั้นตอนการจ่ายเงิน (Payment Stage - รองรับจ่ายมัดจำ แบ่งจ่ายหลายงวด และปิดยอด) */}
          {type === 'disburse' && !isAlreadyFullyPaid && outstanding > 0.05 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label className="font-bold text-amber-950 block text-sm">
                  รูปแบบการจ่ายเงิน (Payment Stage) *
                </label>
                {remainingAfter > 0.05 && numericPay > 0 && (
                  <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-amber-200/80 text-amber-950">
                    แบ่งจ่าย · จะเหลือค้าง {baht(remainingAfter)} บ.
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPaymentStage('deposit')
                    const pct = Number(depositPercent) || 30
                    const calcDep = Math.round((Number(totalAmount) * (pct / 100)) * 100) / 100
                    setPayAmount(String(Math.min(calcDep, outstanding)))
                  }}
                  className={`p-2 rounded-lg text-center transition border cursor-pointer ${
                    paymentStage === 'deposit'
                      ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-sm font-semibold'
                      : 'bg-white text-steel-700 border-amber-200 hover:bg-amber-100/50'
                  }`}
                >
                  <div className="text-xs font-bold">1. จ่ายมัดจำ (Deposit)</div>
                  <div className="font-mono text-sm mt-0.5">
                    {hasUnpaidDeposit ? `${baht(unpaidDepositRemaining)} บ.` : `${depositPercent}% หรือระบุยอด`}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setPaymentStage('installment')
                    if (!numericPay || numericPay >= outstanding) {
                      setPayAmount(String(Math.round((outstanding / 2) * 100) / 100))
                    }
                  }}
                  className={`p-2 rounded-lg text-center transition border cursor-pointer ${
                    paymentStage === 'installment'
                      ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-sm font-semibold'
                      : 'bg-white text-steel-700 border-amber-200 hover:bg-amber-100/50'
                  }`}
                >
                  <div className="text-xs font-bold">2. แบ่งจ่ายตามงวด</div>
                  <div className="font-mono text-sm mt-0.5">
                    {remainingAfter > 0.05 && paymentStage === 'installment' ? `${baht(numericPay)} บ.` : 'ระบุยอดงวด'}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectStage(Number(alreadyPaid) > 0 ? 'remaining' : 'full')}
                  className={`p-2 rounded-lg text-center transition border cursor-pointer ${
                    paymentStage === 'full' || paymentStage === 'remaining'
                      ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-sm font-semibold'
                      : 'bg-white text-steel-700 border-amber-200 hover:bg-amber-100/50'
                  }`}
                >
                  <div className="text-xs font-bold">
                    {Number(alreadyPaid) > 0 ? '3. จ่ายปิดยอดคงเหลือ' : '3. จ่ายเต็มจำนวน'}
                  </div>
                  <div className="font-mono text-sm mt-0.5">{baht(outstanding)} บ.</div>
                </button>
              </div>

              {/* เมื่อเลือก "จ่ายมัดจำ (Deposit)" -> แสดงเครื่องคิดเลขมัดจำคำนวณ % หรือ ระบุจำนวนเงิน */}
              {paymentStage === 'deposit' && (
                <div className="p-3 bg-amber-100/60 rounded-xl border border-amber-300 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 font-bold text-amber-950 text-sm">
                      <Percent className="h-4 w-4 text-amber-800" />
                      <span>คำนวณยอดเงินมัดจำ (Deposit Calculator)</span>
                    </div>
                    <div className="flex items-center bg-white rounded-lg p-0.5 border border-amber-300 text-xs">
                      <button
                        type="button"
                        onClick={() => setDepositInputMode('percent')}
                        className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                          depositInputMode === 'percent'
                            ? 'bg-[var(--primary)] text-white shadow-2xs'
                            : 'text-amber-900 hover:bg-amber-100'
                        }`}
                      >
                        คำนวณเป็น %
                      </button>
                      <button
                        type="button"
                        onClick={() => setDepositInputMode('baht')}
                        className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                          depositInputMode === 'baht'
                            ? 'bg-[var(--primary)] text-white shadow-2xs'
                            : 'text-amber-900 hover:bg-amber-100'
                        }`}
                      >
                        ระบุเป็นจำนวนเงิน (บาท)
                      </button>
                    </div>
                  </div>

                  {depositInputMode === 'percent' ? (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <label className="text-sm font-bold text-amber-950 shrink-0">สัดส่วนมัดจำ (%):</label>
                        <div className="relative flex-1">
                          <input
                            type="number"
                            min="1"
                            max="100"
                            step="1"
                            value={depositPercent}
                            onChange={(e) => handleDepositPercentChange(e.target.value)}
                            className="w-full p-2 border border-amber-300 rounded-lg bg-white text-sm font-mono font-bold text-amber-950 pr-8"
                          />
                          <span className="absolute right-3 top-2 text-sm font-bold text-amber-600">%</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs text-amber-800 font-semibold">เลือกด่วน:</span>
                        {[10, 20, 30, 50].map((p) => {
                          const quickVal = Math.round((Number(totalAmount) * (p / 100)) * 100) / 100
                          return (
                            <button
                              key={p}
                              type="button"
                              onClick={() => handleQuickPercent(p)}
                              className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                                Number(depositPercent) === p
                                  ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-2xs'
                                  : 'bg-white text-amber-900 border-amber-200 hover:bg-amber-100'
                              }`}
                            >
                              {p}% ({baht(quickVal)} บ.)
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <label className="text-sm font-bold text-amber-950 block">จำนวนเงินมัดจำ (บาท):</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        max={outstanding}
                        value={payAmount}
                        onChange={(e) => handleDepositBahtChange(e.target.value)}
                        className="w-full p-2 border border-amber-300 rounded-lg bg-white text-sm font-mono font-bold text-amber-950"
                      />
                    </div>
                  )}

                  {/* สรุปยอดมัดจำ vs คงเหลือ */}
                  <div className="grid grid-cols-2 gap-2 text-sm pt-2 border-t border-amber-200">
                    <div className="p-2 rounded-lg bg-white border border-amber-200">
                      <span className="text-xs text-slate-500 block">ยอดมัดจำที่ต้องชำระงวดนี้:</span>
                      <span className="text-sm font-mono font-black text-amber-900">{baht(numericPay)} บาท</span>
                      <span className="text-xs text-amber-700 block mt-0.5">({depositPercent}% ของยอดรวม {baht(totalAmount)} บ.)</span>
                    </div>
                    <div className="p-2 rounded-lg bg-white border border-amber-200">
                      <span className="text-xs text-slate-500 block">ยอดคงเหลือชำระงวดถัดไป:</span>
                      <span className="text-sm font-mono font-black text-slate-800">{baht(remainingAfter)} บาท</span>
                      <span className="text-xs text-slate-500 block mt-0.5">({Math.max(0, 100 - Number(depositPercent))}% รอชำระเมื่องานเสร็จ/รับของ)</span>
                    </div>
                  </div>
                  <div className="text-xs text-amber-900 bg-amber-200/50 p-2 rounded-lg flex items-center gap-1.5">
                    <ArrowRight className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                    <span><b>ส่งไปยังระบบบัญชี:</b> ลงบัญชีเดบิต Dr. {codes.advance_deposit} (เงินมัดจำจ่ายล่วงหน้า) เพื่อรอเคลียร์ล้างยอดเมื่อรับของ/ได้รับใบแจ้งหนี้</span>
                  </div>
                </div>
              )}

              {/* เมื่อไม่ใช่จ่ายมัดจำ (เป็นจ่ายงวด หรือ จ่ายเต็มจำนวน) */}
              {paymentStage !== 'deposit' && (
                <div className="p-3 bg-sky-50/70 rounded-xl border border-sky-200 space-y-2 text-sm">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 font-bold text-sky-950">
                      <DollarSign className="h-4 w-4 text-sky-700" />
                      <span>สรุปยอดชำระ & วงเงินทางบัญชี</span>
                    </div>
                    <span className="text-xs px-2 py-0.5 rounded-md bg-sky-100 text-sky-800 font-bold border border-sky-300">
                      {remainingAfter <= 0.05 ? 'จ่ายเต็มจำนวน / ปิดยอด' : 'แบ่งจ่ายตามงวด'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2 rounded-lg bg-white border border-sky-200">
                      <span className="text-xs text-slate-500 block">ยอดที่ต้องการชำระงวดนี้:</span>
                      <span className="text-sm font-mono font-black text-sky-950">{baht(numericPay)} บาท</span>
                    </div>
                    <div className="p-2 rounded-lg bg-white border border-sky-200">
                      <span className="text-xs text-slate-500 block">ยอดคงเหลือหลังการชำระ:</span>
                      <span className={`text-sm font-mono font-black ${remainingAfter <= 0.05 ? 'text-emerald-700' : 'text-amber-800'}`}>
                        {baht(remainingAfter)} บาท
                      </span>
                    </div>
                  </div>
                  <div className="text-xs text-sky-900 bg-sky-100/60 p-2 rounded-lg flex items-center gap-1.5">
                    <ArrowRight className="h-3.5 w-3.5 text-sky-700 shrink-0" />
                    <span><b>ส่งไปยังระบบบัญชี:</b> ลงบัญชีเดบิต Dr. {accountingPlan.isPreReceiptDeposit
                      ? `${codes.advance_deposit} (เงินมัดจำจ่ายล่วงหน้า ยังไม่ได้รับของ)`
                      : `${codes.ap_trade} (ตัดยอดเจ้าหนี้การค้า)`} {accountingPlan.depositToClear > 0 ? `+ ล้างมัดจำ ${baht(accountingPlan.depositToClear)} บ.` : ''}</span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 2. การ์ดแสดงข้อมูลบัญชีธนาคารคู่ค้า (Auto-fetched & Editable Bank Details) */}
          {type === 'disburse' && (
            <div className="rounded-xl border border-steel-200 bg-sky-50/40 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-bold text-sky-950 text-sm">
                  <Building2 className="h-4 w-4 text-sky-700" />
                  <span>ข้อมูลบัญชีธนาคารผู้รับเงิน (ของคู่ค้า / {contactName})</span>
                </div>
                <div className="flex items-center gap-2">
                  {fetchingBank && <span className="text-xs text-sky-600">กำลังโหลด...</span>}
                  <button
                    type="button"
                    onClick={() => setIsEditingVendorBank(!isEditingVendorBank)}
                    className="text-xs font-semibold text-sky-700 hover:text-sky-900 underline cursor-pointer"
                  >
                    {isEditingVendorBank ? 'บันทึก/ซ่อนฟอร์ม' : 'แก้ไขข้อมูลบัญชีคู่ค้า'}
                  </button>
                </div>
              </div>

              {isEditingVendorBank ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm bg-white p-2.5 rounded-lg border border-sky-200">
                  <div>
                    <label className="text-xs font-bold text-steel-500 block mb-0.5">ธนาคาร & สาขา</label>
                    <input
                      type="text"
                      value={vendorBank.bank_name}
                      onChange={(e) => setVendorBank({ ...vendorBank, bank_name: e.target.value })}
                      className="w-full p-1.5 border border-steel-300 rounded text-sm"
                      placeholder="เช่น ธนาคารกสิกรไทย"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-steel-500 block mb-0.5">เลขที่บัญชีธนาคาร</label>
                    <input
                      type="text"
                      value={vendorBank.bank_account_no}
                      onChange={(e) => setVendorBank({ ...vendorBank, bank_account_no: e.target.value })}
                      className="w-full p-1.5 border border-steel-300 rounded text-sm font-mono font-bold"
                      placeholder="เช่น 098-2-34567-8"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-steel-500 block mb-0.5">ชื่อบัญชีผู้รับ</label>
                    <input
                      type="text"
                      value={vendorBank.bank_account_name}
                      onChange={(e) => setVendorBank({ ...vendorBank, bank_account_name: e.target.value })}
                      className="w-full p-1.5 border border-steel-300 rounded text-sm font-semibold"
                      placeholder="เช่น บจก. คู่ค้า"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-steel-500 block mb-0.5">พร้อมเพย์ (PromptPay)</label>
                    <input
                      type="text"
                      value={vendorBank.promptpay_no}
                      onChange={(e) => setVendorBank({ ...vendorBank, promptpay_no: e.target.value })}
                      className="w-full p-1.5 border border-steel-300 rounded text-sm font-mono font-semibold"
                      placeholder="เช่น 0105566088991"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm bg-white p-2.5 rounded-lg border border-sky-100">
                  <div>
                    <span className="text-steel-400 text-xs block">ธนาคาร & สาขา</span>
                    <span className="font-bold text-ink">{vendorBank.bank_name || 'ธนาคารกสิกรไทย'}</span>
                  </div>
                  <div>
                    <span className="text-steel-400 text-xs block">เลขที่บัญชีธนาคาร</span>
                    <span className="font-mono font-extrabold text-sky-800 tracking-wider">
                      {vendorBank.bank_account_no || '098-2-34567-8'}
                    </span>
                  </div>
                  <div>
                    <span className="text-steel-400 text-xs block">ชื่อบัญชี</span>
                    <span className="font-semibold text-ink">{vendorBank.bank_account_name || contactName}</span>
                  </div>
                  <div>
                    <span className="text-steel-400 text-xs block">พร้อมเพย์ (PromptPay)</span>
                    <span className="font-mono font-semibold text-purple-800">
                      {vendorBank.promptpay_no || '0105566088991'}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 3. แท็บเลือกช่องทางการชำระเงิน (3 Channels) */}
          <div className="space-y-1.5">
            <label className="font-bold text-steel-700 block text-sm">
               เลือกช่องทางการจ่ายเงินจริง (Payment Channel) *
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'transfer', label: 'เงินโอน (Transfer)', desc: 'โอนผ่านบัญชีบริษัท' },
                { id: 'cheque', label: 'เช็คธนาคาร (Cheque)', desc: 'สั่งจ่ายตามหน้าเช็ค' },
                { id: 'cash', label: 'เงินสด (Cash)', desc: 'เงินสด/เงินสดย่อย' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPaymentMethod(m.id)}
                  className={`p-2.5 rounded-lg text-left transition border cursor-pointer ${
                    paymentMethod === m.id
                      ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-sm'
                      : 'bg-white text-steel-700 border-steel-200 hover:bg-steel-50'
                  }`}
                >
                  <div className="font-bold text-sm">{m.label}</div>
                  <div className={`text-xs mt-0.5 ${paymentMethod === m.id ? 'text-sky-100' : 'text-steel-400'}`}>
                    {m.desc}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* 4. ฟอร์มตามแต่ละช่องทาง (Dynamic Channel Fields) */}
          {/* ช่องทางที่ 1: เงินโอน (Transfer) */}
          {paymentMethod === 'transfer' && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-3.5 space-y-3">
              <div className="font-bold text-sky-950 text-sm">
                 รายละเอียดการโอนเงินผ่านบัญชีธนาคาร
              </div>

              <div>
                <label className="font-bold text-steel-700 block mb-1 text-sm">
                  เลือกบัญชีธนาคารของบริษัทที่ใช้จ่ายเงิน *
                </label>
                <select
                  value={companyBank}
                  onChange={(e) => setCompanyBank(e.target.value)}
                  className="w-full p-2 border border-sky-300 rounded-lg bg-white text-sm font-semibold text-ink"
                >
                  {COMPANY_BANKS.map((b) => (
                    <option key={b.code} value={b.code}>
                      {b.name} - {b.accountNo} ({b.code})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-steel-700 block mb-1 text-sm">
                    วันที่โอนเงิน *
                  </label>
                  <input
                    type="date"
                    required
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full p-2 border border-steel-300 rounded-lg bg-white text-sm font-semibold"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-steel-700 block text-sm">
                      ยอดเงินที่โอน (บาท) *
                    </label>
                    {outstanding > 0 && (
                      <span className="text-xs text-steel-500 font-mono">
                        (ค้างจ่าย: {baht(outstanding)} บ.)
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className={`w-full p-2 border rounded-lg bg-white font-mono font-bold ${
                      isOverpaid
                        ? 'border-rose-400 bg-rose-50/50 text-rose-900 focus:border-rose-600'
                        : 'border-steel-300 text-sky-900 focus:border-sky-500'
                    }`}
                  />
                  {isOverpaid && (
                    <div className="mt-2 p-2.5 rounded-lg bg-rose-50 border border-rose-300 text-sm text-rose-800 space-y-1 shadow-2xs animate-in fade-in">
                      <div className="font-bold flex items-center gap-1.5 text-rose-950">
                        <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                        <span>ยอดเงินเกินยอดค้างชำระจริง!</span>
                      </div>
                      <div className="text-xs text-rose-800 leading-relaxed">
                        คุณกรอกยอด <b>{baht(numericPay)} บาท</b> ซึ่งเกินยอดค้างชำระ (<b>{baht(outstanding)} บาท</b>) อยู่ <b className="text-rose-950 font-mono font-bold underline">+{baht(overpaidAmount)} บาท</b>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPayAmount(String(outstanding))}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs transition cursor-pointer"
                      >
                        <span>ปรับเป็นยอด {baht(outstanding)} บาท พอดี</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-steel-700 block mb-1 text-sm">
                    เลขที่อ้างอิงสลิปโอนเงิน / Slip Ref
                  </label>
                  <input
                    type="text"
                    placeholder="เช่น #KBANK-8890214 หรือเลขอ้างอิงสลิป"
                    value={slipRef}
                    onChange={(e) => setSlipRef(e.target.value)}
                    className="w-full p-2 border border-steel-300 rounded-lg bg-white text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="font-bold text-steel-700 block mb-1 text-sm">
                    ค่าธรรมเนียมการโอน (บาท)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={bankFee}
                    onChange={(e) => setBankFee(e.target.value)}
                    className="w-full p-2 border border-steel-300 rounded-lg bg-white text-sm font-mono"
                  />
                  <span className="text-xs text-steel-500 mt-0.5 block">
                    ระบบลงบัญชี Dr.5250-01 (ค่าธรรมเนียม) อัตโนมัติ
                  </span>
                </div>
              </div>

              {/* แนบหลักฐานสลิปโอนเงิน */}
              <div className="space-y-1.5 pt-1">
                <label className="font-bold text-steel-700 block text-sm flex items-center justify-between">
                  <span>แนบไฟล์สลิปโอนเงิน / เอกสารหลักฐาน</span>
                  <span className="text-xs text-steel-400 font-normal">รองรับ JPG, PNG, PDF ขนาดไม่เกิน 15MB</span>
                </label>

                {attachedFile ? (
                  <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-sky-300 shadow-2xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="h-8 w-8 rounded-lg bg-sky-100 flex items-center justify-center text-sky-700 shrink-0 font-bold">
                        <Paperclip className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-slate-900 truncate">{attachedFile.name}</div>
                        <div className="text-xs text-slate-500 font-mono">{(attachedFile.size / 1024).toFixed(1)} KB</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAttachedFile(null)}
                      className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                      title="ลบไฟล์แนบ"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <label className="flex items-center justify-center gap-2 p-3 rounded-lg border-2 border-dashed border-steel-200 hover:border-sky-400 hover:bg-sky-50/40 bg-white transition cursor-pointer group">
                    <Upload className="h-4 w-4 text-steel-400 group-hover:text-sky-600 transition" />
                    <span className="text-sm font-semibold text-steel-600 group-hover:text-sky-700 transition">
                      คลิกเพื่อแนบรูปสลิป หรือลากไฟล์มาวางที่นี่
                    </span>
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
          )}

          {/* ช่องทางที่ 2: เช็ค (Cheque) */}
          {paymentMethod === 'cheque' && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-3">
              <div className="font-bold text-amber-950 text-sm">
                รายละเอียดเช็คธนาคารสั่งจ่าย (Cheque Disbursement)
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-steel-700 block mb-1 text-sm">
                    ชื่อผู้รับเงิน (สั่งจ่ายตามหน้าเช็ค) *
                  </label>
                  <input
                    type="text"
                    required
                    value={chequePayeeName}
                    onChange={(e) => setChequePayeeName(e.target.value)}
                    placeholder="ระบุชื่อตามหน้าเช็ค"
                    className="w-full p-2 border border-steel-300 rounded-lg bg-white text-sm font-semibold"
                  />
                </div>

                <div>
                  <label className="font-bold text-steel-700 block mb-1 text-sm">
                    เลขที่เช็ค (Cheque No.) *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="เช่น CHQ-589021"
                    value={chequeNo}
                    onChange={(e) => setChequeNo(e.target.value)}
                    className="w-full p-2 border border-steel-300 rounded-lg bg-white text-sm font-mono font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-steel-700 block mb-1 text-sm">
                    ธนาคารเจ้าของเช็ค (ตัดกระแสรายวันบริษัท) *
                  </label>
                  <select
                    value={chequeBank}
                    onChange={(e) => setChequeBank(e.target.value)}
                    className="w-full p-2 border border-steel-300 rounded-lg bg-white text-sm font-semibold"
                  >
                    {COMPANY_BANKS.map((b) => (
                      <option key={b.code} value={b.code}>
                        {b.name} ({b.accountNo})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="font-bold text-steel-700 block mb-1 text-sm">
                    วันที่สั่งจ่ายบนเช็ค (Cheque Date) *
                  </label>
                  <input
                    type="date"
                    required
                    value={chequeDate}
                    onChange={(e) => setChequeDate(e.target.value)}
                    className="w-full p-2 border border-steel-300 rounded-lg bg-white text-sm font-semibold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-steel-700 block text-sm">
                      ยอดเงินตามหน้าเช็ค (บาท) *
                    </label>
                    {outstanding > 0 && (
                      <span className="text-xs text-steel-500 font-mono">
                        (ค้างจ่าย: {baht(outstanding)} บ.)
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className={`w-full p-2 border rounded-lg bg-white font-mono font-bold ${
                      isOverpaid
                        ? 'border-rose-400 bg-rose-50/50 text-rose-900 focus:border-rose-600'
                        : 'border-steel-300 text-amber-950 focus:border-amber-500'
                    }`}
                  />
                  {isOverpaid && (
                    <div className="mt-2 p-2.5 rounded-lg bg-rose-50 border border-rose-300 text-sm text-rose-800 space-y-1 shadow-2xs animate-in fade-in">
                      <div className="font-bold flex items-center gap-1.5 text-rose-950">
                        <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                        <span>ยอดเงินเกินยอดค้างชำระจริง!</span>
                      </div>
                      <div className="text-xs text-rose-800 leading-relaxed">
                        ยอดที่ระบุ <b>{baht(numericPay)} บาท</b> เกินยอดหนี้คงค้าง (<b>{baht(outstanding)} บาท</b>) อยู่ <b className="text-rose-950 font-mono font-bold underline">+{baht(overpaidAmount)} บาท</b>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPayAmount(String(outstanding))}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs transition cursor-pointer"
                      >
                        <span>ปรับเป็นยอด {baht(outstanding)} บาท พอดี</span>
                      </button>
                    </div>
                  )}
                </div>

                <div>
                  <label className="font-bold text-steel-700 block mb-1 text-sm">
                    บันทึกอ้างอิงหน้าเช็ค / หมายเหตุ
                  </label>
                  <input
                    type="text"
                    placeholder="เช่น เช็คขีดคร่อม A/C PAYEE ONLY"
                    value={chequeAttachmentNote}
                    onChange={(e) => setChequeAttachmentNote(e.target.value)}
                    className="w-full p-2 border border-steel-300 rounded-lg bg-white text-sm"
                  />
                </div>
              </div>

              {/* แนบรูปหน้าเช็ค / สลิปเช็ค */}
              <div className="space-y-1.5 pt-1">
                <label className="font-bold text-steel-700 block text-sm flex items-center justify-between">
                  <span>แนบไฟล์ภาพถ่ายหน้าเช็ค / ใบรับเช็ค</span>
                  <span className="text-xs text-steel-400 font-normal">รองรับ JPG, PNG, PDF ขนาดไม่เกิน 15MB</span>
                </label>

                {attachedFile ? (
                  <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-amber-300 shadow-2xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="h-8 w-8 rounded-lg bg-amber-100 flex items-center justify-center text-amber-800 shrink-0 font-bold">
                        <Paperclip className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-slate-900 truncate">{attachedFile.name}</div>
                        <div className="text-xs text-slate-500 font-mono">{(attachedFile.size / 1024).toFixed(1)} KB</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAttachedFile(null)}
                      className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                      title="ลบไฟล์แนบ"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <label className="flex items-center justify-center gap-2 p-3 rounded-lg border-2 border-dashed border-amber-200 hover:border-amber-400 hover:bg-amber-50/40 bg-white transition cursor-pointer group">
                    <Upload className="h-4 w-4 text-amber-500 group-hover:text-amber-700 transition" />
                    <span className="text-sm font-semibold text-amber-800 group-hover:text-amber-900 transition">
                      คลิกเพื่อแนบรูปหน้าเช็ค หรือลากไฟล์มาวางที่นี่
                    </span>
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
          )}

          {/* ช่องทางที่ 3: เงินสด (Cash) */}
          {paymentMethod === 'cash' && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 space-y-3">
              <div className="font-bold text-emerald-950 text-sm">
                 รายละเอียดการจ่ายด้วยเงินสด (Cash Payment)
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-steel-700 block mb-1 text-sm">
                    แหล่งเงินสดที่ใช้จ่าย (Cash Source) *
                  </label>
                  <select
                    value={cashSource}
                    onChange={(e) => setCashSource(e.target.value)}
                    className="w-full p-2 border border-emerald-300 rounded-lg bg-white text-sm font-semibold"
                  >
                    {CASH_SOURCES.map((c) => (
                      <option key={c.code} value={c.code}>{c.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="font-bold text-steel-700 block mb-1 text-sm">
                    วันที่จ่ายเงินสด *
                  </label>
                  <input
                    type="date"
                    required
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full p-2 border border-steel-300 rounded-lg bg-white text-sm font-semibold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-steel-700 block text-sm">
                      ยอดเงินสดที่จ่าย (บาท) *
                    </label>
                    {outstanding > 0 && (
                      <span className="text-xs text-steel-500 font-mono">
                        (ค้างจ่าย: {baht(outstanding)} บ.)
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className={`w-full p-2 border rounded-lg bg-white font-mono font-bold ${
                      isOverpaid
                        ? 'border-rose-400 bg-rose-50/50 text-rose-900 focus:border-rose-600'
                        : 'border-steel-300 text-emerald-950 focus:border-emerald-500'
                    }`}
                  />
                  {isOverpaid && (
                    <div className="mt-2 p-2.5 rounded-lg bg-rose-50 border border-rose-300 text-sm text-rose-800 space-y-1 shadow-2xs animate-in fade-in">
                      <div className="font-bold flex items-center gap-1.5 text-rose-950">
                        <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                        <span>ยอดเงินเกินยอดค้างชำระจริง!</span>
                      </div>
                      <div className="text-xs text-rose-800 leading-relaxed">
                        คุณกรอกยอด <b>{baht(numericPay)} บาท</b> ซึ่งเกินยอดค้างชำระ (<b>{baht(outstanding)} บาท</b>) อยู่ <b className="text-rose-950 font-mono font-bold underline">+{baht(overpaidAmount)} บาท</b>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPayAmount(String(outstanding))}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs transition cursor-pointer"
                      >
                        <span>ปรับเป็นยอด {baht(outstanding)} บาท พอดี</span>
                      </button>
                    </div>
                  )}
                </div>

                <div>
                  <label className="font-bold text-steel-700 block mb-1 text-sm">
                    เลขที่ใบสำคัญจ่ายเงินสด (Receipt Voucher No.)
                  </label>
                  <input
                    type="text"
                    placeholder="เช่น RV-2026-0042 / บิลเงินสดหน้างาน"
                    value={cashVoucherNo}
                    onChange={(e) => setCashVoucherNo(e.target.value)}
                    className="w-full p-2 border border-steel-300 rounded-lg bg-white text-sm font-mono"
                  />
                </div>
              </div>

              {/* แนบใบสำคัญจ่าย / บิลเงินสด */}
              <div className="space-y-1.5 pt-1">
                <label className="font-bold text-steel-700 block text-sm flex items-center justify-between">
                  <span>แนบไฟล์ภาพบิลเงินสด / ใบสำคัญรับเงิน</span>
                  <span className="text-xs text-steel-400 font-normal">รองรับ JPG, PNG, PDF ขนาดไม่เกิน 15MB</span>
                </label>

                {attachedFile ? (
                  <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-emerald-300 shadow-2xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="h-8 w-8 rounded-lg bg-emerald-100 flex items-center justify-center text-emerald-800 shrink-0 font-bold">
                        <Paperclip className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-slate-900 truncate">{attachedFile.name}</div>
                        <div className="text-xs text-slate-500 font-mono">{(attachedFile.size / 1024).toFixed(1)} KB</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAttachedFile(null)}
                      className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                      title="ลบไฟล์แนบ"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <label className="flex items-center justify-center gap-2 p-3 rounded-lg border-2 border-dashed border-emerald-200 hover:border-emerald-400 hover:bg-emerald-50/40 bg-white transition cursor-pointer group">
                    <Upload className="h-4 w-4 text-emerald-600 group-hover:text-emerald-700 transition" />
                    <span className="text-sm font-semibold text-emerald-800 group-hover:text-emerald-900 transition">
                      คลิกเพื่อแนบรูปบิลเงินสด หรือลากไฟล์มาวางที่นี่
                    </span>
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
          )}

          {/* กล่องสรุปสิทธิ์ทางบัญชี & หัก ณ ที่จ่าย (สำหรับ PO) */}
          {type === 'disburse' && docType === 'PO' && !isAlreadyFullyPaid && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 space-y-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-indigo-950">
                  การลงบัญชีอัตโนมัติ:
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                    accountingPlan.isPreReceiptDeposit
                      ? 'bg-amber-100 text-amber-900 border border-amber-300'
                      : 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                  }`}
                >
                  {accountingPlan.isPreReceiptDeposit
                    ? `ยังไม่ได้รับของ (RI) → Dr. ${codes.advance_deposit} เงินมัดจำจ่ายล่วงหน้า`
                    : accountingPlan.depositToClear > 0
                    ? `รับของแล้ว → Dr. ${codes.ap_trade} เจ้าหนี้ + ล้างมัดจำ ${baht(accountingPlan.depositToClear)} บ.`
                    : `รับของแล้ว → Dr. ${codes.ap_trade} ตัดยอดเจ้าหนี้การค้า`}
                </span>
              </div>

              {accountingPlan.whtRate > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-indigo-200/80">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-purple-900">
                      หัก ณ ที่จ่าย ({accountingPlan.whtRate}%):
                    </span>
                    <select
                      value={whtFormOverride || accountingPlan.whtTaxType}
                      onChange={(e) => setWhtFormOverride(e.target.value)}
                      className="rounded border border-purple-300 bg-white px-2 py-0.5 text-xs font-bold text-purple-900"
                    >
                      <option value="WHT_53">ภ.ง.ด. 53 (นิติบุคคล)</option>
                      <option value="WHT_3">ภ.ง.ด. 3 (บุคคลธรรมดา)</option>
                    </select>
                  </div>
                  <div className="font-mono text-xs text-purple-900">
                    ฐานภาษี <b>{baht(accountingPlan.whtBaseForThisPayment)}</b> บ. · ภาษีหัก{' '}
                    <b className="text-purple-950 underline">{baht(accountingPlan.whtForThisPayment)}</b> บ.
                  </div>
                </div>
              )}
            </div>
          )}

          {/* หมายเหตุบันทึกช่วยจำ */}
          <CollapsibleDetailField value={notes} onChange={setNotes} addLabel="เพิ่มหมายเหตุ / บันทึกช่วยจำ" editLabel="หมายเหตุ / บันทึกช่วยจำ" placeholder="ระบุข้อความประกอบการลงบัญชี..." />

          {/* สรุปยอดคงเหลือหลังทำจ่าย */}
          <div className={`p-2.5 rounded-lg flex items-center justify-between text-sm ${
            isOverpaid ? 'bg-rose-50 border border-rose-300' : 'bg-steel-100'
          }`}>
            <span className={isOverpaid ? 'text-rose-700 font-bold' : 'text-steel-600'}>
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
          <div className="mt-3 flex shrink-0 items-center justify-end gap-2 border-t border-steel-200 pt-3">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 border border-steel-300 text-steel-600 rounded-lg hover:bg-steel-50 font-medium"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving || isAlreadyFullyPaid || isOverpaid || numericPay <= 0}
              className={`inline-flex items-center gap-1.5 rounded-lg px-5 py-2 font-semibold text-white shadow transition ${
                isAlreadyFullyPaid || isOverpaid || numericPay <= 0
                  ? 'bg-steel-400 cursor-not-allowed opacity-60'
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
