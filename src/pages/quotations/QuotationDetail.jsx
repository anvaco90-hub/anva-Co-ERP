import { toast } from '../../lib/toast'
import { confirmDialog, confirmDanger } from '../../lib/confirmDialog'
import { useEffect, useState, useRef, useMemo } from 'react'
import { useParams, Link, useNavigate } from 'react-router-dom'
import {
  FileText, Send, CheckCircle2, ShoppingCart, Truck, FileCheck, Printer,
  Edit3, Trash2, ExternalLink, X, Building2, User, FolderGit2,
  Calendar, AlertCircle, AlertTriangle, Eye, Plus, Check,
  ArrowLeft, ArrowUpFromLine, Clock, Package, PackageCheck, Paperclip, ReceiptText,
  Warehouse, FileSpreadsheet, MapPin, MoreVertical, Copy
} from 'lucide-react'
import { supabase, fetchAll } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { can } from '../../lib/permissions'
import { baht } from '../../lib/projects'
import { QUOTATION_TYPES, inferQuotationTaxType, round2 } from '../../lib/tax'
import { fetchQuotationLinkedDocs } from '../../lib/salesBilling'
import { computeQuotationWorkflow, getCustomerApprovalDisplay } from '../../lib/salesFlowUtils'
import {
  canCreatePrFromQuotation,
  checkQuotationStock,
  summarizeQuotationStock,
  summarizeItemLotSources,
  buildIssuedQtyByItemId,
  buildShortfallPrItems,
  summarizeQuotationPrCoverage,
  isServiceOrLaborItem,
  executeQuotationDirectStockIssue,
} from '../../lib/quotationStockCheck'
import { buildReceivePayloadItems } from '../../lib/goodsReceiptUtils'
import { executePoGoodsReceipt } from '../../lib/goodsReceiptAccounting'
import { buildQuotationTaxUpdatePayload, resolveQuotationType } from '../../lib/quotationPrintUtils'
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
import BackorderNoticeModal from '../../components/quotations/BackorderNoticeModal'
import {
  CompactProcurementSteps,
  computeProcurementFlow,
} from '../../components/purchasing/ProcurementWorkflowStepper'

