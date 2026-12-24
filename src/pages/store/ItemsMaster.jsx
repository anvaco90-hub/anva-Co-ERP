import { toast } from '../../lib/toast'
import { confirmDanger } from '../../lib/confirmDialog'
import { tryDeleteDocument, showBlockedByLinks } from '../../lib/deleteFlow'
import { rpcErrorText } from '../../lib/rpcErrors'
import { useCallback, useEffect, useRef, useState, useMemo } from 'react'
import FloatingMenu from '../../components/common/FloatingMenu'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { can } from '../../lib/permissions'
import { getCategoryPrefix, uploadItemImage, formatIntQty, toIntQty } from '../../lib/store'
import { fmtDateTime, formatDateTimeParts } from '../../lib/purchasing'
import { baht } from '../../lib/projects'
import { FieldError, fieldErrorClass } from '../../components/FieldError'
import Pagination from '../../components/Pagination'
import R2Image from '../../components/R2Image'
import TableSortFilter from '../../components/TableSortFilter'
import SearchableSelect from '../../components/SearchableSelect'
import { discardFile } from '../../lib/files'
import { openingLotPayload } from '../../lib/openingLot'
import { localToday } from '../../lib/dates'
import { nextItemCode } from '../../lib/nextItemCode'
import {
  Package,
  Layers,
  Search,
  Plus,
  Edit2,
  Trash2,
  Calendar,
  Clock,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  X,
  UploadCloud,
  Sun,
  ShieldCheck,
  Building2,
  Grid,
  List,
  ArrowLeft,
  Coins,
  ExternalLink,
  MoreVertical,
  ChevronDown,
} from 'lucide-react'
import Modal from '../../components/common/Modal'
import PageHeader from '../../components/common/PageHeader'
import Button from '../../components/common/Button'
import StatusTabs from '../../components/common/StatusTabs'
import TableState from '../../components/common/TableState'
import LoadError from '../../components/common/LoadError'
import CurrencyInput from '../../components/CurrencyInput'
import { loadErrorOf } from '../../lib/loadError'

const UNIT_SUGGESTIONS = ['ชิ้น', 'แผง', 'ตัว', 'ชุด', 'เมตร', 'เส้น', 'กล่อง', 'ถุง', 'ม้วน', 'กก.', 'ถัง', 'ลัง', 'อัน']

const NEW_ITEM = {
  item_name: '',
  unit: 'ชิ้น',
  category_id: '',
  qty_on_hand: '0',
  reorder_point: '5',
  avg_unit_cost: '',
  image_url: '',
}

const STOCK_SORT_OPTIONS = [
  { value: 'name_asc', label: 'ชื่อพัสดุ ก  ฮ (A  Z)' },
  { value: 'name_desc', label: 'ชื่อพัสดุ ฮ  ก (Z  A)' },
  { value: 'code_asc', label: 'รหัสพัสดุ (น้อย  มาก: 0  9)' },
  { value: 'code_desc', label: 'รหัสพัสดุ (มาก  น้อย: 9  0)' },
  { value: 'qty_desc', label: 'จำนวนคงเหลือ (มาก  น้อย)' },
  { value: 'qty_asc', label: 'จำนวนคงเหลือ (น้อย  มาก)' },
  { value: 'cost_desc', label: 'ต้นทุนเฉลี่ย (มาก  น้อย)' },
]

const isLow = (item) => {
  const q = Number(item.qty_on_hand || 0)
  const rop = Number(item.reorder_point || 0)
  return q > 0 && q <= rop
}

const isOut = (item) => Number(item.qty_on_hand || 0) <= 0

