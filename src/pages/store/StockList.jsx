import { Fragment, useEffect, useRef, useState, useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { can } from '../../lib/permissions'
import { baht } from '../../lib/projects'
import { formatIntQty, toIntQty, uploadItemImage } from '../../lib/store'
import { discardFile } from '../../lib/files'
import ItemProjectUsageModal from '../../components/ItemProjectUsageModal'
import InventoryReportModal from '../../components/reports/InventoryReportModal'
import Pagination from '../../components/Pagination'
import R2Image from '../../components/R2Image'
import TableSortFilter from '../../components/TableSortFilter'
import SearchableSelect from '../../components/SearchableSelect'
import {
  Package,
  Search,
  Filter,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  ShoppingCart,
  ArrowUpFromLine,
  RotateCcw,
  Printer,
  Grid,
  List,
  Layers,
  ChevronRight,
  Boxes,
  Eye,
  X,
  Sun,
  ShieldCheck,
  Building2,
  ExternalLink,
  Plus,
  Edit3,
} from 'lucide-react'

export default function StockList() {
  const { profile } = useAuth()
  const canIssue = can(profile?.role, 'stock_issue')
  const canManage = can(profile?.role, 'stock_master')
  const navigate = useNavigate()

  // State Data
  const [items, setItems] = useState(null)
  const [lots, setLots] = useState([])
  const [cats, setCats] = useState([])
  const [loading, setLoading] = useState(true)

  // View & Filter States
  const [viewMode, setViewMode] = useState('grid') // 'grid' | 'table'
  const [cat, setCat] = useState('') // category_id filter
  const [catSearchQuery, setCatSearchQuery] = useState('')
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState('name_asc')
  const [onlyLow, setOnlyLow] = useState(false)
  const [onlyOut, setOnlyOut] = useState(false)
  const [onlyReady, setOnlyReady] = useState(false)
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(20) // 10 | 20 | 50 | 100
  const [open, setOpen] = useState(null)
  const [previewImg, setPreviewImg] = useState(null)
  const [selectedUsageItem, setSelectedUsageItem] = useState(null)
  const [selectedDetailItem, setSelectedDetailItem] = useState(null)
  const [isEditingDetail, setIsEditingDetail] = useState(false)
  const [detailEditForm, setDetailEditForm] = useState({
    item_name: '',
    category_id: '',
    unit: 'ชิ้น',
    qty_on_hand: 0,
    reorder_point: 0,
    avg_unit_cost: 0,
    image_url: '',
  })
  const [detailEditImageFile, setDetailEditImageFile] = useState(null)
  const [detailEditImagePreview, setDetailEditImagePreview] = useState(null)
  const [detailEditSaving, setDetailEditSaving] = useState(false)
  const [detailEditError, setDetailEditError] = useState('')
  const [detailEditSuccess, setDetailEditSuccess] = useState('')
  const detailEditFileInputRef = useRef(null)

  const openDetailModal = (item) => {
    setSelectedDetailItem(item)
    setIsEditingDetail(false)
    setDetailEditError('')
    setDetailEditSuccess('')
    setDetailEditImageFile(null)
    setDetailEditImagePreview(null)
  }

  const closeDetailModal = () => {
    setSelectedDetailItem(null)
    setIsEditingDetail(false)
    setDetailEditError('')
    setDetailEditSuccess('')
    setDetailEditImageFile(null)
    setDetailEditImagePreview(null)
  }

  const startEditDetail = () => {
    if (!selectedDetailItem) return
    setDetailEditForm({
      item_name: selectedDetailItem.item_name || '',
      category_id: selectedDetailItem.category_id || '',
      unit: selectedDetailItem.unit || 'ชิ้น',
      qty_on_hand: selectedDetailItem.qty_on_hand ?? 0,
      reorder_point: selectedDetailItem.reorder_point ?? 0,
      avg_unit_cost: selectedDetailItem.avg_unit_cost ?? 0,
      image_url: selectedDetailItem.image_url || '',
    })
    setDetailEditImageFile(null)
    setDetailEditImagePreview(null)
    setDetailEditError('')
    setDetailEditSuccess('')
    setIsEditingDetail(true)
  }

  const handleSaveDetailEdit = async (e) => {
    e.preventDefault()
    if (!selectedDetailItem) return
    setDetailEditError('')
    setDetailEditSuccess('')

    if (!detailEditForm.item_name?.trim()) {
      setDetailEditError('กรุณาระบุชื่อวัสดุ / อุปกรณ์')
      return
    }

    const editCost = Number(detailEditForm.avg_unit_cost)
    if (detailEditForm.avg_unit_cost === '' || detailEditForm.avg_unit_cost === null || isNaN(editCost) || editCost < 0) {
      setDetailEditError('กรุณาระบุราคา / ต้นทุนให้ถูกต้อง (ไม่ติดลบ)')
      return
    }

    setDetailEditSaving(true)
    try {
      let finalImageUrl = detailEditForm.image_url
      if (detailEditImageFile) {
        finalImageUrl = await uploadItemImage(detailEditImageFile)
      }

      const nowIso = new Date().toISOString()
      const { data: updatedRow, error: updErr } = await supabase
        .from('inventory_items')
        .update({
          item_name: detailEditForm.item_name.trim(),
          category_id: detailEditForm.category_id || null,
          qty_on_hand: Math.max(0, toIntQty(detailEditForm.qty_on_hand)),
          unit: detailEditForm.unit?.trim() || 'ชิ้น',
          reorder_point: Math.max(0, toIntQty(detailEditForm.reorder_point)),
          avg_unit_cost: editCost,
          image_url: finalImageUrl || null,
          updated_at: nowIso,
        })
        .eq('id', selectedDetailItem.id)
        .select('id, item_code, item_name, unit, qty_on_hand, avg_unit_cost, reorder_point, category_id, image_url, updated_at, created_at, item_categories(id, name, code_prefix)')
        .single()

      if (updErr) throw updErr

      if (selectedDetailItem.image_url !== finalImageUrl) {
        discardFile(selectedDetailItem.image_url, finalImageUrl)
      }

      setItems((prev) => (prev || []).map((x) => (x.id === updatedRow.id ? updatedRow : x)))
      setSelectedDetailItem(updatedRow)
      setIsEditingDetail(false)
      setDetailEditImageFile(null)
      setDetailEditImagePreview(null)
      setDetailEditSuccess('บันทึกการแก้ไขข้อมูลพัสดุเรียบร้อยแล้ว')
    } catch (err) {
      setDetailEditError(err.message || 'บันทึกการแก้ไขไม่สำเร็จ')
    } finally {
      setDetailEditSaving(false)
    }
  }

  const [showReport, setShowReport] = useState(false)
  const [error, setError] = useState('')

  // Quick Add Item Modal (ไม่ต้องเด้งไปหน้าอื่น แบบ Shopee Quick Add)
  const [showQuickAddModal, setShowQuickAddModal] = useState(false)
  const [quickForm, setQuickForm] = useState({
    name: '',
    category_id: '',
    unit: 'ชิ้น',
    reorder_point: 5,
    initial_qty: 0,
    avg_cost: 0,
  })
  const [quickSaving, setQuickSaving] = useState(false)
  const [quickError, setQuickError] = useState('')
  const [addedItemAlert, setAddedItemAlert] = useState(null)

  const handleQuickSaveItem = async (e) => {
    e.preventDefault()
    if (!quickForm.name.trim()) {
      setQuickError('กรุณาระบุชื่อพัสดุ / อุปกรณ์')
      return
    }
    const catId = quickForm.category_id || cats[0]?.id
    if (!catId) {
      setQuickError('กรุณาเลือกหมวดหมู่วัสดุ')
      return
    }

    setQuickSaving(true)
    setQuickError('')
    try {
      const selectedCat = cats.find((c) => c.id === catId)
      const prefix = selectedCat?.code_prefix || 'ITM'

      const { count } = await supabase
        .from('inventory_items')
        .select('id', { count: 'exact', head: true })
        .eq('category_id', catId)

      const genCode = `${prefix}-${String((count || 0) + 1).padStart(3, '0')}`

      const payload = {
        item_code: genCode,
        item_name: quickForm.name.trim(),
        category_id: catId,
        unit: quickForm.unit.trim() || 'ชิ้น',
        qty_on_hand: Number(quickForm.initial_qty || 0),
        avg_unit_cost: Number(quickForm.avg_cost || 0),
        reorder_point: Number(quickForm.reorder_point || 5),
      }

      const { data: newIt, error: insErr } = await supabase
        .from('inventory_items')
        .insert(payload)
        .select('id, item_code, item_name, unit, qty_on_hand, avg_unit_cost, reorder_point, category_id, image_url, updated_at, created_at, item_categories(id, name, code_prefix)')
        .single()

      if (insErr) throw insErr

      // ถ้ามีการระบุจำนวนตั้งต้น > 0 ให้สร้าง stock_lot สำหรับของกลาง
      if (Number(quickForm.initial_qty || 0) > 0) {
        const { error: lotErr } = await supabase.from('stock_lots').insert({
          item_id: newIt.id,
          source_project_id: null,
          qty_remaining: Number(quickForm.initial_qty || 0),
          unit_cost: Number(quickForm.avg_cost || 0),
        })
        if (lotErr) {
          await supabase.from('inventory_items').delete().eq('id', newIt.id)
          throw lotErr
        }
      }

      setItems((prev) => [newIt, ...prev])
      setShowQuickAddModal(false)
      const catName = selectedCat?.name || 'ทั่วไป'
      const addedInfo = {
        code: newIt.item_code,
        name: newIt.item_name,
        category: catName,
        unit: newIt.unit || 'ชิ้น',
        initial_qty: Number(quickForm.initial_qty || 0),
        reorder_point: Number(quickForm.reorder_point || 5),
        avg_cost: Number(quickForm.avg_cost || 0),
      }
      setAddedItemAlert(addedInfo)
      setTimeout(() => {
        setAddedItemAlert((cur) => (cur?.code === addedInfo.code ? null : cur))
      }, 10000)

      setQuickForm({
        name: '',
        category_id: cats[0]?.id || '',
        unit: 'ชิ้น',
        reorder_point: 5,
        initial_qty: 0,
        avg_cost: 0,
      })
    } catch (err) {
      console.error('Quick add item failed:', err)
      setQuickError(err.message || 'บันทึกพัสดุไม่สำเร็จ')
    } finally {
      setQuickSaving(false)
    }
  }

  useEffect(() => {
    setLoading(true)
    Promise.all([
      fetchAll(() => supabase
        .from('inventory_items')
        .select(
          'id, item_code, item_name, unit, qty_on_hand, avg_unit_cost, reorder_point, category_id, image_url, updated_at, created_at, item_categories(id, name, code_prefix)'
        )
        .order('item_code')
        .order('item_name')),
      fetchAll(() => supabase
        .from('stock_lots')
        .select(
          'item_id, source_project_id, qty_remaining, projects(project_code, project_name)'
        )
        .gt('qty_remaining', 0)),
      supabase
        .from('item_categories')
        .select('id, name, code_prefix')
        .order('sort_order'),
    ])
      .then(([a, b, c]) => {
        if (a.error) {
          console.error('Error fetching inventory items:', a.error)
          setError(a.error.message)
          setItems([])
        } else {
          setItems(a.data || [])
        }
        setLots(b.data ?? [])
        setCats(c.data ?? [])
      })
      .catch((err) => {
        setError(err.message)
      })
      .finally(() => setLoading(false))
  }, [])

  const isLow = (i) =>
    Number(i?.reorder_point) > 0 &&
    Number(i?.qty_on_hand) <= Number(i?.reorder_point) &&
    Number(i?.qty_on_hand) > 0
  const isOut = (i) => Number(i?.qty_on_hand) <= 0

  // กรองหมวดหมู่ตามคำค้นหาหมวดหมู่ (Search Categories)
  const filteredCats = useMemo(() => {
    if (!catSearchQuery.trim()) return cats
    const q = catSearchQuery.toLowerCase().trim()
    return cats.filter((c) => c.name.toLowerCase().includes(q))
  }, [cats, catSearchQuery])

  // ตัวเลือกหมวดหมู่สำหรับ SearchableSelect
  const categoryOptions = useMemo(() => {
    return [
      { value: '', label: `หมวดหมู่ทั้งหมด (${items?.length || 0} รายการ)` },
      ...cats.map((c) => ({
        value: c.id,
        label: c.name,
        subLabel: `รหัส: ${c.code_prefix || 'ITM'}`,
        badge: c.code_prefix,
        keywords: [c.name, c.code_prefix || ''],
      })),
    ]
  }, [cats, items])

  const quickCatOptions = useMemo(() => {
    return cats.map((c) => ({
      value: c.id,
      label: c.name,
      subLabel: `รหัส: ${c.code_prefix || 'ITM'}`,
      badge: c.code_prefix,
      keywords: [c.name, c.code_prefix || ''],
    }))
  }, [cats])

  // รีเซ็ตหน้ากลับไปหน้าที่ 1 เมื่อตัวกรองหรือคำค้นหาเปลี่ยน (ต้องอยู่ก่อน Early Return ตามกฎของ React Hooks)
  useEffect(() => {
    setCurrentPage(1)
  }, [cat, search, onlyLow, onlyOut, onlyReady])

  // ตัวเลือกการเรียงลำดับมาตรฐานสำหรับคลังวัสดุ
  const STOCK_SORT_OPTIONS = [
    { value: 'name_asc', label: 'ชื่อพัสดุ ก  ฮ (A  Z)' },
    { value: 'name_desc', label: 'ชื่อพัสดุ ฮ  ก (Z  A)' },
    { value: 'code_asc', label: 'รหัสพัสดุ (น้อย  มาก: 0  9)' },
    { value: 'code_desc', label: 'รหัสพัสดุ (มาก  น้อย: 9  0)' },
    { value: 'qty_desc', label: 'จำนวนคงเหลือ (มาก  น้อย)' },
    { value: 'qty_asc', label: 'จำนวนคงเหลือ (น้อย  มาก)' },
    { value: 'cost_desc', label: 'ต้นทุนเฉลี่ย (มาก  น้อย)' },
  ]

  // คำนวณรายการที่ผ่านการกรองและการจัดเรียง (ต้องอยู่ก่อน Early Return)
  const shown = useMemo(() => {
    if (!items) return []
    const q = search.trim().toLowerCase()
    const filtered = items.filter((i) => {
      if (cat && i.category_id !== cat) return false
      if (onlyLow && !isLow(i)) return false
      if (onlyOut && !isOut(i)) return false
      if (onlyReady && (isLow(i) || isOut(i))) return false
      if (!q) return true
      return `${i.item_name} ${i.item_code} ${i.unit || ''}`
        .toLowerCase()
        .includes(q)
    })

    return filtered.sort((a, b) => {
      if (sortBy === 'name_asc') return (a.item_name || '').localeCompare(b.item_name || '', 'th')
      if (sortBy === 'name_desc') return (b.item_name || '').localeCompare(a.item_name || '', 'th')
      if (sortBy === 'code_asc') return (a.item_code || '').localeCompare(b.item_code || '', undefined, { numeric: true })
      if (sortBy === 'code_desc') return (b.item_code || '').localeCompare(a.item_code || '', undefined, { numeric: true })
      if (sortBy === 'qty_desc') return Number(b.qty_on_hand || 0) - Number(a.qty_on_hand || 0)
      if (sortBy === 'qty_asc') return Number(a.qty_on_hand || 0) - Number(b.qty_on_hand || 0)
      if (sortBy === 'cost_desc') return Number(b.avg_unit_cost || 0) - Number(a.avg_unit_cost || 0)
      return 0
    })
  }, [items, cat, onlyLow, onlyOut, onlyReady, search, sortBy])

  // คำนวณรายการเฉพาะหน้าปัจจุบัน (ต้องอยู่ก่อน Early Return)
  const paginatedItems = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return shown.slice(start, start + pageSize)
  }, [shown, currentPage, pageSize])

  if (loading || !items) {
    return (
      <div className="flex h-64 flex-col items-center justify-center space-y-3">
        <div className="h-9 w-9 animate-spin rounded-full border-4 border-slate-200 dark:border-slate-700 border-t-emerald-600 dark:border-t-amber-400" />
        <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">
          กำลังโหลดคลังพัสดุวิศวกรรม ANVA &amp; CO...
        </p>
      </div>
    )
  }

  const totalValue = shown.reduce(
    (s, i) => s + Number(i.qty_on_hand || 0) * Number(i.avg_unit_cost || 0),
    0
  )
  const lowCount = items.filter(isLow).length
  const outCount = items.filter(isOut).length
  const readyCount = items.filter((i) => !isLow(i) && !isOut(i)).length

  // รวมล็อตตามโครงการต้นทางของวัสดุ
  const origins = (itemId) => {
    const m = new Map()
    lots
      .filter((l) => l.item_id === itemId)
      .forEach((l) => {
        const k = l.source_project_id ?? 'none'
        const cur = m.get(k) ?? {
          name: l.projects
            ? `${l.projects.project_code} ${l.projects.project_name}`
            : 'สต็อกกลางบริษัท (Central Store)',
          qty: 0,
        }
        cur.qty += Number(l.qty_remaining)
        m.set(k, cur)
      })
    return [...m.values()]
  }

  return (
    <div className="space-y-4 pb-12 text-slate-800 dark:text-slate-100">
      {/* 1. Clean Header & Actions (QuotationList Standard) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            คลังพัสดุและอุปกรณ์ (Stock Inventory)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            ตรวจสอบยอดคงเหลือ จุดเตือนสั่งซื้อ และจัดการเบิกจ่ายเข้าโครงการอย่างเป็นระบบ (มูลค่ารวม{' '}
            <b className="font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">{baht(totalValue)}</b> บาท)
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowReport(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            <span>พิมพ์รายงานสต็อก (PDF)</span>
          </button>
          {canManage && (
            <button
              type="button"
              onClick={() => {
                setQuickForm({
                  name: '',
                  category_id: cats[0]?.id || '',
                  unit: 'ชิ้น',
                  reorder_point: 5,
                  initial_qty: 0,
                  avg_cost: 0,
                })
                setQuickError('')
                setShowQuickAddModal(true)
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 dark:bg-amber-500 dark:hover:bg-amber-400 px-3.5 py-1.5 text-xs font-semibold text-white dark:text-slate-950 shadow-xs transition cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>+ เพิ่มพัสดุใหม่</span>
            </button>
          )}
        </div>
      </div>

      {/* แจ้งเตือนเมื่อเพิ่มพัสดุใหม่สำเร็จ (พร้อมรายละเอียดครบถ้วนตามข้อ 2) */}
      {addedItemAlert && (
        <div className="rounded-2xl border-2 border-emerald-500 bg-emerald-50/95 dark:bg-emerald-950/80 p-4 text-emerald-950 dark:text-emerald-100 shadow-md animate-in fade-in flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-bold text-emerald-950 dark:text-emerald-100">
                  เพิ่มพัสดุใหม่สำเร็จ!
                </span>
                <span className="font-mono text-xs font-bold bg-white dark:bg-slate-900 px-2 py-0.5 rounded-lg border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300">
                  [{addedItemAlert.code}]
                </span>
              </div>
              <p className="text-xs text-emerald-800 dark:text-emerald-200 mt-1 leading-relaxed">
                ชื่อ: <b className="text-slate-900 dark:text-white">{addedItemAlert.name}</b> · หมวดหมู่: <b>{addedItemAlert.category}</b> · หน่วยนับ: <b>{addedItemAlert.unit}</b> · สต็อกตั้งต้น: <b className="font-mono text-emerald-700 dark:text-emerald-300">{addedItemAlert.initial_qty}</b> {addedItemAlert.unit} · จุดเตือน: <b className="font-mono">{addedItemAlert.reorder_point}</b>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              to={`/store/items?edit_id=${items?.find((x) => x.item_code === addedItemAlert.code)?.id || ''}`}
              className="text-xs font-bold text-emerald-800 dark:text-emerald-200 hover:underline flex items-center gap-1.5 bg-white dark:bg-slate-900 px-3 py-1.5 rounded-xl border border-emerald-300 dark:border-emerald-700 shadow-2xs"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>ไปยังรายการนี้ในทะเบียนพัสดุ</span>
            </Link>
            <button
              type="button"
              onClick={() => setAddedItemAlert(null)}
              className="rounded-lg p-1 text-emerald-700 hover:text-emerald-950 dark:hover:text-white cursor-pointer"
              title="ปิดการแจ้งเตือน"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* 2. Interactive KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* การ์ด 1: พัสดุทั้งหมด (Slate) */}
        <button
          type="button"
          onClick={() => {
            setOnlyLow(false)
            setOnlyOut(false)
            setOnlyReady(false)
          }}
          className={`rounded-2xl border p-4 text-left transition-all cursor-pointer relative overflow-hidden flex flex-col justify-between ${!onlyLow && !onlyOut && !onlyReady
              ? 'border-slate-800 dark:border-slate-200 bg-slate-50 dark:bg-slate-800/80 ring-2 ring-slate-800/20 dark:ring-slate-200/20 shadow-md'
              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-400 dark:hover:border-slate-600 shadow-2xs'
            }`}
        >
          <div>
            <div className="text-xs font-bold text-slate-700 dark:text-slate-300">พัสดุทั้งหมด</div>
            <div className="mt-1 text-2xl font-bold font-mono text-slate-900 dark:text-white tabular-nums">
              {items.length} <span className="text-xs font-normal text-slate-400">รายการ</span>
            </div>
          </div>
          <div className="mt-3 h-1 w-12 rounded-full bg-slate-500 dark:bg-slate-400" />
        </button>

        {/* การ์ด 2: พร้อมเบิกใช้งาน (Emerald) */}
        <button
          type="button"
          onClick={() => {
            setOnlyReady(!onlyReady)
            setOnlyLow(false)
            setOnlyOut(false)
          }}
          className={`rounded-2xl border p-4 text-left transition-all cursor-pointer relative overflow-hidden flex flex-col justify-between ${onlyReady
              ? 'border-emerald-600 dark:border-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 ring-2 ring-emerald-500/30 shadow-md'
              : 'border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 hover:border-emerald-400 dark:hover:border-emerald-700 shadow-2xs'
            }`}
        >
          <div>
            <div className="text-xs font-bold text-emerald-800 dark:text-emerald-300">พร้อมเบิกใช้งาน</div>
            <div className="mt-1 text-2xl font-bold font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
              {readyCount} <span className="text-xs font-normal text-slate-400">รายการ</span>
            </div>
          </div>
          <div className="mt-3 h-1 w-12 rounded-full bg-emerald-500" />
        </button>

        {/* การ์ด 3: ใกล้หมด เตือนสั่งซื้อ (Amber) */}
        <button
          type="button"
          onClick={() => {
            setOnlyLow(!onlyLow)
            setOnlyOut(false)
            setOnlyReady(false)
          }}
          className={`rounded-2xl border p-4 text-left transition-all cursor-pointer relative overflow-hidden flex flex-col justify-between ${onlyLow
              ? 'border-amber-600 dark:border-amber-400 bg-amber-50 dark:bg-amber-950/50 ring-2 ring-amber-500/30 shadow-md'
              : 'border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 hover:border-amber-400 dark:hover:border-amber-700 shadow-2xs'
            }`}
        >
          <div>
            <div className="text-xs font-bold text-amber-800 dark:text-amber-300">ใกล้หมด (เตือนสั่งซื้อ)</div>
            <div className="mt-1 text-2xl font-bold font-mono text-amber-700 dark:text-amber-400 tabular-nums">
              {lowCount} <span className="text-xs font-normal text-slate-400">รายการ</span>
            </div>
          </div>
          <div className="mt-3 h-1 w-12 rounded-full bg-amber-500" />
        </button>

        {/* การ์ด 4: หมดสต็อก ต้องออก PR (Rose) */}
        <button
          type="button"
          onClick={() => {
            setOnlyOut(!onlyOut)
            setOnlyLow(false)
            setOnlyReady(false)
          }}
          className={`rounded-2xl border p-4 text-left transition-all cursor-pointer relative overflow-hidden flex flex-col justify-between ${onlyOut
              ? 'border-rose-600 dark:border-rose-400 bg-rose-50 dark:bg-rose-950/50 ring-2 ring-rose-500/30 shadow-md'
              : 'border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 hover:border-rose-400 dark:hover:border-rose-700 shadow-2xs'
            }`}
        >
          <div>
            <div className="text-xs font-bold text-rose-800 dark:text-rose-300">หมดสต็อก (ต้องออก PR)</div>
            <div className="mt-1 text-2xl font-bold font-mono text-rose-700 dark:text-rose-400 tabular-nums">
              {outCount} <span className="text-xs font-normal text-slate-400">รายการ</span>
            </div>
          </div>
          <div className="mt-3 h-1 w-12 rounded-full bg-rose-500" />
        </button>
      </div>

      {/* ---------------------------------------------------------------------- */}
      {/* 2. Category Filter Pills (เลือกตามหมวดหมู่ - พร้อมช่องค้นหาหมวดหมู่) */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-bold text-slate-700 dark:text-slate-300">
          <span className="flex items-center gap-1.5 text-slate-900 dark:text-slate-100">
            <Layers className="h-4 w-4 text-sky-600 dark:text-amber-400" />
            <span>เลือกดูตามหมวดหมู่วัสดุและอุปกรณ์</span>
          </span>

          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-slate-400 dark:text-slate-400 font-normal hidden sm:inline">
              แสดง {shown.length} จาก {items.length} รายการ
            </span>

            {/* พิมพ์และเลือกหมวดหมู่ได้ทันที (Searchable Combobox ตามข้อ 1) */}
            <div className="w-64 sm:w-80">
              <SearchableSelect
                options={categoryOptions}
                value={cat}
                onChange={(val) => setCat(val)}
                placeholder="พิมพ์ค้นหาหมวดหมู่ หรือคลิกเลือก..."
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCat('')}
            className={`rounded-xl px-3 py-1.5 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${cat === ''
                ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 font-bold shadow-xs'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
          >
            <span>ทั้งหมด</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] ${cat === '' ? 'bg-white/20 text-white dark:bg-slate-950/15 dark:text-slate-950' : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                }`}
            >
              {items.length}
            </span>
          </button>

          {filteredCats.map((c) => {
            const count = items.filter((it) => it.category_id === c.id).length
            const isSelected = cat === c.id

            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setCat(c.id)}
                className={`rounded-xl px-3 py-1.5 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${isSelected
                    ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 font-bold shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
              >
                <span>{c.name}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] ${isSelected ? 'bg-white/20 text-white dark:bg-slate-950/15 dark:text-slate-950' : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                >
                  {count}
                </span>
              </button>
            )
          })}

          {filteredCats.length === 0 && catSearchQuery && (
            <span className="text-xs text-slate-400 py-1">
              ไม่พบหมวดหมู่ที่ตรงกับ "{catSearchQuery}"
            </span>
          )}
        </div>
      </div>

      {/* ---------------------------------------------------------------------- */}
      {/* 3. Search Bar, Standard Sort Filter & View Toggle (Table vs Grid)     */}
      {/* ---------------------------------------------------------------------- */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="ค้นหารหัส, ชื่อวัสดุ, หน่วยนับ..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="input pl-9 pr-9 text-xs"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                title="ล้างคำค้นหา"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Standard Sort Filter Control */}
          <TableSortFilter
            value={sortBy}
            onChange={setSortBy}
            options={STOCK_SORT_OPTIONS}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Status Quick Filter Buttons */}
          <button
            type="button"
            onClick={() => {
              setOnlyLow(!onlyLow)
              setOnlyOut(false)
            }}
            className={`rounded-xl px-3 py-1.5 text-xs font-bold transition flex items-center gap-1.5 border cursor-pointer ${onlyLow
                ? 'bg-amber-500 text-slate-950 font-black border-amber-600 shadow-xs'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>ใกล้หมด ({lowCount})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setOnlyOut(!onlyOut)
              setOnlyLow(false)
            }}
            className={`rounded-xl px-3 py-1.5 text-xs font-bold transition flex items-center gap-1.5 border cursor-pointer ${onlyOut
                ? 'bg-rose-600 text-white border-rose-700 shadow-xs'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
          >
            <AlertCircle className="h-3.5 w-3.5" />
            <span>หมดสต็อก ({outCount})</span>
          </button>

          {(cat || search || onlyLow || onlyOut || onlyReady) && (
            <button
              type="button"
              onClick={() => {
                setCat('')
                setSearch('')
                setOnlyLow(false)
                setOnlyOut(false)
                setOnlyReady(false)
              }}
              className="text-xs font-bold text-rose-600 dark:text-rose-400 hover:underline px-2 cursor-pointer"
            >
              ล้างตัวกรอง
            </button>
          )}

          {/* View Mode Toggle: Grid vs Table */}
          <div className="flex rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-1 text-xs font-bold ml-1">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`rounded-lg px-2.5 py-1 transition flex items-center gap-1 cursor-pointer ${viewMode === 'grid'
                  ? 'bg-white dark:bg-slate-700 text-slate-950 dark:text-white shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              title="มุมมองการ์ดวัสดุ"
            >
              <Grid className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">การ์ดวัสดุ</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`rounded-lg px-2.5 py-1 transition flex items-center gap-1 cursor-pointer ${viewMode === 'table'
                  ? 'bg-white dark:bg-slate-700 text-slate-950 dark:text-white shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              title="มุมมองตารางพัสดุ"
            >
              <List className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">ตารางพัสดุ</span>
            </button>
          </div>
        </div>
      </div>

      {/* ---------------------------------------------------------------------- */}
      {/* 4. Presentation: Grid vs Table (ข้อความเรียบร้อย ไม่ทับซ้อนกัน)       */}
      {/* ---------------------------------------------------------------------- */}
      {items.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center space-y-4 shadow-2xs">
          <Package className="mx-auto h-14 w-14 text-slate-300 dark:text-slate-600" />
          <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100">คลังพัสดุว่างเปล่า</h3>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
            พร้อมสำหรับการป้อนข้อมูลรายการวัสดุจริงของฝ่ายสโตร์
          </p>
          <div className="pt-2">
            <Link
              to="/store/items"
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 dark:bg-amber-500 dark:hover:bg-amber-400 px-5 py-2.5 text-xs sm:text-sm font-bold text-white dark:text-slate-950 transition shadow-sm"
            >
              <Package className="h-4 w-4" />
              <span>+ ไปที่หน้าจัดการวัสดุเพื่อเริ่มป้อนข้อมูลจริง</span>
            </Link>
          </div>
        </div>
      ) : shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center space-y-3">
          <Boxes className="mx-auto h-12 w-12 text-slate-300 dark:text-slate-600" />
          <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">ไม่พบรายการพัสดุตรงตามเงื่อนไข</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            ลองปรับเปลี่ยนคำค้นหา หรือกด "ล้างตัวกรอง" เพื่อแสดงพัสดุทั้งหมด
          </p>
          <button
            type="button"
            onClick={() => {
              setCat('')
              setSearch('')
              setOnlyLow(false)
              setOnlyOut(false)
            }}
            className="rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 px-4 py-2 text-xs font-bold hover:bg-slate-800 dark:hover:bg-amber-400 transition shadow-xs cursor-pointer"
          >
            แสดงพัสดุทั้งหมด
          </button>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4 sm:gap-5">
          {paginatedItems.map((it) => {
            const itemLow = isLow(it)
            const itemOut = isOut(it)
            const qty = Number(it.qty_on_hand || 0)
            const cost = Number(it.avg_unit_cost || 0)
            const valTotal = qty * cost

            return (
              <div
                key={it.id}
                onClick={(e) => {
                  if (e.target.closest('a, button')) return
                  openDetailModal(it)
                }}
                className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs transition hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-md cursor-pointer"
              >
                {/* 1. Thumbnail Image & Floating Stock Status Pill (ไม่ทับซ้อนกัน) */}
                <div className="relative aspect-video sm:aspect-square w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                  {it.image_url ? (
                    <R2Image
                      fileKey={it.image_url}
                      alt={it.item_name}
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-slate-400 dark:text-slate-500 bg-slate-50 dark:bg-slate-800/60">
                      <Boxes className="h-10 w-10 text-slate-300 dark:text-slate-600" />
                      <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-400">ANVA &amp; CO.</span>
                    </div>
                  )}

                  {/* Top-Right Stock Status Pill อย่างเดียวที่ด้านบน เพื่อไม่ให้ชนกับชื่อหมวด */}
                  <div className="absolute right-2.5 top-2.5">
                    {itemOut ? (
                      <span className="rounded-md bg-rose-600 px-2.5 py-0.5 text-[10px] font-black text-white shadow-xs">
                        หมดสต็อก
                      </span>
                    ) : itemLow ? (
                      <span className="rounded-md bg-amber-500 px-2.5 py-0.5 text-[10px] font-black text-slate-950 shadow-xs">
                        ใกล้หมด
                      </span>
                    ) : (
                      <span className="rounded-md bg-emerald-600 px-2.5 py-0.5 text-[10px] font-black text-white shadow-xs">
                        พร้อมเบิก
                      </span>
                    )}
                  </div>
                </div>

                {/* 2. Product Information Details (จัดบรรทัดให้อ่านง่าย ไม่ทับซ้อน) */}
                <div className="p-3.5 flex-1 flex flex-col justify-between space-y-2.5">
                  <div className="space-y-1">
                    {/* รหัสวัสดุ & หมวดหมู่วัสดุ อยู่ในบรรทัดเดียวกันอย่างชัดเจน */}
                    <div className="flex items-center justify-between text-[11px] gap-2">
                      <span className="font-mono font-bold text-sky-700 dark:text-amber-400 truncate">
                        {it.item_code}
                      </span>
                      <span className="rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 px-2 py-0.5 text-[10px] font-semibold truncate max-w-[130px] border border-slate-200 dark:border-slate-700">
                        {it.item_categories?.name || 'วัสดุทั่วไป'}
                      </span>
                    </div>

                    {/* ชื่อวัสดุ */}
                    <h3
                      className="text-sm font-bold text-slate-900 dark:text-slate-100 line-clamp-2 leading-snug group-hover:text-sky-700 dark:group-hover:text-amber-400 transition"
                      title={it.item_name}
                    >
                      {it.item_name}
                    </h3>
                  </div>

                  <div className="space-y-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                    {/* ราคาต่อหน่วย */}
                    <div className="flex items-baseline justify-between">
                      <div className="flex items-baseline gap-1">
                        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">฿</span>
                        <span className="text-base font-black font-mono text-slate-900 dark:text-white tracking-tight">
                          {cost > 0 ? baht(cost) : '-'}
                        </span>
                        <span className="text-xs text-slate-400 dark:text-slate-400 font-normal">
                          / {it.unit || 'ชิ้น'}
                        </span>
                      </div>

                      {/* ยอดคงเหลือ (อยู่บรรทัดเดียวกัน) */}
                      <div className="flex items-center gap-1 font-mono text-xs">
                        <span className="text-slate-400 dark:text-slate-400 text-[11px]">คงเหลือ:</span>
                        <span
                          className={`font-bold ${itemOut
                              ? 'text-rose-600 dark:text-rose-400 font-black'
                              : itemLow
                                ? 'text-amber-600 dark:text-amber-400 font-bold'
                                : 'text-slate-900 dark:text-slate-100'
                            }`}
                        >
                          {formatIntQty(qty)} {it.unit}
                        </span>
                      </div>
                    </div>

                    {/* มูลค่ารวมในคลัง (อยู่บรรทัดเดียว สบายตา) */}
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between pt-0.5">
                      <span>มูลค่ารวม:</span>
                      <span className="font-mono font-bold text-slate-800 dark:text-slate-200">{baht(valTotal)} บ.</span>
                    </div>
                  </div>
                </div>

                {/* 3. Action Footer (2 ปุ่มชัดเจน: เบิก และ สั่ง PR — กดการ์ดเพื่อดูรายละเอียดและแก้ไข) */}
                <div className="p-2.5 pt-2 grid grid-cols-2 gap-1.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/60">
                  {canIssue && (
                    <Link
                      to={`/store/issue/new?item_id=${it.id}`}
                      className={`flex items-center justify-center gap-1 rounded-xl py-1.5 text-xs font-bold transition text-center shadow-2xs ${itemOut
                          ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-600 cursor-not-allowed pointer-events-none'
                          : 'bg-slate-900 hover:bg-slate-800 dark:bg-amber-500 dark:hover:bg-amber-400 text-amber-400 dark:text-slate-950 dark:font-black'
                        }`}
                      title="เบิกวัสดุเข้าโครงการ"
                    >
                      <ArrowUpFromLine className="h-3.5 w-3.5" />
                      <span>เบิก</span>
                    </Link>
                  )}

                  <Link
                    to={`/purchasing/pr/new?item_id=${it.id}`}
                    className="flex items-center justify-center gap-1 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white transition shadow-2xs text-center"
                    title="เปิดใบขอซื้อ (PR) เพิ่มเติม"
                  >
                    <ShoppingCart className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
                    <span>สั่ง PR</span>
                  </Link>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        /* -------------------------------------------------------------------- */
        /* Table View Mode                                                      */
        /* -------------------------------------------------------------------- */
        <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
            <table className="table-auto w-full text-xs sm:text-sm border-collapse">
              <thead>
                <tr className="border-b-2 border-slate-300 dark:border-slate-700 bg-slate-100/90 dark:bg-slate-800 text-left text-slate-700 dark:text-slate-200 text-xs font-bold uppercase tracking-wider">
                  <th className="py-3.5 pl-4 pr-3 whitespace-nowrap border-r border-slate-200/70 dark:border-slate-700/60">รหัสพัสดุ</th>
                  <th className="py-3.5 px-3 whitespace-nowrap border-r border-slate-200/70 dark:border-slate-700/60">รูปภาพ</th>
                  <th className="py-3.5 px-3.5 min-w-[200px] border-r border-slate-200/70 dark:border-slate-700/60">ชื่อวัสดุ / อุปกรณ์</th>
                  <th className="py-3.5 px-3 text-right whitespace-nowrap border-r border-slate-200/70 dark:border-slate-700/60">คงเหลือในคลัง</th>
                  <th className="py-3.5 px-2.5 text-center whitespace-nowrap border-r border-slate-200/70 dark:border-slate-700/60">หน่วย</th>
                  <th className="py-3.5 px-3 whitespace-nowrap border-r border-slate-200/70 dark:border-slate-700/60">หมวดหมู่</th>
                  <th className="py-3.5 px-3 text-right whitespace-nowrap border-r border-slate-200/70 dark:border-slate-700/60">ราคาเฉลี่ย</th>
                  <th className="py-3.5 px-3 text-right whitespace-nowrap border-r border-slate-200/70 dark:border-slate-700/60">มูลค่ารวม</th>
                  <th className="py-3.5 px-3 text-right whitespace-nowrap border-r border-slate-200/70 dark:border-slate-700/60">จุดเตือน</th>
                  <th className="py-3.5 text-center pr-4 whitespace-nowrap">จัดการด่วน</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {paginatedItems.map((i, rowIdx) => {
                  const isItemLow = isLow(i)
                  const isItemOut = isOut(i)
                  const isOpen = open === i.id

                  return (
                    <Fragment key={i.id}>
                      <tr
                        onClick={(e) => {
                          if (e.target.closest('button, a, input, select, img, [data-lot-toggle]')) return
                          openDetailModal(i)
                        }}
                        className={`cursor-pointer transition border-b border-slate-200 dark:border-slate-800 ${isOpen
                            ? 'bg-amber-50/60 dark:bg-slate-800/80'
                            : rowIdx % 2 === 0
                              ? 'bg-white dark:bg-slate-900'
                              : 'bg-slate-50/70 dark:bg-slate-800/40'
                          } hover:!bg-amber-50/70 dark:hover:!bg-slate-750`}
                      >
                        {/* รหัส */}
                        <td
                          data-lot-toggle="true"
                          className="py-3 pl-4 font-mono font-bold text-slate-900 dark:text-amber-400 cursor-pointer border-r border-slate-200/60 dark:border-slate-800/60 hover:text-sky-700 dark:hover:text-amber-300 transition"
                          onClick={(e) => {
                            e.stopPropagation()
                            setOpen(isOpen ? null : i.id)
                          }}
                          title="คลิกเพื่อขยาย/ย่อล็อตที่มาของวัสดุ"
                        >
                          <span className="mr-1 text-slate-400 dark:text-slate-500">{isOpen ? '▾' : '▸'}</span>
                          {i.item_code}
                        </td>

                        {/* รูปภาพ */}
                        <td className="py-3 px-3 border-r border-slate-200/60 dark:border-slate-800/60">
                          {i.image_url ? (
                            <R2Image
                              fileKey={i.image_url}
                              alt={i.item_name}
                              className="h-10 w-10 rounded-xl border border-slate-200 dark:border-slate-700 object-cover shadow-xs cursor-pointer hover:opacity-80 transition"
                              onClick={() => setPreviewImg(i.image_url)}
                              title="คลิกดูรูปใหญ่"
                            />
                          ) : (
                            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[10px] text-slate-400 dark:text-slate-500 font-mono">
                              -
                            </div>
                          )}
                        </td>

                        {/* ชื่อวัสดุ */}
                        <td
                          className="py-3 px-3.5 font-bold text-slate-900 dark:text-slate-100 cursor-pointer max-w-[280px] border-r border-slate-200/60 dark:border-slate-800/60"
                          onClick={() => openDetailModal(i)}
                        >
                          <span className="hover:text-sky-700 dark:hover:text-amber-400 transition">{i.item_name}</span>
                        </td>

                        {/* คงเหลือ */}
                        <td className="py-3 px-3 text-right font-mono font-bold border-r border-slate-200/60 dark:border-slate-800/60">
                          <span
                            className={
                              isItemOut
                                ? 'text-rose-600 dark:text-rose-400 font-black'
                                : isItemLow
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-900 dark:text-slate-100'
                            }
                          >
                            {formatIntQty(i.qty_on_hand)}
                          </span>
                          {isItemOut ? (
                            <span className="ml-1 rounded bg-rose-100 dark:bg-rose-950/80 px-1.5 py-0.5 text-[9px] font-bold text-rose-800 dark:text-rose-300">
                              หมด
                            </span>
                          ) : isItemLow ? (
                            <span className="ml-1 rounded bg-amber-100 dark:bg-amber-950/80 px-1.5 py-0.5 text-[9px] font-bold text-amber-800 dark:text-amber-300">
                              ใกล้หมด
                            </span>
                          ) : null}
                        </td>

                        {/* หน่วย */}
                        <td className="py-3 px-2.5 text-center text-slate-600 dark:text-slate-400 text-xs border-r border-slate-200/60 dark:border-slate-800/60">{i.unit || '-'}</td>

                        {/* หมวด */}
                        <td className="py-3 px-3 text-slate-600 dark:text-slate-300 text-xs border-r border-slate-200/60 dark:border-slate-800/60">
                          <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                            {i.item_categories?.name ?? '-'}
                          </span>
                        </td>

                        {/* ราคา/หน่วย */}
                        <td className="py-3 px-3 text-right font-mono text-xs text-slate-800 dark:text-slate-300 border-r border-slate-200/60 dark:border-slate-800/60">{baht(i.avg_unit_cost)} บ.</td>

                        {/* มูลค่า */}
                        <td className="py-3 px-3 text-right font-mono font-bold text-xs text-slate-900 dark:text-slate-100 border-r border-slate-200/60 dark:border-slate-800/60">
                          {baht(Number(i.qty_on_hand || 0) * Number(i.avg_unit_cost || 0))} บ.
                        </td>

                        {/* จุดเตือน */}
                        <td className="py-3 px-3 text-right font-mono text-xs text-slate-400 dark:text-slate-500 border-r border-slate-200/60 dark:border-slate-800/60">
                          {i.reorder_point ? formatIntQty(i.reorder_point) : '-'}
                        </td>

                        {/* ปุ่มจัดการ */}
                        <td className="py-3 text-center pr-4">
                          <div className="flex items-center justify-center gap-1.5">
                            {canIssue && (
                              <Link
                                to={`/store/issue/new?item_id=${i.id}`}
                                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition flex items-center gap-1 ${isItemOut
                                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-600 pointer-events-none'
                                    : 'bg-slate-900 hover:bg-slate-800 dark:bg-amber-500 dark:hover:bg-amber-400 text-amber-400 dark:text-slate-950 dark:font-black'
                                  }`}
                              >
                                <ArrowUpFromLine className="h-3 w-3" />
                                <span>เบิก</span>
                              </Link>
                            )}

                            <Link
                              to={`/purchasing/pr/new?item_id=${i.id}`}
                              className="rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-bold transition flex items-center gap-1"
                            >
                              <ShoppingCart className="h-3 w-3" />
                              <span>สั่ง PR</span>
                            </Link>

                            <button
                              type="button"
                              onClick={() => setSelectedUsageItem(i)}
                              className="rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 p-1 cursor-pointer"
                              title="ดูประวัติการใช้โครงการ"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* รายละเอียดล็อตโครงการเมื่อกดเปิด */}
                      {isOpen && (
                        <tr className="bg-slate-50/50 dark:bg-slate-950/40">
                          <td colSpan={10} className="p-4 pl-8">
                            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2 shadow-2xs">
                              <div className="flex items-center justify-between text-xs font-bold text-slate-900 dark:text-slate-100">
                                <span className="flex items-center gap-1.5">
                                  <Boxes className="h-4 w-4 text-sky-600 dark:text-amber-400" />
                                  <span>ล็อตที่มาของวัสดุ (ตามโครงการ / สต็อกส่วนกลาง)</span>
                                </span>
                                {canManage && (
                                  <Link
                                    to="/store/adjust"
                                    className="text-sky-700 dark:text-sky-400 hover:underline flex items-center gap-1"
                                  >
                                    <span>ปรับปรุงสต็อก / รับคืนจากโครงการ</span>
                                    <ChevronRight className="h-3.5 w-3.5" />
                                  </Link>
                                )}
                              </div>

                              {origins(i.id).length === 0 ? (
                                <p className="text-xs text-slate-400 dark:text-slate-500">
                                  ไม่มีล็อตแยกตามโครงการ (ยอดทั้งหมดอยู่ในสต็อกหลักของบริษัท)
                                </p>
                              ) : (
                                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 pt-1">
                                  {origins(i.id).map((o, idx) => (
                                    <div
                                      key={idx}
                                      className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/80 p-2 text-xs"
                                    >
                                      <span
                                        className="font-medium text-slate-700 dark:text-slate-200 truncate max-w-[170px] cursor-help"
                                        title={o.name}
                                      >
                                        {o.name}
                                      </span>
                                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100 shrink-0">
                                        {formatIntQty(o.qty)} {i.unit}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
        </div>
      )}

      {/* 4.1 แถบเปลี่ยนหน้า (Pagination < 1 2 3 4 5 6 >) */}
      {shown.length > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3 shadow-2xs">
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

      {/* 5. Modal รายละเอียดวัสดุ (พร้อมไอคอนแก้ไขและฟอร์มแก้ไขในตัว) */}
      {selectedDetailItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !detailEditSaving) closeDetailModal()
          }}
        >
          <div className="relative w-full max-w-lg overflow-hidden rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl animate-in fade-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-800 p-4 bg-[#0f172a] text-white">
              <div className="flex items-center gap-2 min-w-0">
                {isEditingDetail ? (
                  <Edit3 className="h-4 w-4 text-amber-400 shrink-0" />
                ) : (
                  <Package className="h-4 w-4 text-emerald-400 shrink-0" />
                )}
                <span className="text-sm font-bold text-white truncate">
                  {isEditingDetail
                    ? `แก้ไขข้อมูลวัสดุ: ${selectedDetailItem.item_code}`
                    : `รายละเอียดวัสดุวิศวกรรม: ${selectedDetailItem.item_code}`}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {canManage && !isEditingDetail && (
                  <button
                    type="button"
                    onClick={startEditDetail}
                    className="inline-flex items-center justify-center rounded-lg bg-slate-800 hover:bg-sky-600 p-1.5 text-sky-300 hover:text-white transition cursor-pointer"
                    title="แก้ไขข้อมูลวัสดุ"
                  >
                    <Edit3 className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeDetailModal}
                  disabled={detailEditSaving}
                  className="rounded-full p-1 text-slate-400 hover:text-white transition cursor-pointer disabled:opacity-50"
                  title="ปิด"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              {detailEditSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{detailEditSuccess}</span>
                </div>
              )}

              {isEditingDetail ? (
                <form onSubmit={handleSaveDetailEdit} className="space-y-4 text-xs sm:text-sm">
                  {detailEditError && (
                    <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>{detailEditError}</span>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      ชื่อวัสดุ / อุปกรณ์ <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={detailEditForm.item_name}
                      onChange={(e) => setDetailEditForm({ ...detailEditForm, item_name: e.target.value })}
                      className="w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500 shadow-2xs"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        หมวดหมู่ (พิมพ์ค้นหาได้)
                      </label>
                      <SearchableSelect
                        options={quickCatOptions}
                        value={detailEditForm.category_id}
                        onChange={(val) => setDetailEditForm({ ...detailEditForm, category_id: val })}
                        placeholder="-- เลือกหมวดหมู่ --"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        หน่วยนับ
                      </label>
                      <input
                        type="text"
                        value={detailEditForm.unit}
                        onChange={(e) => setDetailEditForm({ ...detailEditForm, unit: e.target.value })}
                        className="w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500 shadow-2xs"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        จำนวนคงเหลือ
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={detailEditForm.qty_on_hand}
                        onChange={(e) =>
                          setDetailEditForm({
                            ...detailEditForm,
                            qty_on_hand: e.target.value === '' ? '' : String(Math.max(0, parseInt(e.target.value, 10) || 0)),
                          })
                        }
                        className="w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-mono font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500 shadow-2xs"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        จุดเตือนสั่งซื้อ
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={detailEditForm.reorder_point}
                        onChange={(e) =>
                          setDetailEditForm({
                            ...detailEditForm,
                            reorder_point: e.target.value === '' ? '' : String(Math.max(0, parseInt(e.target.value, 10) || 0)),
                          })
                        }
                        className="w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-mono font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500 shadow-2xs"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        ราคาเฉลี่ย / ต้นทุน (บ.)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        required
                        value={detailEditForm.avg_unit_cost}
                        onChange={(e) => setDetailEditForm({ ...detailEditForm, avg_unit_cost: e.target.value })}
                        className="w-full h-9 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/30 dark:bg-slate-800 px-3 text-xs font-mono font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500 shadow-2xs"
                      />
                    </div>
                  </div>

                  {/* เปลี่ยนรูปภาพ */}
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">รูปภาพพัสดุ</label>
                    <div className="flex items-center gap-3">
                      {detailEditImagePreview ? (
                        <img
                          src={detailEditImagePreview}
                          alt="Edit Preview"
                          className="h-12 w-12 rounded-xl border border-slate-200 dark:border-slate-700 object-cover"
                        />
                      ) : detailEditForm.image_url ? (
                        <R2Image
                          fileKey={detailEditForm.image_url}
                          alt="Current"
                          className="h-12 w-12 rounded-xl border border-slate-200 dark:border-slate-700 object-cover"
                        />
                      ) : (
                        <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-400 font-mono text-[10px]">
                          ไร้รูป
                        </div>
                      )}

                      <input
                        type="file"
                        accept="image/*"
                        ref={detailEditFileInputRef}
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          if (f) {
                            setDetailEditImageFile(f)
                            setDetailEditImagePreview(URL.createObjectURL(f))
                          }
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => detailEditFileInputRef.current?.click()}
                        className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 transition cursor-pointer"
                      >
                        อัปโหลดรูปใหม่
                      </button>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditingDetail(false)
                        setDetailEditError('')
                      }}
                      disabled={detailEditSaving}
                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 transition cursor-pointer disabled:opacity-50"
                    >
                      ยกเลิก
                    </button>
                    <button
                      type="submit"
                      disabled={detailEditSaving}
                      className="rounded-xl bg-slate-900 dark:bg-amber-500 hover:bg-slate-800 dark:hover:bg-amber-400 text-white dark:text-slate-950 font-bold px-5 py-2 text-xs transition shadow-sm cursor-pointer disabled:opacity-50"
                    >
                      {detailEditSaving ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="flex flex-col sm:flex-row gap-4 items-center sm:items-start">
                    <div className="relative h-28 w-28 shrink-0 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
                      {selectedDetailItem.image_url ? (
                        <R2Image
                          fileKey={selectedDetailItem.image_url}
                          alt={selectedDetailItem.item_name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-slate-400 dark:text-slate-500">
                          <Boxes className="h-10 w-10 text-slate-300 dark:text-slate-600" />
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5 text-center sm:text-left flex-1">
                      <div className="flex items-center justify-center sm:justify-start gap-2">
                        <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-mono font-bold text-slate-900 dark:text-amber-400 border border-slate-200 dark:border-slate-700">
                          {selectedDetailItem.item_code}
                        </span>
                        <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-600 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                          {selectedDetailItem.item_categories?.name || 'วัสดุทั่วไป'}
                        </span>
                      </div>
                      <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 leading-snug">
                        {selectedDetailItem.item_name}
                      </h2>
                      <div className="flex items-baseline justify-center sm:justify-start gap-1 pt-1">
                        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">ราคาเฉลี่ย:</span>
                        <span className="text-lg font-black font-mono text-slate-900 dark:text-white">
                          {baht(selectedDetailItem.avg_unit_cost)}
                        </span>
                        <span className="text-xs text-slate-400 dark:text-slate-400">บาท / {selectedDetailItem.unit}</span>
                      </div>
                    </div>
                  </div>

                  {/* Stats Box */}
                  <div className="grid grid-cols-3 gap-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/80 p-3.5 border border-slate-100 dark:border-slate-700 text-center">
                    <div>
                      <div className="text-[10px] text-slate-400 dark:text-slate-400">คงเหลือในคลัง</div>
                      <div className="mt-0.5 font-mono text-lg font-black text-slate-900 dark:text-slate-100">
                        {formatIntQty(selectedDetailItem.qty_on_hand)}{' '}
                        <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                          {selectedDetailItem.unit}
                        </span>
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400 dark:text-slate-400">จุดเตือนสั่งซื้อ</div>
                      <div className="mt-0.5 font-mono text-lg font-bold text-slate-700 dark:text-slate-200">
                        {selectedDetailItem.reorder_point ? formatIntQty(selectedDetailItem.reorder_point) : 0}{' '}
                        <span className="text-xs font-normal text-slate-400 dark:text-slate-400">
                          {selectedDetailItem.unit}
                        </span>
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400 dark:text-slate-400">มูลค่าคงคลังรวม</div>
                      <div className="mt-0.5 font-mono text-lg font-black text-slate-900 dark:text-slate-100">
                        {baht(
                          Number(selectedDetailItem.qty_on_hand || 0) *
                          Number(selectedDetailItem.avg_unit_cost || 0)
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="pt-2 grid grid-cols-2 gap-2">
                    {canIssue && (
                      <Link
                        to={`/store/issue/new?item_id=${selectedDetailItem.id}`}
                        className="flex items-center justify-center gap-1.5 rounded-2xl bg-slate-900 hover:bg-slate-800 dark:bg-amber-500 dark:hover:bg-amber-400 text-amber-400 dark:text-slate-950 dark:font-black py-2.5 text-xs font-bold transition shadow-xs"
                      >
                        <ArrowUpFromLine className="h-4 w-4" />
                        <span>เบิกใช้วัสดุนี้</span>
                      </Link>
                    )}

                    <Link
                      to={`/purchasing/pr/new?item_id=${selectedDetailItem.id}`}
                      className="flex items-center justify-center gap-1.5 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 py-2.5 text-xs font-bold transition"
                    >
                      <ShoppingCart className="h-4 w-4" />
                      <span>เปิดใบขอซื้อ (PR)</span>
                    </Link>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        const item = selectedDetailItem
                        closeDetailModal()
                        setSelectedUsageItem(item)
                      }}
                      className="text-sky-700 dark:text-sky-400 font-bold hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>ดูประวัติการเบิกใช้ในโครงการ</span>
                    </button>

                    {canManage && (
                      <button
                        type="button"
                        onClick={startEditDetail}
                        className="text-sky-700 dark:text-sky-400 hover:text-sky-900 dark:hover:text-sky-300 font-bold hover:underline flex items-center gap-1.5 cursor-pointer"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>แก้ไขข้อมูลพัสดุนี้</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Image Preview Modal */}
      {previewImg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setPreviewImg(null)}
        >
          <div className="relative max-h-[90vh] max-w-2xl overflow-hidden rounded-2xl bg-white dark:bg-slate-900 p-2 border border-slate-200 dark:border-slate-800">
            <R2Image
              fileKey={previewImg}
              alt="Preview"
              className="max-h-[85vh] min-h-[200px] min-w-[200px] w-auto object-contain rounded-xl"
            />
            <button
              type="button"
              onClick={() => setPreviewImg(null)}
              className="absolute right-4 top-4 rounded-full bg-black/60 p-2 text-white hover:bg-black cursor-pointer"
              title="ปิดภาพ"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Quick Add Item Modal (Shopee-like Fast Entry) */}
      {showQuickAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-6 py-4 bg-slate-50/80 dark:bg-slate-800/60">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300">
                  <Package className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">เพิ่มพัสดุใหม่ด่วนเข้าคลัง</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">กรอกข้อมูลพื้นฐานเพื่อสร้างพัสดุและเริ่มนับสต็อกได้ทันที</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowQuickAddModal(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleQuickSaveItem} className="p-6 space-y-4 overflow-y-auto">
              {quickError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{quickError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  ชื่อวัสดุ / อุปกรณ์ <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="เช่น สายไฟ THW 1x2.5 sq.mm., ท่อ PVC 1/2 นิ้ว"
                  value={quickForm.name}
                  onChange={(e) => setQuickForm({ ...quickForm, name: e.target.value })}
                  className="w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 shadow-2xs"
                  autoFocus
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    หมวดหมู่พัสดุ <span className="text-rose-500">*</span> (พิมพ์ค้นหาได้)
                  </label>
                  <SearchableSelect
                    options={quickCatOptions}
                    value={quickForm.category_id || cats[0]?.id || ''}
                    onChange={(val) => setQuickForm({ ...quickForm, category_id: val })}
                    placeholder="พิมพ์ค้นหาหรือเลือกหมวดหมู่..."
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    หน่วยนับ
                  </label>
                  <input
                    type="text"
                    placeholder="เช่น ชิ้น, ตัว, ม้วน, เมตร"
                    value={quickForm.unit}
                    onChange={(e) => setQuickForm({ ...quickForm, unit: e.target.value })}
                    className="w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 shadow-2xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    จำนวนตั้งต้นในคลัง
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={quickForm.initial_qty}
                    onChange={(e) => setQuickForm({ ...quickForm, initial_qty: Math.max(0, parseInt(e.target.value) || 0) })}
                    className="w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-mono font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 shadow-2xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    ราคาเฉลี่ย / หน่วย (บาท)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={quickForm.avg_cost}
                    onChange={(e) => setQuickForm({ ...quickForm, avg_cost: Math.max(0, parseFloat(e.target.value) || 0) })}
                    className="w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-mono font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 shadow-2xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    จุดเตือนสั่งซื้อ (Min)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={quickForm.reorder_point}
                    onChange={(e) => setQuickForm({ ...quickForm, reorder_point: Math.max(0, parseInt(e.target.value) || 0) })}
                    className="w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-mono font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 shadow-2xs"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-between text-[11px] text-slate-500">
                <span>ต้องการตั้งค่าสเปกรูปภาพหรือบาร์โค้ดละเอียด?</span>
                <Link
                  to="/store/items"
                  className="font-bold text-emerald-600 hover:text-emerald-700 hover:underline flex items-center gap-1"
                >
                  <span>ไปทะเบียนพัสดุเต็ม</span>
                  <ExternalLink className="h-3 w-3" />
                </Link>
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowQuickAddModal(false)}
                  disabled={quickSaving}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={quickSaving}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm cursor-pointer transition disabled:opacity-50"
                >
                  {quickSaving ? 'กำลังบันทึก...' : '+ บันทึกพัสดุใหม่'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Item Usage History Modal */}
      {selectedUsageItem && (
        <ItemProjectUsageModal
          item={selectedUsageItem}
          onClose={() => setSelectedUsageItem(null)}
        />
      )}

      {/* Inventory Report Modal */}
      {showReport && (
        <InventoryReportModal
          items={items}
          lots={lots}
          categories={cats}
          cats={cats}
          selectedCategory={cat}
          onClose={() => setShowReport(false)}
        />
      )}
    </div>
  )
}
