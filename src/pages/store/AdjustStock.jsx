import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import { rowClick } from '../../lib/rowClick'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import Pagination from '../../components/Pagination'
import { baht } from '../../lib/projects'
import { lastPriceOf } from '../../lib/lastPurchasePrice'
import { fmtDateTime, formatDateTimeParts } from '../../lib/purchasing'
import { formatIntQty, toIntQty } from '../../lib/store'
import { RETURN_REASON_BY_TARGET, reasonForTarget } from '../../lib/storeReasons'
import { returnableQty } from '../../lib/returnableQty'
import { FieldError, fieldErrorClass } from '../../components/FieldError'
import AdjustmentDetailModal from './AdjustmentDetailModal'
import SearchableProjectSelect from '../../components/SearchableProjectSelect'
import SearchableItemSelect from '../../components/SearchableItemSelect'
import SearchableSelect from '../../components/SearchableSelect'
import PageHeader from '../../components/common/PageHeader'
import Button from '../../components/common/Button'
import Select from '../../components/common/Select'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import StoreHistoryPrintModal from '../../components/reports/StoreHistoryPrintModal'
import { createDefaultAccountingDateFilter, matchesAccountingDateFilter } from '../../lib/accountingDateFilter'
import { localYmd } from '../../lib/dates'
import { adjustmentRecord } from '../../lib/storeHistory'
import TableState from '../../components/common/TableState'
import ColumnVisibilityMenu from '../../components/common/ColumnVisibilityMenu'
import { toast } from '../../lib/toast'
import { BackToActions, ChoiceCard, FORM_FOOTER, FORM_LABEL, FormStep, ReasonStep, TASK_COLOR } from './StoreFormParts'
import {
  PackageCheck,
  Printer,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  TrendingDown,
  TrendingUp,
  ArrowUpFromLine,
  Building2,
  FolderGit2,
  MapPin,
  Clock,
  List,
  Grid,
  Briefcase,
  Search,
  Filter,
  PackageOpen,
  Wrench,
  Undo2,
  Replace,
  ClipboardCheck,
  PackageX,
  SearchX,
  Trash2,
  CloudLightning,
  Ellipsis,
} from 'lucide-react'

const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'
]

const ADJUST_SORT_OPTIONS = [
  { value: 'latest', label: 'วันที่ (ล่าสุด ไป เก่าสุด)' },
  { value: 'oldest', label: 'วันที่ (เก่าสุด ไป ล่าสุด)' },
  { value: 'adj_desc', label: 'เลขที่เอกสาร (มาก ไป น้อย)' },
  { value: 'adj_asc', label: 'เลขที่เอกสาร (น้อย ไป มาก)' },
  { value: 'qty_desc', label: 'จำนวนปรับยอด (มาก ไป น้อย)' },
  { value: 'qty_asc', label: 'จำนวนปรับยอด (น้อย ไป มาก)' },
  { value: 'amount_desc', label: 'มูลค่าเงิน (มาก ไป น้อย)' },
  { value: 'amount_asc', label: 'มูลค่าเงิน (น้อย ไป มาก)' },
]

const TARGET_OPTIONS = [
  {
    id: 'project',
    label: 'โครงการ',
    icon: FolderGit2,
  },
  {
    id: 'office',
    label: 'ออฟฟิศ',
    icon: Building2,
  },
  {
    id: 'site',
    label: 'หน้างาน',
    icon: MapPin,
  },
]

const FIELD = 'erp-field !h-[38px] !rounded-xl' // ช่องกรองประวัติ สูงเท่าช่องค้นหาโครงการ

const RETURN_REASONS = [
  { id: 'ของเหลือใช้จากโครงการ (ปิดงาน)', label: 'ของเหลือจากโครงการ', icon: PackageOpen },
  { id: 'ส่งคืนเครื่องมือ / อุปกรณ์ใช้งาน', label: 'ส่งคืนเครื่องมือ/อุปกรณ์', icon: Wrench },
  { id: 'เบิกเกิน / หน้างานยกเลิกงาน', label: 'เบิกเกิน/ยกเลิกงาน', icon: Undo2 },
  { id: 'เปลี่ยนสเปก / นำมาเปลี่ยนรุ่น', label: 'เปลี่ยนสเปก/เปลี่ยนรุ่น', icon: Replace },
  { id: 'ตรวจนับสต็อกพบของเกิน', label: 'ตรวจนับสต็อกพบของเกิน', icon: ClipboardCheck },
  { id: 'คืนของชำรุดรอเคลม / รอซ่อม', label: 'ชำรุดรอเคลม/ซ่อม', icon: PackageX },
  { id: 'อื่น ๆ', label: 'อื่น ๆ', icon: Ellipsis },
]

const REDUCE_REASONS = [
  { id: 'สินค้าชำรุด/เสื่อมสภาพ', label: 'สินค้าชำรุด/เสื่อมสภาพ', icon: PackageX },
  { id: 'สินค้าสูญหาย', label: 'สินค้าสูญหาย', icon: SearchX },
  { id: 'ทำลายสินค้า', label: 'ทำลายสินค้า', icon: Trash2 },
  { id: 'ตรวจนับสต็อกแล้วยอดขาด', label: 'ตรวจนับสต็อกยอดขาด', icon: ClipboardCheck },
  { id: 'ภัยพิบัติ / เสื่อมสภาพ', label: 'ภัยพิบัติ/เสื่อมสภาพ', icon: CloudLightning },
  { id: 'อื่น ๆ', label: 'อื่น ๆ', icon: Ellipsis },
]

function parseAdjustReason(rawReason = '') {
  if (!rawReason) return { badge: null, detail: '-' }
  const match = rawReason.match(/^\[(.*?)\]\s*(?:\|\s*(.*))?$/)
  if (match) {
    return {
      badge: match[1],
      detail: match[2] || '',
    }
  }
  return { badge: null, detail: rawReason }
}