const STATUS_MAP = {
  draft: { label: 'ฉบับร่าง (Draft)', color: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700' },
  sent: { label: 'ส่งลูกค้าแล้ว (Sent)', color: 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800' },
  approved: { label: 'ลูกค้าอนุมัติ (Approved)', color: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800' },
  rejected: { label: 'ปฏิเสธ (Rejected)', color: 'bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800' },
  expired: { label: 'หมดอายุ (Expired)', color: 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800' },
}

export default function QuotationDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { profile } = useAuth()

  const [quotation, setQuotation] = useState(null)
  const [items, setItems] = useState([])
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
          .select('*, projects(id, project_code, project_name)')
          .eq('id', id)
          .single(),
        supabase
          .from('quotation_items')
          .select('*')
          .eq('quotation_id', id)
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
  }, [id])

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
  const alreadyIssuedQtyByItemId = useMemo(
    () => buildIssuedQtyByItemId(linkedDocs.issues || []),
    [linkedDocs.issues]
  )

  const stockRows = useMemo(
    () => checkQuotationStock(items, inventoryItems, alreadyIssuedQtyByItemId),
    [items, inventoryItems, alreadyIssuedQtyByItemId]
  )
  const stockSummary = useMemo(() => summarizeQuotationStock(stockRows), [stockRows])
  const lotSourcesByItem = useMemo(() => summarizeItemLotSources(stockLots), [stockLots])
  const prCoverage = useMemo(() => {
    const shortfallItems = buildShortfallPrItems({
      quotation: quotation || {},
      quotationItems: items,
      boqItems: [],
      inventoryItems,
      alreadyIssuedQtyByItemId,
      mode: 'cost_baseline',
    })
    const activePoList = (linkedDocs.pos || []).filter(
      (p) => p && !['cancelled', 'ยกเลิก'].includes(String(p.status || '').trim().toLowerCase())
    )
    const poPrIds = new Set(activePoList.map((po) => po.pr_id).filter(Boolean))
    const activePrList = (linkedDocs.prs || []).filter(
      (p) =>
        p &&
        !['cancelled', 'ยกเลิก'].includes(String(p.status || '').trim().toLowerCase()) &&
        !poPrIds.has(p.id)
    )
    const existingOrderedItems = [
      ...activePoList.flatMap((po) =>
        (po.purchase_order_items || []).map((pi) => ({
          ...pi,
          pr_no: po.po_no,
        }))
      ),
      ...activePrList.flatMap((pr) =>
        (pr.purchase_requisition_items || []).map((pi) => ({
          ...pi,
          pr_no: pr.pr_no,
        }))
      ),
    ]
    return summarizeQuotationPrCoverage(shortfallItems, existingOrderedItems)
  }, [quotation, items, inventoryItems, linkedDocs.prs, linkedDocs.pos, alreadyIssuedQtyByItemId])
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
          <p className="text-xs font-semibold">กำลังโหลดข้อมูลใบเสนอราคา...</p>
        </div>
      </div>
    )
  }

  if (!quotation) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center text-slate-500 dark:text-slate-400">
        <p className="text-lg font-bold text-slate-900 dark:text-white">ไม่พบข้อมูลใบเสนอราคา</p>
        <Link to="/quotations" className="mt-4 inline-block text-xs font-bold text-sky-600 dark:text-sky-400 hover:underline">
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
  // ตรวจสอบว่าสินค้าที่ขาดสต็อกทั้งหมดได้รับการเปิด PO หรือ PR ครอบคลุมแล้วหรือไม่ (One-Shot Ordering Guard)
  const isShortageCovered =
    stockSummary.shortageCount > 0 &&
    prCoverage.uncoveredCount === 0 &&
    (flow.activePRs.length > 0 || flow.activePOs.length > 0)
  const linkedProcurementFlow =
    flow.activePRs.length > 0 || flow.activePOs.length > 0
      ? computeProcurementFlow({
        mode: flow.latestPR ? 'pr' : 'po',
        pr: flow.latestPR,
        po: flow.latestPO,
        linkedPos: flow.activePOs,
      })
      : null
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
  const canOpenPr = canCreatePrFromQuotation(quotation)
  const isProductMode = qtType === QUOTATION_TYPES.PRODUCT
  const showPerItemDiscountCol =
    isProductMode &&
    (quotation.discount_mode === 'per_item' ||
      items.some((it) => Number(it.discount_percent || 0) > 0))
  const itemBaseCostSum = round2(
    items.reduce((s, it) => s + Number(it.base_cost || 0) * (Number(it.quantity) || 0), 0)
  )
  const computedTotalCost =
    itemBaseCostSum > 0 ? itemBaseCostSum : round2(quotation.total_cost || 0)
  const effectiveAfterDiscount = round2(
    quotation.after_discount ?? Math.max(0, Number(quotation.subtotal || 0) - Number(quotation.discount_amount || 0))
  )
  const isBelowCost = computedTotalCost > 0 && effectiveAfterDiscount < computedTotalCost
  const belowCostAmount = isBelowCost ? round2(computedTotalCost - effectiveAfterDiscount) : 0

  // สรุปยอดส่งมอบสินค้ารวม (ระบุชัดเจนเมื่อจ่ายไปบางส่วน / แบ่งจ่ายหลายรอบ)
  const deliveryProgress = (() => {
    let totalOrdered = 0
    let totalIssued = 0
    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx]
      const stock = stockRows[idx]
      if (!stock || stock.status === 'service') continue
      const ord = Math.max(0, Number(it?.quantity || 0))
      const iss = Math.min(ord, Number(stock.alreadyIssued || 0))
      totalOrdered += ord
      totalIssued += iss
    }
    const totalRemaining = Math.max(0, round2(totalOrdered - totalIssued))
    return {
      totalOrdered: round2(totalOrdered),
      totalIssued: round2(totalIssued),
      totalRemaining,
      isPartialDelivered: totalIssued > 0 && totalRemaining > 0,
      isSplitDeliveryDone: allItemsFullyIssued && flow.activeIssues.length > 1,
    }
  })()

  const renderLotSourceChips = (itemId) => {
    const lots = itemId ? lotSourcesByItem[itemId] : null
    if (!lots || lots.length === 0) return null
    return (
      <div className="flex flex-wrap justify-end gap-1 mt-0.5">
        {lots.map((lot, lIdx) => (
          <span
            key={lot.projectId || `central-${lIdx}`}
            className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium border ${lot.isCentral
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

  const poShortfallUrl = `/purchasing/po/new?quotation_id=${quotation.id}&shortfall_only=1&from_qt=${quotation.id}&from_qt_no=${encodeURIComponent(quotation.quotation_no)}`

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
          className="text-[11px] font-bold font-mono text-sky-700 dark:text-sky-300 hover:underline"
        >
          สั่งแล้ว: {rowCov.prNos.join(', ')} →
        </Link>
      ) : (
        <span className="text-[11px] font-bold font-mono text-sky-700 dark:text-sky-300">
          สั่งแล้ว: {rowCov.prNos.join(', ')}
        </span>
      )
    }
    if (!canOpenPr) return null
    return (
      <Link
        to={poShortfallUrl}
        state={{ fromQuotationId: quotation.id, fromQuotationNo: quotation.quotation_no }}
        className={`text-[11px] font-bold hover:underline ${colorCls}`}
      >
        {rowCov.requestedQty > 0
          ? `เปิด PO เพิ่ม (${formatIntQty(rowCov.uncoveredQty)}) →`
          : `เปิด PO ขาด ${formatIntQty(shortfallQty)} →`}
      </Link>
    )
  }

  return (
    <div className="w-full space-y-6 pb-16">
      {/* 1. Header Card (Modern ERP Clean Design) */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 text-slate-900 dark:text-slate-100 shadow-xs space-y-4">
        {/* ชั้นที่ 1: ส่วนหัวเรื่อง + ป้ายกำกับ (ซ้าย) และ แถบเครื่องมือคำสั่ง Action Toolbar (ขวา) */}
        <div className="flex flex-col xl:flex-row xl:items-start xl:justify-between gap-4">
          {/* ข้อมูลหัวเรื่อง รหัส และป้ายสถานะ */}
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 shrink-0 mt-0.5">
              <ReceiptText className="h-5 w-5" />
            </div>
            <div className="min-w-0 space-y-1.5">
              {/* แถบป้ายกำกับด้านบน (Badge Row) */}
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  ใบเสนอราคา
                </span>
                <span className={`inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-full border whitespace-nowrap ${typeMeta.badgeCls}`}>
                  {typeMeta.label}
                </span>
                <span className={`inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-full border shadow-2xs whitespace-nowrap ${statusInfo.color}`}>
                  {statusInfo.label}
                </span>
                {quotation.customer_po_no && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-medium rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 whitespace-nowrap">
                    <FileCheck className="h-3 w-3" />
                    <span>{approval.shortLabel}</span>
                  </span>
                )}
              </div>

              {/* รหัสเอกสารใบเสนอราคา */}
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                {quotation.quotation_no}
              </h1>

              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {isProductMode
                  ? 'เอกสารเสนอราคาขายสินค้าและอุปกรณ์จากคลังสโตร์ (Product Sales)'
                  : 'เอกสารเสนอราคาโครงการวิศวกรรมและติดตั้งระบบโซลาร์เซลล์ (BOQ Project)'}
              </p>
            </div>
          </div>

          {/* แถบปุ่มจัดการเอกสาร */}
          <div className="flex items-center gap-2 flex-wrap xl:justify-end shrink-0">
            {/* ปุ่มพิมพ์ PDF */}
            <button
              type="button"
              onClick={() => setShowPrintModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 h-9 px-3.5 text-xs font-medium shadow-2xs transition cursor-pointer"
              title="พิมพ์เอกสารใบเสนอราคามาตรฐาน หรือบันทึก PDF"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>พิมพ์ PDF</span>
            </button>

            {/* Status Dropdown */}
            <select
              value={quotation.status}
              onChange={(e) => handleStatusChange(e.target.value)}
              disabled={updatingStatus}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 h-9 px-3 text-xs font-medium shadow-2xs focus:outline-none cursor-pointer"
            >
              <option value="draft">ฉบับร่าง (Draft)</option>
              <option value="sent">ส่งลูกค้าแล้ว (Sent)</option>
              <option value="approved">ลูกค้าอนุมัติ (Approved)</option>
              <option value="rejected">ปฏิเสธ (Rejected)</option>
              <option value="expired">หมดอายุ (Expired)</option>
            </select>

            <button
              type="button"
              onClick={() => setShowCancelDialog(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 h-9 px-3 text-xs font-medium shadow-2xs transition cursor-pointer"
            >
              <span>ยกเลิกใบเสนอราคา</span>
            </button>

            {/* ปุ่มแก้ไข */}
            <Link
              to={`/quotations/${quotation.id}/edit`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 h-9 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 transition shadow-2xs"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>แก้ไข</span>
            </Link>

            {/* เมนูเพิ่มเติม [ ⋮ ] */}
            <div className="relative" ref={moreMenuRef}>
              <button
                type="button"
                onClick={() => setShowMoreMenu((prev) => !prev)}
                className={`inline-flex items-center justify-center rounded-xl border h-9 w-9 text-xs transition cursor-pointer shadow-2xs ${showMoreMenu
                  ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                title="ตัวเลือกเพิ่มเติม"
              >
                <MoreVertical className="h-4 w-4" />
              </button>

              {showMoreMenu && (
                <div className="absolute right-0 mt-2 w-48 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 py-1.5 text-xs shadow-lg z-50 animate-in fade-in zoom-in-95">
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

        {/* ชั้นที่ 2: แถบข้อมูลสรุปอ้างอิงเต็มความกว้าง */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600 dark:text-slate-400">
          <span className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
            <Calendar className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <span>วันที่ออก: <strong className="text-slate-900 dark:text-white tabular-nums">{quotation.issue_date ? new Date(quotation.issue_date).toLocaleDateString('th-TH') : '-'}</strong></span>
          </span>

          <span className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
            <Clock className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <span>ยืนราคา: <strong className="text-slate-900 dark:text-white tabular-nums">{quotation.validity_days || '30'} วัน</strong> (ถึง {quotation.expiry_date || '-'})</span>
          </span>

          <span className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
            <Building2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <span>ลูกค้า: <strong className="text-slate-900 dark:text-white">{quotation.customer_name}</strong></span>
          </span>

          {quotation.projects && (
            <span className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
              <FolderGit2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <span>โครงการ: <strong className="text-slate-900 dark:text-white">[{quotation.projects.project_code}] {quotation.projects.project_name}</strong></span>
            </span>
          )}

          {sourceBoq && (
            <Link
              to={`/boq/${sourceBoq.id}`}
              className="flex items-center gap-1.5 shrink-0 whitespace-nowrap rounded-full bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-2.5 py-0.5 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition"
            >
              <FileSpreadsheet className="h-3 w-3 shrink-0" />
              <span>BOQ ต้นทาง: <strong className="tabular-nums">{sourceBoq.boq_no}</strong></span>
              <ExternalLink className="h-3 w-3 shrink-0" />
            </Link>
          )}

          {(quotation.issued_by_name || quotation.sales_person) && (
            <span className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
              <User className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <span>ผู้ออกใบ: <strong className="text-slate-900 dark:text-white">{quotation.issued_by_name || quotation.sales_person}</strong></span>
            </span>
          )}
        </div>
      </div>

      {/* แจ้งเตือนภายในเมื่อราคาหลังหักส่วนลดต่ำกว่าต้นทุนรวม */}
      {isBelowCost && (
        <div className="no-print rounded-2xl border-2 border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950/40 px-5 py-3.5 text-xs text-amber-950 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" />
            <div>
              <span className="font-black text-rose-700 dark:text-rose-300">
                คำเตือน: ราคาหลังหักส่วนลด ({baht(effectiveAfterDiscount)} บ.) ต่ำกว่าต้นทุนรวม ({baht(computedTotalCost)} บ.) ขาดทุน -{baht(belowCostAmount)} บ.
              </span>
              <div className="text-[11px] text-amber-900 dark:text-amber-300 mt-0.5">
                ออกเอกสารได้โดยไม่ต้องขออนุมัติ · บันทึกผู้ออกใบ: <b>{quotation.issued_by_name || quotation.sales_person || '-'}</b>
              </div>
            </div>
          </div>
          <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-amber-200/70 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200">
            Internal Margin Alert (No Print)
          </span>
        </div>
      )}

      {/* 2. Visual Sales & Execution Workflow Pipeline (ผังแสดงลำดับขั้นตอนการทำงาน 1 -> 2 -> 3 -> 4 -> 5) */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300">
              <FolderGit2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                ลำดับขั้นตอนการทำงาน (Sales &amp; Solar EPC Workflow)
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                ผังกระบวนการเริ่มตั้งแต่เสนอราคาจนถึงส่งมอบงาน ชี้ชัดว่าขั้นตอนปัจจุบันอยู่จุดใดและต้องทำอะไรต่อ
              </p>
            </div>
          </div>
          <div className="text-xs font-mono font-bold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-3 py-1 rounded-full border border-slate-200 dark:border-slate-700">
            สถานะปัจจุบัน: <span className="text-sky-600 dark:text-sky-400 font-bold">{statusInfo.label}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {/* Step 1: ออกใบเสนอราคา */}
          <div className="rounded-xl border border-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/20 dark:border-emerald-800 p-3.5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 text-white font-bold text-xs shadow-xs">
                  <Check className="h-3.5 w-3.5" />
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                  เสร็จสิ้นแล้ว
                </span>
              </div>
              <div className="font-bold text-slate-900 dark:text-white mt-2 text-xs">
                1. ออกใบเสนอราคา
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono mt-0.5">
                {quotation.quotation_no}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                สร้างรายการและคำนวณต้นทุนเรียบร้อย
              </div>
            </div>
            <div className="mt-3 pt-2 border-t border-emerald-200 dark:border-emerald-800/60 text-[11px] font-mono text-emerald-800 dark:text-emerald-300">
              วันที่: {quotation.issue_date ? new Date(quotation.issue_date).toLocaleDateString('th-TH') : '-'}
            </div>
          </div>

          {/* Step 2: ส่งให้ลูกค้าพิจารณา */}
          <div
            className={`rounded-xl border p-3.5 flex flex-col justify-between ${quotation.status !== 'draft'
              ? 'border-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/20 dark:border-emerald-800'
              : 'border-sky-300 bg-sky-50/50 dark:bg-sky-950/20 dark:border-sky-800 ring-2 ring-sky-400/20'
              }`}
          >
            <div>
              <div className="flex items-center justify-between">
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full font-bold text-xs shadow-xs ${quotation.status !== 'draft' ? 'bg-emerald-600 text-white' : 'bg-sky-600 text-white animate-pulse'
                    }`}
                >
                  {quotation.status !== 'draft' ? <Check className="h-3.5 w-3.5" /> : '2'}
                </span>
                <span
                  className={`text-[10px] font-bold uppercase tracking-wider ${quotation.status !== 'draft' ? 'text-emerald-800 dark:text-emerald-300' : 'text-sky-800 dark:text-sky-300'
                    }`}
                >
                  {quotation.status !== 'draft' ? 'ส่งลูกค้าแล้ว' : 'กำลังดำเนินการ'}
                </span>
              </div>
              <div className="font-bold text-slate-900 dark:text-white mt-2 text-xs">
                2. ส่งให้ลูกค้าพิจารณา
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {quotation.validity_days ? `ยืนราคา ${quotation.validity_days} วัน` : 'รอผลการพิจารณาข้อเสนอ'}
              </div>
            </div>
            <div className="mt-3 pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              {quotation.status === 'draft' ? (
                <button
                  type="button"
                  disabled={updatingStatus}
                  onClick={() => handleStatusChange('sent')}
                  className="inline-flex items-center gap-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white px-2.5 py-1 text-[11px] font-bold shadow-2xs transition cursor-pointer disabled:opacity-50"
                >
                  <Send className="h-3 w-3" />
                  <span>ส่งลูกค้า</span>
                </button>
              ) : (
                <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                  ส่งเอกสารแล้ว
                </span>
              )}
              <button
                type="button"
                onClick={() => setShowPrintModal(true)}
                className="text-sky-700 dark:text-sky-400 hover:underline text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Printer className="h-3 w-3" />
                <span>พิมพ์ PDF</span>
              </button>
            </div>
          </div>

          {/* Step 3: ลูกค้าลงนามอนุมัติ / PO ลูกค้า */}
          <div
            className={`rounded-xl border p-3.5 flex flex-col justify-between ${quotation.customer_po_no || quotation.status === 'approved'
              ? 'border-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/20 dark:border-emerald-800'
              : quotation.status === 'sent'
                ? 'border-amber-300 bg-amber-50/50 dark:bg-amber-950/20 dark:border-amber-800 ring-2 ring-amber-400/20'
                : 'border-slate-200 bg-slate-50/40 dark:bg-slate-800/40 dark:border-slate-800 opacity-80'
              }`}
          >
            <div>
              <div className="flex items-center justify-between">
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full font-bold text-xs shadow-xs ${quotation.customer_po_no || quotation.status === 'approved'
                    ? 'bg-emerald-600 text-white'
                    : quotation.status === 'sent'
                      ? 'bg-amber-500 text-slate-950 font-black'
                      : 'bg-slate-200 text-slate-600'
                    }`}
                >
                  {quotation.customer_po_no || quotation.status === 'approved' ? <Check className="h-3.5 w-3.5" /> : '3'}
                </span>
                <span
                  className={`text-[10px] font-bold uppercase tracking-wider ${quotation.customer_po_no || quotation.status === 'approved'
                    ? 'text-emerald-800 dark:text-emerald-300'
                    : 'text-amber-800 dark:text-amber-300'
                    }`}
                >
                  {approval.statusShort}
                </span>
              </div>
              <div className="font-bold text-slate-900 dark:text-white mt-2 text-xs">
                3. ลูกค้าเซ็นอนุมัติใบเสนอราคา
              </div>
              <div className="text-[11px] text-slate-500 mt-1 font-mono">
                {quotation.customer_po_no ? (
                  <span className="text-emerald-700 dark:text-emerald-400 font-bold">{approval.shortLabel}</span>
                ) : (
                  'รอลูกค้าเซ็นรับ / อนุมัติงาน'
                )}
              </div>
            </div>
            <div className="mt-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              {quotation.customer_po_no ? (
                <button
                  type="button"
                  onClick={() => setShowCustomerPoDoc(true)}
                  className="text-emerald-700 dark:text-emerald-400 hover:underline text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Eye className="h-3 w-3" />
                  <span>{approval.isDirectQt ? 'ดูหลักฐานการอนุมัติ' : 'ดูเอกสาร PO ลูกค้า'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={openPoModal}
                  className="text-amber-800 dark:text-amber-300 hover:underline text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                  <span>+ บันทึกการเซ็นอนุมัติ</span>
                </button>
              )}
            </div>
          </div>

          {/* Step 4: ส่งต่อจัดซื้อ & สโตร์ (เชื่อมข้อมูล PR / PO จริง) */}
          <div
            className={`rounded-xl border p-3.5 flex flex-col justify-between ${flow.step4State === 'done'
              ? 'border-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/20 dark:border-emerald-800'
              : flow.step4State === 'in_progress'
                ? 'border-sky-300 bg-sky-50/50 dark:bg-sky-950/20 dark:border-sky-800 ring-2 ring-sky-400/20'
                : flow.step4State === 'ready'
                  ? 'border-amber-400 bg-amber-50/60 dark:bg-amber-950/30 dark:border-amber-700 ring-2 ring-amber-400/20'
                  : 'border-slate-200 bg-slate-50/40 dark:bg-slate-800/40 dark:border-slate-800 opacity-80'
              }`}
          >
            <div>
              <div className="flex items-center justify-between gap-1">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-bold text-xs shadow-xs ${flow.step4State === 'done'
                    ? 'bg-emerald-600 text-white'
                    : flow.step4State === 'in_progress'
                      ? 'bg-sky-600 text-white'
                      : flow.step4State === 'ready'
                        ? 'bg-amber-500 text-slate-950 font-black'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                >
                  {flow.step4State === 'done' ? <Check className="h-3.5 w-3.5" /> : '4'}
                </span>
                <span
                  className={`text-[10px] font-bold uppercase tracking-wider truncate ${flow.step4State === 'done'
                    ? 'text-emerald-800 dark:text-emerald-300'
                    : flow.step4State === 'in_progress'
                      ? 'text-sky-800 dark:text-sky-300'
                      : flow.step4State === 'ready'
                        ? 'text-amber-900 dark:text-amber-300'
                        : 'text-slate-500'
                    }`}
                >
                  {flow.step4Badge}
                </span>
              </div>
              <div className="font-bold text-slate-900 dark:text-white mt-2 text-xs">
                4. เบิกสโตร์ &amp; สั่งซื้อ (PO)
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {flow.step4Detail}
              </div>
              {deliveryProgress.isPartialDelivered && (
                <div className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:text-amber-300">
                  <AlertTriangle className="h-3 w-3 text-amber-600 shrink-0" />
                  <span>
                    ส่งแล้ว {formatIntQty(deliveryProgress.totalIssued)}/{formatIntQty(deliveryProgress.totalOrdered)} · ยังค้างส่งอีก {formatIntQty(deliveryProgress.totalRemaining)} (ต้องส่ง!)
                  </span>
                </div>
              )}
              {deliveryProgress.isSplitDeliveryDone && (
                <div className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/40 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:text-emerald-300">
                  <span>
                    แบ่งจ่าย {flow.activeIssues.length} รอบ ({formatIntQty(deliveryProgress.totalIssued)}/{formatIntQty(deliveryProgress.totalOrdered)}) ครบแล้ว
                  </span>
                </div>
              )}
              {(flow.activePRs.length > 0 || flow.activePOs.length > 0 || flow.activeIssues.length > 0) && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {flow.activePOs.map((poItem) => (
                    <Link
                      key={poItem.id}
                      to={`/purchasing/po/${poItem.id}?from_qt=${quotation.id}&from_qt_no=${encodeURIComponent(quotation.quotation_no)}`}
                      state={{ fromQuotationId: quotation.id, fromQuotationNo: quotation.quotation_no }}
                      className="inline-flex items-center gap-0.5 rounded bg-emerald-100/80 dark:bg-emerald-950/60 px-1.5 py-0.5 text-[10px] font-mono font-bold text-emerald-800 dark:text-emerald-300 hover:underline"
                    >
                      <span>{poItem.po_no}</span>
                      <ExternalLink className="h-2.5 w-2.5" />
                    </Link>
                  ))}
                  {flow.activeIssues.map((iss) => {
                    const issQty = (iss.stock_issue_items || []).reduce((s, x) => s + Number(x.quantity || 0), 0)
                    return (
                      <Link
                        key={iss.id}
                        to={`/store/issues?from_qt=${quotation.id}&from_qt_no=${encodeURIComponent(quotation.quotation_no)}`}
                        state={{ fromQuotationId: quotation.id, fromQuotationNo: quotation.quotation_no }}
                        className="inline-flex items-center gap-0.5 rounded bg-teal-100/80 dark:bg-teal-950/60 px-1.5 py-0.5 text-[10px] font-mono font-bold text-teal-800 dark:text-teal-300 hover:underline"
                        title={iss.notes || 'ใบเบิกสต็อก'}
                      >
                        <span>เบิก {iss.issue_no}{issQty > 0 ? ` (${formatIntQty(issQty)})` : ''}</span>
                      </Link>
                    )
                  })}
                  {flow.activePRs.map((prItem) => (
                    <Link
                      key={prItem.id}
                      to={`/purchasing/pr/${prItem.id}?from_qt=${quotation.id}&from_qt_no=${encodeURIComponent(quotation.quotation_no)}`}
                      state={{ fromQuotationId: quotation.id, fromQuotationNo: quotation.quotation_no }}
                      className="inline-flex items-center gap-0.5 rounded bg-sky-100/80 dark:bg-sky-950/60 px-1.5 py-0.5 text-[10px] font-mono font-bold text-sky-800 dark:text-sky-300 hover:underline"
                    >
                      <span>{prItem.pr_no}</span>
                      <ExternalLink className="h-2.5 w-2.5" />
                    </Link>
                  ))}
                </div>
              )}
              {linkedProcurementFlow && (
                <div className="mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                  <CompactProcurementSteps flow={linkedProcurementFlow} />
                </div>
              )}
            </div>
            <div className="mt-3 pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-1.5">
              {!canOpenPr ? (
                <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  <span>เบิก / สั่งซื้อได้หลังลูกค้าอนุมัติ</span>
                </span>
              ) : allItemsFullyIssued ? (
                <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                  <Check className="h-3.5 w-3.5" />
                  <span>
                    {flow.activeIssues.length > 1
                      ? `ส่งมอบครบ 100% (แบ่งจ่าย ${flow.activeIssues.length} รอบ · ล็อก)`
                      : 'ส่งมอบครบ 100% (ล็อก)'}
                  </span>
                </span>
              ) : (
                <>
                  {stockSummary.issuableCount > 0 && userCanIssueStock && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleDirectStockIssue}
                        disabled={issuingDirectly}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1 text-[11px] font-bold shadow-2xs transition cursor-pointer disabled:opacity-50"
                        title="เบิกของที่มีในสโตร์ส่งลูกค้าทันที"
                      >
                        <ArrowUpFromLine className="h-3 w-3" />
                        <span>{issuingDirectly ? 'กำลังเบิก...' : `เบิกสโตร์ (${stockSummary.issuableCount})`}</span>
                      </button>
                      <Link
                        to={`/store/issue/new?quotation_id=${quotation.id}&target=customer${quotation.project_id ? `&project_id=${quotation.project_id}` : ''}&from_qt=${quotation.id}&from_qt_no=${encodeURIComponent(quotation.quotation_no)}`}
                        state={{ fromQuotationId: quotation.id, fromQuotationNo: quotation.quotation_no }}
                        className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                        title="เปิดฟอร์มเบิกของแบบละเอียด"
                      >
                        ฟอร์มละเอียด
                      </Link>
                    </div>
                  )}
                  {stockSummary.shortageCount > 0 && (
                    isShortageCovered ? (
                      unreceivedPOs.length > 0 ? (() => {
                        const nextPo = unreceivedPOs[0]
                        const poRemainQty = (nextPo.purchase_order_items || []).reduce(
                          (s, pi) => s + Math.max(0, Number(pi.quantity || 0) - Number(pi.qty_received || 0)),
                          0
                        )
                        return (
                          <button
                            type="button"
                            onClick={() => openQuickReceiveModal(nextPo)}
                            className="inline-flex items-center gap-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white px-2.5 py-1 text-[11px] font-bold shadow-2xs transition cursor-pointer"
                            title="รับของตาม PO เข้าสโตร์ และเบิกส่งมอบลูกค้าในคลิกเดียว (ไม่ต้องสลับหน้า)"
                          >
                            <PackageCheck className="h-3 w-3" />
                            <span>
                              {deliveryProgress.isPartialDelivered && poRemainQty > 0
                                ? `รับค้างอีก ${formatIntQty(poRemainQty)}${userCanIssueStock ? ' & ส่งมอบ' : ''} (${nextPo.po_no})`
                                : `รับเข้าสโตร์${userCanIssueStock ? ' & ส่งมอบ' : ''} (${nextPo.po_no})`}
                            </span>
                          </button>
                        )
                      })() : (
                        <span className="text-amber-700 dark:text-amber-400 text-[11px] font-bold flex items-center gap-1">
                          <Check className="h-3 w-3" />
                          <span>สั่ง PO ครบแล้ว (ล็อก)</span>
                        </span>
                      )
                    ) : (
                      <Link
                        to={`/purchasing/po/new?quotation_id=${quotation.id}&shortfall_only=1&from_qt=${quotation.id}&from_qt_no=${encodeURIComponent(quotation.quotation_no)}`}
                        state={{ fromQuotationId: quotation.id, fromQuotationNo: quotation.quotation_no }}
                        className="inline-flex items-center gap-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 px-2.5 py-1 text-[11px] font-black shadow-2xs transition"
                      >
                        <ShoppingCart className="h-3 w-3" />
                        <span>เปิด PO ส่วนที่ขาด ({prCoverage.uncoveredCount || stockSummary.shortageCount})</span>
                      </Link>
                    )
                  )}
                  {stockSummary.shortageCount === 0 && unreceivedPOs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => openQuickReceiveModal(unreceivedPOs[0])}
                      className="inline-flex items-center gap-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white px-2.5 py-1 text-[11px] font-bold shadow-2xs transition cursor-pointer"
                      title="รับของตาม PO เข้าสโตร์และส่งมอบลูกค้าทันที"
                    >
                      <PackageCheck className="h-3 w-3" />
                      <span>รับเข้าสโตร์ ({unreceivedPOs[0].po_no})</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Step 5: ส่งต่อฝ่ายบัญชีดูแล (AR) — งานขายจบที่ส่งต่อบัญชี ไม่ปะปนการรับเงิน/ลดหนี้ */}
          <div
            className={`rounded-xl border p-3.5 flex flex-col justify-between ${flow.step5State === 'done'
              ? 'border-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/20 dark:border-emerald-800'
              : flow.step5State === 'billed' || flow.step5State === 'partial'
                ? 'border-sky-300 bg-sky-50/50 dark:bg-sky-950/20 dark:border-sky-800 ring-2 ring-sky-400/20'
                : flow.step5State === 'ready'
                  ? 'border-amber-300 bg-amber-50/50 dark:bg-amber-950/20 dark:border-amber-800'
                  : 'border-slate-200 bg-slate-50/40 dark:bg-slate-800/40 dark:border-slate-800 opacity-80'
              }`}
          >
            <div>
              <div className="flex items-center justify-between gap-1">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-bold text-xs shadow-xs ${flow.step5State === 'done'
                    ? 'bg-emerald-600 text-white'
                    : flow.step5State === 'billed' || flow.step5State === 'partial'
                      ? 'bg-sky-600 text-white'
                      : flow.step5State === 'ready'
                        ? 'bg-amber-500 text-slate-950 font-black'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                >
                  {flow.step5State === 'done' ? <Check className="h-3.5 w-3.5" /> : '5'}
                </span>
                <span
                  className={`text-[10px] font-bold uppercase tracking-wider truncate ${flow.step5State === 'done'
                    ? 'text-emerald-800 dark:text-emerald-300'
                    : flow.step5State === 'billed' || flow.step5State === 'partial'
                      ? 'text-sky-800 dark:text-sky-300'
                      : flow.step5State === 'ready'
                        ? 'text-amber-800 dark:text-amber-300'
                        : 'text-slate-500'
                    }`}
                >
                  {flow.step5Badge}
                </span>
              </div>
              <div className="font-bold text-slate-900 dark:text-white mt-2 text-xs">
                5. ส่งต่อฝ่ายบัญชี (AR)
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {flow.step5Detail}
              </div>
            </div>
            <div className="mt-3 pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
              {!flow.latestInvoice ? (
                canOpenPr ? (
                  <span className="text-[11px] text-slate-500">
                    ออกใบวางบิลตามงวดในตาราง &quot;งวดการวางบิล&quot; ด้านล่าง
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-400">
                    รอขั้นที่ 3 อนุมัติก่อน
                  </span>
                )
              ) : (
                <Link
                  to={`/accounting/ar-aging?from_qt=${quotation.id}&from_qt_no=${encodeURIComponent(quotation.quotation_no)}`}
                  className="text-sky-700 dark:text-sky-400 hover:underline font-bold flex items-center gap-1"
                  title="ฝ่ายบัญชีเป็นผู้ติดตามเก็บเงิน/ออกใบลดหนี้ในโมดูลบัญชี"
                >
                  <Building2 className="h-3 w-3" />
                  <span>
                    {flow.totalRemaining > 0.05
                      ? 'ติดตามยอดในบัญชี (AR Aging) →'
                      : 'ปิดยอดบัญชีครบแล้ว (AR) →'}
                  </span>
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>

      <QuotationInstallmentsPanel
        quotation={quotation}
        // /sales/billing/new is guarded to these roles (src/lib/roles.js): hide a link others cannot open
        canBill={canOpenPr && can(profile?.role, 'sales_docs')}
      />

      {/* 4. ข้อมูลหลัก 2 คอลัมน์ (Master Details Grid) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* คอลัมน์ที่ 1: ข้อมูลลูกค้าและสถานที่ส่งมอบ */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Building2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <span>ข้อมูลลูกค้าและสถานที่ส่งมอบ (Customer &amp; Delivery Info)</span>
            </h2>
            <span className="text-xs text-slate-400 font-mono">Client Profile</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="sm:col-span-2">
              <div className="text-slate-400">ชื่อลูกค้า / บริษัทลูกค้า</div>
              <div className="font-bold text-slate-900 dark:text-white text-base mt-0.5">
                {quotation.customer_name}
              </div>
            </div>

            <div>
              <div className="text-slate-400">สำนักงาน / สาขา</div>
              <div className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                {quotation.customer_branch || 'สำนักงานใหญ่'}
              </div>
            </div>

            <div>
              <div className="text-slate-400">เลขประจำตัวผู้เสียภาษี (Tax ID)</div>
              <div className="font-mono font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                {quotation.customer_tax_id || '-'}
              </div>
            </div>

            <div>
              <div className="text-slate-400">รหัสไปรษณีย์</div>
              <div className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                {quotation.customer_postal_code || '-'}
              </div>
            </div>

            <div>
              <div className="text-slate-400">คลังสินค้าจ่ายพัสดุ</div>
              <div className="font-medium text-slate-800 dark:text-slate-200 mt-0.5 flex items-center gap-1">
                <Warehouse className="h-3.5 w-3.5 text-slate-400" />
                <span>{quotation.warehouse_name || 'สโตร์หลัก'}</span>
              </div>
            </div>

            <div className="sm:col-span-2">
              <div className="text-slate-400">ที่อยู่สำหรับออกเอกสาร</div>
              <div className="text-slate-700 dark:text-slate-300 mt-0.5 leading-relaxed flex items-start gap-1">
                <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
                <span>{quotation.customer_address || '-'}</span>
              </div>
            </div>
          </div>
        </div>

        {/* คอลัมน์ที่ 2: ข้อมูลโครงการและเงื่อนไขเอกสาร */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FolderGit2 className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              <span>ข้อมูลโครงการและการเงิน (Project &amp; Commercial Terms)</span>
            </h2>
            <span className="text-xs text-slate-400 font-mono">Commercial</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="sm:col-span-2">
              <div className="text-slate-400">โปรเจกต์งานวิศวกรรม (Project Link)</div>
              <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                {quotation.projects ? (
                  <span className="text-sky-700 dark:text-sky-400 font-bold">
                    [{quotation.projects.project_code}] {quotation.projects.project_name}
                  </span>
                ) : (
                  <span className="text-slate-400 font-normal">งานขายทั่วไป / ไม่ได้ระบุโครงการ</span>
                )}
              </div>
            </div>

            <div>
              <div className="text-slate-400">เลขที่อ้างอิง (Ref No. / BOQ)</div>
              <div className="font-mono font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                {sourceBoq ? (
                  <Link
                    to={`/boq/${sourceBoq.id}`}
                    className="inline-flex items-center gap-1 text-sky-700 hover:underline"
                  >
                    <span>{sourceBoq.boq_no}</span>
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                ) : (
                  quotation.ref_no || '-'
                )}
              </div>
            </div>

            <div>
              <div className="text-slate-400">พนักงานขาย / ผู้เสนอราคา</div>
              <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5 flex items-center gap-1">
                <User className="h-3.5 w-3.5 text-slate-400" />
                <span>{quotation.sales_person || '-'}</span>
              </div>
            </div>

            <div>
              <div className="text-slate-400">วันที่เสนอราคา</div>
              <div className="font-mono font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                {quotation.issue_date || '-'}
              </div>
            </div>

            <div>
              <div className="text-slate-400">วันครบกำหนดยืนราคา</div>
              <div className="font-mono font-bold text-amber-700 dark:text-amber-400 mt-0.5">
                {quotation.expiry_date || '-'} ({quotation.validity_days || 30} วัน)
              </div>
            </div>

            <div>
              <div className="text-slate-400">สกุลเงิน</div>
              <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                {quotation.currency || 'THB'}
              </div>
            </div>

            <div className="sm:col-span-2">
              <div className="text-slate-400 mb-1.5 flex items-center justify-between gap-2">
                <span>การคิดภาษี (สวิตช์เลือก VAT)</span>
                {flow.latestInvoice && (
                  <span className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold">
                    ออกใบแจ้งหนี้ AR แล้ว (ล็อก VAT)
                  </span>
                )}
              </div>
              {(() => {
                const qtTaxType = inferQuotationTaxType(quotation)
                const vatModes = [
                  { value: 'vat_excluded', label: 'มี VAT แยก +7%' },
                  { value: 'vat_included', label: 'มี VAT รวม 7% แล้ว' },
                  { value: 'vat_exempt', label: 'ไม่มี VAT (0%)' },
                ]
                return (
                  <div className="inline-flex flex-wrap gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 p-1">
                    {vatModes.map((mode) => (
                      <button
                        key={mode.value}
                        type="button"
                        disabled={updatingVat || Boolean(flow.latestInvoice)}
                        onClick={() => handleTaxTypeChange(mode.value)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${qtTaxType === mode.value
                          ? 'bg-sky-700 text-white shadow-2xs'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700'
                          }`}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>
                )
              })()}
            </div>
          </div>
        </div>
      </div>

      {/* 5. ตารางรายการสินค้าและบริการ (Itemized Table + เช็กสต็อกภายใน) */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden space-y-0">
        <div className="bg-slate-50 dark:bg-slate-800/80 px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              รายการสินค้าและบริการ (Itemized Table)
            </h2>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500 dark:text-slate-400">
              คลัง: <b>{quotation.warehouse_name || 'สโตร์หลัก'}</b>
            </span>
            <span className="font-mono font-bold px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
              {items.length} รายการ
            </span>
          </div>
        </div>

        {/* แถบสรุปสต็อกแบบกะทัดรัด (1 บรรทัดชัดเจน — ไม่ซ้ำซ้อนกับผังขั้นตอนด้านบน) */}
        {items.length > 0 && (
          <div className="no-print bg-slate-50/80 dark:bg-slate-900/90 px-6 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-300">
                <Warehouse className="h-3.5 w-3.5 text-sky-600" />
                <span>สรุปสต็อกภายใน:</span>
              </span>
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
              {!canOpenPr && (
                <span className="text-amber-700 dark:text-amber-300 font-semibold">
                  · รอลูกค้าอนุมัติ (ขั้นที่ 3) ก่อนเบิกหรือสั่งซื้อ
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowBackorderModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-300 dark:border-sky-700 bg-white dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-slate-700/60 px-2.5 py-1 text-[11px] font-bold text-sky-800 dark:text-sky-300 shadow-2xs transition cursor-pointer"
            >
              <Truck className="h-3.5 w-3.5 text-sky-600" />
              <span>ดูใบส่งมอบ &amp; รายการค้างส่ง</span>
            </button>
          </div>
        )}

        <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-300">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/50 text-xs font-bold text-slate-700 dark:text-slate-300">
                <tr>
                  <th className="px-4 py-3 text-center w-12">#</th>
                  <th className="px-4 py-3 min-w-[200px]">ชื่อสินค้า / สเปกวิศวกรรม</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">จำนวน</th>
                  <th className="px-4 py-3 text-center whitespace-nowrap">หน่วย</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">ราคาขาย/หน่วย</th>
                  {showPerItemDiscountCol && <th className="px-4 py-3 text-right whitespace-nowrap">ส่วนลด (%)</th>}
                  <th className="px-4 py-3 text-right whitespace-nowrap">ราคารวม ({quotation.currency || 'THB'})</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap no-print">เช็กสต็อกภายใน</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {items.map((it, idx) => {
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
                    <tr key={it.id || idx} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition">
                      <td className="px-4 py-3.5 text-center text-xs font-mono text-slate-400">{idx + 1}</td>
                      <td className="px-4 py-3.5">
                        <div className="font-bold text-slate-900 dark:text-white">{it.item_name}</div>
                        {it.description && (
                          <div className="text-xs text-slate-600 dark:text-slate-300 mt-1 whitespace-pre-line leading-relaxed font-normal bg-slate-50 dark:bg-slate-800/70 p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-700">
                            {it.description}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-bold text-slate-900 dark:text-white">
                        {formatIntQty(it.quantity)}
                      </td>
                      <td className="px-4 py-3.5 text-center text-xs text-slate-500 dark:text-slate-400">
                        {it.unit || 'หน่วย'}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-slate-700 dark:text-slate-300">
                        <div>{baht(it.unit_price || 0)}</div>
                        {Number(it.base_cost || 0) > 0 && (
                          <div className="no-print text-[10px] text-amber-700 dark:text-amber-400 font-semibold">
                            ทุน {baht(it.base_cost)}
                          </div>
                        )}
                      </td>
                      {showPerItemDiscountCol && (
                        <td className="px-4 py-3.5 text-right text-xs">
                          {Number(it.discount_percent || 0) > 0 ? (
                            <span className="text-rose-600 dark:text-rose-400 font-bold">{it.discount_percent}%</span>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                      )}
                      <td className="px-4 py-3.5 text-right font-mono font-bold text-slate-900 dark:text-white">
                        {baht(it.total_amount || 0)}
                      </td>
                      <td className="px-4 py-3.5 text-right text-xs no-print">
                        {isItemFullyIssued ? (
                          <div className="flex flex-col items-end gap-1">
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 dark:bg-emerald-950/80 border border-emerald-300 dark:border-emerald-700 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 dark:text-emerald-200">
                              <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                              <span>ส่งมอบครบ ({formatIntQty(issuedQty)}/{formatIntQty(it.quantity)})</span>
                            </span>
                            <span className="text-[10px] text-slate-400 font-medium">
                              {flow.activeIssues.length > 1
                                ? `แบ่งจ่าย ${flow.activeIssues.length} รอบ · ล็อกไม่ให้เบิกซ้ำ`
                                : 'ล็อกไม่ให้เบิกซ้ำ'}
                            </span>
                            {renderLotSourceChips(stock.itemId)}
                          </div>
                        ) : stock?.status === 'service' ? (
                          <span className="text-[11px] text-slate-400 dark:text-slate-500">
                            ค่าแรง/บริการ (ข้ามเช็ก)
                          </span>
                        ) : stock?.status === 'enough' ? (
                          <div className="flex flex-col items-end gap-1">
                            {issuedQty > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 px-2.5 py-0.5 text-[10px] font-bold text-amber-900 dark:text-amber-300">
                                <AlertTriangle className="h-3 w-3 text-amber-600 shrink-0" />
                                <span>ส่งแล้ว {formatIntQty(issuedQty)}/{formatIntQty(it.quantity)} · ยังค้างส่ง {formatIntQty(remainingToIssue)} (ต้องส่ง!)</span>
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>พร้อมเบิก (มี {formatIntQty(stock.inStock)})</span>
                            </span>
                            {canOpenPr && userCanIssueStock && issueUrl && (
                              <Link
                                to={issueUrl}
                                className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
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
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 px-2.5 py-0.5 text-[10px] font-bold text-amber-900 dark:text-amber-300">
                                <AlertTriangle className="h-3 w-3 text-amber-600 shrink-0" />
                                <span>ส่งแล้ว {formatIntQty(issuedQty)}/{formatIntQty(it.quantity)} · ยังค้างส่ง {formatIntQty(remainingToIssue)} (ต้องส่ง!)</span>
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                              <AlertTriangle className="h-3 w-3" />
                              <span>มี {formatIntQty(stock.inStock)} / ขาด {formatIntQty(stock.shortfall)}</span>
                            </span>
                            <div className="flex items-center gap-2 text-[11px]">
                              {canOpenPr && userCanIssueStock && issueUrl && (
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
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 px-2.5 py-0.5 text-[10px] font-bold text-amber-900 dark:text-amber-300">
                                <AlertTriangle className="h-3 w-3 text-amber-600 shrink-0" />
                                <span>ส่งแล้ว {formatIntQty(issuedQty)}/{formatIntQty(it.quantity)} · ยังค้างส่ง {formatIntQty(remainingToIssue)} (ต้องส่ง!)</span>
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-2.5 py-0.5 text-[11px] font-bold text-rose-700 dark:text-rose-300">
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
                })}
              </tbody>
            </table>
        </div>

        {/* สรุปการเงินระดับบริหาร (Financial Summary Calculation Panel) */}
        <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-6">
          <div className="max-w-md ml-auto space-y-2.5 text-xs">
            {computedTotalCost > 0 && (
              <div className="no-print flex justify-between text-amber-800 dark:text-amber-300 pb-2 border-b border-slate-200 dark:border-slate-700">
                <span>
                  ต้นทุนรวมภายใน{Number(quotation.markup_percent || 0) > 0 ? ` (Markup +${quotation.markup_percent}%)` : ''}:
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
                <span className="font-mono font-bold">-{baht(quotation.wht_amount || 0)} {quotation.currency || 'THB'}</span>
              </div>
            )}
            <div className="border-t-2 border-sky-400 dark:border-sky-600 pt-3 flex justify-between items-center text-sm font-extrabold text-sky-950 dark:text-sky-300">
              <span className="text-base">ยอดเงินรวมทั้งสิ้น (Grand Total):</span>
              <span className="text-xl text-sky-800 dark:text-sky-300 font-mono font-black">
                {baht(quotation.grand_total || 0)} {quotation.currency || 'THB'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 6. เงื่อนไข หมายเหตุ และลายเซ็น/เอกสารแนบ (Terms, Notes & Attachments) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* หมายเหตุสำหรับลูกค้า & โน้ตภายใน */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-4">
          <h3 className="font-bold text-slate-900 dark:text-white text-sm flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <FileText className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            <span>หมายเหตุและเงื่อนไข (Notes &amp; Terms)</span>
          </h3>

          <div className="space-y-3">
            <div>
              <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                หมายเหตุที่แสดงให้ลูกค้าเห็น:
              </span>
              <div className="whitespace-pre-line text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-700 min-h-[70px]">
                {quotation.customer_notes || 'ไม่มีข้อกำหนดเพิ่มเติม'}
              </div>
            </div>

            <div>
              <span className="block text-xs font-semibold text-amber-800 dark:text-amber-400 mb-1">
                โน้ตภายในบริษัท (ทีมงานเห็นเท่านั้น):
              </span>
              <div className="whitespace-pre-line text-xs text-amber-900 dark:text-amber-300 bg-amber-50/60 dark:bg-amber-950/20 p-3.5 rounded-xl border border-amber-200/80 dark:border-amber-900/60 min-h-[70px]">
                {quotation.internal_notes || 'ไม่มีบันทึกภายใน'}
              </div>
            </div>
          </div>
        </div>

        {/* ลายเซ็นอิเล็กทรอนิกส์และเอกสารแนบ */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-4">
          <h3 className="font-bold text-slate-900 dark:text-white text-sm flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <FileCheck className="h-4 w-4 text-purple-600 dark:text-purple-400" />
            <span>ลายเซ็นและเอกสารแนบ (Signatures &amp; Files)</span>
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                ลายเซ็นอิเล็กทรอนิกส์ &amp; ตราประทับ
              </span>
              {quotation.signature_url ? (
                <div className="p-3 border border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 flex items-center justify-center min-h-[90px]">
                  <R2Image
                    fileKey={quotation.signature_url}
                    alt="Signature"
                    className="max-h-20 max-w-full object-contain"
                  />
                </div>
              ) : (
                <div className="text-xs text-slate-400 italic bg-slate-50 dark:bg-slate-800 p-4 rounded-xl text-center min-h-[90px] flex items-center justify-center border border-slate-200/80 dark:border-slate-700">
                  ไม่มีลายเซ็นแนบ
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                ไฟล์แนบเอกสารทั่วไป
              </span>
              {quotation.attachment_url ? (
                <div className="min-h-[90px] flex flex-col justify-center">
                  <button
                    type="button"
                    onClick={() => openFile(quotation.attachment_url)}
                    className="w-full flex items-center gap-2 p-3 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 text-xs font-semibold text-sky-700 dark:text-sky-300 transition cursor-pointer text-left shadow-2xs"
                  >
                    <Paperclip className="h-4 w-4 shrink-0 text-sky-600" />
                    <span className="truncate">เปิด / ดาวน์โหลดไฟล์แนบ</span>
                  </button>
                  <p className="text-[10px] text-slate-400 mt-1 text-center">สเปคสินค้า / แบบร่าง / ใบเสนอราคา</p>
                </div>
              ) : (
                <div className="text-xs text-slate-400 italic bg-slate-50 dark:bg-slate-800 p-4 rounded-xl text-center min-h-[90px] flex items-center justify-center border border-slate-200/80 dark:border-slate-700">
                  ไม่มีไฟล์แนบ
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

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
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !receivingPoBusy) setReceivingPoModal(null)
          }}
        >
          <div className="relative w-full max-w-lg overflow-hidden rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl animate-in fade-in zoom-in-95 duration-200">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 p-4 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-white">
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

              <form onSubmit={handleConfirmQuickReceive} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto text-xs">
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
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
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
                    <div className="text-[11px] opacity-80">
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
                    className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    disabled={receivingPoBusy}
                    className="rounded-xl bg-sky-700 hover:bg-sky-800 text-white px-5 py-2 font-bold shadow-sm transition cursor-pointer disabled:opacity-50"
                  >
                    {receivingPoBusy
                      ? 'กำลังดำเนินการ...'
                      : autoIssueAfterReceive && userCanIssueStock
                        ? 'ยืนยันรับเข้าสโตร์ & ส่งมอบลูกค้า'
                        : 'ยืนยันรับเข้าสโตร์ (RI)'}
                  </button>
                </div>
              </form>
            </div>
          </div>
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

