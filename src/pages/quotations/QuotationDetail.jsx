import { toast } from '../../lib/toast'
import { confirmDialog, confirmDanger } from '../../lib/confirmDialog'
import { useEffect, useState, useRef, useMemo } from 'react'
import { useParams, Link, useNavigate } from 'react-router-dom'
import {
  Send, CheckCircle2, ShoppingCart, Truck, FileCheck, Printer,
  Edit3, Trash2, X, Building2, 
  AlertCircle, AlertTriangle, Eye, EyeOff, Plus, Check,
  ArrowLeft, ArrowUpFromLine, Clock, PackageCheck, Paperclip, 
  MoreVertical, Copy
} from 'lucide-react'
import { supabase, fetchAll } from '../../lib/supabase'
import { canBillQuotation } from '../../lib/salesDocuments'
import { fetchUnifiedCustomers } from '../../lib/contactsSync'
import DocAlertPills, { docAlerts, docCustomer } from '../../components/common/DocAlertPills'
import { findRenamedCustomer, quotationCustomerPatch } from '../../lib/contactsUtils'
import { useAuth } from '../../context/AuthContext'
import { can } from '../../lib/permissions'
import { baht } from '../../lib/projects'
import { QUOTATION_TYPES, inferLineProfit, inferQuotationTaxType, round2 } from '../../lib/tax'
import { fetchQuotationLinkedDocs } from '../../lib/salesBilling'
import { computeQuotationWorkflow, getCustomerApprovalDisplay } from '../../lib/salesFlowUtils'
import {
  canCreatePrFromQuotation,
  canRequestPurchase,
  summarizeItemLotSources,
  computeDeliveryProgress,
  computeQuotationShortfall,
  buildIssuedQtyByItemId,
  isServiceOrLaborItem,
  executeQuotationDirectStockIssue,
} from '../../lib/quotationStockCheck'
import { buildReceivePayloadItems } from '../../lib/goodsReceiptUtils'
import { executePoGoodsReceipt } from '../../lib/goodsReceiptAccounting'
import CategoryCard from '../../components/quotations/CategoryCard'
import { buildQuotationTaxUpdatePayload, groupLinesByCategory, resolveQuotationType } from '../../lib/quotationPrintUtils'
import { getQuotationTypeMeta } from '../../lib/quotationListUtils'
import {
  buildQuotationStatusTransitionPayload,
  saveQuotationWithFallback,
} from '../../lib/boqToQuotation'
import { formatIntQty } from '../../lib/store'
import { openFile } from '../../lib/files'
import R2Image from '../../components/R2Image'
import QuotationPrintModal from '../../components/reports/QuotationPrintModal'
import CustomerPoModal from '../../components/quotations/CustomerPoModal'
import QuotationInstallmentsPanel from '../../components/sales/QuotationInstallmentsPanel'
import CancelDocDialog from '../../components/sales/CancelDocDialog'
import CustomerPoPrintModal from '../../components/reports/CustomerPoPrintModal'
import DeliveryNotesModal from '../../components/sales/DeliveryNotesModal'
import BackorderNoticeModal from '../../components/quotations/BackorderNoticeModal'
import DocumentChain from '../../components/common/DocumentChain'
import { buildDocumentChain } from '../../lib/documentChain'
import Modal from '../../components/common/Modal'

