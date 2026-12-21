import { Fragment, useCallback, useEffect, useState, useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import { useAuth } from '../../context/AuthContext'
import { can } from '../../lib/permissions'
import { formatIntQty, toIntQty } from '../../lib/store'
import { baht } from '../../lib/projects'
import { getPoDueStatus } from '../../lib/poDueStatus'
import { formatThaiDate } from '../../lib/accounting'
import { filterAndSortPendingPos, PENDING_PO_SORT_OPTIONS } from '../../lib/pendingPoFilter'
import { buildReceivePayloadItems } from '../../lib/goodsReceiptUtils'
import { executePoGoodsReceipt } from '../../lib/goodsReceiptAccounting'
import {
  ChevronDown,
  ChevronUp,
  PackageCheck,
  ExternalLink,
  Package,
  Printer,
  Building2,
  Eye,
  X,
  Clock,
  CheckCircle2,
  FileText,
  Layers,
} from 'lucide-react'
import SearchableItemSelect from '../../components/SearchableItemSelect'
import SearchableProjectSelect from '../../components/SearchableProjectSelect'
import Pagination from '../../components/Pagination'
import TableSortFilter from '../../components/TableSortFilter'
import GoodsReceiptReportModal from '../../components/reports/GoodsReceiptReportModal'
import Modal from '../../components/common/Modal'
import { localToday, localYmd } from '../../lib/dates'
import { nextItemCode } from '../../lib/nextItemCode'
import { dedupeReceiptLots, receiptTotalValue, filterReceiptView, isRealReceipt } from '../../lib/receiptLotDedupe'

const TYPE = { receipt: 'รับเข้าสโตร์', adjustment: 'ปรับปรุงสต็อก', migration: 'ยกมา' }
// business-status badge colors: one hue per lot type so a stock return never looks like a purchase
const TYPE_BADGE = {
  receipt: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800',
  adjustment: 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  migration: 'bg-violet-50 text-violet-800 border-violet-300 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-800',
}
const SOURCE_FILTERS = [
  { id: 'all', label: 'ทั้งหมด' },
  { id: 'receipt', label: 'รับเข้าสโตร์' },
  { id: 'adjustment', label: 'ปรับปรุงสต็อก' },
  { id: 'migration', label: 'ยกมา' },
]

export default function ReceiptsList() {
  const { profile } = useAuth()
  const canEdit = can(profile?.role, 'purchasing')

  const [rows, setRows] = useState(null)
  const [items, setItems] = useState([])
  const [projects, setProjects] = useState([])
  const [pendingPos, setPendingPos] = useState([])
  // in the URL so the "awaiting goods" alerts can open the receiving tab
  const [searchParams, setSearchParams] = useSearchParams()
  const activeMainTab = searchParams.get('tab') === 'pending' ? 'pending_po' : 'received'
  const setActiveMainTab = (tab) => setSearchParams(tab === 'pending_po' ? { tab: 'pending' } : {}, { replace: true })
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState('date_desc')
  const [pendingSortBy, setPendingSortBy] = useState('order_desc')
  const [pendingStatusFilter, setPendingStatusFilter] = useState('all') // 'all' | 'waiting' | 'partial'
  const [pendingDueFilter, setPendingDueFilter] = useState('all') // 'all' | 'overdue' | 'soon' | 'no_date'
  const [categories, setCategories] = useState([])
  const [showQuickItemModal, setShowQuickItemModal] = useState(false)
  const [quickItemName, setQuickItemName] = useState('')
  const [quickItemCatId, setQuickItemCatId] = useState('')
  const [quickItemUnit, setQuickItemUnit] = useState('ชิ้น')
  const [quickItemSaving, setQuickItemSaving] = useState(false)
  const [quickItemError, setQuickItemError] = useState('')

  // State สำหรับ Modal ตรวจรับเข้าสโตร์ (Receive Goods Modal from PO)
  const [receivingPo, setReceivingPo] = useState(null)
  const [receiveQuantities, setReceiveQuantities] = useState({})
  const [receivingSubmitting, setReceivingSubmitting] = useState(false)
  const [receiveModalError, setReceiveModalError] = useState('')
  const [showReportModal, setShowReportModal] = useState(false)
  const [selectedReceiptDetail, setSelectedReceiptDetail] = useState(null)

  // State สำหรับการขยาย/ย่อแถวรายละเอียดของใบสั่งซื้อรอตรวจรับ (Expandable Accordion Rows)
  const [expandedPendingPoIds, setExpandedPendingPoIds] = useState(new Set())
  const toggleExpandPendingPo = (id) => {
    setExpandedPendingPoIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const RECEIPTS_SORT_OPTIONS = [
    { value: 'date_desc', label: ' วันที่และเวลาล่าสุด (ใหม่  เก่า)' },
    { value: 'date_asc', label: ' วันที่ (เก่า  ใหม่)' },
    { value: 'name_asc', label: 'ชื่อพัสดุ ก  ฮ (A  Z)' },
    { value: 'name_desc', label: 'ชื่อพัสดุ ฮ  ก (Z  A)' },
    { value: 'code_asc', label: 'รหัสพัสดุ (น้อย  มาก: 0  9)' },
    { value: 'code_desc', label: 'รหัสพัสดุ (มาก  น้อย: 9  0)' },
    { value: 'qty_desc', label: 'จำนวนรับเข้า (มาก  น้อย)' },
    { value: 'amount_desc', label: 'มูลค่ารับเข้า (มาก  น้อย)' },
  ]
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(20) // 10 | 20 | 50 | 100
  const [showStockInForm, setShowStockInForm] = useState(false)
  const [docViewMode, setDocViewMode] = useState('business') // 'business' | 'accounting'
  const [sourceFilter, setSourceFilter] = useState('all') // 'all' | lot type
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [success, setSuccess] = useState('')

  // ตัวกรองช่วงเวลา (Date Range Filters)
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [datePreset, setDatePreset] = useState('all') // 'all' | 'today' | '7days' | '30days' | 'thisMonth' | 'thisYear' | 'custom'

  const handleDatePreset = (preset) => {
    setDatePreset(preset)
    const today = new Date()
    const formatDate = localYmd

    if (preset === 'all') {
      setStartDate('')
      setEndDate('')
    } else if (preset === 'today') {
      const t = formatDate(today)
      setStartDate(t)
      setEndDate(t)
    } else if (preset === '7days') {
      const p = new Date()
      p.setDate(today.getDate() - 7)
      setStartDate(formatDate(p))
      setEndDate(formatDate(today))
    } else if (preset === '30days') {
      const p = new Date()
      p.setDate(today.getDate() - 30)
      setStartDate(formatDate(p))
      setEndDate(formatDate(today))
    } else if (preset === 'thisMonth') {
      const firstDay = new Date(today.getFullYear(), today.getMonth(), 1)
      setStartDate(formatDate(firstDay))
      setEndDate(formatDate(today))
    } else if (preset === 'thisYear') {
      const firstDay = new Date(today.getFullYear(), 0, 1)
      setStartDate(formatDate(firstDay))
      setEndDate(formatDate(today))
    }
  }

  // Form state สำหรับรับวัสดุเข้าโดยตรง
  const [selectedItemId, setSelectedItemId] = useState('')
  const [qty, setQty] = useState('')
  const [unitPrice, setUnitPrice] = useState('')
  const [projectId, setProjectId] = useState('')
  const [taxInvoiceDate, setTaxInvoiceDate] = useState(localToday())

  const loadData = useCallback(() => {
    setLoadError('')
    // each part fills in as it arrives; a failed one must say so instead of showing an empty list
    const fill = (set) => (res) => {
      set(res.data ?? [])
      if (res.error) setLoadError(loadErrorOf(res))
    }
    fetchAll(() => supabase.from('stock_lots')
      .select('id, item_id, grn_item_id, lot_type, received_date, qty_received, qty_remaining, unit_cost, created_at, inventory_items(id, item_code, item_name, unit, avg_unit_cost), projects(id, project_code, project_name), goods_receipt_items(goods_receipts(id, grn_no, po_id, purchase_orders(id, po_no, vendors(id, vendor_code, vendor_name))))')
      .order('created_at', { ascending: false })
      .order('received_date', { ascending: false }))
      .then(fill(setRows))

    fetchAll(() => supabase.from('inventory_items')
      .select('id, item_code, item_name, unit, qty_on_hand, avg_unit_cost')
      .order('item_name'))
      .then(fill(setItems))

    supabase.from('item_categories')
      .select('id, name, code_prefix')
      .order('name')
      .then(fill(setCategories))

    supabase.from('projects')
      .select('id, project_code, project_name')
      .order('project_code')
      .then(fill(setProjects))

    fetchAll(() => supabase.from('purchase_orders')
      .select('*, vendors(id, vendor_code, vendor_name), projects(id, project_code, project_name), purchase_order_items(id, item_id, item_name, quantity, unit, unit_price, qty_received)')
      .in('status', ['open', 'partial', 'pending_receipt'])
      .order('order_date', { ascending: false }))
      .then(fill(setPendingPos))
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  // an alert link can switch the tab without going through the tab buttons
  useEffect(() => setCurrentPage(1), [activeMainTab])

  const selectedItem = items.find((i) => i.id === selectedItemId)

  const handleItemSelect = (id) => {
    setSelectedItemId(id)
    const it = items.find((i) => i.id === id)
    if (it && it.avg_unit_cost && !unitPrice) {
      setUnitPrice(String(it.avg_unit_cost))
    }
  }

  // ฟังก์ชันเปิด Modal สร้างพัสดุใหม่ด่วน
  const handleOpenQuickItemModal = (name = '') => {
    setQuickItemName(name)
    setQuickItemCatId(categories[0]?.id || '')
    setQuickItemUnit('ชิ้น')
    setQuickItemError('')
    setShowQuickItemModal(true)
  }

  // ฟังก์ชันบันทึกพัสดุใหม่ด่วน
  const handleQuickCreateItem = async (e) => {
    e.preventDefault()
    if (!quickItemName.trim()) {
      setQuickItemError('กรุณาระบุชื่อพัสดุ')
      return
    }
    if (!quickItemCatId) {
      setQuickItemError('กรุณาเลือกหมวดหมู่')
      return
    }

    setQuickItemSaving(true)
    setQuickItemError('')

    try {
      const selectedCat = categories.find((c) => c.id === quickItemCatId)
      const prefix = selectedCat?.code_prefix || 'ITM'

      const { data: codeRows } = await supabase
        .from('inventory_items')
        .select('item_code')
        .ilike('item_code', `${prefix.replace(/[\\%_]/g, '\\$&')}%`)
        .order('item_code', { ascending: false })
        .limit(50)
      let genCode = nextItemCode(prefix, (codeRows || []).map((r) => r.item_code))

      // another user may take the same code between the read and the insert: retry with the next number
      let newIt = null
      let insErr = null
      for (let attempt = 0; attempt < 5; attempt++) {
        const res = await supabase
          .from('inventory_items')
          .insert({
            item_code: genCode,
            item_name: quickItemName.trim(),
            category_id: quickItemCatId,
            unit: quickItemUnit.trim() || 'ชิ้น',
            qty_on_hand: 0,
            avg_unit_cost: 0,
            reorder_point: 5,
          })
          .select('id, item_code, item_name, unit, qty_on_hand, avg_unit_cost')
          .single()
        newIt = res.data
        insErr = res.error
        if (!insErr || insErr.code !== '23505') break
        genCode = nextItemCode(prefix, [genCode])
      }

      if (insErr) throw insErr

      // บันทึกสำเร็จ: นำเข้าลิสต์และเลือกตัวนี้ในฟอร์มทันที
      setItems((prev) => [newIt, ...prev])
      setSelectedItemId(newIt.id)
      setShowQuickItemModal(false)
      setQuickItemName('')
      setQuickItemUnit('ชิ้น')
    } catch (err) {
      console.error('Quick create item failed:', err)
      setQuickItemError(err.message || 'สร้างพัสดุไม่สำเร็จ')
    } finally {
      setQuickItemSaving(false)
    }
  }

  // ฟังก์ชันเปิด Modal ตรวจรับของเข้าสโตร์จาก PO
  const handleOpenReceiveModal = (po) => {
    setReceivingPo(po)
    const initialQty = {}
    po.purchase_order_items?.forEach((it) => {
      const remain = Math.max(0, Number(it.quantity || 0) - Number(it.qty_received || 0))
      initialQty[it.id] = String(remain)
    })
    setReceiveQuantities(initialQty)
    setReceiveModalError('')
  }

  // ฟังก์ชันยืนยันตรวจรับเข้าสโตร์
  const handleConfirmReceive = async () => {
    if (!receivingPo) return
    const poItems = receivingPo.purchase_order_items || []
    const itemsToReceive = buildReceivePayloadItems({
      po: receivingPo,
      poItems,
      receiveQtyMap: receiveQuantities,
    })

    if (itemsToReceive.length === 0) {
      setReceiveModalError('กรุณาระบุจำนวนที่ต้องการรับเข้าสโตร์อย่างน้อย 1 รายการ')
      return
    }

    setReceivingSubmitting(true)
    setReceiveModalError('')

    try {
      const grRes = await executePoGoodsReceipt({
        po: receivingPo,
        poItems,
        receiveItems: itemsToReceive,
        actorId: profile?.id || null,
        client: supabase,
      })

      setSuccess(
        grRes?.accountingError
          ? `รับของเข้าสโตร์แล้วสำหรับ ${receivingPo.po_no} แต่ลงบัญชี/ตั้งเจ้าหนี้ไม่สำเร็จ: ${grRes.accountingError} — อย่ารับของซ้ำ ให้ตรวจสอบบัญชีของ GRN นี้`
          : `ตรวจรับของเข้าสโตร์ ลงบัญชี GL และตั้งเจ้าหนี้ (AP) เรียบร้อยสำหรับ ${receivingPo.po_no}`
      )
      setReceivingPo(null)
      loadData()
      window.dispatchEvent(new Event('store-issues-updated')) // refresh the awaiting-goods counts
      setTimeout(() => setSuccess(''), grRes?.accountingError ? 15000 : 4000)
    } catch (err) {
      console.error('Confirm goods receipt failed:', err)
      setReceiveModalError(err.message || 'บันทึกตรวจรับของไม่สำเร็จ')
    } finally {
      setReceivingSubmitting(false)
    }
  }

  // ฟังก์ชันบันทึกรับวัสดุเข้าสโตร์โดยตรง
  async function handleDirectStockIn() {
    if (!selectedItemId) return setError('กรุณาเลือกวัสดุที่ต้องการรับเข้า')
    const quantity = toIntQty(qty)
    const price = Number(unitPrice)
    if (!quantity || quantity <= 0) return setError('จำนวนต้องมากกว่า 0')
    if (isNaN(price) || price < 0) return setError('ราคาต่อชิ้นไม่ถูกต้อง')

    setSaving(true)
    setError('')
    setSuccess('')

    try {
      // the list may be stale (an issue or receipt since it loaded): read the row now, and write back only if it is unchanged
      const { data: it, error: readErr } = await supabase
        .from('inventory_items')
        .select('qty_on_hand, avg_unit_cost')
        .eq('id', selectedItemId)
        .single()
      if (readErr || !it) throw new Error(`อ่านยอดสต็อกปัจจุบันไม่สำเร็จ: ${readErr?.message || 'ไม่พบวัสดุ'}`)
      const curQty = Number(it.qty_on_hand || 0)
      const curAvg = Number(it.avg_unit_cost || 0)
      const newQty = curQty + quantity
      const newAvg = newQty > 0 ? Math.round(((curQty * curAvg) + (quantity * price)) / newQty * 100) / 100 : price

      // 1. บันทึกล็อต
      const { data: lotRow, error: lotErr } = await supabase.from('stock_lots').insert({
        item_id: selectedItemId,
        source_project_id: projectId || null,
        lot_type: 'receipt',
        qty_received: quantity,
        qty_remaining: quantity,
        unit_cost: price,
        received_date: taxInvoiceDate || localToday(),
      }).select('id').single()
      if (lotErr) throw lotErr

      // 2. อัปเดตสต็อกคงเหลือ (ล้มแล้วลบล็อตที่เพิ่งสร้าง ไม่ให้ล็อตกับยอดคงเหลือไม่ตรงกัน)
      const { data: updRows, error: updErr } = await supabase.from('inventory_items').update({
        qty_on_hand: newQty,
        avg_unit_cost: newAvg,
      }).eq('id', selectedItemId).eq('qty_on_hand', curQty).select('id')
      if (updErr || !updRows?.length) {
        if (lotRow?.id) await supabase.from('stock_lots').delete().eq('id', lotRow.id)
        throw updErr || new Error('ยอดสต็อกเปลี่ยนระหว่างบันทึก (มีการเบิก/รับของ) กรุณาลองใหม่ — ยังไม่ได้รับเข้า')
      }

      setSuccess(`รับเข้า "${selectedItem?.item_name}" จำนวน ${quantity} ${selectedItem?.unit || ''} (ราคา @${baht(price)} บ.) เรียบร้อย (เพิ่มสต็อกเท่านั้น ไม่ได้ลงบัญชี)`)
      setTimeout(() => setSuccess(''), 4000)
      setSelectedItemId('')
      setQty('')
      setUnitPrice('')
      setProjectId('')
      setShowStockInForm(false)
      loadData()
      window.dispatchEvent(new Event('store-issues-updated')) // refresh the awaiting-goods counts
    } catch (err) {
      console.error(err)
      setError(err.message || 'บันทึกรับเข้าไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  // รีเซ็ตหน้าเมื่อตัวกรองค้นหาหรือช่วงเวลาเปลี่ยน (ต้องอยู่ก่อน Early Return)
  useEffect(() => {
    setCurrentPage(1)
  }, [search, startDate, endDate, pendingSortBy, pendingStatusFilter, pendingDueFilter])

  // ป้องกันการแสดงผลล็อตซ้ำซ้อน (Deduplication) ทั้งกรณีล็อตตรงกับ GRN และล็อตที่บันทึกซ้ำซ้อน
  const deduplicatedRows = useMemo(() => {
    if (!rows || rows.length === 0) return []

    return dedupeReceiptLots(rows).sort((a, b) => {
      if (sortBy === 'name_asc') return (a.inventory_items?.item_name || '').localeCompare(b.inventory_items?.item_name || '', 'th')
      if (sortBy === 'name_desc') return (b.inventory_items?.item_name || '').localeCompare(a.inventory_items?.item_name || '', 'th')
      if (sortBy === 'code_asc') return (a.inventory_items?.item_code || '').localeCompare(b.inventory_items?.item_code || '', undefined, { numeric: true })
      if (sortBy === 'code_desc') return (b.inventory_items?.item_code || '').localeCompare(a.inventory_items?.item_code || '', undefined, { numeric: true })
      if (sortBy === 'qty_desc') return Number(b.qty_received || 0) - Number(a.qty_received || 0)
      if (sortBy === 'amount_desc') return (Number(b.qty_received || 0) * Number(b.unit_cost || 0)) - (Number(a.qty_received || 0) * Number(a.unit_cost || 0))
      if (sortBy === 'date_asc') {
        const timeA = new Date(a.created_at || a.received_date || 0).getTime()
        const timeB = new Date(b.created_at || b.received_date || 0).getTime()
        return timeA - timeB
      }

      // Default: date_desc (วันที่และเวลาที่บันทึกรับเข้าจริงล่าสุด Timestamp ล่าสุดอยู่บนสุดเสมอ)
      const timeA = new Date(a.created_at || a.received_date || 0).getTime()
      const timeB = new Date(b.created_at || b.received_date || 0).getTime()
      if (timeB !== timeA) return timeB - timeA

      const dComp = (b.received_date || '').localeCompare(a.received_date || '')
      if (dComp !== 0) return dComp

      const aGri = Array.isArray(a.goods_receipt_items) ? a.goods_receipt_items[0] : a.goods_receipt_items
      const bGri = Array.isArray(b.goods_receipt_items) ? b.goods_receipt_items[0] : b.goods_receipt_items
      const aGrn = aGri?.goods_receipts?.grn_no || ''
      const bGrn = bGri?.goods_receipts?.grn_no || ''
      if (aGrn && bGrn) return bGrn.localeCompare(aGrn)
      if (bGrn && !aGrn) return 1
      if (aGrn && !bGrn) return -1

      return (b.id || '').localeCompare(a.id || '')
    })
  }, [rows, sortBy])

  const shown = useMemo(() => {
    if (!deduplicatedRows) return []
    const q = search.trim().toLowerCase()
    const searched = deduplicatedRows.filter((r) => {
      if (q) {
        const itemName = (r.inventory_items?.item_name ?? '').toLowerCase()
        const itemCode = (r.inventory_items?.item_code ?? '').toLowerCase()
        const grnNo = (r.goods_receipt_items?.goods_receipts?.grn_no ?? '').toLowerCase()
        const poNo = (r.goods_receipt_items?.goods_receipts?.purchase_orders?.po_no ?? '').toLowerCase()
        const projName = (r.projects?.project_name ?? '').toLowerCase()
        const projCode = (r.projects?.project_code ?? '').toLowerCase()

        const match =
          itemName.includes(q) ||
          itemCode.includes(q) ||
          grnNo.includes(q) ||
          poNo.includes(q) ||
          projName.includes(q) ||
          projCode.includes(q)
        if (!match) return false
      }

      if (startDate && r.received_date < startDate) return false
      if (endDate && r.received_date > endDate) return false
      return true
    })
    return filterReceiptView(searched, { view: docViewMode, source: sourceFilter })
  }, [deduplicatedRows, search, startDate, endDate, docViewMode, sourceFilter])

  const paginatedRows = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return shown.slice(start, start + pageSize)
  }, [shown, currentPage, pageSize])

  const filteredPendingPos = useMemo(() => {
    if (!pendingPos) return []
    const q = search.trim().toLowerCase()
    const searched = pendingPos.filter((po) => {
      if (!q) return true
      const poNo = (po.po_no || '').toLowerCase()
      const vName = (po.vendors?.vendor_name || po.custom_vendor_name || '').toLowerCase()
      const pName = (po.projects?.project_name || po.custom_project_name || '').toLowerCase()
      const pCode = (po.projects?.project_code || '').toLowerCase()
      const itemMatch = (po.purchase_order_items || []).some((it) => (it.item_name || '').toLowerCase().includes(q))
      return poNo.includes(q) || vName.includes(q) || pName.includes(q) || pCode.includes(q) || itemMatch
    })
    return filterAndSortPendingPos(searched, { status: pendingStatusFilter, due: pendingDueFilter, sortBy: pendingSortBy })
  }, [pendingPos, search, pendingStatusFilter, pendingDueFilter, pendingSortBy])

  const paginatedPendingPos = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filteredPendingPos.slice(start, start + pageSize)
  }, [filteredPendingPos, currentPage, pageSize])

  if (!rows) return <p className="text-slate-500 dark:text-slate-400">{error || 'กำลังโหลดประวัติรับเข้า...'}</p>
  const totalValue = receiptTotalValue(shown)

  return (
    <div className="space-y-4">
      {/* ส่วนหัว และปุ่มรับเข้า */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">รับของเข้าสโตร์ (Goods Receipts - RI)</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">แสดงรายการล็อตที่รับเข้าสโตร์ ทั้งจากใบสั่งซื้อ (PO) และรับเข้าโดยตรง (ลงบัญชีเฉพาะการรับตาม PO)</p>
          </div>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setShowStockInForm(!showStockInForm)}
            className="btn-primary flex items-center gap-1.5 shadow-sm !py-2"
          >
            <span>{showStockInForm ? '▲ ซ่อนแบบฟอร์ม' : '+ รับวัสดุเข้าสโตร์โดยตรง'}</span>
          </button>
        )}
      </div>

      <LoadError error={loadError} onRetry={loadData} />
      {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {success && <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{success}</div>}

      {/* ฟอร์มรับวัสดุเข้าสโตร์โดยตรง */}
      {showStockInForm && canEdit && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50/60 p-5 shadow-sm transition space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-emerald-200">
            <div>
              <h3 className="font-bold text-emerald-950 flex items-center gap-2">
                <span>บันทึกรับวัสดุเข้าสโตร์ (Direct Stock-In)</span>
              </h3>
              <p className="text-sm text-emerald-800 mt-0.5">
                ระบุจำนวน ราคาต่อหน่วย และโครงการที่ตัดต้นทุน (เพิ่มสต็อกเท่านั้น ไม่ลงบัญชีและภาษีซื้อ)
              </p>
            </div>
            <button
              onClick={() => setShowStockInForm(false)}
              className="text-sm text-slate-500 hover:text-black dark:text-slate-400"
            >
               ปิด
            </button>
          </div>

          {/* แถวที่ 1: วันที่รับของ */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-white rounded-lg border border-emerald-200 dark:bg-slate-900">
            <div>
              <label className="block text-sm font-bold text-emerald-950 mb-1">
                วันที่รับของจริง
              </label>
              <input
                type="date"
                className="input w-full text-sm"
                value={taxInvoiceDate}
                onChange={(e) => setTaxInvoiceDate(e.target.value)}
              />
            </div>
          </div>

          {/* แถวที่ 2: วัสดุ, จำนวน, ราคา, โครงการ */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4 items-start">
            <div className="md:col-span-1">
              <label className="block truncate text-sm font-semibold text-emerald-950 dark:text-emerald-200 mb-1">
                ค้นหาและเลือกวัสดุที่รับเข้า *
              </label>
              <SearchableItemSelect
                items={items}
                value={selectedItemId}
                onChange={handleItemSelect}
                placeholder="พิมพ์ค้นหารหัส หรือชื่อพัสดุ..."
                onCreateNew={can(profile?.role, 'stock_master') ? handleOpenQuickItemModal : undefined}
                required
              />
            </div>

            <div>
              <label className="block truncate text-sm font-semibold text-emerald-950 dark:text-emerald-200 mb-1">
                จำนวนที่รับเข้า * {selectedItem?.unit ? `(${selectedItem.unit})` : ''}
              </label>
              <input
                className="input w-full text-sm font-bold text-slate-900 dark:text-slate-100"
                type="number"
                min="1"
                step="1"
                placeholder="ระบุจำนวนเต็ม"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            </div>

            <div>
              <label className="block truncate text-sm font-semibold text-emerald-950 dark:text-emerald-200 mb-1">
                ราคาต่อชิ้น / ต่อหน่วย (บาท) *
              </label>
              <input
                className="input w-full text-sm font-bold text-slate-900 dark:text-slate-100"
                type="number"
                min="0"
                step="0.01"
                placeholder="ราคาต่อหน่วย"
                value={unitPrice}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setUnitPrice(e.target.value)}
              />
            </div>

            <div>
              <label className="block truncate text-sm font-semibold text-emerald-950 dark:text-emerald-200 mb-1">
                โครงการที่ตัดต้นทุน (ถ้ามี)
              </label>
              <SearchableProjectSelect
                projects={projects}
                value={projectId}
                onChange={setProjectId}
                placeholder="ค้นหาโครงการ (เว้นว่าง = ของกลางบริษัท)..."
              />
            </div>
          </div>

          {selectedItem && Number(qty) > 0 && Number(unitPrice) >= 0 && (
            <div className="mt-3 flex items-center justify-between rounded-lg bg-white dark:bg-slate-800 p-3 border border-emerald-200 dark:border-emerald-800 text-sm">
              <div className="space-x-2 text-emerald-900 dark:text-emerald-300">
                <span>วัสดุ: <b className="dark:text-white">{selectedItem.item_name}</b></span>
                <span>· รับเข้า: <b className="dark:text-white">{qty} {selectedItem.unit}</b> @ <b className="dark:text-white">{baht(unitPrice)} บาท</b></span>
              </div>
              <div className="font-bold text-sm text-emerald-950 dark:text-emerald-200">
                มูลค่ารับเข้ารวม: <b className="dark:text-amber-400">{baht(Number(qty) * Number(unitPrice))}</b> บาท
              </div>
            </div>
          )}

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              className="btn-ghost !py-1.5 text-sm"
              onClick={() => setShowStockInForm(false)}
            >
              ยกเลิก
            </button>
            <button
              type="button"
              className="btn-primary !py-1.5 text-sm bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white"
              onClick={handleDirectStockIn}
              disabled={saving || !selectedItemId || !Number(qty) || Number(unitPrice) < 0}
            >
              {saving ? 'กำลังบันทึก...' : 'ยืนยันรับเข้าสโตร์'}
            </button>
          </div>
        </div>
      )}

      {/* แท็บหลัก: รับเข้าสโตร์แล้ว (ประวัติ RI) vs ใบสั่งซื้อรอรับเข้า (Pending Deliveries) */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveMainTab('received')
                setCurrentPage(1)
              }}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition cursor-pointer border ${
                activeMainTab === 'received'
                  ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                  : 'bg-white dark:bg-slate-900 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800 hover:bg-sky-50 dark:hover:bg-sky-950/30'
              }`}
            >
              <span>ประวัติรับเข้าสโตร์แล้ว (Goods Receipts - RI)</span>
              <span className={`px-2 py-0.5 rounded-full text-xs font-mono font-bold ${
                activeMainTab === 'received' ? 'bg-white/20 text-white dark:bg-slate-900' : 'bg-sky-100 dark:bg-sky-900/40 text-sky-800 dark:text-sky-300'
              }`}>
                {shown.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveMainTab('pending_po')
                setCurrentPage(1)
              }}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition cursor-pointer border ${
                activeMainTab === 'pending_po'
                  ? 'bg-amber-500 text-slate-950 border-amber-600 font-semibold shadow-xs'
                  : 'bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800 hover:bg-amber-50 dark:hover:bg-amber-950/30'
              }`}
            >
              <span>นำเข้า / ตรวจรับของเข้าสโตร์</span>
              {pendingPos.length > 0 ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.2 rounded-full text-sm font-mono font-black bg-rose-500 text-white shadow-xs">
                  <span>({pendingPos.length})</span>
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-xs font-mono text-slate-400 dark:text-slate-500">0</span>
              )}
            </button>
          </div>

          {/* ช่องค้นหาด่วน & ตัวเลือกการเรียงลำดับมาตรฐาน */}
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <input
              className="input text-sm w-full sm:w-64"
              placeholder={activeMainTab === 'received' ? "ค้นหารหัส / ชื่อพัสดุ / เลขที่ RI..." : "ค้นหาเลขที่ PO / ผู้ขาย / วัสดุ..."}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {activeMainTab === 'received' && (
              <TableSortFilter
                value={sortBy}
                onChange={setSortBy}
                options={RECEIPTS_SORT_OPTIONS}
              />
            )}
            {activeMainTab === 'pending_po' && (
              <>
                <select className="input text-sm w-auto" value={pendingStatusFilter} onChange={(e) => setPendingStatusFilter(e.target.value)} aria-label="กรองตามสถานะ">
                  <option value="all">สถานะ: ทั้งหมด</option>
                  <option value="waiting">รอรับเข้าสโตร์</option>
                  <option value="partial">รับแล้วบางส่วน</option>
                </select>
                <select className="input text-sm w-auto" value={pendingDueFilter} onChange={(e) => setPendingDueFilter(e.target.value)} aria-label="กรองตามกำหนดส่ง">
                  <option value="all">กำหนดส่ง: ทั้งหมด</option>
                  <option value="overdue">เกินกำหนด</option>
                  <option value="soon">ใกล้ถึงกำหนด (≤ 7 วัน)</option>
                  <option value="no_date">ไม่ระบุกำหนดส่ง</option>
                </select>
                <TableSortFilter
                  value={pendingSortBy}
                  onChange={setPendingSortBy}
                  options={PENDING_PO_SORT_OPTIONS}
                />
              </>
            )}
          </div>
        </div>
      </div>

      {activeMainTab === 'pending_po' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-4 text-sm text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-3">
              <span className="text-2xl p-2 bg-amber-100 dark:bg-amber-900/50 rounded-xl"></span>
              <div>
                <h4 className="font-bold text-sm text-amber-950 dark:text-amber-100">ใบสั่งซื้อที่อยู่ระหว่างรอสินค้าส่งมอบเข้าสโตร์ (Pending Deliveries)</h4>
                <p className="text-amber-800 dark:text-amber-300 mt-0.5">
                  เมื่อผู้ขายนำของมาส่งถึงโกดัง/ไซต์งาน ให้กดปุ่ม <b>"ตรวจรับเข้าสโตร์"</b> เพื่อระบุจำนวนที่รับจริง ตรวจรับเข้าคลัง และออกเลขที่ใบรับของ (RI) ทันที
                </p>
              </div>
            </div>
            <Link
              to="/purchasing?tab=po"
              className="text-sm font-bold text-amber-900 dark:text-amber-200 underline hover:no-underline flex items-center gap-1"
            >
              <span>ไปที่ฝ่ายจัดซื้อ (PO Hub)</span>
              <span>&rarr;</span>
            </Link>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
            <table className="table-auto w-full text-left text-sm divide-y divide-slate-200 dark:divide-slate-800 border-collapse">
              <thead className="erp-thead">
                <tr>
                  <th className="py-3 px-3 text-center w-36 border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap">เลขที่ PO</th>
                  <th className="py-3 px-4 min-w-[200px] border-r border-slate-200/70 dark:border-slate-700/60">ร้านค้า / ผู้ขาย</th>
                  <th className="py-3 px-4 min-w-[160px] border-r border-slate-200/70 dark:border-slate-700/60">โครงการ / หน้างาน</th>
                  <th className="py-3 px-4 text-center w-48 border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap">กำหนดส่งมอบ</th>
                  <th className="py-3 px-4 text-center w-36 border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap">ความคืบหน้ารับ</th>
                  <th className="py-3 px-4 text-center w-48 whitespace-nowrap">การดำเนินการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900">
                {filteredPendingPos.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="erp-empty">
                      {search || pendingStatusFilter !== 'all' || pendingDueFilter !== 'all' ? 'ไม่พบใบสั่งซื้อที่ตรงกับคำค้นหาหรือตัวกรอง' : 'ไม่มีใบสั่งซื้อที่ค้างรับของ (รับของเข้าสโตร์ครบทุกใบแล้ว )'}
                    </td>
                  </tr>
                ) : (
                  paginatedPendingPos.map((po, rowIdx) => {
                    const isExpanded = expandedPendingPoIds.has(po.id)
                    const dueStatus = getPoDueStatus(po)
                    const vendorName = po.vendors?.vendor_name || po.custom_vendor_name || 'ไม่ระบุผู้ขาย'
                    const projCode = po.projects?.project_code || ''
                    const projName = po.projects?.project_name || po.custom_project_name || 'ของกลางบริษัท'
                    const itemsList = po.purchase_order_items || []
                    const totalQty = itemsList.reduce((s, it) => s + (Number(it.quantity) || 0), 0)
                    const receivedQty = itemsList.reduce((s, it) => s + (Number(it.qty_received) || 0), 0)
                    const isPartial = receivedQty > 0 && receivedQty < totalQty
                    // ความคืบหน้านับเป็นรายการ (หน่วยของแต่ละรายการต่างกัน จึงไม่รวมจำนวน)
                    const doneItems = itemsList.filter((it) => Number(it.qty_received) >= Number(it.quantity)).length
                    const progressPct = itemsList.length ? Math.round((doneItems / itemsList.length) * 100) : 0

                    return (
                      <Fragment key={po.id}>
                        {/* แถวหลัก (Collapsed Row) แสดง 4 คอลัมน์สำคัญ สะอาดตา พอดีหน้าจอ 100% */}
                        <tr
                          onClick={(e) => {
                            if (e.target.closest('button, a, input, select')) return
                            toggleExpandPendingPo(po.id)
                          }}
                          className={`cursor-pointer transition-colors border-b border-slate-200 dark:border-slate-800 ${
                            isExpanded
                              ? 'bg-amber-50/70 dark:bg-amber-950/40'
                              : rowIdx % 2 === 0
                              ? 'bg-white dark:bg-slate-900'
                              : 'bg-slate-50/70 dark:bg-slate-800/40'
                          } hover:!bg-amber-50/70 dark:hover:!bg-slate-750`}
                        >
                          {/* 1. เลขที่ PO + ป้ายสถานะ */}
                          <td className="py-3 px-3 text-center font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap align-middle border-r border-slate-200/60 dark:border-slate-800/60">
                            <Link
                              to={`/purchasing/po/${po.id}`}
                              className="hover:underline font-mono inline-flex items-center justify-center gap-1 text-sm"
                            >
                              <span>{po.po_no}</span>
                            </Link>
                            <div className="mt-0.5">
                              {isPartial ? (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-700">
                                  รับแล้วบางส่วน
                                </span>
                              ) : (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-bold bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-700">
                                  รอรับเข้าสโตร์
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 2. ร้านค้า / ผู้ขาย + ยอดเงินย่อ */}
                          <td className="py-3 px-4 align-middle border-r border-slate-200/60 dark:border-slate-800/60">
                            <div className="font-bold text-slate-900 dark:text-slate-100 text-sm">
                              {vendorName}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-2">
                              <span>สั่งเมื่อ {formatThaiDate(po.order_date)}</span>
                              <span className="text-slate-300 dark:text-slate-600">•</span>
                              <span className="font-semibold text-slate-700 dark:text-slate-300">ยอดรวม ฿{baht(po.grand_total || po.total_amount || 0)}</span>
                            </div>
                          </td>

                          {/* 3. โครงการ / หน้างาน */}
                          <td className="py-3 px-4 align-middle border-r border-slate-200/60 dark:border-slate-800/60">
                            {projCode ? <div className="font-mono text-xs font-bold text-amber-600">{projCode}</div> : null}
                            <div className="text-sm text-slate-800 dark:text-slate-200 line-clamp-2" title={projName}>{projName}</div>
                          </td>

                          {/* 4. กำหนดส่งมอบ */}
                          <td className="py-3 px-4 text-center align-middle border-r border-slate-200/60 dark:border-slate-800/60 whitespace-nowrap">
                            <div className="font-mono text-sm font-bold text-slate-800 dark:text-slate-200">
                              {po.expected_delivery_date ? formatThaiDate(po.expected_delivery_date) : '-'}
                            </div>
                            {dueStatus && (
                              <div className="mt-1 flex justify-center">
                                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold border ${dueStatus.badgeCls}`}>
                                  <span>{dueStatus.icon}</span>
                                  <span>{dueStatus.label}</span>
                                </span>
                              </div>
                            )}
                          </td>

                          {/* 5. ความคืบหน้ารับ (นับรายการ) */}
                          <td className="py-3 px-4 text-center align-middle border-r border-slate-200/60 dark:border-slate-800/60 whitespace-nowrap">
                            <div className="text-sm font-bold text-slate-800 dark:text-slate-200">{doneItems} / {itemsList.length} รายการ</div>
                            <div className="mt-1 mx-auto h-1.5 w-24 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
                              <div className="h-full bg-emerald-500" style={{ width: `${progressPct}%` }} />
                            </div>
                          </td>

                          {/* 6. ปุ่มตรวจรับเข้าสโตร์ + ปุ่มขยายดูรายละเอียดเพิ่มเติม */}
                          <td className="py-3 px-4 text-center whitespace-nowrap align-middle">
                            <div className="flex items-center justify-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleOpenReceiveModal(po)}
                                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-3.5 py-1.5 text-sm font-semibold text-white shadow-sm hover:shadow transition-all transform active:scale-95 cursor-pointer"
                                title="เปิดตรวจนับและยืนยันรับเข้าสโตร์"
                              >
                                <PackageCheck className="w-3.5 h-3.5" />
                                <span>ตรวจรับเข้าสโตร์</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => toggleExpandPendingPo(po.id)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-all cursor-pointer ${
                                  isExpanded
                                    ? 'bg-amber-100 dark:bg-amber-900/80 text-amber-800 dark:text-amber-200 border-amber-300 dark:border-amber-700'
                                    : 'bg-slate-100/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700'
                                }`}
                                title={isExpanded ? 'ย่อรายละเอียด' : 'เลื่อนลงดูรายละเอียดเพิ่มเติม'}
                              >
                                <span>{isExpanded ? 'ย่อ' : 'รายละเอียด'}</span>
                                {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                              </button>
                            </div>
                          </td>
                        </tr>

                        {/* แถวขยายข้อมูล (Accordion Detail Panel - เลื่อนลงมาให้เห็นชัดเจน) */}
                        {isExpanded && (
                          <tr className="bg-amber-50/50 dark:bg-amber-950/25 border-b-2 border-amber-200 dark:border-amber-800 animate-in fade-in duration-150">
                            <td colSpan={6} className="py-3.5 px-4 sm:px-6">
                              <div className="bg-white dark:bg-slate-900 rounded-xl p-3.5 border border-amber-200 dark:border-amber-800 shadow-xs space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
                                  <div className="flex items-center gap-2">
                                    <span className="text-sm font-bold text-amber-900 dark:text-amber-300">
                                      ข้อมูลโครงการและรายการพัสดุ ({po.po_no})
                                    </span>
                                    {isPartial ? (
                                      <span className="text-xs font-mono text-amber-700 dark:text-amber-300">
                                        รับแล้ว {receivedQty}/{totalQty} หน่วย
                                      </span>
                                    ) : null}
                                  </div>
                                  <Link
                                    to={`/purchasing/po/${po.id}`}
                                    className="text-sm font-bold text-amber-700 dark:text-amber-400 hover:underline inline-flex items-center gap-1"
                                  >
                                    <span>เปิดดูใบสั่งซื้อฉบับเต็ม</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </Link>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                                  {/* 1. โครงการเป้าหมาย */}
                                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                                    <div className="text-xs text-slate-500 dark:text-slate-400 font-semibold">โครงการเป้าหมาย</div>
                                    <div className="font-bold text-slate-800 dark:text-slate-200 mt-0.5 truncate" title={`${projCode} ${projName}`}>
                                      {projCode ? <span className="font-mono text-amber-600 mr-1">{projCode}</span> : null}
                                      {projName}
                                    </div>
                                  </div>

                                  {/* 2. ลูกค้า / ผู้ว่าจ้าง */}
                                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                                    <div className="text-xs text-slate-500 dark:text-slate-400 font-semibold">ลูกค้า / ผู้ว่าจ้าง</div>
                                    <div className="font-bold text-blue-700 dark:text-sky-300 mt-0.5 truncate" title={po.customer_name}>
                                      {po.customer_name || '-'}
                                    </div>
                                  </div>

                                  {/* 3. ยอดเงินสั่งซื้อ */}
                                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                                    <div className="text-xs text-slate-500 dark:text-slate-400 font-semibold">มูลค่าสั่งซื้อรวม</div>
                                    <div className="font-mono font-bold text-emerald-700 dark:text-emerald-400 mt-0.5 text-sm">
                                      ฿{baht(po.grand_total || po.total_amount || 0)}
                                    </div>
                                  </div>

                                  {/* 4. สถานะรับของ */}
                                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                                    <div className="text-xs text-slate-500 dark:text-slate-400 font-semibold">สถานะการส่งมอบ</div>
                                    <div className="mt-0.5 font-bold text-slate-700 dark:text-slate-300">
                                      {isPartial ? `ทยอยรับแล้ว (${receivedQty}/${totalQty})` : 'รอส่งมอบทั้งหมด 100%'}
                                    </div>
                                  </div>
                                </div>

                                {/* รายการพัสดุใน PO */}
                                {itemsList.length > 0 && (
                                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                                    <div className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                                      <Package className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                                      <span>รายการพัสดุที่ต้องตรวจรับ ({itemsList.length} รายการ):</span>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                                      {itemsList.map((it, idx) => {
                                        const itRemain = Math.max(0, Number(it.quantity || 0) - Number(it.qty_received || 0))
                                        return (
                                          <div key={idx} className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-700/60 flex items-center justify-between text-xs">
                                            <span className="font-medium text-slate-800 dark:text-slate-200 truncate pr-2" title={it.item_name}>
                                              • {it.item_name}
                                            </span>
                                            <span className="font-mono shrink-0 font-bold text-slate-600 dark:text-slate-300">
                                              {Number(it.qty_received) || 0}/{Number(it.quantity) || 0} {it.unit}
                                              {itRemain > 0 && (
                                                <span className="ml-1 text-xs text-amber-600 dark:text-amber-400">
                                                  (ค้าง {itRemain})
                                                </span>
                                              )}
                                            </span>
                                          </div>
                                        )
                                      })}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          {filteredPendingPos.length > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3 shadow-xs">
              <Pagination
                currentPage={currentPage}
                totalItems={filteredPendingPos.length}
                pageSize={pageSize}
                onPageChange={setCurrentPage}
                onPageSizeChange={(newSize) => {
                  setPageSize(newSize)
                  setCurrentPage(1)
                }}
                pageSizeOptions={[10, 20, 50]}
              />
            </div>
          )}
        </div>
      )}

      {activeMainTab === 'received' && (
        <div className="space-y-4">
          {/* แถบตัวกรองมุมมอง Dual-Status และช่วงเวลา */}
          <div className="space-y-2 bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-slate-700 dark:text-slate-300">มุมมอง:</span>
                <button
                  onClick={() => { setDocViewMode('business'); setCurrentPage(1) }}
                  className={`px-3 py-1 text-sm font-semibold rounded-lg transition ${
                    docViewMode === 'business' ? 'bg-[var(--primary)] text-white shadow-sm' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                   เอกสารสโตร์
                </button>
                <button
                  onClick={() => { setDocViewMode('accounting'); setCurrentPage(1) }}
                  className={`px-3 py-1 text-sm font-semibold rounded-lg transition ${
                    docViewMode === 'accounting' ? 'bg-[var(--primary)] text-white shadow-sm' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  ️ เอกสารบัญชีสต็อก (RI / GL)
                </button>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {docViewMode === 'business'
                    ? 'ทุกล็อตที่เข้าสโตร์ รวมปรับปรุง/ยกมา'
                    : 'เฉพาะล็อตที่ลงบัญชีแล้ว (RI) ใช้กระทบยอดกับบัญชี'}
                </span>
              </div>

              {/* ปุ่มพิมพ์รายงานประวัตินำเข้า (เลือกวัน/เดือน/ปี/โครงการ ได้) */}
              <button
                type="button"
                onClick={() => setShowReportModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-sm font-semibold shadow-sm transition cursor-pointer"
                title="ออกรายงานและพิมพ์ประวัติการรับเข้าสโตร์ (เลือกวัน/เดือน/ปี ได้)"
              >
                <Printer className="h-4 w-4" />
                <span>พิมพ์รายงานประวัตินำเข้า</span>
              </button>
            </div>

        {/* ตัวกรองที่มา (ประเภทล็อต) */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-sm">
          <span className="font-bold text-slate-600 dark:text-slate-300 mr-1">ที่มา:</span>
          {SOURCE_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => { setSourceFilter(f.id); setCurrentPage(1) }}
              className={`px-2.5 py-1 rounded-lg text-sm font-semibold transition ${
                sourceFilter === f.id
                  ? 'bg-[var(--primary)] text-white shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* ตัวกรองช่วงเวลาดูประวัติย้อนหลัง */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-sm">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-bold text-slate-600 dark:text-slate-300 mr-1">ช่วงเวลา:</span>
            {[
              { id: 'all', label: 'ทั้งหมด' },
              { id: 'today', label: 'วันนี้' },
              { id: '7days', label: '7 วันล่าสุด' },
              { id: '30days', label: '30 วันล่าสุด' },
              { id: 'thisMonth', label: 'เดือนนี้' },
              { id: 'thisYear', label: `ปีนี้ (${new Date().getFullYear() + 543})` },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleDatePreset(p.id)}
                className={`px-2.5 py-1 rounded-lg text-sm font-semibold transition ${
                  datePreset === p.id
                    ? 'bg-[var(--primary)] text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-slate-500 dark:text-slate-400">ตั้งแต่:</span>
            <input
              type="date"
              className="input !py-1 !px-2 text-sm w-36"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value)
                setDatePreset('custom')
              }}
            />
            <span className="text-slate-500 dark:text-slate-400">ถึง:</span>
            <input
              type="date"
              className="input !py-1 !px-2 text-sm w-36"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value)
                setDatePreset('custom')
              }}
            />
            {(startDate || endDate) && (
              <button
                type="button"
                onClick={() => handleDatePreset('all')}
                className="text-sm text-rose-600 hover:underline px-1"
                title="ล้างตัวกรองวันที่"
              >
                ล้าง
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="text-sm text-slate-700 dark:text-slate-300 flex justify-between items-center font-medium">
        <span>{docViewMode === 'accounting' ? 'มูลค่าตามบัญชี RI (ที่แสดง)' : 'มูลค่ารับเข้าจริง (ที่แสดง ไม่รวมปรับปรุง/ยกมา)'}:<b className="text-sky-800 dark:text-amber-400 font-mono text-sm font-bold">{baht(totalValue)}</b> บาท</span>
        <span className="text-slate-500 dark:text-slate-400">
          แสดง {shown.length} รายการ
          {shown.some((r) => !isRealReceipt(r)) && ` (รับเข้าจริง ${shown.filter(isRealReceipt).length})`}
        </span>
      </div>

      {/* ตารางแสดงล็อตรับเข้าพร้อม Dual Status Badges */}
      <div className="overflow-x-auto rounded-2xl bg-white dark:bg-slate-900 p-4 shadow-xs border border-slate-200 dark:border-slate-800">
        <table className="w-full text-sm sm:text-sm min-w-[1050px]">
          <thead className="erp-thead">
            <tr className="text-left">
              <th className="py-3 px-3 whitespace-nowrap">วันที่รับเข้า</th>
              <th className="py-3 px-3 whitespace-nowrap">รหัสวัสดุ</th>
              <th className="py-3 px-3 min-w-[200px]">ชื่อวัสดุ / อุปกรณ์</th>
              <th className="py-3 px-3 whitespace-nowrap">ที่มาการรับเข้า</th>
              <th className="py-3 px-3 whitespace-nowrap">โครงการต้นทาง</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">จำนวนรับเข้า</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">คงเหลือในล็อต</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">ราคา/ชิ้น (บาท)</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">มูลค่ารับเข้า</th>
              <th className="py-3 px-3 text-center whitespace-nowrap">สถานะธุรกิจ</th>
              <th className="py-3 px-3 text-center whitespace-nowrap">สถานะบัญชี (GL)</th>
              <th className="py-3 px-3 text-center whitespace-nowrap">ดูข้อมูล</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {shown.length === 0 ? (
              <tr>
                <td colSpan={12} className="erp-empty">
                  ไม่พบรายการรับเข้า
                </td>
              </tr>
            ) : (
              paginatedRows.map((r) => {
                const gri = Array.isArray(r.goods_receipt_items) ? r.goods_receipt_items[0] : r.goods_receipt_items
                const grn = gri?.goods_receipts
                return (
                  <tr
                    key={r.id}
                    onClick={() => setSelectedReceiptDetail(r)}
                    className="hover:bg-sky-50/70 dark:hover:bg-slate-800/80 transition text-sm cursor-pointer group"
                    title="คลิกเพื่อดูรายละเอียดการรับของเข้าล็อตนี้"
                  >
                    {/* วันที่และเวลารับเข้า (จัดรูปแบบ ชัดเจน สวยงาม) */}
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="flex flex-col">
                        <span className="font-mono font-bold text-slate-900 dark:text-slate-100 text-sm">
                          {(() => {
                            const d = new Date(r.received_date || r.created_at)
                            return isNaN(d) ? r.received_date : d.toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' })
                          })()}
                        </span>
                        <span className="text-xs text-sky-700 dark:text-sky-400 font-mono flex items-center gap-1 font-semibold mt-0.5">
                          <span></span>
                          <span>
                            {r.created_at
                              ? new Date(r.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.'
                              : '10:00 น.'}
                          </span>
                        </span>
                      </div>
                    </td>

                    {/* รหัสพัสดุ (อยู่บรรทัดเดียว) */}
                    <td className="py-3 px-3 font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {r.inventory_items?.item_code}
                    </td>

                    {/* ชื่อวัสดุ */}
                    <td className="py-3 px-3 font-bold text-slate-900 dark:text-slate-100 min-w-[200px]">
                      {r.inventory_items?.item_name}
                    </td>

                    {/* ที่มาการรับเข้า */}
                    <td className="py-3 px-3 whitespace-nowrap">
                      {grn?.grn_no ? (
                        <span className="font-mono text-emerald-800 dark:text-emerald-300 text-xs font-semibold">
                          {grn.grn_no}
                        </span>
                      ) : (
                        <span className="text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded text-xs font-medium">
                          {TYPE[r.lot_type] ?? r.lot_type}
                        </span>
                      )}
                    </td>

                    {/* โครงการต้นทาง (จำกัดความยาวพอดี ไม่ล้น พร้อม Tooltip และลิงก์ไปหน้าโครงการ) */}
                    <td className="py-3 px-3 text-sm max-w-[150px]">
                      {r.projects ? (
                        <div
                          className="truncate font-medium text-slate-800 dark:text-slate-200"
                          title={`${r.projects.project_code} - ${r.projects.project_name}`}
                        >
                          <Link
                            to={`/projects/${r.projects.id || ''}`}
                            onClick={(e) => e.stopPropagation()}
                            className="font-mono font-bold text-sky-700 dark:text-sky-400 hover:underline mr-1 inline-flex items-center gap-1"
                          >
                            <Building2 className="h-3 w-3 text-sky-500 shrink-0" />
                            <span>{r.projects.project_code}</span>
                          </Link>
                          <span>{r.projects.project_name}</span>
                        </div>
                      ) : (
                        <span className="text-slate-500 dark:text-slate-400 font-medium">ของกลางบริษัท</span>
                      )}
                    </td>

                    {/* จำนวนรับเข้า (อยู่บรรทัดเดียวกัน เช่น 5 ตู้) */}
                    <td className="py-3 px-3 text-right font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      <span className="font-mono text-sm">{formatIntQty(r.qty_received)}</span>{' '}
                      <span className="text-sm text-slate-500 dark:text-slate-400 font-normal">{r.inventory_items?.unit}</span>
                    </td>

                    {/* คงเหลือในล็อต */}
                    <td className="py-3 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400 font-bold whitespace-nowrap">
                      {formatIntQty(r.qty_remaining)}
                    </td>

                    {/* ราคา/ชิ้น */}
                    <td className="py-3 px-3 text-right font-mono text-slate-800 dark:text-slate-300 whitespace-nowrap">
                      {baht(r.unit_cost)}
                    </td>

                    {/* มูลค่ารับเข้า */}
                    <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {baht(Number(r.qty_received) * Number(r.unit_cost))}
                    </td>

                    {/* สถานะธุรกิจ */}
                    <td className="py-3 px-3 text-center whitespace-nowrap">
                      <span className={`px-2.5 py-0.5 rounded-md text-xs font-bold border ${TYPE_BADGE[r.lot_type] ?? TYPE_BADGE.receipt}`}>
                        {TYPE[r.lot_type] ?? 'รับเข้าสโตร์'}
                      </span>
                    </td>

                    {/* สถานะบัญชี */}
                    <td className="py-3 px-3 text-center whitespace-nowrap">
                      {/* a PO receipt lot has an RI journal; an adjustment lot has an ADJ journal (adjust_stock, migration 043); direct stock-in and opening lots post none */}
                      {r.grn_item_id ? (
                        <span className="bg-emerald-50 text-emerald-800 px-2.5 py-0.5 rounded-md text-xs font-bold border border-emerald-200">
                          ลงบัญชีแล้ว (RI)
                        </span>
                      ) : r.lot_type === 'adjustment' ? (
                        <span className="bg-amber-50 text-amber-800 px-2.5 py-0.5 rounded-md text-xs font-bold border border-amber-200">
                          ลงบัญชีผ่านใบปรับยอด (ADJ)
                        </span>
                      ) : (
                        <span className="bg-slate-50 text-slate-600 px-2.5 py-0.5 rounded-md text-xs font-bold border border-slate-200">
                          ไม่ลงบัญชี
                        </span>
                      )}
                    </td>

                    {/* ปุ่มดูรายละเอียด */}
                    <td className="py-3 px-3 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          setSelectedReceiptDetail(r)
                        }}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-700 hover:text-sky-600 hover:border-sky-200 cursor-pointer transition"
                        title="ดูรายละเอียดการรับเข้า"
                        aria-label="ดูรายละเอียดการรับเข้า"
                      >
                        <Eye className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {/* แถบเปลี่ยนหน้า (Pagination < 1 2 3 4 5 6 >) */}
      {shown.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white px-5 py-3 shadow-xs dark:bg-slate-900 dark:border-slate-700">
          <Pagination
            currentPage={currentPage}
            totalItems={shown.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={(newSize) => {
              setPageSize(newSize)
              setCurrentPage(1)
            }}
            pageSizeOptions={[10, 20, 50, 100]}
          />
        </div>
      )}
        </div>
      )}
      {/* Modal ลงทะเบียนพัสดุใหม่ด่วน (Quick Create New Item) */}
      {showQuickItemModal && (
        <Modal size="sm" className="overflow-hidden p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <span className="text-xl"></span>
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">ลงทะเบียนพัสดุใหม่ด่วน</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">สำหรับของซื้อด่วนที่ยังไม่เคยมีในทะเบียนสโตร์</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowQuickItemModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-white dark:text-slate-500"
              >
                
              </button>
            </div>

            {quickItemError && (
              <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 p-2.5 text-sm text-rose-700 dark:text-rose-300 font-semibold">
                {quickItemError}
              </div>
            )}

            <form onSubmit={handleQuickCreateItem} className="space-y-3 text-sm">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  ชื่อวัสดุ / พัสดุ *
                </label>
                <input
                  type="text"
                  required
                  placeholder="เช่น กาวซิลิโคนใส DOWSIL, น็อตยึดรางเบอร์ 10"
                  className="input w-full text-sm"
                  value={quickItemName}
                  onChange={(e) => setQuickItemName(e.target.value)}
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  หมวดหมู่วัสดุ *
                </label>
                <select
                  required
                  className="input w-full text-sm"
                  value={quickItemCatId}
                  onChange={(e) => setQuickItemCatId(e.target.value)}
                >
                  <option value="">-- เลือกหมวดหมู่ --</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.code_prefix ? `(${c.code_prefix})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  หน่วยนับ *
                </label>
                <input
                  type="text"
                  required
                  placeholder="เช่น ชิ้น, ม้วน, เมตร, เส้น, กล่อง, หลอด, ถัง"
                  className="input w-full text-sm"
                  value={quickItemUnit}
                  onChange={(e) => setQuickItemUnit(e.target.value)}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowQuickItemModal(false)}
                  disabled={quickItemSaving}
                  className="btn-ghost !py-1.5 text-sm cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={quickItemSaving}
                  className="btn-primary !py-1.5 text-sm flex items-center gap-1 shadow-sm cursor-pointer"
                >
                  <span>{quickItemSaving ? 'กำลังบันทึก...' : ' บันทึกและเลือกทันที'}</span>
                </button>
              </div>
            </form>
        </Modal>
      )}

      {/* Modal ตรวจรับเข้าสโตร์ (Goods Receipt Confirmation Modal) */}
      {receivingPo && (
        <Modal size="md" className="overflow-hidden p-6 space-y-4 max-h-[90vh] flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white font-bold text-lg shadow-sm">
                  </span>
                <div>
                  <h3 className="font-bold text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <span>ตรวจรับสินค้าเข้าสโตร์</span>
                    <span className="font-mono text-emerald-600 dark:text-emerald-400 font-bold">({receivingPo.po_no})</span>
                  </h3>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    ผู้ขาย: <b className="text-slate-800 dark:text-slate-200">{receivingPo.vendors?.vendor_name || receivingPo.custom_vendor_name || 'ไม่ระบุ'}</b> | โครงการ: <b className="text-slate-800 dark:text-slate-200">{receivingPo.projects?.project_code || ''} {receivingPo.projects?.project_name || receivingPo.custom_project_name || 'ของกลาง'}</b>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReceivingPo(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-white p-1 dark:text-slate-500"
              >
                
              </button>
            </div>

            {receiveModalError && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 p-3 text-sm text-rose-700 dark:text-rose-300 font-semibold border border-rose-200 dark:border-rose-800">
                {receiveModalError}
              </div>
            )}

            {/* Items Table */}
            <div className="overflow-y-auto flex-1 border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-left text-sm divide-y divide-slate-200 dark:divide-slate-800">
                <thead className="erp-thead sticky top-0">
                  <tr>
                    <th className="py-2.5 px-3">รายการพัสดุ</th>
                    <th className="py-2.5 px-3 text-right">จำนวนสั่งซื้อ</th>
                    <th className="py-2.5 px-3 text-right">รับแล้ว</th>
                    <th className="py-2.5 px-3 text-right">คงเหลือรอรับ</th>
                    <th className="py-2.5 px-3 text-center min-w-[130px]">จำนวนรับเข้าครั้งนี้</th>
                    <th className="py-2.5 px-3 text-right">ราคา/หน่วย (บ.)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {receivingPo.purchase_order_items?.map((it) => {
                    const ordered = Number(it.quantity || 0)
                    const received = Number(it.qty_received || 0)
                    const remaining = Math.max(0, ordered - received)
                    const val = receiveQuantities[it.id] ?? String(remaining)

                    return (
                      <tr key={it.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                        <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-slate-100">
                          {it.item_name}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono">
                          {ordered} {it.unit}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-500 dark:text-slate-400">
                          {received} {it.unit}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-amber-600 dark:text-amber-400">
                          {remaining} {it.unit}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <input
                            type="number"
                            min="0"
                            max={remaining}
                            className="w-24 text-center font-bold text-sm py-1.5 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                            value={val}
                            onChange={(e) => {
                              const v = e.target.value
                              setReceiveQuantities((prev) => ({ ...prev, [it.id]: v }))
                            }}
                          />
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono">
                          {baht(Number(it.unit_price || 0))}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
              <Link
                to={`/purchasing/po/${receivingPo.id}`}
                target="_blank"
                className="text-sm font-bold text-sky-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1.5"
              >
                <span>เปิดดูรายละเอียดใบสั่งซื้อเต็มรูปแบบ (PO)</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setReceivingPo(null)}
                  disabled={receivingSubmitting}
                  className="btn-ghost !py-2 text-sm cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={handleConfirmReceive}
                  disabled={receivingSubmitting}
                  className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white font-semibold text-sm px-5 py-2 transition shadow-sm disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                >
                  <span>{receivingSubmitting ? 'กำลังบันทึกรับเข้า...' : ' ยืนยันบันทึกรับเข้าสโตร์'}</span>
                </button>
              </div>
            </div>
        </Modal>
      )}

      {/* Modal แสดงรายละเอียดการรับของเข้าสโตร์ (Goods Receipt Lot Detail) เมื่อคลิกที่แถวในตาราง */}
      {selectedReceiptDetail && (() => {
        const r = selectedReceiptDetail
        const gri = Array.isArray(r.goods_receipt_items) ? r.goods_receipt_items[0] : r.goods_receipt_items
        const grn = gri?.goods_receipts
        const po = grn?.purchase_orders
        const vendor = po?.vendors
        const totalReceivedValue = Number(r.qty_received || 0) * Number(r.unit_cost || 0)
        const remainingValue = Number(r.qty_remaining || 0) * Number(r.unit_cost || 0)
        const usedQty = Math.max(Number(r.qty_received || 0) - Number(r.qty_remaining || 0), 0)

        const dateObj = new Date(r.received_date || r.created_at)
        const dateStr = isNaN(dateObj)
          ? r.received_date
          : dateObj.toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' })
        const timeStr = r.created_at
          ? new Date(r.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.'
          : '-'

        return (
          <Modal onClose={() => setSelectedReceiptDetail(null)} size="md" className="overflow-hidden p-6 space-y-5">
              {/* Header */}
              <div className="flex items-start justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-100 dark:bg-sky-950/80 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                    <PackageCheck className="h-6 w-6" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">
                        รายละเอียดการรับของเข้าสโตร์
                      </h3>
                      {grn?.grn_no ? (
                        <span className="font-mono text-sm font-semibold text-emerald-800 dark:text-emerald-300">
                          {grn.grn_no}
                        </span>
                      ) : (
                        <span className="text-sm font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded-md">
                          {TYPE[r.lot_type] ?? r.lot_type}
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                      <Clock className="h-3 w-3 text-slate-400 dark:text-slate-500" />
                      <span>{dateStr} เวลา {timeStr}</span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedReceiptDetail(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer dark:text-slate-500"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Grid 1: ข้อมูลพัสดุ */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    ข้อมูลพัสดุและวัสดุ
                  </span>
                  <Link
                    to={`/store/items?edit_id=${r.item_id}`}
                    className="text-sm font-bold text-sky-700 dark:text-sky-400 hover:underline flex items-center gap-1"
                  >
                    <span>ดูในทะเบียนพัสดุ</span>
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">รหัสพัสดุ:</span>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100 text-sm mt-0.5">
                      {r.inventory_items?.item_code || '-'}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">ชื่อพัสดุ:</span>
                    <div className="font-bold text-slate-900 dark:text-slate-100 text-sm mt-0.5">
                      {r.inventory_items?.item_name || '-'}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">หน่วยนับ:</span>
                    <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                      {r.inventory_items?.unit || 'ชิ้น'}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">ประเภทรายการ:</span>
                    <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                      {TYPE[r.lot_type] ?? 'รับเข้าสโตร์'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Grid 2: ข้อมูลที่มาและการจัดซื้อ */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <span className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  ที่มา / การจัดซื้อ / โครงการ
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">ใบสั่งซื้ออ้างอิง (PO):</span>
                    <div className="mt-0.5">
                      {po?.po_no ? (
                        <Link
                          to={`/purchasing/po/${po.id}`}
                          className="font-mono font-bold text-sky-700 dark:text-sky-400 hover:underline inline-flex items-center gap-1"
                        >
                          <span>{po.po_no}</span>
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500">รับตรงเข้าสโตร์ (ไม่มี PO)</span>
                      )}
                    </div>
                  </div>

                  <div>
                    <span className="text-slate-500 dark:text-slate-400">ผู้จำหน่าย / ร้านค้า (Vendor):</span>
                    <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                      {vendor?.vendor_name || 'ของกลาง / ทั่วไป'}
                    </div>
                  </div>

                  <div>
                    <span className="text-slate-500 dark:text-slate-400">โครงการเป้าหมาย:</span>
                    <div className="mt-0.5">
                      {r.projects ? (
                        <Link
                          to={`/projects/${r.projects.id || ''}`}
                          className="font-bold text-sky-700 dark:text-sky-400 hover:underline inline-flex items-center gap-1"
                        >
                          <Building2 className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                          <span>[{r.projects.project_code}] {r.projects.project_name}</span>
                        </Link>
                      ) : (
                        <span className="text-slate-700 dark:text-slate-300 font-medium">ของกลางบริษัท</span>
                      )}
                    </div>
                  </div>

                  <div>
                    <span className="text-slate-500 dark:text-slate-400">สถานะบันทึกบัญชี (GL):</span>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 px-2 py-0.5 rounded text-xs font-bold border border-emerald-300 dark:border-emerald-700">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>ลงสมุดรายวันแล้ว (RI)</span>
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Grid 3: ปริมาณและมูลค่า */}
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 space-y-3">
                <span className="text-sm font-bold uppercase tracking-wider text-emerald-900 dark:text-emerald-300">
                  จำนวนและมูลค่าในสต็อก (Stock Quantities & Valuation)
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                  <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-emerald-100 dark:border-emerald-900 shadow-2xs">
                    <span className="text-xs text-slate-500 dark:text-slate-400">รับเข้าทั้งหมด</span>
                    <div className="font-mono font-bold text-base text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                      {formatIntQty(r.qty_received)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">{r.inventory_items?.unit}</span>
                    </div>
                  </div>

                  <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-emerald-100 dark:border-emerald-900 shadow-2xs">
                    <span className="text-xs text-slate-500 dark:text-slate-400">คงเหลือในล็อต</span>
                    <div className="font-mono font-bold text-base text-emerald-700 dark:text-emerald-400 mt-0.5 tabular-nums">
                      {formatIntQty(r.qty_remaining)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">{r.inventory_items?.unit}</span>
                    </div>
                  </div>

                  <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-emerald-100 dark:border-emerald-900 shadow-2xs">
                    <span className="text-xs text-slate-500 dark:text-slate-400">ราคา/ชิ้น</span>
                    <div className="font-mono font-bold text-base text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                      {baht(r.unit_cost)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">บ.</span>
                    </div>
                  </div>

                  <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-emerald-100 dark:border-emerald-900 shadow-2xs">
                    <span className="text-xs text-slate-500 dark:text-slate-400">มูลค่ารับเข้ารวม</span>
                    <div className="font-mono font-bold text-base text-emerald-800 dark:text-emerald-300 mt-0.5 tabular-nums">
                      {baht(totalReceivedValue)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">บ.</span>
                    </div>
                  </div>
                </div>

                {usedQty > 0 && (
                  <div className="text-xs text-slate-600 dark:text-slate-300 pt-1 flex items-center justify-between">
                    <span>ล็อตนี้ถูกเบิกจ่ายไปแล้ว: <b className="font-mono text-amber-700 dark:text-amber-400">{formatIntQty(usedQty)} {r.inventory_items?.unit}</b></span>
                    <span>มูลค่าคงเหลือในล็อต: <b className="font-mono text-emerald-700 dark:text-emerald-400">{baht(remainingValue)} บ.</b></span>
                  </div>
                )}
              </div>

              {/* Actions */}
              <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-4">
                <div className="text-sm text-slate-400 dark:text-slate-500">
                  รหัสอ้างอิงล็อต: <span className="font-mono font-bold text-slate-600 dark:text-slate-300">{r.id?.slice(0, 8)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedReceiptDetail(null)
                      setShowReportModal(true)
                    }}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3.5 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <Printer className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                    <span>พิมพ์รายงานรับเข้า</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedReceiptDetail(null)}
                    className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-950 font-semibold px-4 py-2 text-sm transition cursor-pointer shadow-2xs"
                  >
                    ปิดหน้าต่าง
                  </button>
                </div>
              </div>
          </Modal>
        )
      })()}

      {/* Modal พิมพ์รายงานประวัตินำเข้าสโตร์ (เลือกวัน/เดือน/ปี/โครงการ ได้) */}
      {showReportModal && (
        <GoodsReceiptReportModal
          rows={rows || []}
          projects={projects || []}
          userProfile={profile}
          sourceModule="store"
          onClose={() => setShowReportModal(false)}
        />
      )}
    </div>
  )
}