export default function ItemsMaster() {
  const navigate = useNavigate()
  const { profile } = useAuth()
  const canEdit = can(profile.role, 'stock_master')

  const [items, setItems] = useState([])
  const [cats, setCats] = useState([])
  const [newItem, setNewItem] = useState(NEW_ITEM)
  const [imageFile, setImageFile] = useState(null)
  const [imagePreview, setImagePreview] = useState(null)
  const [newCat, setNewCat] = useState('')
  const [newCatPrefix, setNewCatPrefix] = useState('')
  const [editingCatId, setEditingCatId] = useState(null)
  const [editingCatForm, setEditingCatForm] = useState({ name: '', code_prefix: '' })
  const [showAddCatModal, setShowAddCatModal] = useState(false)
  const [quickCatName, setQuickCatName] = useState('')
  const [quickCatPrefix, setQuickCatPrefix] = useState('')
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [errors, setErrors] = useState({})
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [previewModalImg, setPreviewModalImg] = useState(null)
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState('name_asc')
  const [onlyLow, setOnlyLow] = useState(false)
  const [onlyOut, setOnlyOut] = useState(false)

  // View Mode: 'table' (ตารางมาตรฐาน - ค่าเริ่มต้น) | 'grid' (การ์ดวิศวกรรม)
  const [viewMode, setViewMode] = useState('table')
  const [selectedCatFilter, setSelectedCatFilter] = useState('all')
  const [catSearchQuery, setCatSearchQuery] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(20) // 10 | 20 | 50 | 100

  // Edit Modal State (ข้อ 3: ไม่อนุญาตให้แก้ตรง ๆ ในตาราง ให้กดแก้ไขผ่าน Modal)
  const [showAddForm, setShowAddForm] = useState(true)
  const [editingItem, setEditingItem] = useState(null)
  const [editForm, setEditForm] = useState({})
  const [editImageFile, setEditImageFile] = useState(null)
  const [editImagePreview, setEditImagePreview] = useState(null)

  // Action Menu State (เมนูป๊อปอัป 3 จุด กะทัดรัด ไม่เบียดพื้นที่ตาราง)
  const [actionMenuId, setActionMenuId] = useState(null)
  useEffect(() => {
    const handleOutsideClick = () => setActionMenuId(null)
    window.addEventListener('click', handleOutsideClick)
    return () => window.removeEventListener('click', handleOutsideClick)
  }, [])

  // Auto-open Edit Modal if edit_id is passed in URL (ตามข้อ 3)
  const [searchParams] = useSearchParams()
  const editIdParam = searchParams.get('edit_id')
  const openedEditIdRef = useRef(null) // open once per link: a reload after saving must not bring the window back
  useEffect(() => {
    if (editIdParam && openedEditIdRef.current !== editIdParam && items.length > 0) {
      const match = items.find((it) => String(it.id) === String(editIdParam))
      if (match) {
        openedEditIdRef.current = editIdParam
        openEditModal(match)
      }
    }
  }, [editIdParam, items])

  // Category Options สำหรับ SearchableSelect
  const categoryOptions = useMemo(() => {
    return [
      ...cats.map((c) => ({
        value: c.id,
        label: c.name,
        subLabel: `รหัส: ${c.code_prefix || 'ITM'}`,
        badge: c.code_prefix,
        keywords: [c.name, c.code_prefix || ''],
      })),
      {
        value: '__ADD_NEW__',
        label: '+ เพิ่มหมวดหมู่ใหม่...',
        subLabel: 'สร้างหมวดหมู่วัสดุใหม่เข้าสู่ระบบ',
        badge: 'ใหม่',
        keywords: ['เพิ่มหมวดหมู่ใหม่', 'สร้างหมวดหมู่', 'new category'],
      },
    ]
  }, [cats])

  const fileInputRef = useRef(null)
  const editFileInputRef = useRef(null)

  const load = useCallback(async () => {
    setLoading(true)
    const [itemRes, catRes] = await Promise.all([
      fetchAll(() => supabase
        .from('inventory_items')
        .select('*, item_categories(name)')
        .order('item_code')
        .order('item_name')),
      supabase
        .from('item_categories')
        .select('*')
        .order('sort_order'),
    ])
    if (!itemRes.error) setItems(itemRes.data ?? [])
    if (!catRes.error) setCats(catRes.data ?? [])
    setLoadError(loadErrorOf(itemRes, catRes))
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
  }, [load])

  // คำนวณรหัสพัสดุถัดไปตามหมวดหมู่ (หาเลขสูงสุดจริง ไม่นับแค่จำนวนแถว เพื่อป้องกันรหัสชนกัน 409 Conflict)
  const selectedCategoryObj = cats.find((c) => c.id === newItem.category_id)
  const nextEstimatedCode = useMemo(() => {
    if (!selectedCategoryObj) return 'โปรดเลือกหมวดหมู่ก่อน'
    return nextItemCode(selectedCategoryObj.code_prefix || 'MAT', items.map((it) => it.item_code))
  }, [selectedCategoryObj, items])

  // อัปโหลดรูปภาพวัสดุใหม่
  const handleImageSelect = (e) => {
    const f = e.target.files?.[0]
    if (!f) return
    if (!f.type.startsWith('image/')) {
      setError('กรุณาเลือกไฟล์รูปภาพเท่านั้น')
      return
    }
    setImageFile(f)
    setImagePreview(URL.createObjectURL(f))
  }

  const clearNewImage = () => {
    setImageFile(null)
    setImagePreview(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  // เพิ่มวัสดุใหม่
  async function addItem(e) {
    e.preventDefault()
    setError('')
    const newErrors = {}

    if (!newItem.item_name.trim()) {
      newErrors.item_name = 'ช่องนี้ยังไม่กรอก ช่องว่างนะ (กรุณาระบุชื่อวัสดุ)'
    }
    if (!newItem.category_id) {
      newErrors.category_id = 'ช่องนี้ยังไม่กรอก ช่องว่างนะ (บังคับเลือกหมวดหมู่วัสดุ)'
    }
    if (!newItem.unit?.trim()) {
      newErrors.unit = 'ช่องนี้ยังไม่กรอก ช่องว่างนะ (กรุณาระบุหน่วยนับ)'
    }
    const costVal = parseFloat(newItem.avg_unit_cost)
    if (newItem.avg_unit_cost === '' || newItem.avg_unit_cost === null || isNaN(costVal) || costVal <= 0) {
      newErrors.avg_unit_cost = 'ช่องนี้ยังไม่กรอก ช่องว่างนะ (บังคับใส่ราคา/ต้นทุนของรายการ ต้องมากกว่า 0 บาท)'
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors)
      return
    }

    setSaving(true)
    let uploadedUrl = null

    try {
      if (imageFile) {
        setUploading(true)
        uploadedUrl = await uploadItemImage(imageFile)
        setUploading(false)
      }

      // ตรวจสอบเลขรหัสพัสดุสูงสุดจากฐานข้อมูลโดยตรง ป้องกันข้อผิดพลาด 409 Conflict จากการชนรหัสเดิม
      const prefix = selectedCategoryObj?.code_prefix || 'MAT'
      let itemCodeToUse = nextEstimatedCode

      try {
        const { data: dbItems } = await supabase
          .from('inventory_items')
          .select('item_code')
          .ilike('item_code', `${prefix}%`)
          .order('item_code', { ascending: false })
          .limit(30)

        if (dbItems && dbItems.length > 0) {
          itemCodeToUse = nextItemCode(prefix, dbItems.map((it) => it.item_code))
        }
      } catch (checkErr) {
        console.warn('Check code max notice:', checkErr)
      }

      const initialQty = toIntQty(newItem.qty_on_hand)
      const cost = Number(newItem.avg_unit_cost) || 0

      // ทำการบันทึกแบบ Self-Healing Retry ในกรณีที่รหัสพัสดุชนกับข้อมูลเดิมในตาราง
      let finalCode = itemCodeToUse
      let insertSuccess = false
      let insertErr = null
      let newItemId = null

      for (let attempt = 0; attempt < 5; attempt++) {
        const res = await supabase.from('inventory_items').insert({
          item_code: finalCode,
          item_name: newItem.item_name.trim(),
          unit: newItem.unit.trim() || 'ชิ้น',
          category_id: newItem.category_id,
          qty_on_hand: initialQty,
          reorder_point: toIntQty(newItem.reorder_point),
          avg_unit_cost: cost,
          image_url: uploadedUrl,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }).select('id').single()

        if (!res.error) {
          insertSuccess = true
          newItemId = res.data?.id
          break
        }

        insertErr = res.error
        // ถ้าเกิด code ชนกัน (unique constraint violation บน item_code 409)
        if (
          res.error.code === '23505' &&
          (res.error.message?.includes('item_code') || res.error.details?.includes('item_code'))
        ) {
          finalCode = nextItemCode(prefix, [finalCode])
          continue
        }
        break
      }

      if (!insertSuccess && insertErr) throw insertErr

      // starting qty needs a lot, otherwise the stock exists only as a number on the item
      if (!newItemId) throw new Error('สร้างวัสดุแล้วแต่ไม่ได้รับรหัสกลับมา กรุณาตรวจสอบรายการวัสดุ')
      const lot = openingLotPayload(newItemId, initialQty, cost, localToday())
      if (lot) {
        const { error: lotErr } = await supabase.from('stock_lots').insert(lot)
        if (lotErr) {
          const { error: delErr } = await supabase.from('inventory_items').delete().eq('id', newItemId)
          if (delErr) {
            throw new Error(`บันทึกล็อตยอดตั้งต้นไม่สำเร็จ (${lotErr.message}) และลบวัสดุที่สร้างไม่ได้ (${delErr.message}): ${finalCode} ต้องลบเองหรือแก้ยอดให้ตรง`)
          }
          throw lotErr
        }
      }

      toast(
        `เพิ่มวัสดุ "${newItem.item_name}" เรียบร้อยแล้ว (รหัส: ${finalCode}, ยอดตั้งต้น: ${initialQty} ${newItem.unit}, ราคา: ${cost} บาท)`,
        'success'
      )
      setNewItem({
        item_name: '',
        unit: 'ชิ้น',
        category_id: newItem.category_id,
        qty_on_hand: '0',
        reorder_point: '5',
        avg_unit_cost: '',
        image_url: '',
      })
      clearNewImage()
      setErrors({})
      load()
    } catch (err) {
      if (
        err.message &&
        (err.message.includes('inventory_items_name_unique') ||
          (err.message.includes('duplicate key') && err.message.includes('item_name')))
      ) {
        setError(`ชื่อวัสดุ "${newItem.item_name}" มีอยู่ในระบบแล้ว (หากต้องการเพิ่มชื่อเดียวกันในต่างหมวดหมู่ กรุณาระบุชื่อเพิ่ม เช่น "(งานโซล่าร์)" หรือรันคำสั่งปลดล็อกชื่อซ้ำข้ามหมวดหมู่ใน Supabase)`)
      } else if (err.code === '23505') {
        setError(`ข้อมูลรหัสพัสดุหรือชื่อซ้ำกับรายการที่มีอยู่แล้วในระบบ กรุณาลองใหม่อีกครั้ง`)
      } else {
        setError(err.message || 'บันทึกวัสดุไม่สำเร็จ')
      }
    } finally {
      setSaving(false)
      setUploading(false)
    }
  }

  // เปิด Modal แก้ไขข้อมูลวัสดุ (ข้อ 3: CRUD ชัดเจน พร้อมบันทึก updated_at)
  const openEditModal = (item) => {
    setError('')
    setEditingItem(item)
    setEditForm({
      item_name: item.item_name || '',
      category_id: item.category_id || '',
      qty_on_hand: item.qty_on_hand ?? 0,
      unit: item.unit || 'ชิ้น',
      reorder_point: item.reorder_point ?? 0,
      avg_unit_cost: item.avg_unit_cost ?? 0,
      image_url: item.image_url || '',
    })
    setEditImageFile(null)
    setEditImagePreview(null)
  }

  // อัปเดตข้อมูลวัสดุผ่าน Modal
  async function handleSaveEditItem(e) {
    e.preventDefault()
    if (!editingItem) return
    setError('')

    if (!editForm.item_name?.trim()) {
      setError('กรุณาระบุชื่อวัสดุ')
      return
    }

    const editCost = Number(editForm.avg_unit_cost)
    if (editForm.avg_unit_cost === '' || editForm.avg_unit_cost === null || isNaN(editCost) || editCost <= 0) {
      setError('กรุณาระบุราคา/ต้นทุนของรายการ (ต้องมากกว่า 0 บาท)')
      return
    }

    setSaving(true)
    try {
      let finalImageUrl = editForm.image_url
      if (editImageFile) {
        finalImageUrl = await uploadItemImage(editImageFile)
      }

      const nowIso = new Date().toISOString()

      const { error: updErr } = await supabase
        .from('inventory_items')
        .update({
          item_name: editForm.item_name.trim(),
          category_id: editForm.category_id || null,
          unit: editForm.unit?.trim() || 'ชิ้น',
          reorder_point: toIntQty(editForm.reorder_point),
          // sent only when edited: a goods receipt may have moved the average while the form was open
          ...(editCost !== Number(editingItem.avg_unit_cost || 0) && { avg_unit_cost: editCost }),
          image_url: finalImageUrl || null,
          updated_at: nowIso,
        })
        .eq('id', editingItem.id)

      if (updErr) throw updErr

      // บันทึกสำเร็จแล้ว → ลบรูปเก่าบน R2 (ถ้ามีการเปลี่ยน/ลบรูป)
      discardFile(editingItem.image_url, finalImageUrl)

      toast(
        `บันทึกการแก้ไข "${editForm.item_name}" เรียบร้อยแล้ว (อัปเดตล่าสุด: ${fmtDateTime(nowIso)})`,
        'success'
      )
      setEditingItem(null)
      load()
    } catch (err) {
      setError(err.message || 'บันทึกการแก้ไขไม่สำเร็จ')
    } finally {
      setSaving(false)
      setUploading(false)
    }
  }

  // ลบวัสดุพร้อมเคลียร์ความสัมพันธ์ (Cascade Delete ปลอดภัย)
  // วัสดุที่มีประวัติรับ/เบิก/ปรับปรุง ลบไม่ได้ (document_links('ITEM')) ให้ปิดใช้งานแทน
  async function handleDeleteItem(item) {
    setSaving(true)
    setError('')

    try {
      let deactivate = false
      const { deleted } = await tryDeleteDocument({
        type: 'ITEM',
        id: item.id,
        docNo: `${item.item_code} ${item.item_name}`,
        remove: async () => {
          const { error: rpcErr } = await supabase.rpc('delete_inventory_item_cascade', { p_item_id: item.id })
          if (rpcErr) throw rpcErr
        },
        deps: {
          showBlocked: async (a) => {
            deactivate = await showBlockedByLinks(item.is_active === false ? a : { ...a, actionLabel: 'ปิดใช้งาน' })
          },
        },
      })

      if (deleted) {
        // ลบวัสดุสำเร็จแล้ว → ลบรูปของวัสดุนี้บน R2 ด้วย
        discardFile(item.image_url)

        toast(`ลบวัสดุ "${item.item_name}" ออกจากระบบเรียบร้อยแล้ว`, 'success')
        load()
      }
      if (deactivate) await setItemActive(item, false)
    } catch (err) {
      console.error('Delete item error:', err)
      setError(`ไม่สามารถลบวัสดุได้: ${rpcErrorText(err)}`)
    } finally {
      setSaving(false)
      setUploading(false)
    }
  }

  // ปิด/เปิดใช้งานวัสดุ: ปิดแล้วไม่แสดงในช่องเลือกวัสดุของเอกสารใหม่ แต่ประวัติเดิมยังอยู่
  async function setItemActive(item, active) {
    setError('')
    try {
      // .single(): RLS refusal (0 rows) becomes an error
      const { error: updErr } = await supabase.from('inventory_items').update({ is_active: active }).eq('id', item.id).select('id').single()
      if (updErr) throw updErr
      toast(`${active ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}วัสดุ "${item.item_name}" เรียบร้อยแล้ว`, 'success')
      load()
    } catch (err) {
      setError(`${active ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}วัสดุไม่สำเร็จ: ${rpcErrorText(err)}`)
    }
  }

  // หมวดหมู่: เพิ่มใหม่ (Create)
  async function addCategory(e) {
    e.preventDefault()
    if (!newCat.trim()) return
    setError('')
    setSaving(true)
    const maxOrder = cats.reduce((m, c) => Math.max(m, c.sort_order ?? 0), 0)
    const prefix = newCatPrefix.trim().toUpperCase() || getCategoryPrefix(newCat)

    const { error: insErr } = await supabase.from('item_categories').insert({
      name: newCat.trim(),
      code_prefix: prefix,
      sort_order: maxOrder + 1,
    })

    if (insErr) {
      setError(insErr.message.includes('unique') ? 'ชื่อหมวดหมู่หรือรหัสคำนำหน้านี้ซ้ำกับที่มีอยู่แล้ว' : insErr.message)
      setSaving(false)
      return
    }
    toast(`เพิ่มหมวดหมู่ "${newCat.trim()}" (${prefix}) เรียบร้อยแล้ว`, 'success')
    setNewCat('')
    setNewCatPrefix('')
    setSaving(false)
    load()
  }

  // หมวดหมู่: เพิ่มใหม่อย่างรวดเร็วจากด้านบนพร้อมเลือกทันที (Quick Create & Auto-Select)
  async function handleQuickAddCategory(e) {
    e.preventDefault()
    if (!quickCatName.trim()) return
    setSaving(true)
    setError('')
    const maxOrder = cats.reduce((m, c) => Math.max(m, c.sort_order ?? 0), 0)
    const prefix = quickCatPrefix.trim().toUpperCase() || getCategoryPrefix(quickCatName)

    const { data: newCatData, error: insErr } = await supabase
      .from('item_categories')
      .insert({
        name: quickCatName.trim(),
        code_prefix: prefix,
        sort_order: maxOrder + 1,
      })
      .select()
      .single()

    if (insErr) {
      setError(insErr.message.includes('unique') ? 'ชื่อหมวดหมู่หรือรหัสคำนำหน้านี้ซ้ำกับที่มีอยู่แล้ว' : insErr.message)
      setSaving(false)
      return
    }

    toast(`เพิ่มหมวดหมู่ "${quickCatName.trim()}" (${prefix}) และเลือกให้อัตโนมัติแล้ว`, 'success')
    setQuickCatName('')
    setQuickCatPrefix('')
    setShowAddCatModal(false)
    setSaving(false)

    // เลือกหมวดหมู่นี้ในฟอร์มทันที
    if (newCatData?.id) {
      setNewItem((prev) => ({ ...prev, category_id: newCatData.id }))
      setErrors((prev) => ({ ...prev, category_id: '' }))
    }
    load()
  }

  // หมวดหมู่: เริ่มแก้ไข (Update)
  function startEditCategory(cat) {
    setEditingCatId(cat.id)
    setEditingCatForm({
      name: cat.name || '',
      code_prefix: cat.code_prefix || '',
      sort_order: cat.sort_order ?? 0,
    })
  }

  function cancelEditCategory() {
    setEditingCatId(null)
    setEditingCatForm({ name: '', code_prefix: '', sort_order: 0 })
  }

  // หมวดหมู่: บันทึกการแก้ไข (Update)
  async function handleUpdateCategory(e) {
    e.preventDefault()
    if (!editingCatId || !editingCatForm.name.trim()) return
    setSaving(true)
    setError('')

    const prefix = editingCatForm.code_prefix.trim().toUpperCase()

    const { error: updErr } = await supabase
      .from('item_categories')
      .update({
        name: editingCatForm.name.trim(),
        code_prefix: prefix,
        sort_order: Number(editingCatForm.sort_order || 0),
      })
      .eq('id', editingCatId)

    if (updErr) {
      setError(updErr.message.includes('unique') ? 'ชื่อหมวดหมู่หรือรหัสคำนำหน้านี้ซ้ำกับหมวดหมู่อื่น' : updErr.message)
      setSaving(false)
      return
    }

    toast(`บันทึกการแก้ไขหมวดหมู่ "${editingCatForm.name}" เรียบร้อยแล้ว`, 'success')
    cancelEditCategory()
    setSaving(false)
    load()
  }

  // หมวดหมู่: ลบพร้อมตรวจสอบความปลอดภัย (Delete)
  async function handleDeleteCategory(cat) {
    const count = items.filter((i) => i.category_id === cat.id).length
    if (count > 0) {
      toast(`ไม่สามารถลบหมวดหมู่ "${cat.name}" ได้\n\nเนื่องจากมีรายการพัสดุใช้งานหมวดหมู่นี้อยู่ ${count} รายการ กรุณาย้ายหรือลบรายการพัสดุออกก่อน จึงจะลบหมวดหมู่ได้`)
      return
    }

    if (!await confirmDanger(`คุณต้องการลบหมวดหมู่ "${cat.name}" (รหัสคำนำหน้า: ${cat.code_prefix || '-'}) ออกจากระบบหรือไม่?`)) {
      return
    }

    setSaving(true)
    setError('')

    const { error: delErr } = await supabase
      .from('item_categories')
      .delete()
      .eq('id', cat.id)

    if (delErr) {
      setError(`ไม่สามารถลบหมวดหมู่ได้: ${delErr.message}`)
      setSaving(false)
      return
    }

    toast(`ลบหมวดหมู่ "${cat.name}" เรียบร้อยแล้ว`, 'success')
    setSaving(false)
    load()
  }

  const lowCount = items.filter(isLow).length
  const outCount = items.filter(isOut).length

  // กรองหมวดหมู่ตามคำค้นหาหมวดหมู่ (Search Categories)
  const filteredCats = useMemo(() => {
    if (!catSearchQuery.trim()) return cats
    const q = catSearchQuery.toLowerCase().trim()
    return cats.filter((c) => c.name.toLowerCase().includes(q))
  }, [cats, catSearchQuery])

  const shownItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = items.filter((it) => {
      if (selectedCatFilter !== 'all' && it.category_id !== selectedCatFilter) return false
      if (onlyLow && !isLow(it)) return false
      if (onlyOut && !isOut(it)) return false
      if (!q) return true
      return `${it.item_code} ${it.item_name} ${it.unit || ''} ${it.item_categories?.name || ''}`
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
  }, [items, selectedCatFilter, onlyLow, onlyOut, search, sortBy])

  // รีเซ็ตหน้ากลับไปหน้าที่ 1 เมื่อตัวกรองหรือคำค้นหาเปลี่ยน
  useEffect(() => {
    setCurrentPage(1)
  }, [search, selectedCatFilter, viewMode, sortBy, onlyLow, onlyOut])

  // คำนวณรายการเฉพาะหน้าปัจจุบัน
  const paginatedItems = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return shownItems.slice(start, start + pageSize)
  }, [shownItems, currentPage, pageSize])

  return (
    <div className="space-y-3 pb-10 font-sans text-slate-900 dark:text-slate-100">
      <datalist id="unit-suggestions">
        {UNIT_SUGGESTIONS.map((u) => <option key={u} value={u} />)}
      </datalist>

      {/* 1. Standard PageHeader */}
      <PageHeader
        icon={Layers}
        title="ทะเบียนวัสดุ & หมวดหมู่"
        subtitle="กำหนดข้อมูลหลัก รหัสพัสดุ จุดเตือนสั่งซื้อ และจัดการหมวดหมู่อย่างเป็นระบบ"
        actions={
          <>
            <Button
              size="sm"
              variant="secondary"
              icon={<Layers className="h-4 w-4" />}
              tooltip="เลื่อนไปจัดการหมวดหมู่ทั้งหมด"
              onClick={() => document.getElementById('category-management')?.scrollIntoView({ behavior: 'smooth' })}
            >
              จัดการหมวดหมู่ ({cats.length})
            </Button>
            {canEdit && (
              <Button as={Link} to="/store/adjust" size="sm" variant="secondary">ปรับปรุงสต็อก / รับคืน</Button>
            )}
          </>
        }
      />

      <LoadError error={loadError} onRetry={load} loading={loading} />

      {/* แจ้งเตือนข้อผิดพลาด (ตอนเปิดหน้าต่างแก้ไข/เพิ่มหมวดหมู่ ข้อความอยู่ในหน้าต่างนั้น) */}
      {error && !editingItem && !showAddCatModal && (
        <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-sm font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {/* 2. ฟอร์มเพิ่มวัสดุใหม่ (New Item Form - บังคับระบุหมวดหมู่) */}
      {canEdit && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition cursor-pointer"
            aria-expanded={showAddForm}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)]/10 text-[var(--primary)]">
                <Plus className="h-4 w-4" />
              </div>
              <div className="flex flex-wrap items-baseline gap-x-2 min-w-0">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">เพิ่มรายการวัสดุใหม่</h2>
                <span className="text-xs text-slate-500 dark:text-slate-400">ระบุหมวดหมู่เพื่อสร้างรหัสพัสดุอัตโนมัติ</span>
              </div>
            </div>
            <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${showAddForm ? 'rotate-180' : ''}`} />
          </button>

          {showAddForm && (
          <form noValidate onSubmit={addItem} className="border-t border-slate-100 dark:border-slate-800 p-4 space-y-3">
            {/* แถว 1: ชื่อวัสดุ / หมวดหมู่ / รหัสอัตโนมัติ */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
              <div className="md:col-span-6">
                <label className="block text-sm font-semibold text-slate-700 mb-1 dark:text-slate-300 whitespace-nowrap">
                  ชื่อวัสดุ / อุปกรณ์ *
                </label>
                <input
                  type="text"
                  placeholder="เช่น แผงโซลาร์เซลล์ Tier-1 550W Mono Half-cell"
                  className={fieldErrorClass(
                    errors.item_name,
                    'input w-full text-sm font-medium text-slate-900 placeholder:text-slate-400 dark:text-slate-100'
                  )}
                  value={newItem.item_name}
                  onChange={(e) => {
                    setNewItem({ ...newItem, item_name: e.target.value })
                    if (errors.item_name) setErrors((prev) => ({ ...prev, item_name: '' }))
                  }}
                />
                <FieldError error={errors.item_name} />
              </div>

              <div className="md:col-span-4">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    หมวดหมู่วัสดุ *
                  </label>
                  <button
                    type="button"
                    onClick={() => { setError(''); setShowAddCatModal(true) }}
                    className="text-[11px] font-semibold text-amber-600 hover:text-amber-700 hover:underline flex items-center gap-0.5 cursor-pointer transition whitespace-nowrap"
                    title="สร้างหมวดหมู่ใหม่ทันทีโดยไม่ต้องเลื่อนหน้าจอ"
                  >
                    <Plus className="h-3 w-3" />
                    <span>เพิ่มหมวดหมู่ใหม่</span>
                  </button>
                </div>
                <SearchableSelect
                  options={categoryOptions}
                  value={newItem.category_id}
                  onChange={(val) => {
                    if (val === '__ADD_NEW__') {
                      setError('')
                      setShowAddCatModal(true)
                      return
                    }
                    setNewItem({ ...newItem, category_id: val })
                    if (errors.category_id) setErrors((prev) => ({ ...prev, category_id: '' }))
                  }}
                  placeholder="-- เลือกหรือค้นหาหมวดหมู่ --"
                  className="w-full text-sm font-medium"
                />
                <FieldError error={errors.category_id} />
              </div>

              <div className="md:col-span-2">
                <label className="block text-sm font-semibold text-slate-500 mb-1 dark:text-slate-400 whitespace-nowrap">
                  รหัสอัตโนมัติ
                </label>
                <input
                  type="text"
                  disabled
                  value={nextEstimatedCode}
                  className="input w-full text-sm font-mono font-bold bg-slate-100 text-slate-600 cursor-not-allowed dark:text-slate-300 dark:bg-slate-800 text-center"
                />
              </div>
            </div>

            {/* แถว 2: จำนวน / หน่วยนับ / ต้นทุนต่อหน่วย / จุดเตือนสั่งซื้อ */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-start">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1 dark:text-slate-300 whitespace-nowrap">
                  จำนวนตั้งต้น *
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  placeholder="10"
                  className="input w-full text-sm font-mono font-semibold text-right tabular-nums text-slate-900 dark:text-slate-100"
                  value={newItem.qty_on_hand}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setNewItem({ ...newItem, qty_on_hand: e.target.value === '' ? '' : String(parseInt(e.target.value, 10) || 0) })}
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1 dark:text-slate-300 whitespace-nowrap">
                  หน่วยนับ *
                </label>
                <input
                  type="text"
                  list="unit-suggestions"
                  placeholder="เช่น ชิ้น, แผง, เมตร"
                  className={fieldErrorClass(
                    errors.unit,
                    'input w-full text-sm text-slate-900 dark:text-slate-100'
                  )}
                  value={newItem.unit}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => {
                    setNewItem({ ...newItem, unit: e.target.value })
                    if (errors.unit) setErrors((prev) => ({ ...prev, unit: '' }))
                  }}
                />
                <FieldError error={errors.unit} />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1 dark:text-slate-300 whitespace-nowrap">
                  <Coins className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                  <span>ต้นทุน/หน่วย (บาท) *</span>
                </label>
                <CurrencyInput
                  value={newItem.avg_unit_cost}
                  onChange={(v) => {
                    setNewItem({ ...newItem, avg_unit_cost: v })
                    if (errors.avg_unit_cost) setErrors((prev) => ({ ...prev, avg_unit_cost: '' }))
                  }}
                  maxDecimals={4}
                  showScaleHelper={false}
                  ariaLabel="ต้นทุน/หน่วย"
                  className={fieldErrorClass(errors.avg_unit_cost, 'h-[38px]')}
                />
                <FieldError error={errors.avg_unit_cost} />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1 dark:text-slate-300 whitespace-nowrap">
                  จุดเตือนสั่งซื้อ (Reorder)
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  placeholder="5"
                  className="input w-full text-sm font-mono text-right tabular-nums text-slate-900 dark:text-slate-100"
                  value={newItem.reorder_point}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setNewItem({ ...newItem, reorder_point: e.target.value === '' ? '' : String(parseInt(e.target.value, 10) || 0) })}
                />
              </div>
            </div>

            {/* แสดงมูลค่าคงคลังตั้งต้น */}
            {Number(newItem.qty_on_hand) > 0 && Number(newItem.avg_unit_cost) > 0 && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-1.5 text-xs flex items-center justify-between font-mono dark:bg-slate-800/60 dark:border-slate-700">
                <span className="text-slate-600 dark:text-slate-400">
                  มูลค่าคงคลังเริ่มต้น ({newItem.qty_on_hand} {newItem.unit} × {baht(newItem.avg_unit_cost)} บาท)
                </span>
                <span className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {baht(Number(newItem.qty_on_hand) * Number(newItem.avg_unit_cost))} บาท
                </span>
              </div>
            )}

            {/* อัปโหลดรูปภาพ + ปุ่มจัดการ */}
            <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <input
                  type="file"
                  accept="image/*"
                  ref={fileInputRef}
                  className="hidden"
                  onChange={handleImageSelect}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition flex items-center gap-1.5 cursor-pointer dark:text-slate-300 dark:bg-slate-800 dark:border-slate-700"
                >
                  <UploadCloud className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                  <span>{imagePreview ? 'เปลี่ยนรูปภาพ' : 'แนบรูปภาพพัสดุ'}</span>
                </button>

                {imagePreview && (
                  <div className="flex items-center gap-2">
                    <img
                      src={imagePreview}
                      alt="Preview"
                      className="h-8 w-8 rounded-lg border border-slate-200 object-cover dark:border-slate-700"
                    />
                    <button
                      type="button"
                      onClick={clearNewImage}
                      className="text-xs text-rose-600 hover:underline cursor-pointer"
                    >
                      ลบรูป
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setNewItem({ ...NEW_ITEM, category_id: newItem.category_id })
                    setErrors({})
                    clearNewImage()
                  }}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3 py-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 transition cursor-pointer"
                >
                  ล้างค่า
                </button>
                <button
                  type="submit"
                  disabled={saving || uploading}
                  className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white dark:text-slate-950 font-semibold px-4 py-1.5 text-sm transition shadow-xs disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>{saving ? 'กำลังบันทึก...' : 'บันทึกรายการวัสดุใหม่'}</span>
                </button>
              </div>
            </div>
          </form>
          )}
        </div>
      )}

      {/* 2.5 Category Filter Pills (เลือกตามหมวดหมู่ - สไตล์มาตรฐานเดียวกับหน้าสต็อก พร้อมช่องค้นหาหมวดหมู่) */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-slate-700 dark:text-slate-300">
          <span className="flex items-center gap-1.5 text-slate-900 dark:text-slate-100">
            <Layers className="h-4 w-4 text-slate-700 dark:text-amber-400" />
            <span>เลือกดูตามหมวดหมู่วัสดุและอุปกรณ์</span>
          </span>

          <div className="flex items-center gap-2 flex-wrap">
            {/* ช่องค้นหาหมวดหมู่ (Search Categories) */}
            <div className="relative min-w-[160px] sm:w-52">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 pointer-events-none dark:text-slate-500" />
              <input
                type="text"
                value={catSearchQuery}
                onChange={(e) => setCatSearchQuery(e.target.value)}
                placeholder="ค้นหาหมวดหมู่..."
                className="h-8 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 pl-8 pr-7 text-sm font-normal text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-amber-500 shadow-2xs"
              />
              {catSearchQuery && (
                <button
                  type="button"
                  onClick={() => setCatSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 dark:text-slate-500"
                  title="ล้างคำค้นหาหมวดหมู่"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <span className="text-slate-400 dark:text-slate-300 font-normal hidden sm:inline">
              แสดง {shownItems.length} จาก {items.length} รายการ
            </span>

            {/* Dropdown เลือกหมวดหมู่ */}
            <select
              value={selectedCatFilter}
              onChange={(e) => setSelectedCatFilter(e.target.value)}
              className="h-8 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-sm font-bold text-slate-800 dark:text-slate-200 focus:outline-none focus:border-amber-500 cursor-pointer shadow-2xs"
            >
              <option value="all"> หมวดหมู่ทั้งหมด ({items.length} รายการ)</option>
              {filteredCats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({items.filter((it) => it.category_id === c.id).length})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCatFilter('all')}
            className={`h-8 rounded-lg px-2.5 text-sm font-semibold transition flex items-center gap-1.5 border cursor-pointer ${
              selectedCatFilter === 'all'
                ? 'bg-[var(--primary)] text-white border-[var(--primary)] dark:bg-slate-100 dark:text-slate-950 dark:border-white shadow-xs'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <span>ทั้งหมด</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-xs font-bold ${
                selectedCatFilter === 'all'
                  ? 'bg-white/20 text-white dark:bg-black/20 dark:text-slate-950'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              {items.length}
            </span>
          </button>

          {filteredCats.map((c) => {
            const count = items.filter((it) => it.category_id === c.id).length
            const isSelected = selectedCatFilter === c.id

            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedCatFilter(c.id)}
                className={`h-8 rounded-lg px-2.5 text-sm font-semibold transition flex items-center gap-1.5 border cursor-pointer ${
                  isSelected
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)] dark:bg-slate-100 dark:text-slate-950 dark:border-white'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-amber-400 dark:hover:border-amber-600 hover:bg-amber-50/40 dark:hover:bg-amber-950/20'
                }`}
              >
                <span>{c.name}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-xs font-bold ${
                    isSelected
                      ? 'bg-white/20 text-white dark:bg-black/20 dark:text-slate-950'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {count}
                </span>
              </button>
            )
          })}

          {filteredCats.length === 0 && catSearchQuery && (
            <span className="text-sm text-slate-400 py-1 dark:text-slate-500">
              ไม่พบหมวดหมู่ที่ตรงกับ "{catSearchQuery}"
            </span>
          )}
        </div>
      </div>

      {/* 3. แถบตัวกรองและค้นหามาตรฐาน (Filters, Sort, Status & View Toggle) */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2">
        <StatusTabs
          items={[
            { key: 'all', label: 'ทั้งหมด', count: items.length },
            { key: 'low', label: 'ใกล้หมด', count: lowCount, tone: 'warning' },
            { key: 'out', label: 'หมดสต็อก', count: outCount, tone: 'danger' },
          ]}
          value={onlyOut ? 'out' : onlyLow ? 'low' : 'all'}
          onChange={(k) => {
            setOnlyLow(k === 'low')
            setOnlyOut(k === 'out')
          }}
        />
        <div className="flex flex-1 flex-wrap items-center gap-2">
          {/* ช่องค้นหา */}
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500" />
            <input
              type="text"
              placeholder="ค้นหารหัส, ชื่อวัสดุ, หมวดหมู่, หน่วยนับ..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-4 text-sm sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 dark:focus:border-emerald-500 focus:outline-none shadow-xs"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer dark:text-slate-500"
                title="ล้างคำค้นหา"
              >
                <X className="h-4 w-4" />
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
          {/* View Mode Toggle: Table vs Cards */}
          <div className="flex h-9 rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-sm font-bold border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`rounded-lg px-3 py-1 transition flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-amber-400 font-semibold shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              <span>ตารางพัสดุ</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`rounded-lg px-3 py-1 transition flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-amber-400 font-semibold shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Grid className="h-3.5 w-3.5" />
              <span>การ์ดวัสดุ</span>
            </button>
          </div>
        </div>
      </div>

      {/* 4. ตารางพัสดุวิศวกรรม (แสดงผลสวยงาม สมดุล ข้อความไม่ซ้อนกัน วันที่และเวลามาตรฐานระดับสากล) */}
      {viewMode === 'table' ? (
        <div className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="overflow-x-auto">
          <table className="w-full text-sm sm:text-sm">
            <thead className="erp-thead">
              <tr className="text-left">
                <th className="py-2 pl-4 pr-3 whitespace-nowrap w-auto">รหัสพัสดุ</th>
                <th className="py-2 px-2 text-center whitespace-nowrap w-12">รูปภาพ</th>
                <th className="py-2 px-3 whitespace-nowrap min-w-[180px]">ชื่อวัสดุ / อุปกรณ์</th>
                <th className="py-2 px-3 whitespace-nowrap w-auto">หมวดหมู่</th>
                <th className="py-2 px-3 text-right whitespace-nowrap w-auto">คงเหลือในคลัง</th>
                <th className="py-2 px-3 text-center whitespace-nowrap w-auto">หน่วย</th>
                <th className="py-2 px-3 text-right whitespace-nowrap w-auto">จุดเตือน</th>
                <th className="py-2 px-3 text-right whitespace-nowrap w-auto">ราคาเฉลี่ย</th>
                <th className="py-2 px-3 whitespace-nowrap w-auto">อัปเดตล่าสุด</th>
                <th className="py-2 px-3 text-center whitespace-nowrap w-16">การจัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              <TableState
                cols={10}
                loading={loading}
                isEmpty={shownItems.length === 0}
                emptyText={loadError ? 'โหลดรายการวัสดุไม่สำเร็จ' : 'ไม่พบรายการวัสดุตรงตามเงื่อนไขค้นหา'}
              >
                {paginatedItems.map((it) => {
                  const isLow =
                    Number(it.reorder_point) > 0 &&
                    Number(it.qty_on_hand) <= Number(it.reorder_point) &&
                    Number(it.qty_on_hand) > 0
                  const isOut = Number(it.qty_on_hand) <= 0
                  const catObj = cats.find((c) => c.id === it.category_id)
                  const ts = it.updated_at || it.created_at
                  const { date, time } = formatDateTimeParts(ts)

                  return (
                    <tr
                      key={it.id}
                      onClick={(e) => {
                        if (e.target.closest('button, a, input, select, img')) return
                        openEditModal(it)
                      }}
                      className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 transition"
                    >
                      {/* 1. รหัส */}
                      <td className="py-1.5 pl-4 pr-3 font-mono font-bold text-slate-900 dark:text-amber-400 whitespace-nowrap">
                        {it.item_code}
                      </td>

                      {/* 2. รูปภาพ */}
                      <td className="py-1.5 px-2 text-center whitespace-nowrap">
                        {it.image_url ? (
                          <div className="flex justify-center">
                            <R2Image
                              fileKey={it.image_url}
                              alt={it.item_name}
                              className="h-9 w-9 rounded-xl border border-slate-200 dark:border-slate-700 object-cover shadow-xs cursor-pointer hover:opacity-80 transition"
                              onClick={() => setPreviewModalImg(it.image_url)}
                              title="คลิกเพื่อดูรูปใหญ่"
                            />
                          </div>
                        ) : (
                          <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-400 dark:text-slate-500 font-mono">
                            -
                          </div>
                        )}
                      </td>

                      {/* 3. ชื่อวัสดุ */}
                      <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100 max-w-[280px]" title={it.item_name}>
                        <div className="line-clamp-2 leading-snug">{it.item_name}</div>
                        {it.is_active === false && <span className="mt-0.5 inline-block rounded-md bg-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-700 dark:text-slate-300">ปิดใช้งาน</span>}
                      </td>

                      {/* 4. หมวดหมู่ */}
                      <td className="py-1.5 px-3 whitespace-nowrap">
                        <span className="inline-block whitespace-nowrap rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                          {catObj?.name || it.item_categories?.name || '-'}
                        </span>
                      </td>

                      {/* 5. คงเหลือในคลัง */}
                      <td className="py-1.5 px-3 text-right tabular-nums font-mono whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <span
                            className={`font-bold text-sm ${
                              isOut
                                ? 'text-rose-600 dark:text-rose-400 font-black'
                                : isLow
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {formatIntQty(it.qty_on_hand)}
                          </span>
                          {isOut ? (
                            <span className="rounded-md bg-rose-100 dark:bg-rose-950/80 px-1.5 py-0.5 text-xs font-bold text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-900">
                              หมด
                            </span>
                          ) : isLow ? (
                            <span className="rounded-md bg-amber-100 dark:bg-amber-950/80 px-1.5 py-0.5 text-xs font-bold text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900">
                              ใกล้หมด
                            </span>
                          ) : null}
                        </div>
                      </td>

                      {/* 6. หน่วยนับ */}
                      <td className="py-1.5 px-3 text-center whitespace-nowrap text-slate-600 dark:text-slate-400 text-sm font-medium">
                        {it.unit || '-'}
                      </td>

                      {/* 7. จุดเตือน */}
                      <td className="py-1.5 px-3 text-right tabular-nums font-mono text-sm text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {Number(it.reorder_point) > 0
                          ? formatIntQty(it.reorder_point)
                          : <span className="text-amber-600 dark:text-amber-400 text-xs font-semibold" title="ยังไม่ตั้งจุดเตือน ระบบจะไม่แจ้งเตือนของใกล้หมด">ยังไม่ตั้ง</span>}
                      </td>

                      {/* 8. ราคาเฉลี่ย */}
                      <td className="py-1.5 px-3 text-right tabular-nums font-mono text-sm font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {baht(it.avg_unit_cost)} บ.
                      </td>

                      {/* 9. อัปเดตล่าสุด (จัดเลย์เอาต์ 2 บรรทัดมาตรฐาน ERP: วันที่ชัดเจน เวลาไม่เบียด) */}
                      <td className="py-1.5 px-3 whitespace-nowrap">
                        {date === '-' ? (
                          <span className="text-slate-400 dark:text-slate-500 text-sm font-mono">-</span>
                        ) : (
                          <div className="flex flex-col text-sm leading-tight">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {date}
                            </span>
                            <span className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                              <Clock className="h-3 w-3 text-slate-400 dark:text-slate-500 shrink-0" />
                              {time ? `${time} น.` : ''}
                            </span>
                          </div>
                        )}
                      </td>

                      {/* 10. การจัดการ (3 จุดกะทัดรัด พร้อม Popover เมนู ไม่เบียดพื้นที่ตาราง) */}
                      <td className="py-1.5 px-3 text-center whitespace-nowrap align-middle">
                        {canEdit ? (
                          <div className="relative inline-block text-left" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => setActionMenuId(actionMenuId === it.id ? null : it.id)}
                              className={`p-1.5 rounded-lg transition-all cursor-pointer border ${
                                actionMenuId === it.id
                                  ? 'bg-sky-50 dark:bg-sky-950/80 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-700 ring-2 ring-sky-400/20'
                                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border-transparent'
                              }`}
                              title="เมนูการจัดการ"
                            >
                              <MoreVertical className="h-4 w-4" />
                            </button>

                            {/* Action Popover Menu */}
                            {actionMenuId === it.id && (
                              <FloatingMenu
                                className="min-w-[170px] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 shadow-2xl text-sm space-y-1 text-left ring-1 ring-black/5 animate-in fade-in zoom-in-95 duration-100"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActionMenuId(null)
                                    openEditModal(it)
                                  }}
                                  className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 font-semibold transition cursor-pointer"
                                >
                                  <Edit2 className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                                  <span>แก้ไขข้อมูลพัสดุ</span>
                                </button>

                                {it.image_url && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActionMenuId(null)
                                      setPreviewModalImg(it.image_url)
                                    }}
                                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 font-semibold transition cursor-pointer"
                                  >
                                    <Package className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                    <span>ดูรูปภาพใหญ่</span>
                                  </button>
                                )}

                                {it.is_active === false && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActionMenuId(null)
                                      setItemActive(it, true)
                                    }}
                                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 font-semibold transition cursor-pointer"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                    <span>เปิดใช้งาน</span>
                                  </button>
                                )}

                                <div className="border-t border-slate-100 dark:border-slate-700/60 my-1" />

                                <button
                                  type="button"
                                  onClick={() => {
                                    setActionMenuId(null)
                                    handleDeleteItem(it)
                                  }}
                                  className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-semibold transition cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                                  <span>ลบรายการนี้</span>
                                </button>
                              </FloatingMenu>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-300 dark:text-slate-600 text-sm">-</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </TableState>
            </tbody>
          </table>
          </div>
          {shownItems.length > 0 && (
            <Pagination
              className="px-3 border-t border-slate-200 dark:border-slate-800"
              currentPage={currentPage}
              totalItems={shownItems.length}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(newSize) => {
                setPageSize(newSize)
                setCurrentPage(1)
              }}
              pageSizeOptions={[10, 20, 50, 100]}
            />
          )}
        </div>
      ) : (
        /* การ์ดวัสดุ (Engineering Grid View) */
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {paginatedItems.map((it) => {
            const isLow =
              Number(it.reorder_point) > 0 &&
              Number(it.qty_on_hand) <= Number(it.reorder_point) &&
              Number(it.qty_on_hand) > 0
            const isOut = Number(it.qty_on_hand) <= 0
            const catObj = cats.find((c) => c.id === it.category_id)

            return (
              <div
                key={it.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs flex flex-col justify-between hover:border-slate-400 dark:hover:border-slate-700 hover:shadow-md transition space-y-3"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono text-sm font-semibold text-slate-900 dark:text-amber-400">
                      {it.item_code}
                    </span>
                    <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                      {catObj?.name || '-'}
                    </span>
                  </div>

                  <div className="flex gap-3 items-center">
                    {it.image_url ? (
                      <R2Image
                        fileKey={it.image_url}
                        alt={it.item_name}
                        className="h-14 w-14 rounded-xl border border-slate-200 dark:border-slate-700 object-cover shrink-0"
                      />
                    ) : (
                      <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-400 dark:text-slate-500 shrink-0 font-mono text-sm">
                        ไร้รูป
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate" title={it.item_name}>
                        {it.item_name}
                      </h4>
                      {it.is_active === false && <span className="inline-block rounded-md bg-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-700 dark:text-slate-300">ปิดใช้งาน</span>}
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        ราคาเฉลี่ย: <span className="font-mono font-bold text-slate-800 dark:text-slate-200">{baht(it.avg_unit_cost)}</span> บ.
                      </p>
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 p-2.5 flex items-center justify-between text-sm border border-slate-100 dark:border-slate-700">
                    <span className="text-slate-600 dark:text-slate-300 font-semibold">คงเหลือในคลัง:</span>
                    <span className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">
                      {formatIntQty(it.qty_on_hand)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">{it.unit}</span>
                    </span>
                  </div>

                  <div className="text-xs text-slate-400 dark:text-slate-500 flex items-center justify-between">
                    <span>อัปเดตล่าสุด:</span>
                    <span className="font-mono">
                      {it.updated_at ? fmtDateTime(it.updated_at) : '-'}
                    </span>
                  </div>
                </div>

                {/* CRUD Buttons */}
                {canEdit && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => openEditModal(it)}
                      className="rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 py-1.5 text-sm font-semibold transition flex items-center justify-center gap-1"
                    >
                      <Edit2 className="h-3 w-3" />
                      <span>แก้ไข</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteItem(it)}
                      className="rounded-lg bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900/40 py-1.5 text-sm font-semibold transition flex items-center justify-center gap-1"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>ลบ</span>
                    </button>
                    {it.is_active === false && (
                      <button
                        type="button"
                        onClick={() => setItemActive(it, true)}
                        className="col-span-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 py-1.5 text-sm font-semibold transition flex items-center justify-center gap-1"
                      >
                        <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                        <span>เปิดใช้งาน</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* 4.1 แถบเปลี่ยนหน้า (Pagination < 1 2 3 4 5 6 >) */}
      {viewMode === 'grid' && shownItems.length > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3">
          <Pagination
            currentPage={currentPage}
            totalItems={shownItems.length}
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

      {/* 5. จัดการหมวดหมู่วัสดุ (Category Management - Full CRUD) */}
      <div id="category-management" className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-slate-700 dark:text-amber-400" />
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">จัดการหมวดหมู่วัสดุ</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                เพิ่ม แก้ไข หรือลบหมวดหมู่สำหรับจัดกลุ่มพัสดุ พร้อมกำหนดคำนำหน้ารหัสอัตโนมัติ (Prefix)
              </p>
            </div>
          </div>
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 rounded-md border border-slate-200 dark:border-slate-700">
            ทั้งหมด {cats.length} หมวดหมู่
          </span>
        </div>

        {/* ฟอร์มเพิ่มหมวดหมู่ใหม่ (Create) */}
        {canEdit && (
          <form onSubmit={addCategory} className="rounded-xl bg-slate-50/80 dark:bg-slate-800/60 p-4 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center gap-2.5">
            <div className="flex-1 min-w-[200px]">
              <label className="block text-sm font-bold text-slate-700 mb-1 dark:text-slate-300">
                ชื่อหมวดหมู่ใหม่ *
              </label>
              <input
                type="text"
                required
                placeholder="เช่น แผงโซลาร์เซลล์, สายไฟ DC..."
                value={newCat}
                onChange={(e) => {
                  setNewCat(e.target.value)
                  if (!newCatPrefix) {
                    setNewCatPrefix(getCategoryPrefix(e.target.value))
                  }
                }}
                className="input text-sm w-full font-medium bg-white dark:bg-slate-900"
              />
            </div>

            <div className="w-36">
              <label className="block text-sm font-bold text-slate-700 mb-1 dark:text-slate-300">
                รหัสคำนำหน้า (Prefix) *
              </label>
              <input
                type="text"
                required
                placeholder="เช่น SOL, CAB"
                value={newCatPrefix}
                onChange={(e) => setNewCatPrefix(e.target.value.toUpperCase())}
                className="input text-sm w-full font-mono font-bold uppercase bg-white dark:bg-slate-900"
              />
            </div>

            <div className="self-end pt-5">
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] px-4 py-2 text-sm font-semibold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>เพิ่มหมวดหมู่ใหม่</span>
              </button>
            </div>
          </form>
        )}

        {/* ตาราง/การ์ดแสดงรายการหมวดหมู่ (Read, Update, Delete) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {cats.map((c) => {
            const count = items.filter((i) => i.category_id === c.id).length
            return (
              <div
                key={c.id}
                className="rounded-xl border border-slate-200 bg-white p-3.5 flex items-center justify-between text-sm hover:border-slate-300 hover:shadow-xs transition dark:bg-slate-900 dark:border-slate-700"
              >
                <div className="flex-1 min-w-0 pr-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-slate-900 truncate dark:text-slate-100">{c.name}</span>
                    <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-400">
                      {c.code_prefix || '-'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 mt-1 flex items-center gap-2 font-mono dark:text-slate-400">
                    <span className={count > 0 ? 'text-slate-700 font-semibold' : 'text-slate-400'}>
                      {count} รายการ
                    </span>
                    {c.sort_order ? <span className="text-slate-400 dark:text-slate-500">· ลำดับ {c.sort_order}</span> : null}
                  </div>
                </div>

                {canEdit && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => startEditCategory(c)}
                      className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition border border-slate-200 dark:text-slate-400 dark:border-slate-700"
                      title="แก้ไขหมวดหมู่"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCategory(c)}
                      className={`p-1.5 rounded-lg transition border ${
                        count > 0
                          ? 'text-slate-300 border-slate-100 cursor-not-allowed dark:border-slate-700'
                          : 'text-rose-600 hover:text-rose-800 hover:bg-rose-50 border-rose-200 cursor-pointer'
                      }`}
                      title={count > 0 ? `ไม่สามารถลบได้เนื่องจากมีวัสดุใช้งานอยู่ ${count} รายการ` : 'ลบหมวดหมู่'}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* Modal แก้ไขหมวดหมู่ (Edit Category Modal) */}
      {editingCatId && (
        <Modal onClose={cancelEditCategory} size="sm" className="relative overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 p-4 bg-gradient-to-r from-slate-900 to-slate-900 text-white">
              <div className="flex items-center gap-2">
                <Edit2 className="h-4 w-4 text-hivis" />
                <span className="text-sm font-bold text-white">แก้ไขหมวดหมู่วัสดุ</span>
              </div>
              <button
                type="button"
                onClick={cancelEditCategory}
                className="rounded-full p-1 text-slate-400 hover:text-white transition dark:text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleUpdateCategory} className="p-6 space-y-4 text-sm sm:text-sm">
              <div>
                <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-1">
                  ชื่อหมวดหมู่ *
                </label>
                <input
                  type="text"
                  required
                  className="input w-full font-semibold text-slate-900 dark:text-slate-100"
                  value={editingCatForm.name}
                  onChange={(e) => setEditingCatForm({ ...editingCatForm, name: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-1">
                    รหัสคำนำหน้า (Prefix) *
                  </label>
                  <input
                    type="text"
                    required
                    className="input w-full font-mono font-bold uppercase text-slate-900 dark:text-slate-100"
                    value={editingCatForm.code_prefix}
                    onChange={(e) => setEditingCatForm({ ...editingCatForm, code_prefix: e.target.value.toUpperCase() })}
                  />
                </div>

                <div>
                  <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-1">
                    ลำดับการแสดงผล
                  </label>
                  <input
                    type="number"
                    min="0"
                    className="input w-full font-mono text-slate-900 dark:text-slate-100"
                    value={editingCatForm.sort_order}
                    onChange={(e) => setEditingCatForm({ ...editingCatForm, sort_order: Number(e.target.value) })}
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={cancelEditCategory}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-[var(--primary)]  hover:bg-[var(--primary-hover)]  text-white dark:text-slate-950 font-semibold px-5 py-2 text-sm transition shadow-xs"
                >
                  บันทึกการแก้ไข
                </button>
              </div>
            </form>
        </Modal>
      )}

      {/* ---------------------------------------------------------------------- */}
      {/* 6. Modal แก้ไขข้อมูลวัสดุ (Edit Item Modal - ข้อ 3: CRUD ชัดเจน)         */}
      {/* ---------------------------------------------------------------------- */}
      {editingItem && (
        <Modal onClose={() => { if (!saving) { setError(''); setEditingItem(null) } }} size="md" className="relative overflow-hidden">
          {/* Modal Header */}
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 px-4 py-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
                <Edit2 className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-tight">แก้ไขข้อมูลวัสดุ</h3>
                <p className="font-mono text-xs text-slate-500 dark:text-slate-400 leading-tight mt-0.5">{editingItem.item_code}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => { setError(''); setEditingItem(null) }}
              aria-label="ปิด"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Modal Body Form */}
          <form onSubmit={handleSaveEditItem} className="max-h-[78vh] overflow-y-auto">
            {error && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-sm font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">{error}</div>}
            <div className="p-4 space-y-3 text-sm">
              <div>
                <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1 whitespace-nowrap">
                  ชื่อวัสดุ / อุปกรณ์ *
                </label>
                <input
                  type="text"
                  required
                  className="input w-full font-medium text-slate-900 dark:text-slate-100"
                  value={editForm.item_name}
                  onChange={(e) => setEditForm({ ...editForm, item_name: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1 whitespace-nowrap">
                    หมวดหมู่ (พิมพ์ค้นหาได้)
                  </label>
                  <SearchableSelect
                    options={categoryOptions.filter((c) => c.value !== '__ADD_NEW__')}
                    value={editForm.category_id}
                    onChange={(val) => setEditForm({ ...editForm, category_id: val })}
                    placeholder="-- เลือกหรือพิมพ์ค้นหาหมวดหมู่ --"
                    className="w-full font-medium"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1 whitespace-nowrap">
                    หน่วยนับ
                  </label>
                  <input
                    type="text"
                    list="unit-suggestions"
                    className="input w-full dark:text-slate-100"
                    value={editForm.unit}
                    onChange={(e) => setEditForm({ ...editForm, unit: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1 whitespace-nowrap">
                    จำนวนคงเหลือ
                  </label>
                  <input
                    type="number"
                    readOnly
                    disabled
                    className="input w-full font-mono font-semibold text-right tabular-nums text-slate-900 dark:text-slate-100 opacity-70 cursor-not-allowed"
                    value={editForm.qty_on_hand}
                  />
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    แก้ยอดผ่านรับเข้า / เบิก / คืน-ตัดชำรุด เพื่อให้มีประวัติ
                  </p>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1 whitespace-nowrap">
                    จุดเตือนสั่งซื้อ
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    className="input w-full font-mono text-right tabular-nums text-slate-900 dark:text-slate-100"
                    value={editForm.reorder_point}
                    onChange={(e) => setEditForm({ ...editForm, reorder_point: e.target.value === '' ? '' : String(parseInt(e.target.value, 10) || 0) })}
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1 whitespace-nowrap">
                    ต้นทุน/หน่วย (บาท) *
                  </label>
                  <CurrencyInput
                    value={editForm.avg_unit_cost}
                    onChange={(v) => setEditForm({ ...editForm, avg_unit_cost: v })}
                    maxDecimals={4}
                    showScaleHelper={false}
                    ariaLabel="ต้นทุน/หน่วย"
                    className="h-[38px]"
                  />
                </div>
              </div>

              {/* สรุปมูลค่าคงคลังแบบเรียลไทม์ */}
              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-1.5 text-xs flex items-center justify-between font-mono dark:bg-slate-800/60 dark:border-slate-700">
                <span className="text-slate-600 dark:text-slate-400">
                  มูลค่าคงเหลือ ({Number(editForm.qty_on_hand) || 0} {editForm.unit || ''} × {baht(Number(editForm.avg_unit_cost) || 0)} บาท)
                </span>
                <span className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {baht((Number(editForm.qty_on_hand) || 0) * (Number(editForm.avg_unit_cost) || 0))} บาท
                </span>
              </div>

              {/* เปลี่ยน / ลบรูปภาพ */}
              <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 dark:border-slate-800">
                <div className="flex items-center gap-3">
                  {editImagePreview ? (
                    <img
                      src={editImagePreview}
                      alt="Edit Preview"
                      className="h-12 w-12 rounded-xl border border-slate-200 object-cover dark:border-slate-700"
                    />
                  ) : editForm.image_url ? (
                    <R2Image
                      fileKey={editForm.image_url}
                      alt="Current"
                      className="h-12 w-12 rounded-xl border border-slate-200 object-cover dark:border-slate-700"
                    />
                  ) : (
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50 text-slate-400 text-[11px] dark:text-slate-500 dark:bg-slate-800/60 dark:border-slate-700">
                      ไร้รูป
                    </div>
                  )}

                  <input
                    type="file"
                    accept="image/*"
                    ref={editFileInputRef}
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) {
                        setEditImageFile(f)
                        setEditImagePreview(URL.createObjectURL(f))
                      }
                    }}
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => editFileInputRef.current?.click()}
                      className="rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition cursor-pointer inline-flex items-center gap-1.5 dark:text-slate-300 dark:bg-slate-800 dark:border-slate-700"
                    >
                      <UploadCloud className="h-3.5 w-3.5 text-slate-500" />
                      <span>{editImagePreview || editForm.image_url ? 'เปลี่ยนรูปภาพ' : 'อัปโหลดรูปภาพ'}</span>
                    </button>
                    {(editImagePreview || editForm.image_url) && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditImageFile(null)
                          setEditImagePreview(null)
                          setEditForm({ ...editForm, image_url: '' })
                        }}
                        className="text-xs font-medium text-rose-600 hover:underline cursor-pointer"
                      >
                        ลบรูป
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="border-t border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800 px-4 py-2.5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => { setError(''); setEditingItem(null) }}
                className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 hover:bg-slate-50 dark:hover:bg-slate-600 px-4 py-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200 transition cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white dark:text-slate-950 font-semibold px-4 py-1.5 text-sm transition shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* 7. Modal เพิ่มหมวดหมู่ใหม่อย่างรวดเร็ว (Quick Add Category Modal - ไม่ต้องเลื่อนจอ) */}
      {showAddCatModal && (
        <Modal
          size="sm"
          className="relative overflow-hidden"
          label="เพิ่มหมวดหมู่วัสดุใหม่"
          onClose={() => {
            if (saving) return
            setError('')
            setShowAddCatModal(false)
            setQuickCatName('')
            setQuickCatPrefix('')
          }}
        >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 p-4 bg-gradient-to-r from-slate-900 to-slate-900 text-white">
              <div className="flex items-center gap-2">
                <Plus className="h-4 w-4 text-hivis" />
                <span className="text-sm font-bold text-white">เพิ่มหมวดหมู่วัสดุใหม่</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddCatModal(false)
                  setQuickCatName('')
                  setQuickCatPrefix('')
                }}
                className="rounded-full p-1 text-slate-400 hover:text-white transition dark:text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleQuickAddCategory} className="p-4 space-y-3 text-sm sm:text-sm">
              {error && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-sm font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">{error}</div>}
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/50 p-3 text-sm text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <Layers className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
                <span>
                  เพิ่มหมวดหมู่ใหม่ทันที เมื่อบันทึกแล้วระบบจะเลือกหมวดหมู่นี้ในฟอร์มให้อัตโนมัติ โดยไม่ต้องเลื่อนหน้าจอลงไปล่างสุด
                </span>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-1">
                  ชื่อหมวดหมู่ใหม่ *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="เช่น อุปกรณ์งานเชื่อม, น็อตและสกรู..."
                  className="input w-full font-semibold text-slate-900 dark:text-slate-100"
                  value={quickCatName}
                  onChange={(e) => {
                    setQuickCatName(e.target.value)
                    if (!quickCatPrefix) {
                      setQuickCatPrefix(getCategoryPrefix(e.target.value))
                    }
                  }}
                />
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-1">
                  รหัสคำนำหน้า (Prefix ภาษาอังกฤษ) *
                </label>
                <input
                  type="text"
                  required
                  placeholder="เช่น WLD, SCR, TOL"
                  className="input w-full font-mono font-bold uppercase text-slate-900 dark:text-slate-100"
                  value={quickCatPrefix}
                  onChange={(e) => setQuickCatPrefix(e.target.value.toUpperCase())}
                />
                <span className="text-xs text-slate-400 dark:text-slate-400 mt-1 block">
                  จะใช้เป็นตัวขึ้นต้นรหัสพัสดุอัตโนมัติ (เช่น {quickCatPrefix || 'XXX'}00001)
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddCatModal(false)
                    setQuickCatName('')
                    setQuickCatPrefix('')
                  }}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-[var(--primary)]  hover:bg-[var(--primary-hover)]  text-white dark:text-slate-950 font-semibold px-5 py-2 text-sm transition shadow-xs flex items-center gap-1.5"
                >
                  <Plus className="h-4 w-4" />
                  <span>{saving ? 'กำลังบันทึก...' : 'บันทึกและเลือกทันที'}</span>
                </button>
              </div>
            </form>
        </Modal>
      )}

      {/* Preview Modal รูปใหญ่ */}
      {previewModalImg && (
        <Modal onClose={() => setPreviewModalImg(null)} size="md" dismissOnBackdrop className="relative max-h-[90vh] overflow-hidden p-2">
            <R2Image fileKey={previewModalImg} alt="Preview" className="max-h-[85vh] min-h-[200px] min-w-[200px] w-auto object-contain rounded-xl" />
            <button
              onClick={() => setPreviewModalImg(null)}
              className="absolute right-4 top-4 rounded-full bg-black/60 p-2 text-white hover:bg-black"
            >
              
            </button>
        </Modal>
      )}
    </div>
  )
}