const STATUS_MAP = {
  draft: { label: 'ฉบับร่าง (Draft)', color: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700' },
  sent: { label: 'ส่งลูกค้าแล้ว (Sent)', color: 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800' },
  approved: { label: 'ลูกค้าอนุมัติ (Approved)', color: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800' },
  rejected: { label: 'ปฏิเสธ (Rejected)', color: 'bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800' },
  expired: { label: 'หมดอายุ (Expired)', color: 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800' },
}

const CARD = 'rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm'

function Info({ label, className = '', children }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <div className="text-xs text-slate-500 dark:text-slate-400">{label}</div>
      <div className="mt-0.5 font-semibold text-slate-800 dark:text-slate-200">{children}</div>
    </div>
  )
}

export default function QuotationDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { profile } = useAuth()

  const [quotation, setQuotation] = useState(null)
  const [items, setItems] = useState([])
  const [closedCards, setClosedCards] = useState({})
  const [customers, setCustomers] = useState([])
  const [updatingCustomer, setUpdatingCustomer] = useState(false)
  const [inventoryItems, setInventoryItems] = useState([])
  const [stockLots, setStockLots] = useState([])
  const [sourceBoq, setSourceBoq] = useState(null)
  const [loading, setLoading] = useState(true)
  const [showPrintModal, setShowPrintModal] = useState(false)
  const [showBackorderModal, setShowBackorderModal] = useState(false)
  const [updatingStatus, setUpdatingStatus] = useState(false)
  const [updatingVat, setUpdatingVat] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [showMoreMenu, setShowMoreMenu] = useState(false)
  const moreMenuRef = useRef(null)

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target)) {
        setShowMoreMenu(false)
      }
    }
    if (showMoreMenu) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [showMoreMenu])

  // ข้อมูลเอกสารเชื่อมโยง (PR, PO, ใบเบิกสโตร์, Sales Invoices)
  const [linkedDocs, setLinkedDocs] = useState({ prs: [], pos: [], invoices: [], issues: [] })
  const [showCancelDialog, setShowCancelDialog] = useState(false)

  // Modal บันทึกการอนุมัติ / เอกสารเซ็นรับของลูกค้า
  const [showPoModal, setShowPoModal] = useState(false)
  const [showCustomerPoDoc, setShowCustomerPoDoc] = useState(false)
  const [showDeliveryNotes, setShowDeliveryNotes] = useState(false)

  // Modal รับของตาม PO เข้าสโตร์ & ส่งมอบลูกค้าทันทีในหน้าเดียว (ลดการกดไป-มา)
  const [receivingPoModal, setReceivingPoModal] = useState(null)
  const [receivePoItems, setReceivePoItems] = useState([])
  const [receiveQtyMap, setReceiveQtyMap] = useState({})
  const [autoIssueAfterReceive, setAutoIssueAfterReceive] = useState(true)
  const [receivingPoBusy, setReceivingPoBusy] = useState(false)
  const [receivingPoError, setReceivingPoError] = useState('')

  const openQuickReceiveModal = async (poObj) => {
    if (!poObj?.id) return
    setReceivingPoError('')
    setAutoIssueAfterReceive(true)
    try {
      const [{ data: fullPo }, { data: poItems }] = await Promise.all([
        supabase.from('purchase_orders').select('*').eq('id', poObj.id).single(),
        supabase.from('purchase_order_items').select('*').eq('po_id', poObj.id).order('item_name'),
      ])
      const list = poItems || poObj.purchase_order_items || []
      const initialQty = {}
      for (const it of list) {
        const rem = Math.max(0, Number(it.quantity || 0) - Number(it.qty_received || 0))
        if (rem > 0) initialQty[it.id] = String(rem)
      }
      setReceivingPoModal(fullPo || poObj)
      setReceivePoItems(list)
      setReceiveQtyMap(initialQty)
    } catch (err) {
      toast('ไม่สามารถโหลดรายการใน PO ได้: ' + (err.message || ''))
    }
  }

  const handleConfirmQuickReceive = async (e) => {
    e.preventDefault()
    if (!receivingPoModal?.id) return
    setReceivingPoError('')

    const payloadItems = buildReceivePayloadItems({
      po: receivingPoModal,
      poItems: receivePoItems,
      receiveQtyMap,
    })

    if (payloadItems.length === 0) {
      setReceivingPoError('กรุณาระบุจำนวนสินค้าที่ต้องการรับเข้าสโตร์อย่างน้อย 1 รายการ')
      return
    }

    setReceivingPoBusy(true)
    try {
      const willAutoIssue = autoIssueAfterReceive && userCanIssueStock
      const grRes = await executePoGoodsReceipt({
        po: receivingPoModal,
        poItems: receivePoItems,
        receiveItems: payloadItems,
        actorId: profile?.id || null,
      })

      let issueSummaryMsg = ''
      if (willAutoIssue) {
        try {
          const { data: latestInv } = await fetchAll(() => supabase
            .from('inventory_items')
            .select('id, item_code, item_name, unit, qty_on_hand, avg_unit_cost'))
          const latestDocs = await fetchQuotationLinkedDocs(quotation)
          const latestIssuedMap = buildIssuedQtyByItemId(latestDocs.issues || [])
          const issueRes = await executeQuotationDirectStockIssue({
            quotation,
            quotationItems: items,
            inventoryItems: latestInv || inventoryItems,
            alreadyIssuedQtyByItemId: latestIssuedMap,
            actor: profile,
          })
          if (issueRes?.ok) {
            issueSummaryMsg = `\nและ${issueRes.message}`
          }
        } catch (issueErr) {
          // the receipt is already committed: reporting this as a failed receipt invites a second one
          issueSummaryMsg = `\nแต่เบิกส่งมอบไม่สำเร็จ: ${issueErr.message} (ของเข้าสโตร์แล้ว ไม่ต้องรับซ้ำ ให้เบิกจากหน้าเบิกของ)`
        }
      }

      setReceivingPoModal(null)
      await fetchDetail()
      toast(
        grRes?.accountingError
          ? `รับของตาม ${receivingPoModal.po_no} เข้าสโตร์แล้ว แต่ลงบัญชี/เจ้าหนี้ไม่สำเร็จ: ${grRes.accountingError}
อย่ารับของซ้ำ ให้ตรวจสอบบัญชีของ GRN นี้${issueSummaryMsg}`
          : `รับของตาม ${receivingPoModal.po_no} เข้าสโตร์และลงบัญชีเรียบร้อยแล้ว${issueSummaryMsg}`
      )
    } catch (err) {
      setReceivingPoError(err.message || 'บันทึกรับของไม่สำเร็จ')
    } finally {
      setReceivingPoBusy(false)
    }
  }

  const openPoModal = () => {
    setShowPoModal(true)
  }

  const refreshLinkedDocs = async (qt = quotation) => {
    if (!qt?.id) return
    const docs = await fetchQuotationLinkedDocs(qt)
    setLinkedDocs(docs)
  }

  const [issuingDirectly, setIssuingDirectly] = useState(false)
  const handleDirectStockIssue = async () => {
    if (!quotation?.id) return
    const confirmMsg = `ยืนยันการเบิกจ่ายสินค้าที่พร้อมส่งมอบ (${stockSummary.issuableCount} รายการ) ตัดสต็อกสโตร์ส่งลูกค้าทันทีใช่หรือไม่?`
    if (!await confirmDialog(confirmMsg)) return

    setIssuingDirectly(true)
    try {
      const res = await executeQuotationDirectStockIssue({
        quotation,
        quotationItems: items,
        inventoryItems,
        alreadyIssuedQtyByItemId,
        actor: profile,
      })
      if (!res.ok) {
        toast(res.message || 'ไม่มีสินค้าพร้อมตัดสต็อก')
        return
      }
      await refreshLinkedDocs(quotation)
      const [invRes, lotsRes] = await Promise.all([
        fetchAll(() => supabase.from('inventory_items').select('id, item_code, item_name, unit, qty_on_hand, avg_unit_cost')),
        supabase.from('stock_lots').select('item_id, qty_remaining, source_project_id, projects(project_code, project_name)').gt('qty_remaining', 0),
      ])
      if (invRes.data) setInventoryItems(invRes.data)
      if (lotsRes.data) setStockLots(lotsRes.data)
      toast(`สำเร็จ: ${res.message}\nยอดคงคลังในสโตร์ลดลงแล้วทันที`)
    } catch (err) {
      toast('ตัดสต็อกไม่สำเร็จ: ' + (err.message || ''))
    } finally {
      setIssuingDirectly(false)
    }
  }

  const fetchDetail = async () => {
    setLoading(true)
    try {
      const [qRes, itemsRes] = await Promise.all([
        supabase
          .from('quotations')
          .select('*, projects(id, project_code, project_name, status)')
          .eq('id', id)
          .single(),
        supabase
          .from('quotation_items')
          .select('*')
          .eq('quotation_id', id)
          .order('sort_order', { ascending: true })
          .order('id', { ascending: true }),
      ])

      if (qRes.error) throw qRes.error
      const qt = qRes.data
      setQuotation(qt)
      setItems(itemsRes.data || [])

      // ดึงเอกสารเชื่อมโยงทั้งหมด (BOQ ต้นทาง + PR / PO / ใบเบิก + Sales Invoices + สต็อกคงเหลือ & Lot ต้นทาง)
      const [docsResult, matchedBoqResult, invRes, lotsRes] = await Promise.all([
        fetchQuotationLinkedDocs(qt),
        (async () => {
          let matchedBoq = null
          if (qt?.boq_id) {
            const { data: bById } = await supabase
              .from('boqs')
              .select('id, boq_no, title, status')
              .eq('id', qt.boq_id)
              .maybeSingle()
            matchedBoq = bById || null
          }
          if (!matchedBoq && qt?.ref_no) {
            const { data: bByNo } = await supabase
              .from('boqs')
              .select('id, boq_no, title, status')
              .eq('boq_no', qt.ref_no)
              .maybeSingle()
            matchedBoq = bByNo || null
          }
          return matchedBoq
        })(),
        fetchAll(() => supabase
          .from('inventory_items')
          .select('id, item_code, item_name, unit, qty_on_hand, avg_unit_cost')),
        supabase
          .from('stock_lots')
          .select('item_id, source_project_id, qty_remaining, projects(project_code, project_name)')
          .gt('qty_remaining', 0),
      ])

      setLinkedDocs(docsResult)
      setSourceBoq(matchedBoqResult)
      setInventoryItems(invRes?.data || [])
      setStockLots(lotsRes?.error ? [] : lotsRes?.data || [])
    } catch (err) {
      console.error('Failed to load quotation detail:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchDetail()
    fetchUnifiedCustomers({ includeInactive: true }).then(setCustomers).catch(() => setCustomers([]))
  }, [id])

  const renamed = findRenamedCustomer(customers, quotation)

  const handleUseLatestCustomer = async () => {
    const latest = renamed?.customer
    if (!latest || updatingCustomer) return
    const issued = quotation.status !== 'draft'
    const ok = await confirmDialog(
      `เปลี่ยนลูกค้าในใบนี้จาก "${quotation.customer_name}" เป็น "${latest.customer_name}" พร้อมที่อยู่และเลขภาษีตามทะเบียน${
        issued ? ' ใบนี้ออกแล้ว ควรส่งฉบับใหม่ให้ลูกค้า ใบวางบิลและใบแจ้งหนี้ที่ออกแล้วจะไม่เปลี่ยน' : ''
      }`,
      { title: 'ใช้ข้อมูลลูกค้าล่าสุด', confirmLabel: 'เปลี่ยน', cancelLabel: 'ไม่เปลี่ยน' }
    )
    if (!ok) return
    setUpdatingCustomer(true)
    try {
      const patch = quotationCustomerPatch(latest)
      await saveQuotationWithFallback(supabase, patch, quotation.id)
      setQuotation((prev) => ({ ...prev, ...patch }))
      toast('ปรับข้อมูลลูกค้าในใบเสนอราคาแล้ว')
    } catch (err) {
      toast('ปรับข้อมูลลูกค้าไม่สำเร็จ: ' + (err.message || ''), 'error')
    } finally {
      setUpdatingCustomer(false)
    }
  }

  const handleStatusChange = async (newStatus) => {
    if (!quotation) return
    setUpdatingStatus(true)
    try {
      const updatePayload = buildQuotationStatusTransitionPayload({
        quotation,
        nextStatus: newStatus,
        actor: profile,
      })
      await saveQuotationWithFallback(supabase, updatePayload, quotation.id)
      setQuotation((prev) => ({ ...prev, ...updatePayload }))
    } catch (err) {
      toast('เปลี่ยนสถานะไม่สำเร็จ: ' + err.message)
    } finally {
      setUpdatingStatus(false)
    }
  }

  const handleTaxTypeChange = async (nextTaxType) => {
    if (!quotation || updatingVat) return
    const hasActiveInvoice = (linkedDocs?.invoices || []).some(
      (inv) => inv && !['ยกเลิก', 'cancelled'].includes(String(inv.status || '').toLowerCase())
    )
    if (hasActiveInvoice) {
      toast('ใบเสนอราคานี้มีใบแจ้งหนี้ (AR) แล้ว ไม่สามารถเปลี่ยนโหมด VAT ได้โดยตรง')
      return
    }

    setUpdatingVat(true)
    try {
      const updatePayload = buildQuotationTaxUpdatePayload(quotation, nextTaxType)
      await saveQuotationWithFallback(supabase, updatePayload, quotation.id)
      setQuotation((prev) => (prev ? { ...prev, ...updatePayload } : prev))
    } catch (err) {
      toast('เปลี่ยนรูปแบบ VAT ไม่สำเร็จ: ' + (err.message || ''))
    } finally {
      setUpdatingVat(false)
    }
  }

  const handleDelete = async () => {
    if (!await confirmDanger(`ยืนยันการลบใบเสนอราคา ${quotation?.quotation_no} หรือไม่? ข้อมูลจะถูกลบถาวร`)) {
      return
    }
    setDeleting(true)
    try {
      const { error } = await supabase.from('quotations').delete().eq('id', quotation.id)
      if (error) throw error

      // หากลบใบเสนอราคาที่แปลงมาจาก BOQ ให้คืนสถานะ BOQ เป็น approved หากไม่มีใบเสนอราคาอื่นผูกอยู่
      if (sourceBoq?.id && sourceBoq.status === 'converted_to_quotation') {
        const { data: remainingQt } = await supabase
          .from('quotations')
          .select('id')
          .eq('ref_no', sourceBoq.boq_no)
          .limit(1)
        if (!remainingQt || remainingQt.length === 0) {
          await supabase.from('boqs').update({ status: 'approved' }).eq('id', sourceBoq.id)
        }
      }

      toast('ลบใบเสนอราคาเรียบร้อยแล้ว')
      navigate('/quotations')
    } catch (err) {
      toast('ลบไม่สำเร็จ: ' + err.message)
      setDeleting(false)
    }
  }

  // คำนวณจำนวนที่เคยเบิกจ่ายจากสโตร์ส่งมอบลูกค้าไปแล้ว (ป้องกันการเบิกซ้ำ/สั่งซื้อเกิน)
  const { alreadyIssuedQtyByItemId, stockRows, stockSummary, prCoverage } = useMemo(
    () => computeQuotationShortfall({ quotation, items, inventoryItems, linkedDocs }),
    [quotation, items, inventoryItems, linkedDocs]
  )
  const lotSourcesByItem = useMemo(() => summarizeItemLotSources(stockLots), [stockLots])
  const userCanIssueStock = can(profile?.role, 'stock_issue')

  // ตรวจสอบว่าสินค้าทุกรายการได้รับการเบิกจ่ายส่งมอบลูกค้าครบ 100% แล้วหรือไม่
  const allItemsFullyIssued = useMemo(() => {
    if (!items || items.length === 0) return false
    return items.every((it) => {
      if (isServiceOrLaborItem(it)) return true
      const inv = it.item_id
        ? inventoryItems.find((inv) => inv.id === it.item_id)
        : inventoryItems.find((inv) => String(inv.item_name || '').trim().toLowerCase() === String(it.item_name || '').trim().toLowerCase())
      if (!inv) return false
      const issued = Number(alreadyIssuedQtyByItemId.get(inv.id) || 0)
      return issued >= Number(it.quantity || 0)
    })
  }, [items, inventoryItems, alreadyIssuedQtyByItemId])

  if (loading) {
    return (
      <div className="flex min-h-[300px] items-center justify-center">
        <div className="text-center text-slate-500 dark:text-slate-400">
          <div className="inline-block h-8 w-8 animate-spin rounded-full border-4 border-slate-200 dark:border-slate-700 border-t-emerald-600 dark:border-t-amber-400 mb-2" />
          <p className="text-sm font-semibold">กำลังโหลดข้อมูลใบเสนอราคา...</p>
        </div>
      </div>
    )
  }

  if (!quotation) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center text-slate-500 dark:text-slate-400">
        <p className="text-lg font-bold text-slate-900 dark:text-white">ไม่พบข้อมูลใบเสนอราคา</p>
        <Link to="/quotations" className="mt-4 inline-block text-sm font-bold text-sky-600 dark:text-sky-400 hover:underline">
          ← กลับไปหน้ารายการใบเสนอราคา
        </Link>
      </div>
    )
  }

  const statusInfo = STATUS_MAP[quotation.status] || {
    label: quotation.status,
    color: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
  }

  const flow = computeQuotationWorkflow({
    quotation,
    prs: linkedDocs.prs,
    pos: linkedDocs.pos,
    invoices: linkedDocs.invoices,
    stockSummary,
    issues: linkedDocs.issues,
  })
  const prIdByNo = new Map(flow.activePRs.map((p) => [p.pr_no, p.id]))
  const poIdByNo = new Map(flow.activePOs.map((p) => [p.po_no, p.id]))
  const unreceivedPOs = flow.activePOs.filter((po) => {
    const st = String(po?.status || '').trim().toLowerCase()
    if (['received', 'รับครบ', 'รับครบแล้ว', 'cancelled', 'ยกเลิก'].includes(st)) return false
    const poIts = po?.purchase_order_items || []
    if (poIts.length === 0) return ['open', 'partial', 'รอรับของ', 'รับบางส่วน'].includes(st)
    return poIts.some((pi) => Number(pi.qty_received || 0) < Number(pi.quantity || 0))
  })
  const approval = getCustomerApprovalDisplay(quotation)
  const qtType = resolveQuotationType(quotation)
  const typeMeta = getQuotationTypeMeta(quotation)
  const isCustomerApproved = canCreatePrFromQuotation(quotation)
  const canRequest = canRequestPurchase(quotation)
  const isProductMode = qtType === QUOTATION_TYPES.PRODUCT
  const showPerItemDiscountCol =
    isProductMode &&
    (quotation.discount_mode === 'per_item' ||
      items.some((it) => Number(it.discount_percent || 0) > 0))
  const itemBaseCostSum = round2(
    items.reduce((s, it) => s + Number(it.base_cost || 0) * (Number(it.quantity) || 0), 0)
  )
  const hasOwnLineProfit =
    isProductMode &&
    items.some((it) => it.base_cost != null && inferLineProfit(it.base_cost, it.unit_price, quotation.markup_percent).profit_type)
  const computedTotalCost =
    itemBaseCostSum > 0 ? itemBaseCostSum : round2(quotation.total_cost || 0)
  const effectiveAfterDiscount = round2(
    quotation.after_discount ?? Math.max(0, Number(quotation.subtotal || 0) - Number(quotation.discount_amount || 0))
  )
  const isBelowCost = computedTotalCost > 0 && effectiveAfterDiscount < computedTotalCost
  const belowCostAmount = isBelowCost ? round2(computedTotalCost - effectiveAfterDiscount) : 0

  // สรุปยอดส่งมอบสินค้ารวม (ระบุชัดเจนเมื่อจ่ายไปบางส่วน / แบ่งจ่ายหลายรอบ)
  const deliveryProgress = {
    ...computeDeliveryProgress(items, stockRows),
    isSplitDeliveryDone: allItemsFullyIssued && flow.activeIssues.length > 1,
  }

  const renderLotSourceChips = (itemId) => {
    const lots = itemId ? lotSourcesByItem[itemId] : null
    if (!lots || lots.length === 0) return null
    return (
      <div className="flex flex-wrap justify-end gap-1 mt-0.5">
        {lots.map((lot, lIdx) => (
          <span
            key={lot.projectId || `central-${lIdx}`}
            className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-medium border ${lot.isCentral
              ? 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              : 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
              }`}
            title={lot.projectName}
          >
            <span>{lot.isCentral ? 'คลังกลาง' : `เหลือจาก ${lot.projectCode || lot.projectName}`}</span>
            <span className="font-mono font-bold">({formatIntQty(lot.qty)})</span>
          </span>
        ))}
      </div>
    )
  }

  const prShortfallUrl = `/purchasing/pr/new?quotation_id=${quotation.id}&shortfall_only=1&from_qt=${quotation.id}&from_qt_no=${encodeURIComponent(quotation.quotation_no)}`

  const renderShortfallOrderLink = (itemName, shortfallQty, colorCls) => {
    const rowCov = prCoverage.getItemCoverage(itemName)
    if (rowCov.isFullyCovered && rowCov.prNos.length > 0) {
      const firstNo = rowCov.prNos[0]
      const poId = poIdByNo.get(firstNo)
      const prId = prIdByNo.get(firstNo)
      const targetUrl = poId
        ? `/purchasing/po/${poId}?from_qt=${quotation.id}&from_qt_no=${encodeURIComponent(quotation.quotation_no)}`
        : prId
          ? `/purchasing/pr/${prId}?from_qt=${quotation.id}&from_qt_no=${encodeURIComponent(quotation.quotation_no)}`
          : null
      return targetUrl ? (
        <Link
          to={targetUrl}
          state={{ fromQuotationId: quotation.id, fromQuotationNo: quotation.quotation_no }}
          className="text-xs font-bold font-mono text-sky-700 dark:text-sky-300 hover:underline"
        >
          สั่งแล้ว: {rowCov.prNos.join(', ')} →
        </Link>
      ) : (
        <span className="text-xs font-bold font-mono text-sky-700 dark:text-sky-300">
          สั่งแล้ว: {rowCov.prNos.join(', ')}
        </span>
      )
    }
    if (!canRequest) return null
    return (
      <Link
        to={prShortfallUrl}
        state={{ fromQuotationId: quotation.id, fromQuotationNo: quotation.quotation_no }}
        className={`text-xs font-bold hover:underline ${colorCls}`}
      >
        {rowCov.requestedQty > 0
          ? `เปิด PR เพิ่ม (${formatIntQty(rowCov.uncoveredQty)}) →`
          : `เปิด PR ขาด ${formatIntQty(shortfallQty)} →`}
      </Link>
    )
  }

  const chainSteps = buildDocumentChain({
    quotation,
    prs: linkedDocs.prs,
    pos: linkedDocs.pos,
    invoices: linkedDocs.invoices,
    issues: linkedDocs.issues,
    items,
    stockRows,
    stockSummary,
    uncoveredCount: prCoverage.uncoveredCount,
    currentId: quotation.id,
  })
  const fromQtQuery = `?from_qt=${quotation.id}&from_qt_no=${encodeURIComponent(quotation.quotation_no)}`
  const fromQtState = { fromQuotationId: quotation.id, fromQuotationNo: quotation.quotation_no }
  const nextReceivePo = isCustomerApproved && !allItemsFullyIssued ? unreceivedPOs[0] : null
  const nextReceiveQty = (nextReceivePo?.purchase_order_items || []).reduce(
    (s, pi) => s + Math.max(0, Number(pi.quantity || 0) - Number(pi.qty_received || 0)),
    0
  )

  const chainActions = {
    sent: quotation.status === 'draft' && (
          <button
            type="button"
            disabled={updatingStatus}
            onClick={() => handleStatusChange('sent')}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white px-2.5 py-1 text-xs font-semibold shadow-2xs transition cursor-pointer disabled:opacity-50"
          >
            <Send className="h-3 w-3" />
            <span>ส่งลูกค้า</span>
          </button>
    ),
    approved: quotation.customer_po_no ? (
      <button
        type="button"
        onClick={() => setShowCustomerPoDoc(true)}
        className="text-emerald-700 dark:text-emerald-400 hover:underline text-xs font-semibold flex items-center gap-1 cursor-pointer"
      >
        <Eye className="h-3 w-3" />
        <span>{approval.isDirectQt ? 'ดูหลักฐานการอนุมัติ' : 'ดูเอกสาร PO ลูกค้า'}</span>
      </button>
    ) : (
      <button
        type="button"
        onClick={openPoModal}
        className="text-amber-800 dark:text-amber-300 hover:underline text-xs font-semibold flex items-center gap-1 cursor-pointer"
      >
        <Plus className="h-3 w-3" />
        <span>บันทึกการเซ็นอนุมัติ</span>
      </button>
    ),
    pr: canRequest && !allItemsFullyIssued && prCoverage.uncoveredCount > 0 && (
      <Link
        to={prShortfallUrl}
        state={fromQtState}
        className="inline-flex items-center gap-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 px-2.5 py-1 text-xs font-semibold shadow-2xs transition"
      >
        <ShoppingCart className="h-3 w-3" />
        <span>เปิด PR ส่วนที่ขาด ({prCoverage.uncoveredCount})</span>
      </Link>
    ),
    receive: nextReceivePo && (
      <button
        type="button"
        onClick={() => openQuickReceiveModal(nextReceivePo)}
        className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white px-2.5 py-1 text-xs font-semibold shadow-2xs transition cursor-pointer"
        title="รับของตาม PO เข้าสโตร์ และเบิกส่งมอบลูกค้าในคลิกเดียว (ไม่ต้องสลับหน้า)"
      >
        <PackageCheck className="h-3 w-3" />
        <span>
          {deliveryProgress.isPartialDelivered && nextReceiveQty > 0
            ? `รับค้างอีก ${formatIntQty(nextReceiveQty)}${userCanIssueStock ? ' & ส่งมอบ' : ''} (${nextReceivePo.po_no})`
            : `รับเข้าสโตร์${userCanIssueStock ? ' & ส่งมอบ' : ''} (${nextReceivePo.po_no})`}
        </span>
      </button>
    ),
    deliver: (
      <>
        {deliveryProgress.isPartialDelivered && (
          <span className="inline-flex items-center gap-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 px-2 py-0.5 text-xs font-bold text-amber-900 dark:text-amber-300">
            <AlertTriangle className="h-3 w-3 text-amber-600 shrink-0" />
            <span>ยังค้างส่งอีก {formatIntQty(deliveryProgress.totalRemaining)} (ต้องส่ง!)</span>
          </span>
        )}
        {deliveryProgress.isSplitDeliveryDone && (
          <span
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/40 px-2 py-0.5 text-xs font-bold text-emerald-800 dark:text-emerald-300 whitespace-nowrap"
            title={`แบ่งจ่าย ${flow.activeIssues.length} รอบ (${formatIntQty(deliveryProgress.totalIssued)}/${formatIntQty(deliveryProgress.totalOrdered)}) ครบแล้ว`}
          >
            แบ่งจ่าย {flow.activeIssues.length} รอบ · {formatIntQty(deliveryProgress.totalIssued)}/{formatIntQty(deliveryProgress.totalOrdered)}
          </span>
        )}
        {/* ใบเบิกแสดงสูงสุด 2 ใบ ที่เหลือรวมเป็น +N (ชี้ดูเลขที่ได้) */}
        {flow.activeIssues.slice(0, 2).map((iss) => {
          const issQty = (iss.stock_issue_items || []).reduce((s, x) => s + Number(x.quantity || 0), 0)
          return (
            <Link
              key={iss.id}
              to={`/store/issues${fromQtQuery}`}
              state={fromQtState}
              className="inline-flex items-center gap-0.5 rounded bg-teal-100/80 dark:bg-teal-950/60 px-1.5 py-0.5 text-xs font-mono font-bold text-teal-800 dark:text-teal-300 hover:underline whitespace-nowrap"
              title={iss.notes ? `ใบเบิก · ${iss.notes}` : 'ใบเบิกสต็อก'}
            >
              <span>{iss.issue_no}{issQty > 0 ? ` (${formatIntQty(issQty)})` : ''}</span>
            </Link>
          )
        })}
        {flow.activeIssues.length > 2 && (
          <span
            className="rounded bg-teal-50 dark:bg-teal-950/40 px-1.5 py-0.5 text-xs font-semibold text-teal-800 dark:text-teal-300"
            title={flow.activeIssues.slice(2).map((iss) => iss.issue_no).join(', ')}
          >
            +{flow.activeIssues.length - 2}
          </span>
        )}
        {!isCustomerApproved ? (
          <span className="text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1">
            <Clock className="h-3 w-3" />
            <span>เบิกได้หลังลูกค้าอนุมัติ</span>
          </span>
        ) : allItemsFullyIssued ? (
          <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
            <Check className="h-3.5 w-3.5" />
            <span>ส่งมอบครบ 100% (ล็อก)</span>
          </span>
        ) : (
          stockSummary.issuableCount > 0 && userCanIssueStock && (
            <div className="flex flex-wrap items-center gap-1.5 whitespace-nowrap">
              <button
                type="button"
                onClick={handleDirectStockIssue}
                disabled={issuingDirectly}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white px-2.5 py-1 text-xs font-semibold shadow-2xs transition cursor-pointer disabled:opacity-50"
                title="เบิกของที่มีในสโตร์ส่งลูกค้าทันที"
              >
                <ArrowUpFromLine className="h-3 w-3" />
                <span>{issuingDirectly ? 'กำลังเบิก...' : `เบิกสโตร์ (${stockSummary.issuableCount})`}</span>
              </button>
              <Link
                to={`/store/issue/new?quotation_id=${quotation.id}&target=customer${quotation.project_id ? `&project_id=${quotation.project_id}` : ''}&from_qt=${quotation.id}&from_qt_no=${encodeURIComponent(quotation.quotation_no)}`}
                state={fromQtState}
                className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                title="เปิดฟอร์มเบิกของแบบละเอียด"
              >
                ฟอร์มละเอียด
              </Link>
            </div>
          )
        )}
      </>
    ),
    ar: flow.latestInvoice ? (
      <Link
        to={`/accounting/ar-aging${fromQtQuery}`}
        className="text-sky-700 dark:text-sky-400 hover:underline font-bold flex items-center gap-1"
        title="ฝ่ายบัญชีเป็นผู้ติดตามเก็บเงิน/ออกใบลดหนี้ในโมดูลบัญชี"
      >
        <Building2 className="h-3 w-3" />
        <span>{flow.totalRemaining > 0.05 ? 'ติดตามยอดในบัญชี (AR Aging) →' : 'ปิดยอดบัญชีครบแล้ว (AR) →'}</span>
      </Link>
    ) : (
      <span className="text-xs text-slate-500">
        {canBillQuotation(quotation) ? 'วางบิลจากตารางงวดด้านล่าง' : 'ส่งใบเสนอราคาก่อน'}
      </span>
    ),
  }

  return (
    <div className="w-full space-y-3 pb-12">
      <DocAlertPills alerts={docAlerts({ status: quotation?.status, customer: docCustomer(customers, quotation), projectStatus: quotation?.projects?.status })} />
      {/* 1. Header Card (Modern ERP Clean Design) */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 text-slate-900 dark:text-slate-100 shadow-xs space-y-2">
        {/* ชั้นที่ 1: ส่วนหัวเรื่อง + ป้ายกำกับ (ซ้าย) และ แถบเครื่องมือคำสั่ง Action Toolbar (ขวา) */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          {/* ข้อมูลหัวเรื่อง รหัส และป้ายสถานะ */}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
              {quotation.quotation_no}
            </h1>
            <span className={`inline-flex items-center px-2.5 py-0.5 text-xs font-semibold rounded-full border whitespace-nowrap ${typeMeta.badgeCls}`}>
              {typeMeta.label}
            </span>
            <span className={`inline-flex items-center px-2.5 py-0.5 text-xs font-semibold rounded-full border whitespace-nowrap ${statusInfo.color}`}>
              {statusInfo.label}
            </span>
            {quotation.customer_po_no && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 whitespace-nowrap">
                <FileCheck className="h-3 w-3" />
                <span>{approval.shortLabel}</span>
              </span>
            )}
          </div>

          {/* แถบปุ่มจัดการเอกสาร */}
          <div className="flex items-center gap-2 flex-wrap lg:justify-end shrink-0">
            {/* ปุ่มพิมพ์ PDF */}
            <button
              type="button"
              onClick={() => setShowPrintModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 h-8 px-3 text-sm font-medium shadow-2xs transition cursor-pointer"
              title="พิมพ์เอกสารใบเสนอราคามาตรฐาน หรือบันทึก PDF"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>พิมพ์ PDF</span>
            </button>

            {canBillQuotation(quotation) && (
              <button
                type="button"
                onClick={() => setShowDeliveryNotes(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 h-8 px-3 text-sm font-medium shadow-2xs transition cursor-pointer"
                title="ออก / พิมพ์ใบส่งสินค้า (ส่งบางส่วนได้)"
              >
                <Truck className="h-3.5 w-3.5" />
                <span>ใบส่งสินค้า</span>
              </button>
            )}

            {/* Status Dropdown */}
            <select
              value={quotation.status}
              onChange={(e) => handleStatusChange(e.target.value)}
              disabled={updatingStatus}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 h-8 px-2.5 text-sm font-medium shadow-2xs focus:outline-none cursor-pointer"
            >
              <option value="draft">ฉบับร่าง (Draft)</option>
              <option value="sent">ส่งลูกค้าแล้ว (Sent)</option>
              <option value="approved">ลูกค้าอนุมัติ (Approved)</option>
              <option value="rejected">ปฏิเสธ (Rejected)</option>
              <option value="expired">หมดอายุ (Expired)</option>
            </select>

            {/* ปุ่มแก้ไข */}
            <Link
              to={`/quotations/${quotation.id}/edit`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 h-8 px-3 text-sm font-medium text-slate-700 dark:text-slate-200 transition shadow-2xs"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>แก้ไข</span>
            </Link>

            {/* เมนูเพิ่มเติม [ ⋮ ] */}
            <div className="relative" ref={moreMenuRef}>
              <button
                type="button"
                onClick={() => setShowMoreMenu((prev) => !prev)}
                className={`inline-flex items-center justify-center rounded-lg border h-8 w-8 text-sm transition cursor-pointer shadow-2xs ${showMoreMenu
                  ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                title="ตัวเลือกเพิ่มเติม"
              >
                <MoreVertical className="h-4 w-4" />
              </button>

              {showMoreMenu && (
                <div className="absolute right-0 mt-2 w-48 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 py-1.5 text-sm shadow-lg z-50 animate-in fade-in zoom-in-95">
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreMenu(false)
                      navigate(`/quotations/new?duplicate_from=${quotation.id}`)
                    }}
                    className="w-full flex items-center gap-2 px-3.5 py-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 transition cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5 text-slate-500" />
                    <span>ทำสำเนาใบเสนอราคา</span>
                  </button>
                  <div className="my-1 border-t border-slate-100 dark:border-slate-700" />
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreMenu(false)
                      setShowCancelDialog(true)
                    }}
                    className="w-full flex items-center gap-2 px-3.5 py-2 text-left text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition cursor-pointer font-semibold"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>ยกเลิกใบเสนอราคา</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreMenu(false)
                      handleDelete()
                    }}
                    disabled={deleting}
                    className="w-full flex items-center gap-2 px-3.5 py-2 text-left text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition cursor-pointer font-semibold"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
                    <span>ลบใบเสนอราคา</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ชั้นที่ 2: ข้อมูลลูกค้าและเงื่อนไข รวมไว้ที่เดียว */}
        <div className="grid grid-cols-2 gap-x-5 gap-y-2 border-t border-slate-200 pt-2 text-sm dark:border-slate-700 md:grid-cols-4 xl:grid-cols-6">
          <Info label="ลูกค้า" className="col-span-2">
              <span className="font-bold text-slate-900 dark:text-white">{quotation.customer_name}</span>
              {renamed && (
                <p className="no-print mt-1 text-xs text-amber-700 dark:text-amber-400">
                  {renamed.customer ? (
                    <>
                      ชื่อปัจจุบันในทะเบียน: &quot;{renamed.customer.customer_name}&quot;{' '}
                      <button
                        type="button"
                        onClick={handleUseLatestCustomer}
                        disabled={updatingCustomer}
                        className="font-semibold underline cursor-pointer disabled:opacity-50"
                      >
                        ใช้ข้อมูลล่าสุด
                      </button>
                    </>
                  ) : (
                    <>
                      ไม่พบชื่อนี้ในทะเบียนลูกค้า{' '}
                      <Link to={`/quotations/${quotation.id}/edit`} className="font-semibold underline">
                        แก้ไขใบเพื่อเลือกลูกค้า
                      </Link>
                    </>
                  )}
                </p>
              )}
          </Info>
          <Info label="เลขผู้เสียภาษี / สาขา">
            <span className="tabular-nums">{quotation.customer_tax_id || '-'}</span> · {quotation.customer_branch || 'สำนักงานใหญ่'}
          </Info>
          <Info label="โครงการ">
            {quotation.projects ? (
              <Link to={`/projects/${quotation.projects.id}`} className="text-sky-700 dark:text-sky-400 hover:underline">
                [{quotation.projects.project_code}] {quotation.projects.project_name}
              </Link>
            ) : (
              'งานขายทั่วไป'
            )}
          </Info>
          <Info label="ที่อยู่ออกเอกสาร" className="col-span-2">
            <span className="font-normal">
              {[quotation.customer_address, quotation.customer_postal_code].filter(Boolean).join(' ') || '-'}
            </span>
          </Info>
          <Info label="วันที่ออก">
            <span className="tabular-nums">{quotation.issue_date ? new Date(quotation.issue_date).toLocaleDateString('th-TH') : '-'}</span>
          </Info>
          <Info label={`ยืนราคา ${quotation.validity_days || 30} วัน ถึง`}>
            <span className="tabular-nums">{quotation.expiry_date ? new Date(quotation.expiry_date).toLocaleDateString('th-TH') : '-'}</span>
          </Info>
          <Info label="ผู้เสนอราคา / ผู้ออกใบ">
            {[...new Set([quotation.sales_person, quotation.issued_by_name].filter(Boolean))].join(' / ') || '-'}
          </Info>
          <Info label="BOQ / เลขอ้างอิง">
            {sourceBoq ? (
              <Link to={`/boq/${sourceBoq.id}`} className="text-sky-700 dark:text-sky-400 hover:underline">{sourceBoq.boq_no}</Link>
            ) : (
              quotation.ref_no || '-'
            )}
          </Info>
          <Info label="คลังจ่ายพัสดุ">{quotation.warehouse_name || 'สโตร์หลัก'}</Info>
          <Info label={flow.latestInvoice ? 'การคิดภาษี (ล็อก: ออกใบแจ้งหนี้แล้ว)' : 'การคิดภาษี'}>
            <select
              aria-label="การคิดภาษี"
              value={inferQuotationTaxType(quotation)}
              disabled={updatingVat || Boolean(flow.latestInvoice)}
              onChange={(e) => handleTaxTypeChange(e.target.value)}
              className="h-7 w-full max-w-[190px] rounded-lg border border-slate-300 bg-white px-2 text-sm dark:border-slate-600 dark:bg-slate-800 disabled:opacity-60 cursor-pointer disabled:cursor-not-allowed"
            >
              <option value="vat_excluded">มี VAT แยก +7%</option>
              <option value="vat_included">มี VAT รวม 7% แล้ว</option>
              <option value="vat_exempt">ไม่มี VAT</option>
            </select>
          </Info>
        </div>
      </div>

      {/* แจ้งเตือนภายในเมื่อราคาหลังหักส่วนลดต่ำกว่าต้นทุนรวม */}
      {isBelowCost && (
        <div role="alert" className="no-print flex items-center gap-2 rounded-xl border border-amber-400 bg-amber-50 px-4 py-2 text-sm font-semibold text-rose-700 dark:border-amber-600 dark:bg-amber-950/40 dark:text-rose-300">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            ราคาหลังหักส่วนลด {baht(effectiveAfterDiscount)} บ. ต่ำกว่าต้นทุนรวม {baht(computedTotalCost)} บ. ขาดทุน {baht(belowCostAmount)} บ. (เห็นเฉพาะภายใน)
          </span>
        </div>
      )}

      {/* 2. ผังลำดับขั้นตอนการทำงาน (ใช้ร่วมกับหน้า PR / PO) */}
      <DocumentChain
        steps={chainSteps}
        actions={chainActions}
        linkSuffix={fromQtQuery}
        linkState={fromQtState}
      />

      <QuotationInstallmentsPanel
        quotation={quotation}
        // /sales/billing/new is guarded to these roles (src/lib/roles.js): hide a link others cannot open
        canBill={canBillQuotation(quotation) && can(profile?.role, 'sales_docs')}
      />

      {/* 5. ตารางรายการสินค้าและบริการ (Itemized Table + เช็กสต็อกภายใน) */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden space-y-0">
        {/* แถบสรุปสต็อกแบบกะทัดรัด (1 บรรทัดชัดเจน — ไม่ซ้ำซ้อนกับผังขั้นตอนด้านบน) */}
        {items.length > 0 && (
          <div className="bg-slate-50/80 dark:bg-slate-900/90 px-4 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="mr-2 text-sm font-bold text-slate-900 dark:text-white">รายการสินค้าและบริการ ({items.length})</h2>
              <span className="text-slate-500 dark:text-slate-400">สต็อก:</span>
              <span className="rounded bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 text-emerald-800 dark:text-emerald-300 font-bold">
                พร้อมเบิก {stockSummary.enoughCount}
              </span>
              {stockSummary.partialCount > 0 && (
                <span className="rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-2 py-0.5 text-amber-800 dark:text-amber-300 font-bold">
                  มีบางส่วน {stockSummary.partialCount}
                </span>
              )}
              {(stockSummary.outOfStockCount + stockSummary.notInInventoryCount) > 0 && (
                <span className="rounded bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-2 py-0.5 text-rose-800 dark:text-rose-300 font-bold">
                  ขาด/หมด {stockSummary.outOfStockCount + stockSummary.notInInventoryCount}
                </span>
              )}
              {stockSummary.serviceCount > 0 && (
                <span className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-slate-600 dark:text-slate-400">
                  ค่าแรง/บริการ {stockSummary.serviceCount}
                </span>
              )}
              {deliveryProgress.isPartialDelivered && (
                <span className="inline-flex items-center gap-1 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 px-2 py-0.5 text-amber-900 dark:text-amber-300 font-bold">
                  <AlertTriangle className="h-3 w-3 text-amber-600 shrink-0" />
                  <span>
                    ส่งแล้ว {formatIntQty(deliveryProgress.totalIssued)}/{formatIntQty(deliveryProgress.totalOrdered)} · ยังค้างส่งอีก {formatIntQty(deliveryProgress.totalRemaining)} (ต้องส่ง!)
                  </span>
                </span>
              )}
              {!isCustomerApproved && (
                <span className="text-amber-700 dark:text-amber-300 font-semibold">
                  · รอลูกค้าอนุมัติ (ขั้นที่ 3) ก่อนเบิก
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowBackorderModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-300 dark:border-sky-700 bg-white dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-slate-700/60 px-2.5 py-1 text-xs font-semibold text-sky-800 dark:text-sky-300 shadow-2xs transition cursor-pointer"
            >
              <Truck className="h-3.5 w-3.5 text-sky-600" />
              <span>ดูใบส่งมอบ &amp; รายการค้างส่ง</span>
            </button>
          </div>
        )}

        {(() => {
          const isProject = resolveQuotationType(quotation) === 'project'
          const groups = isProject
            ? groupLinesByCategory(items)
            : [{ category: null, rows: items.map((item, idx) => ({ item, idx })) }]
          const hasCategories = groups.some((g) => g.category)
          const renderRow = ({ item: it, idx }, no) => {
                  const hidden = isProject && Boolean(it.print_hidden)
                  const stock = stockRows[idx]
                  const projectQuery = quotation.project_id ? `&project_id=${quotation.project_id}` : ''
                  const issuedQty = Number(alreadyIssuedQtyByItemId.get(stock?.itemId) || 0)
                  const remainingToIssue = Math.max(0, Number(it.quantity || 0) - issuedQty)
                  const isItemFullyIssued = issuedQty >= Number(it.quantity || 0) && Number(it.quantity || 0) > 0
                  const issueQtyCap = Math.min(remainingToIssue, Math.floor(stock?.issueQty || 0))
                  const issueUrl = stock?.itemId && issueQtyCap > 0
                    ? `/store/issue/new?item_id=${stock.itemId}&qty=${Math.max(1, issueQtyCap)}&quotation_id=${quotation.id}&target=customer${projectQuery}&from_qt=${quotation.id}&from_qt_no=${encodeURIComponent(quotation.quotation_no)}`
                    : ''

                  return (
                    <tr key={it.id || idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition">
                      <td className="px-3 py-2 text-center text-sm font-mono text-slate-400">{no}</td>
                      <td className="px-3 py-2">
                        <div className={`font-bold text-slate-900 dark:text-white ${hidden ? 'opacity-50' : ''}`}>{it.item_name}</div>
                        {hidden && (
                          <span className="no-print mt-1 inline-flex items-center gap-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                            <EyeOff className="h-3 w-3" /> ลูกค้าไม่เห็นในใบพิมพ์
                          </span>
                        )}
                        {it.description && (
                          <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 whitespace-pre-line">
                            {it.description}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-slate-900 dark:text-white">
                        {formatIntQty(it.quantity)}
                      </td>
                      <td className="px-3 py-2 text-center text-sm text-slate-500 dark:text-slate-400">
                        {it.unit || 'หน่วย'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-700 dark:text-slate-300">
                        <div>{baht(it.unit_price || 0)}</div>
                        {Number(it.base_cost || 0) > 0 && (
                          <div className="no-print text-xs text-amber-700 dark:text-amber-400 font-semibold">
                            ทุน {baht(it.base_cost)}
                          </div>
                        )}
                      </td>
                      {showPerItemDiscountCol && (
                        <td className="px-3 py-2 text-right text-sm">
                          {Number(it.discount_percent || 0) > 0 ? (
                            <span className="text-rose-600 dark:text-rose-400 font-bold">{it.discount_percent}%</span>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                      )}
                      <td className="px-3 py-2 text-right font-mono font-bold text-slate-900 dark:text-white">
                        {baht(it.total_amount || 0)}
                      </td>
                      <td className="px-3 py-2 text-right text-sm no-print">
                        {isItemFullyIssued ? (
                          <div className="flex flex-col items-end gap-1">
                            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 dark:bg-emerald-950/80 border border-emerald-300 dark:border-emerald-700 px-2.5 py-0.5 text-xs font-bold text-emerald-800 dark:text-emerald-200">
                              <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                              <span>ส่งมอบครบ ({formatIntQty(issuedQty)}/{formatIntQty(it.quantity)})</span>
                            </span>
                            <span className="text-xs text-slate-400 font-medium">
                              {flow.activeIssues.length > 1
                                ? `แบ่งจ่าย ${flow.activeIssues.length} รอบ · ล็อกไม่ให้เบิกซ้ำ`
                                : 'ล็อกไม่ให้เบิกซ้ำ'}
                            </span>
                            {renderLotSourceChips(stock.itemId)}
                          </div>
                        ) : stock?.status === 'service' ? (
                          <span className="text-xs text-slate-400 dark:text-slate-500">
                            ค่าแรง/บริการ (ข้ามเช็ก)
                          </span>
                        ) : stock?.status === 'enough' ? (
                          <div className="flex flex-col items-end gap-1">
                            {issuedQty > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 px-2.5 py-0.5 text-xs font-bold text-amber-900 dark:text-amber-300">
                                <AlertTriangle className="h-3 w-3 text-amber-600 shrink-0" />
                                <span>ส่งแล้ว {formatIntQty(issuedQty)}/{formatIntQty(it.quantity)} · ยังค้างส่ง {formatIntQty(remainingToIssue)} (ต้องส่ง!)</span>
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 px-2.5 py-0.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>พร้อมเบิก (มี {formatIntQty(stock.inStock)})</span>
                            </span>
                            {isCustomerApproved && userCanIssueStock && issueUrl && (
                              <Link
                                to={issueUrl}
                                className="text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                              >
                                <ArrowUpFromLine className="h-3 w-3" />
                                <span>เบิกจ่าย ({formatIntQty(issueQtyCap)}) →</span>
                              </Link>
                            )}
                            {renderLotSourceChips(stock.itemId)}
                          </div>
                        ) : stock?.status === 'partial' ? (
                          <div className="flex flex-col items-end gap-1">
                            {issuedQty > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 px-2.5 py-0.5 text-xs font-bold text-amber-900 dark:text-amber-300">
                                <AlertTriangle className="h-3 w-3 text-amber-600 shrink-0" />
                                <span>ส่งแล้ว {formatIntQty(issuedQty)}/{formatIntQty(it.quantity)} · ยังค้างส่ง {formatIntQty(remainingToIssue)} (ต้องส่ง!)</span>
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 px-2.5 py-0.5 text-xs font-bold text-amber-800 dark:text-amber-300">
                              <AlertTriangle className="h-3 w-3" />
                              <span>มี {formatIntQty(stock.inStock)} / ขาด {formatIntQty(stock.shortfall)}</span>
                            </span>
                            <div className="flex items-center gap-2 text-xs">
                              {isCustomerApproved && userCanIssueStock && issueUrl && (
                                <Link
                                  to={issueUrl}
                                  className="font-bold text-emerald-700 dark:text-emerald-400 hover:underline"
                                >
                                  เบิก {formatIntQty(issueQtyCap)}
                                </Link>
                              )}
                              {renderShortfallOrderLink(it.item_name, stock.shortfall, 'text-amber-800 dark:text-amber-300')}
                            </div>
                            {renderLotSourceChips(stock.itemId)}
                          </div>
                        ) : (
                          <div className="flex flex-col items-end gap-1">
                            {issuedQty > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 px-2.5 py-0.5 text-xs font-bold text-amber-900 dark:text-amber-300">
                                <AlertTriangle className="h-3 w-3 text-amber-600 shrink-0" />
                                <span>ส่งแล้ว {formatIntQty(issuedQty)}/{formatIntQty(it.quantity)} · ยังค้างส่ง {formatIntQty(remainingToIssue)} (ต้องส่ง!)</span>
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-2.5 py-0.5 text-xs font-bold text-rose-700 dark:text-rose-300">
                              <AlertCircle className="h-3 w-3" />
                              <span>
                                {stock?.status === 'not_in_inventory'
                                  ? `ไม่มีในคลัง (ขาด ${formatIntQty(stock?.shortfall || 0)})`
                                  : `ของหมด (ขาด ${formatIntQty(stock?.shortfall || 0)})`}
                              </span>
                            </span>
                            {renderShortfallOrderLink(it.item_name, stock?.shortfall || 0, 'text-rose-700 dark:text-rose-400')}
                          </div>
                        )}
                      </td>
                    </tr>
                  )
          }
          const renderTable = (rows) => (
            <div className="overflow-x-auto">
              <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-300">
              <thead className="erp-thead">
                <tr>
                  <th className="px-3 py-2 text-center w-12">#</th>
                  <th className="px-3 py-2 min-w-[200px]">ชื่อสินค้า / สเปกวิศวกรรม</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">จำนวน</th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">หน่วย</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">ราคาขาย/หน่วย</th>
                  {showPerItemDiscountCol && <th className="px-3 py-2 text-right whitespace-nowrap">ส่วนลด (%)</th>}
                  <th className="px-3 py-2 text-right whitespace-nowrap">ราคารวม ({quotation.currency || 'THB'})</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap no-print">เช็กสต็อกภายใน</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((row, i) => renderRow(row, i + 1))}
              </tbody>
              </table>
            </div>
          )
          if (!hasCategories) return renderTable(groups.flatMap((g) => g.rows))
          return (
            <div className="space-y-3 p-3">
              {groups.map(({ category, rows }, groupIdx) => {
                const key = category ?? ''
                return (
                  <CategoryCard
                    key={key}
                    no={groupIdx + 1}
                    name={category || 'รายการอื่นๆ'}
                    count={rows.length}
                    total={rows.reduce((sum, r) => sum + Number(r.item.total_amount || 0), 0)}
                    open={!closedCards[key]}
                    onToggle={() => setClosedCards((prev) => ({ ...prev, [key]: !prev[key] }))}
                  >
                    {renderTable(rows)}
                  </CategoryCard>
                )
              })}
            </div>
          )
        })()}

        {/* สรุปการเงินระดับบริหาร (Financial Summary Calculation Panel) */}
        <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-4 py-3">
          <div className="max-w-md ml-auto space-y-1.5 text-sm">
            {computedTotalCost > 0 && (
              <div className="no-print flex justify-between text-amber-800 dark:text-amber-300 pb-2 border-b border-slate-200 dark:border-slate-700">
                <span>
                  ต้นทุนรวมภายใน{hasOwnLineProfit ? ' (กำไรกำหนดรายแถว)' : Number(quotation.markup_percent || 0) > 0 ? ` (Markup +${quotation.markup_percent}%)` : ''}:
                </span>
                <span className="font-mono font-bold">
                  {baht(computedTotalCost)} {quotation.currency || 'THB'}
                </span>
              </div>
            )}
            <div className="flex justify-between text-slate-600 dark:text-slate-300">
              <span>รวมเป็นเงิน (Subtotal):</span>
              <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                {baht(quotation.subtotal || 0)} {quotation.currency || 'THB'}
              </span>
            </div>
            {Number(quotation.discount_amount || 0) > 0 && qtType !== QUOTATION_TYPES.PROJECT && (
              <div className="flex justify-between text-rose-600 dark:text-rose-400">
                <span>ส่วนลดรวม (Total Discount):</span>
                <span className="font-mono font-bold">-{baht(quotation.discount_amount || 0)} {quotation.currency || 'THB'}</span>
              </div>
            )}
            {(() => {
              const qtTaxType = inferQuotationTaxType(quotation)
              const vatRateDisp = qtTaxType === 'vat_exempt' ? 0 : (quotation.vat_rate ?? 7)
              return (
                <>
                  <div className="flex justify-between font-bold text-slate-800 dark:text-slate-100 border-t border-slate-200 dark:border-slate-700 pt-2">
                    <span>{qtTaxType === 'vat_included' ? 'ราคาหลังหักส่วนลด (รวม VAT):' : 'ราคาหลังหักส่วนลด:'}</span>
                    <span className="font-mono">{baht(quotation.after_discount ?? quotation.subtotal ?? 0)} {quotation.currency || 'THB'}</span>
                  </div>
                  <div className="flex justify-between text-slate-600 dark:text-slate-300">
                    <span>ภาษีมูลค่าเพิ่ม (VAT {vatRateDisp}%{qtTaxType === 'vat_included' ? ' รวมในยอด' : ''}):</span>
                    <span className="font-mono text-emerald-600 dark:text-emerald-400 font-bold">
                      {qtTaxType === 'vat_included' ? '' : '+'}{baht(quotation.vat_amount || 0)} {quotation.currency || 'THB'}
                    </span>
                  </div>
                </>
              )
            })()}
            {Number(quotation.wht_amount || 0) > 0 && (
              <div className="flex justify-between text-amber-700 dark:text-amber-400 font-semibold">
                <span>หักภาษี ณ ที่จ่าย ({quotation.wht_rate}%):</span>
                <span className="font-mono font-bold">{baht(quotation.wht_amount || 0)} {quotation.currency || 'THB'}</span>
              </div>
            )}
            <div className="border-t-2 border-sky-400 dark:border-sky-600 pt-2 flex justify-between items-center text-sm font-extrabold text-sky-950 dark:text-sky-300">
              <span className="text-base">ยอดเงินรวมทั้งสิ้น (Grand Total):</span>
              <span className="text-xl text-sky-800 dark:text-sky-300 font-mono font-black">
                {baht(quotation.grand_total || 0)} {quotation.currency || 'THB'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 6. หมายเหตุ ลายเซ็น และไฟล์แนบ: แสดงเฉพาะที่มีข้อมูล */}
      {(quotation.customer_notes || quotation.internal_notes || quotation.signature_url || quotation.attachment_url) && (
        <div className={`${CARD} grid grid-cols-1 gap-x-5 gap-y-3 p-3 text-sm md:grid-cols-2`}>
          {quotation.customer_notes && (
            <Info label="หมายเหตุที่แสดงให้ลูกค้าเห็น">
              <p className="whitespace-pre-line font-normal">{quotation.customer_notes}</p>
            </Info>
          )}
          {quotation.internal_notes && (
            <Info label="โน้ตภายใน (ทีมงานเห็นเท่านั้น)">
              <p className="whitespace-pre-line font-normal text-amber-900 dark:text-amber-300">{quotation.internal_notes}</p>
            </Info>
          )}
          {quotation.signature_url && (
            <Info label="ลายเซ็นและตราประทับ">
              <R2Image fileKey={quotation.signature_url} alt="ลายเซ็น" className="max-h-20 max-w-full object-contain" />
            </Info>
          )}
          {quotation.attachment_url && (
            <Info label="ไฟล์แนบ">
              <button
                type="button"
                onClick={() => openFile(quotation.attachment_url)}
                className="inline-flex items-center gap-1.5 text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
              >
                <Paperclip className="h-4 w-4 shrink-0" /> เปิด / ดาวน์โหลดไฟล์แนบ
              </button>
            </Info>
          )}
        </div>
      )}

      {/* Print PDF Modal */}
      {showPrintModal && (
        <QuotationPrintModal
          quotation={quotation}
          items={items}
          onClose={() => setShowPrintModal(false)}
          onChangeTaxType={flow.latestInvoice ? null : handleTaxTypeChange}
          updatingVat={updatingVat}
        />
      )}

      {showDeliveryNotes && (
        <DeliveryNotesModal quotation={quotation} items={items} onClose={() => setShowDeliveryNotes(false)} />
      )}

      {/* Customer PO Print & View Modal */}
      {showCustomerPoDoc && (
        <CustomerPoPrintModal
          quotation={quotation}
          items={items}
          onClose={() => setShowCustomerPoDoc(false)}
          onEdit={() => {
            setShowCustomerPoDoc(false)
            openPoModal()
          }}
        />
      )}

      {showCancelDialog && (
        <CancelDocDialog
          docType="QT"
          docId={quotation.id}
          onClose={() => setShowCancelDialog(false)}
          onDone={() => {
            setShowCancelDialog(false)
            fetchDetail()
          }}
        />
      )}

      {/* Customer Approval Modal (Shared Component) */}
      {showPoModal && (
        <CustomerPoModal
          quotation={quotation}
          items={items}
          inventoryItems={inventoryItems}
          alreadyIssuedQtyByItemId={alreadyIssuedQtyByItemId}
          onClose={() => setShowPoModal(false)}
          onSuccess={async (updatedQt, invoiceMsg = '') => {
            setQuotation(updatedQt)
            await refreshLinkedDocs(updatedQt)
            const [invRes, lotsRes] = await Promise.all([
              fetchAll(() => supabase.from('inventory_items').select('id, item_code, item_name, unit, qty_on_hand, avg_unit_cost')),
              supabase.from('stock_lots').select('item_id, qty_remaining, source_project_id, projects(project_code, project_name)').gt('qty_remaining', 0),
            ])
            if (invRes.data) setInventoryItems(invRes.data)
            if (lotsRes.data) setStockLots(lotsRes.data)
            toast(`บันทึกการอนุมัติใบเสนอราคาเรียบร้อยแล้ว (สถานะ: ลูกค้าอนุมัติ)${invoiceMsg}`)
          }}
        />
      )}

      {/* Quick In-Place PO Goods Receipt & Auto-Deliver Modal (เชื่อมโยงจัดซื้อ -> สโตร์ -> ขาย ในคลิกเดียว) */}
      {receivingPoModal && (
        <Modal onClose={() => !receivingPoBusy && setReceivingPoModal(null)} size="sm" dismissOnBackdrop className="relative overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 p-3 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-white">
                <div className="flex items-center gap-2 min-w-0">
                    <PackageCheck className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
                    <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                      รับของเข้าสโตร์{userCanIssueStock && ' & ส่งมอบ'} ({receivingPoModal.po_no})
                    </span>
                </div>
                <button
                  type="button"
                  onClick={() => setReceivingPoModal(null)}
                  disabled={receivingPoBusy}
                  className="rounded-full p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition cursor-pointer disabled:opacity-50"
                  title="ปิด"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleConfirmQuickReceive} className="p-6 space-y-3 max-h-[80vh] overflow-y-auto text-sm">
                {receivingPoError && (
                  <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{receivingPoError}</span>
                  </div>
                )}

                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3 space-y-2">
                  <div className="font-bold text-slate-800 dark:text-slate-100">
                    รายการสินค้าตาม {receivingPoModal.po_no}
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-700">
                    {receivePoItems.map((pi) => {
                      const remain = Math.max(0, Number(pi.quantity || 0) - Number(pi.qty_received || 0))
                      return (
                        <div key={pi.id} className="py-2 flex items-center justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-slate-900 dark:text-white truncate">{pi.item_name}</div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              สั่ง {formatIntQty(pi.quantity)} {pi.unit} · รับแล้ว {formatIntQty(pi.qty_received)} · ค้างรับ {formatIntQty(remain)}
                            </div>
                          </div>
                          <div className="w-24 shrink-0">
                            <input
                              type="number"
                              min="0"
                              max={remain}
                              step="1"
                              disabled={remain <= 0}
                              value={receiveQtyMap[pi.id] ?? ''}
                              onChange={(e) => setReceiveQtyMap({ ...receiveQtyMap, [pi.id]: e.target.value })}
                              className="w-full h-8 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 text-right font-mono font-bold text-slate-900 dark:text-white"
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {userCanIssueStock && (
                <label className="flex items-start gap-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 p-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoIssueAfterReceive}
                    onChange={(e) => setAutoIssueAfterReceive(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                  />
                  <div className="text-emerald-900 dark:text-emerald-200">
                    <div className="font-bold">รับเข้าสโตร์แล้ว เบิกจ่ายส่งมอบลูกค้าทันที (รวมครบ 100%)</div>
                    <div className="text-xs opacity-80">
                      ระบบจะรับเข้าสโตร์ (ออก RI + ลงบัญชี GL/AP) แล้วตัดจ่ายให้ลูกค้าตาม {quotation.quotation_no} ในคลิกเดียว
                    </div>
                  </div>
                </label>
                )}

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setReceivingPoModal(null)}
                    disabled={receivingPoBusy}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    disabled={receivingPoBusy}
                    className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white px-5 py-2 font-semibold shadow-sm transition cursor-pointer disabled:opacity-50"
                  >
                    {receivingPoBusy
                      ? 'กำลังดำเนินการ...'
                      : autoIssueAfterReceive && userCanIssueStock
                        ? 'ยืนยันรับเข้าสโตร์ & ส่งมอบลูกค้า'
                        : 'ยืนยันรับเข้าสโตร์ (RI)'}
                  </button>
                </div>
              </form>
        </Modal>
      )}

          {/* Backorder & Delivery Tracking Modal */}
          {showBackorderModal && (
            <BackorderNoticeModal
              quotation={quotation}
              items={items}
              stockRows={stockRows}
              onClose={() => setShowBackorderModal(false)}
            />
          )}
        </div>
      )
      }