export default function AdjustStock() {
  const navigate = useNavigate()
  const location = useLocation()
  const [items, setItems] = useState([])
  const [projects, setProjects] = useState([])
  const [history, setHistory] = useState([])
  const [viewingAdj, setViewingAdj] = useState(null) // { row, project, unitCost }

  // Selection
  const [itemId, setItemId] = useState('')

  // 2 แท็บหลัก: 'return_stock' (คืนของเหลือ) | 'reduce_stock' (ตัดชำรุด/ปรับลด)
  const [activeTab, setActiveTab] = useState('return_stock')

  // ปลายทาง/ต้นทาง (โครงการ / ออฟฟิศ / หน้างาน)
  const [targetType, setTargetType] = useState('project')
  const [origin, setOrigin] = useState('') // projectId
  const [targetLocation, setTargetLocation] = useState('')

  // เหตุผล
  const [selectedReason, setSelectedReason] = useState('ของเหลือใช้จากโครงการ (ปิดงาน)')

  // คืนของ
  const [returnedQty, setReturnedQty] = useState('')
  // ตัดชำรุด / ปรับยอด
  const [reducedQty, setReducedQty] = useState('')

  const [notes, setNotes] = useState('')

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [histPage, setHistPage] = useState(1)
  const [histPageSize, setHistPageSize] = useState(20)
  const [errors, setErrors] = useState({})
  const [histLoading, setHistLoading] = useState(true)

  const [showHist, setShowHist] = useState(false)

  // ตัวกรองประวัติ
  const [histSearch, setHistSearch] = useState('')
  const [histCols, setHistCols] = useState([
    { key: 'datetime', label: 'วันที่ / เวลา', visible: true },
    { key: 'item', label: 'พัสดุ', visible: true },
    { key: 'qty_before', label: 'ยอดก่อน', visible: true },
    { key: 'qty_change', label: 'จำนวนปรับ', visible: true },
    { key: 'qty_after', label: 'ยอดหลัง', visible: true },
    { key: 'unit_cost', label: 'ราคา/หน่วย', visible: false },
    { key: 'total_value', label: 'มูลค่ารวม (บาท)', visible: true },
    { key: 'project', label: 'โครงการ / แหล่งที่มา', visible: true },
    { key: 'reason', label: 'เหตุผล / รายละเอียด', visible: true },
  ])
  const isHistColVisible = (key) => histCols.find((c) => c.key === key)?.visible !== false
  const toggleHistCol = (key) => setHistCols((prev) => prev.map((c) => (c.key === key ? { ...c, visible: !c.visible } : c)))
  const [histKind, setHistKind] = useState('all') // 'all' | 'return' | 'damage'
  const [histSort, setHistSort] = useState('latest')
  const [viewMode, setViewMode] = useState('table') // 'table' | 'cards'
  const [selectedProjectId, setSelectedProjectId] = useState('all')
  const [dateFilter, setDateFilter] = useState(createDefaultAccountingDateFilter)
  const [printing, setPrinting] = useState(false)

  const loadHistory = useCallback(async () => {
    setHistLoading(true)
    const read = (cols) => fetchAll(() => supabase
      .from('stock_adjustments')
      .select(cols)
      .order('created_at', { ascending: false }))
    let res = await read(
      'id, adj_no, qty_before, qty_after, unit_cost, reason, created_at, source_project_id, item_id, inventory_items(id, item_code, item_name, unit), projects:source_project_id(id, project_code, project_name)'
    )
    // Fallback without project foreign join if needed
    if (res.error) {
      res = await read(
        'id, adj_no, qty_before, qty_after, unit_cost, reason, created_at, source_project_id, item_id, inventory_items(id, item_code, item_name, unit)'
      )
    }
    if (res.data) setHistory(res.data)
    setLoadError(loadErrorOf(res))
    setHistLoading(false)
  }, [])

  const loadItems = useCallback(() => {
    fetchAll(() => supabase
      .from('inventory_items')
      .select('*') // '*' so is_active arrives once migration 161 is applied (an explicit column fails before)
      .order('item_name'))
      .then((res) => {
        setItems(res.data ?? [])
        if (res.error) setLoadError(loadErrorOf(res))
      })
  }, [])

  useEffect(() => {
    const queryParams = new URLSearchParams(location.search)
    const initialTab = queryParams.get('tab')
    const initialProjectId = queryParams.get('project') || queryParams.get('project_id')
    const initialItemId = queryParams.get('item_id')

    if (initialTab === 'return_stock' || initialTab === 'return' || initialTab === 'reduce_stock') {
      const mode = initialTab === 'reduce_stock' ? 'reduce_stock' : 'return_stock'
      setActiveTab(mode)
      setSelectedReason(
        mode === 'return_stock' ? 'ของเหลือใช้จากโครงการ (ปิดงาน)' : 'สินค้าชำรุด/เสื่อมสภาพ'
      )
      if (mode === 'return_stock') {
        setHistKind('return')
      }
    }

    loadItems()
    loadHistory()
    supabase
      .from('projects')
      .select('id, project_code, project_name')
      .order('project_code')
      .then((res) => {
        if (res.error) setLoadError(loadErrorOf(res))
        const list = res.data ?? []
        setProjects(list)
        if (initialProjectId && list.some((p) => p.id === initialProjectId)) {
          setTargetType('project')
          setOrigin(initialProjectId)
        }
      })

    if (initialItemId) {
      setItemId(initialItemId)
    }
  }, [loadItems, loadHistory, location.search])

  // สลับแท็บ ให้เปลี่ยน default reason ให้เหมาะกับโหมด
  const handleTabChange = (tab) => {
    setActiveTab(tab)
    setErrors({})
    setError('')
    if (tab === 'return_stock') {
      setSelectedReason(RETURN_REASON_BY_TARGET[targetType])
    } else {
      setSelectedReason('สินค้าชำรุด/เสื่อมสภาพ')
    }
  }

  useEffect(() => {
    setReturnedQty('')
    setReducedQty('')
  }, [itemId, items])

  // เพดานจำนวนคืน = ยอดที่โครงการเบิกจริง − ที่คืนไปแล้ว (เฉพาะคืนให้โครงการ)
  const [returnable, setReturnable] = useState(null)
  useEffect(() => {
    setReturnable(null)
    if (activeTab !== 'return_stock' || targetType !== 'project' || !origin || !itemId) return
    let cancelled = false
    Promise.all([
      supabase
        .from('stock_issues')
        .select('project_id, approval_status, stock_issue_items(item_id, quantity)')
        .eq('project_id', origin),
      supabase
        .from('stock_adjustments')
        .select('source_project_id, item_id, qty_before, qty_after')
        .eq('source_project_id', origin)
        .eq('item_id', itemId),
    ]).then(([iss, adj]) => {
      if (cancelled || iss.error || adj.error) return
      setReturnable(
        returnableQty({ issues: iss.data, adjustments: adj.data, projectId: origin, itemId })
      )
    })
    return () => {
      cancelled = true
    }
  }, [activeTab, targetType, origin, itemId])

  const item = items.find((i) => i.id === itemId)
  const currentStoreQty = toIntQty(item?.qty_on_hand || 0)
  const selectedProj = projects.find((p) => p.id === origin)

  // คำนวณยอดรวมใหม่ (จำนวนเต็ม int)
  const isReturn = activeTab === 'return_stock'
  let calculatedTotal = currentStoreQty
  if (activeTab === 'return_stock') {
    calculatedTotal = currentStoreQty + toIntQty(returnedQty || 0)
  } else {
    calculatedTotal = Math.max(currentStoreQty - toIntQty(reducedQty || 0), 0)
  }

  async function save() {
    setError('')
    const newErrors = {}

    if (!itemId) {
      newErrors.itemId = 'กรุณาเลือกวัสดุ'
    }

    if (targetType === 'project' && !origin) {
      newErrors.origin = 'กรุณาค้นหาและเลือกโครงการ'
    } else if (targetType === 'site' && !targetLocation.trim()) {
      newErrors.targetLocation = 'กรุณาระบุชื่อหน้างานหรือสถานที่'
    }

    if (activeTab === 'return_stock') {
      const q = toIntQty(returnedQty)
      if (!returnedQty || q <= 0) {
        newErrors.returnedQty = 'กรุณาระบุจำนวนของที่คืนมา (จำนวนเต็ม > 0)'
      } else if (returnable !== null && q > returnable) {
        newErrors.returnedQty = `คืนเกินที่โครงการเบิกไป (คืนได้อีก ${formatIntQty(returnable)} ${item?.unit || ''})`
      }
    } else {
      const q = toIntQty(reducedQty)
      if (!reducedQty || q <= 0) {
        newErrors.reducedQty = 'กรุณาระบุจำนวนที่ต้องการตัดลด (จำนวนเต็ม > 0)'
      } else if (q > currentStoreQty) {
        newErrors.reducedQty = `จำนวนตัดลดเกินสต็อกที่มี (ในคลังมี ${formatIntQty(currentStoreQty)} ${item?.unit})`
      }
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors)
      return
    }

    setBusy(true)
    let targetSummary = ''
    if (targetType === 'project') {
      targetSummary = `โครงการ ${selectedProj?.project_code || ''} ${selectedProj?.project_name || ''}`.trim()
    } else if (targetType === 'office') {
      targetSummary = `ออฟฟิศ${targetLocation.trim() ? ` (${targetLocation.trim()})` : ''}`
    } else {
      targetSummary = `หน้างาน (${targetLocation.trim()})`
    }

    const qtyApplied = activeTab === 'return_stock' ? toIntQty(returnedQty) : toIntQty(reducedQty)
    const actionLabel = activeTab === 'return_stock' ? 'คืนของ' : 'ตัดชำรุด/ลดยอด'

    // before/after on-hand are stored on the stock_adjustments row by the DB, not taken from this (possibly stale) page
    const fullReason = `[${actionLabel}: ${selectedReason} | แหล่งที่มา: ${targetSummary}] จำนวน ${formatIntQty(qtyApplied)} ${item?.unit || ''} ${notes.trim()}`.trim()

    // send the change: the DB adds it to the on-hand under the row lock (migration 178)
    const { error: rpcErr } = await supabase.rpc('adjust_stock_by', {
      p_item_id: itemId,
      p_source_project_id: targetType === 'project' && origin ? origin : null,
      p_delta: activeTab === 'return_stock' ? qtyApplied : -qtyApplied,
      p_unit_cost: null, // the database decides: a decrease takes the cost of the lots it cuts (222), a return the last purchase price (225)
      p_reason: fullReason,
    })

    if (rpcErr) {
      setBusy(false)
      return setError(rpcErr.message)
    }

    setBusy(false)
    toast(
      activeTab === 'return_stock'
        ? `บันทึกคืนของสำเร็จ: รับคืน ${formatIntQty(qtyApplied)} ${item?.unit || ''}`
        : `บันทึกตัดยอดสำเร็จ: ตัดลด ${formatIntQty(qtyApplied)} ${item?.unit || ''}`,
      'success'
    )
    if (activeTab === 'return_stock') {
      setHistKind('return')
      setHistSort('latest')
    }
    setReturnedQty('')
    setReducedQty('')
    setNotes('')
    setItemId('')
    setErrors({})
    loadItems()
    await loadHistory()
  }

  const projectMap = useMemo(() => {
    const map = new Map()
    for (const p of projects) {
      map.set(p.id, p)
    }
    return map
  }, [projects])

  // Filter & Sort History
  const filteredHistory = useMemo(() => {
    const q = histSearch.trim().toLowerCase()

    const filtered = history.filter((h) => {
      const isIncrease = Number(h.qty_after) > Number(h.qty_before)
      if (histKind === 'return' && !isIncrease) return false
      if (histKind === 'damage' && isIncrease) return false

      // กรองตามโครงการ
      if (selectedProjectId !== 'all') {
        const pId = h.source_project_id || h.projects?.id
        if (pId !== selectedProjectId) return false
      }

      // กรองตามวันที่ไทยที่แถวแสดง (created_at เป็น UTC)
      if (h.created_at && !matchesAccountingDateFilter(localYmd(new Date(h.created_at)), dateFilter)) return false

      if (q) {
        const proj = projectMap.get(h.source_project_id) || h.projects
        const str = `${h.adj_no || ''} ${h.inventory_items?.item_name || ''} ${h.inventory_items?.item_code || ''
          } ${proj?.project_code || ''} ${proj?.project_name || ''} ${h.reason || ''}`.toLowerCase()
        if (!str.includes(q)) return false
      }
      return true
    })

    return filtered.sort((a, b) => {
      const timeA = new Date(a.created_at || 0).getTime()
      const timeB = new Date(b.created_at || 0).getTime()
      if (histSort === 'latest') {
        if (timeB !== timeA) return timeB - timeA
        return (b.adj_no || '').localeCompare(a.adj_no || '', undefined, { numeric: true })
      }
      if (histSort === 'oldest') {
        if (timeA !== timeB) return timeA - timeB
        return (a.adj_no || '').localeCompare(b.adj_no || '', undefined, { numeric: true })
      }
      if (histSort === 'adj_desc') {
        return (b.adj_no || '').localeCompare(a.adj_no || '', undefined, { numeric: true })
      }
      if (histSort === 'adj_asc') {
        return (a.adj_no || '').localeCompare(b.adj_no || '', undefined, { numeric: true })
      }
      if (histSort === 'qty_desc') {
        const diffA = Math.abs(Number(a.qty_after || 0) - Number(a.qty_before || 0))
        const diffB = Math.abs(Number(b.qty_after || 0) - Number(b.qty_before || 0))
        return diffB - diffA
      }
      if (histSort === 'qty_asc') {
        const diffA = Math.abs(Number(a.qty_after || 0) - Number(a.qty_before || 0))
        const diffB = Math.abs(Number(b.qty_after || 0) - Number(b.qty_before || 0))
        return diffA - diffB
      }
      if (histSort === 'amount_desc' || histSort === 'amount_asc') {
        const diffA = Math.abs(Number(a.qty_after || 0) - Number(a.qty_before || 0))
        const costA = Number(a.unit_cost || 0)
        const totalA = diffA * costA

        const diffB = Math.abs(Number(b.qty_after || 0) - Number(b.qty_before || 0))
        const costB = Number(b.unit_cost || 0)
        const totalB = diffB * costB

        return histSort === 'amount_desc' ? totalB - totalA : totalA - totalB
      }
      return timeB - timeA
    })
  }, [history, histKind, selectedProjectId, dateFilter, histSearch, histSort, projectMap])
  // a filter change can leave the page past the end
  const histPageNow = Math.min(histPage, Math.max(1, Math.ceil(filteredHistory.length / histPageSize)))
  const pagedHistory = filteredHistory.slice((histPageNow - 1) * histPageSize, histPageNow * histPageSize)

  // Summary Metrics of filtered data (จำนวนรายการ + ยอดเงินมูลค่าการคืน / ตัดชำรุด)
  const metrics = useMemo(() => {
    let returnCount = 0
    let returnTotalVal = 0
    let damageCount = 0
    let damageTotalVal = 0

    filteredHistory.forEach((h) => {
      const isIncrease = Number(h.qty_after) > Number(h.qty_before)
      const diffQty = Math.abs(Number(h.qty_after || 0) - Number(h.qty_before || 0))
      const effectiveUnitCost = Number(h.unit_cost || 0)
      const lineTotal = diffQty * effectiveUnitCost

      if (isIncrease) {
        returnCount += 1
        returnTotalVal += lineTotal
      } else {
        damageCount += 1
        damageTotalVal += lineTotal
      }
    })

    const netVal = returnTotalVal - damageTotalVal

    return {
      totalCount: filteredHistory.length,
      returnCount,
      returnTotalVal,
      damageCount,
      damageTotalVal,
      netVal,
    }
  }, [filteredHistory])

  const returnCount = history.filter((h) => Number(h.qty_after) > Number(h.qty_before)).length
  const hasActiveFilters = Boolean(
    histSearch.trim() ||
    selectedProjectId !== 'all' ||
    dateFilter.mode !== 'all' ||
    histKind !== 'all'
  )

  const clearAllFilters = () => {
    setHistSearch('')
    setSelectedProjectId('all')
    setDateFilter(createDefaultAccountingDateFilter())
    setHistKind('all')
  }

  return (
    <div className={`w-full space-y-3 pb-10 font-sans text-slate-900 dark:text-slate-100 ${isReturn ? TASK_COLOR.return : TASK_COLOR.damage}`}>
      <PageHeader
        icon={PackageCheck}
        title="คืนของ / ตัดชำรุด"
        subtitle={isReturn ? 'รับของที่เบิกไปแล้วเหลือกลับเข้าสโตร์ สต็อกเพิ่มทันทีที่บันทึก' : 'ตัดของชำรุดหรือสูญหายออก สต็อกลดทันทีที่บันทึก'}
        actions={
          <>
            <BackToActions />
            <Button as={Link} to="/store/issue/new" size="sm" variant="secondary" icon={<ArrowUpFromLine className="h-4 w-4" />}>เบิกของ</Button>
          </>
        }
      />

      <LoadError error={loadError} onRetry={() => { loadHistory(); loadItems() }} loading={histLoading} />

      {/* เลือกแท็บการทำงาน: 1. คืนของเหลือ | 2. ตัดชำรุด/ปรับยอด */}
      <div className="grid grid-cols-2 gap-3">
        <div className={TASK_COLOR.return}>
          <ChoiceCard icon={RotateCcw} label="คืนของเหลือ (บวกเข้าสโตร์)" selected={isReturn} onSelect={() => handleTabChange('return_stock')} />
        </div>
        <div className={TASK_COLOR.damage}>
          <ChoiceCard icon={TrendingDown} label="ตัดชำรุด / ปรับลดสต็อก" selected={!isReturn} onSelect={() => handleTabChange('reduce_stock')} />
        </div>
      </div>

        <div className="space-y-3">
          <FormStep no={1} title={isReturn ? 'เลือกต้นทางที่ส่งของคืนมา' : 'เลือกสถานที่ที่วัสดุชำรุด/สูญหาย'}>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {TARGET_OPTIONS.map((opt) => {
                return (
                  <ChoiceCard
                    key={opt.id}
                    icon={opt.icon}
                    label={opt.label}
                    selected={targetType === opt.id}
                    onSelect={() => {
                      setTargetType(opt.id)
                      if (activeTab === 'return_stock') setSelectedReason(reasonForTarget(RETURN_REASON_BY_TARGET, targetType, opt.id, selectedReason))
                      if (errors.origin) setErrors((prev) => ({ ...prev, origin: '' }))
                      if (errors.targetLocation) setErrors((prev) => ({ ...prev, targetLocation: '' }))
                    }}
                  />
                )
              })}
            </div>

            {/* Dynamic Input Based on Target Type */}
            {targetType === 'project' ? (
              <div>
                <label className={FORM_LABEL}>
                  ค้นหาและเลือกโครงการ *
                </label>
                <SearchableProjectSelect
                  projects={projects}
                  value={origin}
                  onChange={(id) => {
                    setOrigin(id)
                    if (errors.origin) setErrors((prev) => ({ ...prev, origin: '' }))
                  }}
                  error={errors.origin}
                  placeholder="พิมพ์ค้นหาชื่อโครงการ หรือรหัสโครงการ..."
                />
              </div>
            ) : targetType === 'office' ? (
              <div>
                <label className={FORM_LABEL}>
                  ระบุแผนก / ส่วนงานในออฟฟิศ
                </label>
                <input
                  type="text"
                  placeholder="เช่น แผนกบัญชี, ธุรการ, สโตร์, ส่วนกลาง"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-sm sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 dark:focus:border-emerald-500 focus:outline-none"
                  value={targetLocation}
                  onChange={(e) => setTargetLocation(e.target.value)}
                />
              </div>
            ) : (
              <div>
                <label className={FORM_LABEL}>
                  ระบุชื่อหน้างาน / สถานที่ *
                </label>
                <input
                  type="text"
                  placeholder="เช่น หน้างานบ้านคุณวินิจ หาดใหญ่, งานซ่อม O&M"
                  className={fieldErrorClass(
                    errors.targetLocation,
                    'w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-sm sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 dark:focus:border-emerald-500 focus:outline-none'
                  )}
                  value={targetLocation}
                  onChange={(e) => {
                    setTargetLocation(e.target.value)
                    if (errors.targetLocation)
                      setErrors((prev) => ({ ...prev, targetLocation: '' }))
                  }}
                />
                <FieldError error={errors.targetLocation} />
              </div>
            )}
          </FormStep>

          <ReasonStep no={2} key={activeTab} title={isReturn ? 'เหตุผลในการคืนของ' : 'เหตุผลในการตัดชำรุด'} foldable={isReturn} options={isReturn ? RETURN_REASONS : REDUCE_REASONS} value={selectedReason} onChange={setSelectedReason} />
        </div>

          <FormStep no={3} title={isReturn ? 'เลือกวัสดุที่ต้องการคืน' : 'เลือกวัสดุที่ต้องการตัดลด'}>
            <SearchableItemSelect
              items={items}
              value={itemId}
              onChange={(id) => {
                setItemId(id)
                if (errors.itemId) setErrors((prev) => ({ ...prev, itemId: '' }))
              }}
              error={errors.itemId}
              placeholder="พิมพ์รหัสพัสดุ หรือชื่อวัสดุเพื่อค้นหา..."
            />
            <FieldError error={errors.itemId} />

          {/* เมื่อเลือกวัสดุแล้ว: ยอดเดิม · จำนวนที่ทำ · ยอดหลังทำ */}
          {item && (
            <>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                <b className="text-slate-900 dark:text-slate-100">{item.item_name}</b> · {item.item_code} · ราคาซื้อล่าสุด <b className="tabular-nums">{baht(lastPriceOf(item))}</b> บาท/{item.unit}
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                  <div className="text-sm text-slate-500 dark:text-slate-400">มีในสโตร์</div>
                  <div className="mt-1 text-2xl font-bold tabular-nums">{formatIntQty(currentStoreQty)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">{item.unit}</span></div>
                </div>

                <div className="p-1">
                  <label htmlFor="adjust-qty" className="mb-1 block text-sm font-bold">
                    {isReturn ? 'จำนวนที่คืน' : 'จำนวนที่ตัด'} ({item.unit}) <span className="text-rose-600 dark:text-rose-400">*</span>
                  </label>
                  {isReturn ? (
                    <input
                      id="adjust-qty"
                      className={fieldErrorClass(errors.returnedQty, 'input w-full text-right text-base font-bold tabular-nums')}
                      type="number"
                      min="1"
                      step="1"
                      placeholder="0"
                      value={returnedQty}
                      onChange={(e) => {
                        const val = e.target.value
                        setReturnedQty(val === '' ? '' : String(Math.floor(Number(val))))
                        if (errors.returnedQty) setErrors((prev) => ({ ...prev, returnedQty: '' }))
                      }}
                    />
                  ) : (
                    <input
                      id="adjust-qty"
                      className={fieldErrorClass(errors.reducedQty, 'input w-full text-right text-base font-bold tabular-nums')}
                      type="number"
                      min="1"
                      max={currentStoreQty}
                      step="1"
                      placeholder="0"
                      value={reducedQty}
                      onChange={(e) => {
                        const val = e.target.value
                        setReducedQty(val === '' ? '' : String(Math.floor(Number(val))))
                        if (errors.reducedQty) setErrors((prev) => ({ ...prev, reducedQty: '' }))
                      }}
                    />
                  )}
                  <FieldError error={isReturn ? errors.returnedQty : errors.reducedQty} />
                  {isReturn && returnable !== null && (
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                      โครงการนี้คืนได้อีกไม่เกิน <b>{formatIntQty(returnable)}</b> {item.unit}
                    </p>
                  )}
                  {!isReturn && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">ระบบใช้ต้นทุนของล็อตเก่าสุดที่ถูกตัด</p>}
                </div>

                <div className={`rounded-xl p-3 ${isReturn ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200' : 'bg-rose-50 text-rose-900 dark:bg-rose-950/40 dark:text-rose-200'}`}>
                  <div className="text-sm">{isReturn ? 'หลังรับคืน' : 'หลังตัด'}</div>
                  <div className="mt-1 text-2xl font-bold tabular-nums">{formatIntQty(calculatedTotal)} <span className="text-sm font-normal">{item.unit}</span></div>
                </div>
              </div>
            </>
          )}
          </FormStep>

          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-sm font-semibold text-rose-800 flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {/* หมายเหตุและปุ่มบันทึก */}
          <div className={FORM_FOOTER}>
            <CollapsibleDetailField className="mr-auto min-w-0 flex-1 basis-64" value={notes} onChange={setNotes} addLabel="เพิ่มหมายเหตุ / รายละเอียด" editLabel="หมายเหตุ / รายละเอียด" placeholder="เช่น ช่างนำของเหลือมาคืนหลังเสร็จงาน, แผงร้าวระหว่างขนย้าย..." />
            <Button variant="secondary" onClick={() => navigate('/store/actions')}>ยกเลิก</Button>
            <Button variant={isReturn ? 'primary' : 'danger'} icon={<CheckCircle2 className="h-4 w-4" />} disabled={busy || !item} onClick={save}>
              {busy ? 'กำลังบันทึก...' : isReturn ? 'บันทึกคืนของเข้าสโตร์' : 'บันทึกตัดยอด'}
            </Button>
          </div>

      {/* 3. สรุปมูลค่าการเคลื่อนไหว & ประวัติการคืนของและปรับยอด */}
      <div>
        {/* แผงตาราง/การ์ดประวัติ */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className={`space-y-3 p-3 ${showHist ? 'border-b border-slate-200 dark:border-slate-800' : ''}`}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">ประวัติ</h2>
              <p className="text-sm tabular-nums text-slate-600 sm:ml-auto dark:text-slate-300">
                {metrics.totalCount} รายการ · รับคืน <b className="text-emerald-700 dark:text-emerald-400">{baht(metrics.returnTotalVal)}</b> · ตัดลด <b className="text-rose-700 dark:text-rose-400">{baht(metrics.damageTotalVal)}</b> · สุทธิ <b>{metrics.netVal > 0 ? 'เพิ่ม ' : metrics.netVal < 0 ? 'ลด ' : ''}{baht(Math.abs(metrics.netVal))}</b> บาท
              </p>
              <Button size="sm" variant="secondary" icon={<Printer className="h-4 w-4" />} disabled={histLoading || Boolean(loadError) || history.length === 0} onClick={() => setPrinting(true)}>พิมพ์</Button>
              <Button size="sm" variant="secondary" aria-expanded={showHist} icon={showHist ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />} onClick={() => setShowHist(!showHist)}>
                {showHist ? 'ซ่อนประวัติ' : 'แสดงประวัติ'}
              </Button>
            </div>

            <div className={`${showHist ? 'flex' : 'hidden'} flex-wrap items-center gap-2 text-sm`}>
              <div className="relative w-full sm:min-w-[200px] sm:max-w-xs sm:flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input type="text" aria-label="ค้นหาประวัติ" placeholder="ค้นหาเลขที่ วัสดุ โครงการ" className={`${FIELD} pl-9`} value={histSearch} onChange={(e) => setHistSearch(e.target.value)} />
              </div>
              <Select hideIcon className={`${FIELD} w-full sm:w-40`} aria-label="ประเภท" value={histKind} onChange={(e) => setHistKind(e.target.value)}>
                <option value="all">{`ทุกประเภท (${history.length})`}</option>
                <option value="return">{`คืนของ (${returnCount})`}</option>
                <option value="damage">{`ตัดชำรุด (${history.length - returnCount})`}</option>
              </Select>
              <SearchableSelect
                className="sm:!w-56"
                value={selectedProjectId}
                onChange={(val) => setSelectedProjectId(val || 'all')}
                options={[
                  { value: 'all', label: 'ทุกโครงการ' },
                  ...projects.map((p) => ({
                    value: p.id,
                    label: p.project_name,
                    badge: p.project_code,
                    keywords: `${p.project_code} ${p.project_name}`,
                  })),
                ]}
                placeholder="เลือกโครงการ"
              />
              <AccountingDateFilter bare compact value={dateFilter} onChange={(v) => { setDateFilter(v); setHistPage(1) }} dateLabel="วันที่" />
              <Select hideIcon className={`${FIELD} w-full sm:w-52`} aria-label="เรียงลำดับ" value={histSort} onChange={(e) => setHistSort(e.target.value)}>
                {ADJUST_SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
              {hasActiveFilters && (
                <button type="button" onClick={clearAllFilters} className="cursor-pointer px-1 font-semibold text-rose-700 hover:underline dark:text-rose-400">ล้างตัวกรอง</button>
              )}
              <div className="ml-auto flex items-center gap-1">
                {viewMode === 'table' && <ColumnVisibilityMenu columns={histCols} onToggle={toggleHistCol} />}
                <Button
                  variant="icon"
                  size="sm"
                  tooltip={viewMode === 'table' ? 'ดูแบบการ์ด' : 'ดูแบบตาราง'}
                  aria-label={viewMode === 'table' ? 'ดูแบบการ์ด' : 'ดูแบบตาราง'}
                  onClick={() => setViewMode(viewMode === 'table' ? 'cards' : 'table')}
                >
                  {viewMode === 'table' ? <Grid className="h-4 w-4" /> : <List className="h-4 w-4" />}
                </Button>
              </div>
            </div>
          </div>

          {showHist && (viewMode === 'table' ? (
            /* 1. มุมมองตาราง (Table View) พร้อมคอลัมน์ราคาต่อหน่วยและมูลค่ารวม */
            <div className="overflow-x-auto">
                <table className="table-auto w-full text-sm text-left">
                  <thead className="erp-thead">
                    <tr>
                      <th className="py-2 px-2 w-[120px] whitespace-nowrap">เลขที่</th>
                      {isHistColVisible('datetime') && (
                        <th className="py-2 px-2 w-[140px] whitespace-nowrap">วันที่ / เวลา</th>
                      )}
                      {isHistColVisible('item') && (
                        <th className="py-2 px-2 w-[180px]">พัสดุ</th>
                      )}
                      {isHistColVisible('qty_before') && (
                        <th className="py-2 px-2 w-[80px] text-right whitespace-nowrap">ยอดก่อน</th>
                      )}
                      {isHistColVisible('qty_change') && (
                        <th className="py-2 px-2 w-[100px] text-right whitespace-nowrap">จำนวนปรับ</th>
                      )}
                      {isHistColVisible('qty_after') && (
                        <th className="py-2 px-2 w-[80px] text-right whitespace-nowrap">ยอดหลัง</th>
                      )}
                      {isHistColVisible('unit_cost') && (
                        <th className="py-2 px-2 w-[100px] text-right whitespace-nowrap">ราคา/หน่วย</th>
                      )}
                      {isHistColVisible('total_value') && (
                        <th className="py-2 px-2 w-[120px] text-right whitespace-nowrap">มูลค่ารวม (บาท)</th>
                      )}
                      {isHistColVisible('project') && (
                        <th className="py-2 px-2 w-[150px] whitespace-nowrap">โครงการ / แหล่งที่มา</th>
                      )}
                      {isHistColVisible('reason') && (
                        <th className="py-2 px-2 min-w-[160px]">เหตุผล / รายละเอียด</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    <TableState
                      cols={histCols.filter((c) => c.visible !== false).length + 1}
                      loading={histLoading}
                      isEmpty={filteredHistory.length === 0}
                      emptyText={loadError ? 'โหลดประวัติไม่สำเร็จ' : hasActiveFilters ? (
                        <>
                          ไม่พบรายการตรงตามเงื่อนไข{' '}
                          <button type="button" onClick={clearAllFilters} className="cursor-pointer font-semibold text-sky-700 hover:underline dark:text-sky-400">ล้างตัวกรอง</button>
                        </>
                      ) : 'ยังไม่มีประวัติการคืนของหรือตัดชำรุด'}
                    >
                    {pagedHistory.map((h) => {
                      const isIncrease = Number(h.qty_after) > Number(h.qty_before)
                      const diffQty = Math.abs(Number(h.qty_after || 0) - Number(h.qty_before || 0))
                      const unit = h.inventory_items?.unit || ''
                      const effectiveUnitCost = Number(h.unit_cost || 0)
                      const lineTotal = diffQty * effectiveUnitCost

                      const parsed = parseAdjustReason(h.reason)
                      const badgeColor =
                        parsed.badge && parsed.badge.includes('คืนของ')
                          ? 'text-emerald-800 dark:text-emerald-300'
                          : parsed.badge && (parsed.badge.includes('ตัดชำรุด') || parsed.badge.includes('ลดยอด') || parsed.badge.includes('สูญหาย'))
                            ? 'text-rose-800 dark:text-rose-300'
                            : 'text-amber-800 dark:text-amber-300'

                      const proj = projectMap.get(h.source_project_id) || h.projects

                      return (
                        <tr key={h.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition" {...rowClick(() => setViewingAdj({ row: h, project: proj, unitCost: effectiveUnitCost }))}>
                          <td className="py-1.5 px-2 font-mono font-bold text-slate-900 dark:text-amber-400 whitespace-nowrap">
                            {h.adj_no || '-'}
                          </td>
                          {isHistColVisible('datetime') && (
                          <td className="py-1.5 px-2 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {(() => {
                              const { date, time } = formatDateTimeParts(h.created_at)
                              if (date === '-') return '-'
                              return (
                                <div className="flex flex-col text-sm leading-tight">
                                  <span className="font-semibold text-slate-800 dark:text-slate-200">{date}</span>
                                  <span className="flex items-center gap-1 text-xs text-slate-400 dark:text-slate-500 font-mono mt-0.5">
                                    <Clock className="h-3 w-3" />
                                    {time} น.
                                  </span>
                                </div>
                              )
                            })()}
                          </td>
                          )}
                          {isHistColVisible('item') && (
                          <td className="py-1.5 px-2 min-w-[160px]">
                            <div className="font-bold text-slate-900 dark:text-slate-100 leading-snug">
                              {h.inventory_items?.item_name || '-'}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 flex items-center gap-1.5">
                              <span>
                                {h.inventory_items?.item_code || ''}
                              </span>
                            </div>
                          </td>
                          )}
                          {isHistColVisible('qty_before') && (
                          <td className="py-1.5 px-2 text-right tabular-nums font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            <span className="font-semibold">{formatIntQty(h.qty_before)}</span>{' '}
                            <span className="text-xs text-slate-400 dark:text-slate-500">{unit}</span>
                          </td>
                          )}
                          {isHistColVisible('qty_change') && (
                          <td className="py-1.5 px-2 text-right tabular-nums font-mono font-bold whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-0.5 text-sm font-black ${isIncrease
                                  ? 'text-emerald-700 dark:text-emerald-300'
                                  : 'text-rose-700 dark:text-rose-300'
                                }`}
                            >
                              {isIncrease ? 'เพิ่ม' : 'ลด'} {formatIntQty(diffQty)} {unit}
                            </span>
                          </td>
                          )}
                          {isHistColVisible('qty_after') && (
                          <td className="py-1.5 px-2 text-right tabular-nums font-mono font-bold whitespace-nowrap">
                            <span className="text-slate-900 dark:text-white">
                              {formatIntQty(h.qty_after)}
                            </span>{' '}
                            <span className="text-xs text-slate-400 font-normal dark:text-slate-500">{unit}</span>
                          </td>
                          )}
                          {isHistColVisible('unit_cost') && (
                          <td className="py-1.5 px-2 text-right tabular-nums font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {effectiveUnitCost > 0 ? (
                              <span>{baht(effectiveUnitCost)} บ.</span>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-500">-</span>
                            )}
                          </td>
                          )}
                          {isHistColVisible('total_value') && (
                          <td className="py-1.5 px-2 text-right tabular-nums font-mono whitespace-nowrap">
                            {lineTotal > 0 ? (
                              <span
                                className={`text-sm font-black ${isIncrease
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-rose-700 dark:text-rose-400'
                                  }`}
                              >
                                {baht(lineTotal)} <span className="text-xs font-normal text-slate-400 dark:text-slate-500">บาท</span>
                              </span>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-500">-</span>
                            )}
                          </td>
                          )}
                          {isHistColVisible('project') && (
                          <td className="py-1.5 px-2 whitespace-nowrap">
                            {proj ? (
                              <span
                                className="inline-flex items-center gap-1 font-semibold text-indigo-900 dark:text-indigo-300 text-sm max-w-[200px] truncate"
                                title={`${proj.project_code} - ${proj.project_name}`}
                              >
                                <span className="font-mono">{proj.project_code}</span> <span className="truncate">{proj.project_name}</span>
                              </span>
                            ) : (h.reason && h.reason.includes('ออฟฟิศ')) ? (
                              <span className="inline-flex items-center gap-1 text-amber-900 dark:text-amber-300 font-semibold text-sm">
                                ออฟฟิศส่วนกลาง
                              </span>
                            ) : (h.reason && h.reason.includes('หน้างาน')) ? (
                              <span className="inline-flex items-center gap-1 text-cyan-900 dark:text-cyan-300 font-semibold text-sm">
                                ไซต์หน้างาน
                              </span>
                            ) : (
                              <span className="text-slate-400 text-sm dark:text-slate-500">ส่วนกลาง / สโตร์</span>
                            )}
                          </td>
                          )}
                          {isHistColVisible('reason') && (
                          <td className="py-1.5 px-2 min-w-[140px]">
                            {parsed.badge && (
                              <div className="mb-1">
                                <span className={`inline-flex items-center text-xs font-bold ${badgeColor}`}>
                                  {parsed.badge}
                                </span>
                              </div>
                            )}
                            <div className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed" title={h.reason}>
                              {parsed.detail || (!parsed.badge ? h.reason : '') || '-'}
                            </div>
                          </td>
                          )}
                        </tr>
                      )
                    })}
                    </TableState>
                  </tbody>
                </table>
            </div>
          ) : (
            /* 2. มุมมองการ์ด (Cards View) */
            <div className="grid grid-cols-1 gap-3 p-3 md:grid-cols-2 lg:grid-cols-3">
              {filteredHistory.length === 0 && (
                <p className="erp-empty col-span-full">{histLoading ? 'กำลังโหลดข้อมูล...' : 'ไม่พบรายการ'}</p>
              )}
              {pagedHistory.map((h) => {
                const isIncrease = Number(h.qty_after) > Number(h.qty_before)
                const diffQty = Math.abs(Number(h.qty_after || 0) - Number(h.qty_before || 0))
                const unit = h.inventory_items?.unit || ''
                const effectiveUnitCost = Number(h.unit_cost || 0)
                const lineTotal = diffQty * effectiveUnitCost

                const parsed = parseAdjustReason(h.reason)
                const proj = projectMap.get(h.source_project_id) || h.projects
                const { date, time } = formatDateTimeParts(h.created_at)

                return (
                  <div
                    key={h.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-2xs hover:shadow-md transition space-y-3"
                  >
                    {/* ส่วนบนของการ์ด */}
                    <div className="flex items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-bold ${isIncrease
                              ? 'text-emerald-800 dark:text-emerald-300'
                              : 'text-rose-800 dark:text-rose-300'
                            }`}
                        >
                          {isIncrease ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                          <span>{isIncrease ? 'รับคืนสต็อก' : 'ตัดชำรุด/ลดยอด'}</span>
                        </span>
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-amber-400">
                          {h.adj_no || '-'}
                        </span>
                      </div>
                      <span className="text-xs font-mono text-slate-400 dark:text-slate-500 flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {date} {time !== '-' ? `${time} น.` : ''}
                      </span>
                    </div>

                    {/* รายละเอียดพัสดุ */}
                    <div>
                      <div className="font-bold text-sm text-slate-900 dark:text-white leading-snug">
                        {h.inventory_items?.item_name || '-'}
                      </div>
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                        {h.inventory_items?.item_code || ''}
                      </div>
                    </div>

                    {/* กล่องตัวเลขความเคลื่อนไหว & มูลค่าเงิน */}
                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5 border border-slate-100 dark:border-slate-800">
                      <div>
                        <span className="text-xs text-slate-400 uppercase tracking-wide block dark:text-slate-500">จำนวนที่เปลี่ยน:</span>
                        <div className="font-mono text-sm font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                          {isIncrease ? (
                            <span className="text-emerald-600 dark:text-emerald-400 font-black">เพิ่ม {formatIntQty(diffQty)}</span>
                          ) : (
                            <span className="text-rose-600 dark:text-rose-400 font-black">ลด {formatIntQty(diffQty)}</span>
                          )}{' '}
                          <span className="text-sm font-normal text-slate-500 dark:text-slate-400">{unit}</span>
                        </div>
                        <div className="text-xs text-slate-400 font-mono mt-0.5 dark:text-slate-500">
                          (เดิม {formatIntQty(h.qty_before)}  {formatIntQty(h.qty_after)})
                        </div>
                      </div>

                      <div className="text-right">
                        <span className="text-xs text-slate-400 uppercase tracking-wide block dark:text-slate-500">
                          {isIncrease ? 'มูลค่ารับคืน:' : 'มูลค่าตัดลด:'}
                        </span>
                        <div
                          className={`font-mono text-sm font-black mt-0.5 ${isIncrease
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                            }`}
                        >
                          {lineTotal > 0 ? baht(lineTotal) : '-'} <span className="text-xs font-normal">บาท</span>
                        </div>
                        {effectiveUnitCost > 0 && (
                          <div className="text-xs text-slate-400 font-mono mt-0.5 dark:text-slate-500">
                            @{baht(effectiveUnitCost)} บ./{unit}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* โครงการ & เหตุผล */}
                    <div className="space-y-1.5 text-sm pt-1 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                        <Briefcase className="h-3.5 w-3.5 text-slate-400 shrink-0 dark:text-slate-500" />
                        {proj ? (
                          <span className="font-semibold text-indigo-700 dark:text-indigo-400 truncate">
                            {proj.project_code} · {proj.project_name}
                          </span>
                        ) : (h.reason && h.reason.includes('ออฟฟิศ')) ? (
                          <span className="font-semibold text-amber-700 dark:text-amber-400">ออฟฟิศส่วนกลาง</span>
                        ) : (h.reason && h.reason.includes('หน้างาน')) ? (
                          <span className="font-semibold text-cyan-700 dark:text-cyan-400">ไซต์หน้างาน</span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">ส่วนกลาง/สโตร์</span>
                        )}
                      </div>

                      {parsed.badge && (
                        <div className="pt-0.5">
                          <span className="inline-flex items-center text-xs font-bold text-slate-700 dark:text-slate-300">
                            {parsed.badge}
                          </span>
                        </div>
                      )}
                      {parsed.detail && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                          {parsed.detail}
                        </p>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          ))}
          {showHist && filteredHistory.length > 0 && (
            <Pagination
              className="px-3 border-t border-slate-200 dark:border-slate-800"
              currentPage={histPageNow}
              totalItems={filteredHistory.length}
              pageSize={histPageSize}
              onPageChange={setHistPage}
              onPageSizeChange={(size) => { setHistPageSize(size); setHistPage(1) }}
            />
          )}
        </div>
      </div>
      {printing && (
        <StoreHistoryPrintModal
          records={history.map((h) => adjustmentRecord({ ...h, projects: projectMap.get(h.source_project_id) || h.projects }))}
          kinds={['return', 'adjust']}
          initial={{ kind: histKind === 'damage' ? 'adjust' : histKind, date: dateFilter, projectId: selectedProjectId === 'all' ? '' : selectedProjectId, search: histSearch }}
          onClose={() => setPrinting(false)}
        />
      )}
      {viewingAdj && <AdjustmentDetailModal {...viewingAdj} onClose={() => setViewingAdj(null)} />}
    </div>
  )
}
