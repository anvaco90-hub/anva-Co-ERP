import { printElement } from '../../lib/printElement'
import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import { toast } from '../../lib/toast'
import { confirmDialog, promptDialog } from '../../lib/confirmDialog'
import { tryDeleteDocument } from '../../lib/deleteFlow'
import { rpcErrorText } from '../../lib/rpcErrors'
import { useState, useEffect, useCallback, useMemo } from 'react'
import { localToday } from '../../lib/dates'
import { supabase } from '../../lib/supabase'
import { fetchUnifiedVendors } from '../../lib/contactsSync'
import { baht } from '../../lib/projects'
import { exportToCSV } from '../../lib/accounting'
import { uploadFile } from '../../lib/files'
import CurrencyInput from '../../components/CurrencyInput'
import Pagination from '../../components/Pagination'
import RowActionMenu from '../../components/common/RowActionMenu'
import StatusPillMenu from '../../components/common/StatusPillMenu'
import SearchableSelect from '../../components/SearchableSelect'
import AssetPurchaseExpenseModal from './AssetPurchaseExpenseModal'
import {
  DEFAULT_ASSET_CATEGORIES,
  generateAssetCode,
  calcMonthsUsed,
  formatThaiDateDMY,
  canRepostPeriod,
  computePeriodDepreciation,
  buildDepreciationCsvRows,
} from '../../lib/assetManagementUtils'
import {
  Landmark,
  Plus,
  Settings2,
  Calculator,
  CheckCircle2,
  X,
  Receipt,
  Package,
  Search,
  Download,
  Trash2,
  Pencil,
  Copy,
  Image as ImageIcon,
  Info,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  ArrowUpDown,
  Upload,
  MoreHorizontal,
  Ban,
  Lock,
  Tag,
  Check,
  Printer,
  FileText,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { requireWrite } from '../../lib/permissions'
import Modal from '../../components/common/Modal'
import { nextJournalNo } from '../../lib/journalNo'

const ASSET_STATUS_META = {
  in_use: {
    value: 'in_use',
    label: 'ใช้งานอยู่',
    pill: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100/80',
    iconColor: 'text-emerald-600',
    Icon: CheckCircle2,
  },
  disposed: {
    value: 'disposed',
    label: 'จำหน่ายแล้ว',
    pill: 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100/80',
    iconColor: 'text-amber-600',
    Icon: Tag,
  },
  inactive: {
    value: 'inactive',
    label: 'ชำรุด/ตัดจำหน่าย',
    pill: 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100/80',
    iconColor: 'text-rose-600',
    Icon: Ban,
  },
}

const ASSET_COA_OPTIONS = [
  { code: '1510-01', name: '1510-01 อาคารสำนักงานและสโตร์' },
  { code: '1520-01', name: '1520-01 ยานพาหนะและเครื่องจักรกลหนัก' },
  { code: '12612', name: '12612 คอมพิวเตอร์และอุปกรณ์' },
  { code: '1590-01', name: '1590-01 ค่าเสื่อมราคาสะสม' },
  { code: '18612', name: '18612 ค่าเสื่อมราคาสะสม คอมพิวเตอร์' },
  { code: '5240-01', name: '5240-01 ค่าเสื่อมราคาและค่าตัดจำหน่าย' },
  { code: '58612', name: '58612 ค่าเสื่อมราคา คอมพิวเตอร์' },
  { code: '58711', name: '58711 ค่าตัดจำหน่าย ซอฟต์แวร์' },
]

export default function AssetManagementPage() {
  const { profile } = useAuth()
  const today = localToday()
  const yearStart = `${today.slice(0, 4)}-01-01`

  const [activeSubMenu, setActiveSubMenu] = useState('register') // 'register' | 'depreciation' | 'categories'
  const [assets, setAssets] = useState([])
  const [assetExpenses, setAssetExpenses] = useState([])
  const [vendors, setVendors] = useState([])
  const [projects, setProjects] = useState([])
  const [categories, setCategories] = useState(DEFAULT_ASSET_CATEGORIES)
  const [postings, setPostings] = useState([])
  const [loading, setLoading] = useState(true)
  const [showBuyAssetExpModal, setShowBuyAssetExpModal] = useState(false)

  // Register List View Filters & Pagination
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL') // 'ALL' | 'in_use' | 'disposed' | 'inactive'
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [sortAsc, setSortAsc] = useState(true)
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [openRowMenuId, setOpenRowMenuId] = useState(null)
  const [reportAsset, setReportAsset] = useState(null)

  // Register / Detail Form Modal
  const [showRegisterModal, setShowRegisterModal] = useState(false)
  const [showAddMenu, setShowAddMenu] = useState(false)
  const [editingAssetId, setEditingAssetId] = useState(null)
  const [registerMode, setRegisterMode] = useState('opening_balance') // 'opening_balance' | 'expense_purchase'
  const [selectedExpId, setSelectedExpId] = useState('')
  const [assetCode, setAssetCode] = useState(() => generateAssetCode(today))
  const [assetName, setAssetName] = useState('')
  const [description, setDescription] = useState('')
  const [referenceDoc, setReferenceDoc] = useState('')
  const [categoryName, setCategoryName] = useState(DEFAULT_ASSET_CATEGORIES[0].name)
  const [quantity, setQuantity] = useState('1')
  const [unit, setUnit] = useState('เครื่อง')
  const [purchaseDate, setPurchaseDate] = useState(today)
  const [startUseDate, setStartUseDate] = useState(today)
  const [purchaseCost, setPurchaseCost] = useState('')
  const [depreciateEnabled, setDepreciateEnabled] = useState(true)
  const [salvageValue, setSalvageValue] = useState('1')
  const [usefulLifeYears, setUsefulLifeYears] = useState('5')
  const [hasBroughtForward, setHasBroughtForward] = useState(false)
  const [broughtForwardDepr, setBroughtForwardDepr] = useState('0')
  const [broughtForwardDate, setBroughtForwardDate] = useState(today)
  const [vendorName, setVendorName] = useState('')
  const [serialNo, setSerialNo] = useState('')
  const [warrantyExpiry, setWarrantyExpiry] = useState('')
  const [location, setLocation] = useState('')
  const [assignedTo, setAssignedTo] = useState('')
  const [notes, setNotes] = useState('')
  const [imageUrl, setImageUrl] = useState('')
  const [attachments, setAttachments] = useState([])
  const [savingAsset, setSavingAsset] = useState(false)

  // Category Modal
  const [showCatModal, setShowCatModal] = useState(false)
  const [editingCatId, setEditingCatId] = useState(null)
  const [catNameTh, setCatNameTh] = useState('')
  const [catNameEn, setCatNameEn] = useState('')
  const [catDeprEnabled, setCatDeprEnabled] = useState(true)
  const [catYears, setCatYears] = useState('5')
  const [catAssetAcc, setCatAssetAcc] = useState('1520-01')
  const [catDeprAcc, setCatDeprAcc] = useState('5240-01')
  const [catAccumAcc, setCatAccumAcc] = useState('1590-01')

  // Depreciation Posting Sub-tabs & Period
  const [deprTab, setDeprTab] = useState('calculate') // 'calculate' | 'history'
  const [periodStart, setPeriodStart] = useState(yearStart)
  const [periodEnd, setPeriodEnd] = useState(today)
  const [collapsedCats, setCollapsedCats] = useState({})
  const [postingDepr, setPostingDepr] = useState(false)
  const [postingMsg, setPostingMsg] = useState('')

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [assetRes, expRes, catRes, postRes, venList, prjRes] = await Promise.all([
        supabase.from('company_assets').select('*').order('created_at', { ascending: false }),
        supabase
          .from('expenses')
          .select('id, expense_no, expense_date, description, subtotal, total_amount, is_asset')
          .eq('is_asset', true)
          .neq('status', 'ยกเลิก')
          .order('expense_date', { ascending: false }),
        supabase
          .from('asset_categories')
          .select('*')
          .order('created_at', { ascending: true })
          .then((r) => (r.error ? { data: null } : r)),
        supabase
          .from('asset_depreciation_postings')
          .select('*')
          .order('period_end', { ascending: false })
          .then((r) => (r.error ? { data: [] } : r)),
        fetchUnifiedVendors().catch(() => []),
        supabase.from('projects').select('id, project_code, project_name').order('project_code'),
      ])

      setAssets(assetRes.data || [])
      setAssetExpenses(expRes.data || [])
      if (Array.isArray(catRes.data) && catRes.data.length > 0) {
        setCategories(catRes.data)
      }
      setPostings(postRes.data || [])
      setVendors(venList || [])
      setProjects(prjRes?.data || [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const hasActivePostings = postings.some((p) => p.status !== 'cancelled')

  const resetAssetForm = (mode = 'opening_balance') => {
    setEditingAssetId(null)
    setRegisterMode(mode)
    setSelectedExpId('')
    setAssetCode(generateAssetCode(today))
    setAssetName('')
    setDescription('')
    setReferenceDoc('')
    setCategoryName(categories[0]?.name || DEFAULT_ASSET_CATEGORIES[0].name)
    setQuantity('1')
    setUnit('เครื่อง')
    setPurchaseDate(today)
    setStartUseDate(today)
    setPurchaseCost('')
    setDepreciateEnabled(true)
    setSalvageValue('1')
    setUsefulLifeYears(String(categories[0]?.useful_life_years || 5))
    setHasBroughtForward(false)
    setBroughtForwardDepr('0')
    setBroughtForwardDate(today)
    setVendorName('')
    setSerialNo('')
    setWarrantyExpiry('')
    setLocation('')
    setAssignedTo('')
    setNotes('')
    setImageUrl('')
    setAttachments([])
  }

  const openEditAssetModal = (a, duplicate = false) => {
    setEditingAssetId(duplicate ? null : a.id)
    setRegisterMode(a.source_type || 'opening_balance')
    setSelectedExpId(a.source_expense_id || '')
    setAssetCode(duplicate ? generateAssetCode(today) : a.asset_code || '')
    setAssetName(duplicate ? `${a.asset_name} (สำเนา)` : a.asset_name || '')
    setDescription(a.description || '')
    setReferenceDoc(a.reference_doc || '')
    setCategoryName(a.category || categories[0]?.name || '')
    setQuantity(String(a.quantity || 1))
    setUnit(a.unit || 'เครื่อง')
    setPurchaseDate(a.purchase_date || today)
    setStartUseDate(a.start_use_date || a.purchase_date || today)
    setPurchaseCost(String(a.purchase_cost || ''))
    setDepreciateEnabled(a.depreciate_enabled !== false)
    setSalvageValue(String(a.salvage_value ?? 1))
    setUsefulLifeYears(String(a.useful_life_years || 5))
    const bf = Number(a.brought_forward_depreciation || 0)
    setHasBroughtForward(bf > 0)
    setBroughtForwardDepr(String(bf))
    setBroughtForwardDate(a.brought_forward_date || today)
    setVendorName(a.vendor_name || '')
    setSerialNo(duplicate ? '' : a.serial_no || '')
    setWarrantyExpiry(a.warranty_expiry_date || '')
    setLocation(a.location || '')
    setAssignedTo(a.assigned_to || '')
    setNotes(a.notes || '')
    setImageUrl(a.image_url || '')
    setAttachments(Array.isArray(a.attachments) ? a.attachments : [])
    if (requireWrite(profile?.role, 'accounting')) setShowRegisterModal(true)
  }

  const handleSelectExpensePurchase = (expId) => {
    setSelectedExpId(expId)
    const exp = assetExpenses.find((e) => e.id === expId)
    if (exp) {
      setAssetName(exp.description || '')
      setReferenceDoc(exp.expense_no || '')
      setPurchaseDate(exp.expense_date || today)
      setStartUseDate(exp.expense_date || today)
      setPurchaseCost(String(Number(exp.subtotal || exp.total_amount || 0)))
      setHasBroughtForward(false)
      setBroughtForwardDepr('0')
    }
  }

  const handleSaveAsset = async (e) => {
    e.preventDefault()
    if (!assetName.trim()) return
    setSavingAsset(true)
    try {
      const catObj = categories.find((c) => c.name === categoryName) || categories[0]
      const yearsNum = Math.max(0.1, Number(usefulLifeYears) || catObj?.useful_life_years || 5)
      let payload = {
        asset_code: assetCode.trim() || generateAssetCode(purchaseDate),
        asset_name: assetName.trim(),
        description: description.trim() || null,
        category: categoryName,
        quantity: Math.max(0, Number(quantity) || 1),
        unit: unit.trim() || 'เครื่อง',
        serial_no: serialNo.trim() || null,
        assigned_to: assignedTo.trim() || null,
        vendor_name: vendorName.trim() || null,
        purchase_date: purchaseDate,
        start_use_date: startUseDate || purchaseDate,
        purchase_cost: Math.max(0, Number(purchaseCost) || 0),
        depreciate_enabled: depreciateEnabled,
        salvage_value: Math.max(0, Number(salvageValue) || 0),
        useful_life_years: yearsNum,
        depreciation_rate: Math.round((100 / yearsNum) * 100) / 100,
        brought_forward_depreciation: hasBroughtForward ? Math.max(0, Number(broughtForwardDepr) || 0) : 0,
        brought_forward_date: hasBroughtForward ? broughtForwardDate : null,
        warranty_expiry_date: warrantyExpiry || null,
        location: location.trim() || null,
        notes: notes.trim() || null,
        image_url: imageUrl || null,
        attachments,
        source_type: registerMode,
        source_expense_id: registerMode === 'expense_purchase' ? selectedExpId || null : null,
        asset_account_code: catObj?.asset_account_code || '1520-01',
        depreciation_account_code: catObj?.depreciation_account_code || '5240-01',
        accum_depr_account_code: catObj?.accum_depr_account_code || '1590-01',
        status: 'in_use',
      }

      for (let i = 0; i < 16; i++) {
        const query = editingAssetId
          ? supabase.from('company_assets').update(payload).eq('id', editingAssetId)
          : supabase.from('company_assets').insert(payload)
        const { error: saveErr } = await query
        if (!saveErr) break
        const colMatch =
          saveErr?.message?.match(/column "(.*?)" of relation "company_assets" does not exist/i) ||
          saveErr?.message?.match(/Could not find the '(.*?)' column of 'company_assets'/i)
        if (colMatch && colMatch[1]) {
          delete payload[colMatch[1]]
          continue
        }
        throw saveErr
      }

      setShowRegisterModal(false)
      resetAssetForm()
      await loadData()
    } catch (err) {
      toast(err.message || 'บันทึกสินทรัพย์ไม่สำเร็จ')
    } finally {
      setSavingAsset(false)
    }
  }

  // Real-time Form Preview Calculations
  const formCostNum = Math.max(0, Number(purchaseCost) || 0)
  const formSalvageNum = Math.max(0, Number(salvageValue) || 0)
  const formDepreciableBase = depreciateEnabled ? Math.max(0, formCostNum - formSalvageNum) : 0
  const formYearsNum = Math.max(0.1, Number(usefulLifeYears) || 5)
  const formRatePct = depreciateEnabled ? Math.round((100 / formYearsNum) * 100) / 100 : 0
  const formAnnualDepr = depreciateEnabled ? Math.round((formDepreciableBase / formYearsNum) * 100) / 100 : 0
  const formNbvPreview = computePeriodDepreciation(
    {
      purchase_cost: formCostNum,
      salvage_value: formSalvageNum,
      useful_life_years: formYearsNum,
      brought_forward_depreciation: hasBroughtForward ? Number(broughtForwardDepr) || 0 : 0,
      start_use_date: startUseDate,
      depreciate_enabled: depreciateEnabled,
    },
    startUseDate || today,
    today
  ).netBookValue

  // Category CRUD
  const openCategoryModal = (cat = null) => {
    if (cat) {
      setEditingCatId(cat.id)
      setCatNameTh(cat.name || '')
      setCatNameEn(cat.name_en || '')
      setCatDeprEnabled(cat.depreciate_enabled !== false)
      setCatYears(String(cat.useful_life_years || 5))
      setCatAssetAcc(cat.asset_account_code || '1520-01')
      setCatDeprAcc(cat.depreciation_account_code || '5240-01')
      setCatAccumAcc(cat.accum_depr_account_code || '1590-01')
    } else {
      setEditingCatId(null)
      setCatNameTh('')
      setCatNameEn('')
      setCatDeprEnabled(true)
      setCatYears('5')
      setCatAssetAcc('1520-01')
      setCatDeprAcc('5240-01')
      setCatAccumAcc('1590-01')
    }
    if (requireWrite(profile?.role, 'accounting')) setShowCatModal(true)
  }

  const handleSaveCategory = async (e) => {
    e.preventDefault()
    if (!catNameTh.trim()) return
    const years = Math.max(0.5, Number(catYears) || 5)
    const rate = catDeprEnabled ? Math.round((100 / years) * 100) / 100 : 0
    const row = {
      name: catNameTh.trim(),
      name_en: catNameEn.trim() || null,
      depreciate_enabled: catDeprEnabled,
      useful_life_years: years,
      depreciation_rate: rate,
      asset_account_code: catAssetAcc,
      depreciation_account_code: catDeprAcc,
      accum_depr_account_code: catAccumAcc,
    }
    if (editingCatId && !String(editingCatId).startsWith('cat-') && !String(editingCatId).startsWith('local-')) {
      const { error: catErr } = await supabase.from('asset_categories').update(row).eq('id', editingCatId)
      if (catErr) { toast(`บันทึกหมวดสินทรัพย์ไม่สำเร็จ: ${catErr.message}`); return }
      setCategories((prev) => prev.map((c) => (c.id === editingCatId ? { ...c, ...row } : c)))
    } else if (editingCatId) {
      setCategories((prev) => prev.map((c) => (c.id === editingCatId ? { ...c, ...row } : c)))
    } else {
      const { data, error } = await supabase.from('asset_categories').insert(row).select().single()
      if (!error && data) setCategories((prev) => [...prev, data])
      else setCategories((prev) => [...prev, { id: `local-${Date.now()}`, ...row }])
    }
    setShowCatModal(false)
  }

  // Filtered & Sorted Register Assets
  const filteredAssets = useMemo(() => {
    const list = assets.filter((a) => {
      if (statusFilter !== 'ALL' && (a.status || 'in_use') !== statusFilter) return false
      const d = a.start_use_date || a.purchase_date || ''
      if (dateFrom && d && d < dateFrom) return false
      if (dateTo && d && d > dateTo) return false
      if (!search.trim()) return true
      const q = search.toLowerCase().trim()
      return (
        a.asset_code?.toLowerCase().includes(q) ||
        a.asset_name?.toLowerCase().includes(q) ||
        a.vendor_name?.toLowerCase().includes(q) ||
        a.serial_no?.toLowerCase().includes(q) ||
        a.assigned_to?.toLowerCase().includes(q)
      )
    })
    return [...list].sort((a, b) =>
      sortAsc
        ? String(a.asset_name || '').localeCompare(String(b.asset_name || ''), 'th')
        : String(b.asset_name || '').localeCompare(String(a.asset_name || ''), 'th')
    )
  }, [assets, statusFilter, dateFrom, dateTo, search, sortAsc])

  const paginatedAssets = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filteredAssets.slice(start, start + pageSize)
  }, [filteredAssets, currentPage, pageSize])

  const totalRegisterCost = useMemo(
    () => filteredAssets.reduce((s, a) => s + Number(a.purchase_cost || 0), 0),
    [filteredAssets]
  )

  // Depreciation Calculations & Grouping
  const depreciationRows = useMemo(() => {
    return assets
      .filter((a) => a.status !== 'disposed')
      .map((asset) => ({
        asset,
        calc: computePeriodDepreciation(asset, periodStart, periodEnd),
      }))
  }, [assets, periodStart, periodEnd])

  const groupedDepreciation = useMemo(() => {
    const groups = {}
    depreciationRows.forEach((row) => {
      const cat = row.asset.category || 'อื่นๆ'
      if (!groups[cat]) {
        groups[cat] = { category: cat, rows: [], totalCost: 0, totalPeriodDepr: 0, totalNbv: 0 }
      }
      groups[cat].rows.push(row)
      groups[cat].totalCost += row.calc.cost
      groups[cat].totalPeriodDepr += row.calc.periodDepreciation
      groups[cat].totalNbv += row.calc.netBookValue
    })
    return Object.values(groups)
  }, [depreciationRows])

  const deprTotals = useMemo(() => {
    return depreciationRows.reduce(
      (acc, r) => ({
        cost: acc.cost + r.calc.cost,
        periodDepr: acc.periodDepr + r.calc.periodDepreciation,
        accumDepr: acc.accumDepr + r.calc.totalAccumulated,
        nbv: acc.nbv + r.calc.netBookValue,
      }),
      { cost: 0, periodDepr: 0, accumDepr: 0, nbv: 0 }
    )
  }, [depreciationRows])

  const isPeriodLocked = useMemo(
    () => !canRepostPeriod(postings, { start: periodStart, end: periodEnd }),
    [postings, periodStart, periodEnd]
  )

  const shiftPeriodYear = (delta) => {
    const y = Number(periodStart.slice(0, 4)) + delta
    setPeriodStart(`${y}-01-01`)
    setPeriodEnd(`${y}-12-31`)
  }

  const handlePostDepreciationGL = async () => {
    if (!requireWrite(profile?.role, 'accounting')) return
    if (isPeriodLocked) {
      toast(`ช่วงเวลา ${periodStart} ถึง ${periodEnd} มีการบันทึกบัญชีค่าเสื่อมราคาไปแล้ว (กรุณายกเลิกงวดเดิมในแท็บประวัติก่อนหากต้องการคำนวณใหม่)`)
      return
    }
    if (deprTotals.periodDepr <= 0) {
      toast('ไม่มียอดค่าเสื่อมราคาสำหรับช่วงเวลาที่เลือก')
      return
    }
    if (!await confirmDialog(`ยืนยันบันทึกบัญชีค่าเสื่อมราคาประจำงวด ${periodStart} ถึง ${periodEnd} ยอดรวม ${baht(deprTotals.periodDepr)} บาท?`)) {
      return
    }
    setPostingDepr(true)
    setPostingMsg('')
    try {
      // fresh read: another tab/user may have posted this period after the page loaded
      // shortcut: check-then-insert, no DB unique constraint on the period; add one if concurrent posting happens
      const { data: freshPostings, error: freshErr } = await supabase
        .from('asset_depreciation_postings')
        .select('period_start, period_end, status')
      if (freshErr) throw freshErr
      if (!canRepostPeriod(freshPostings || [], { start: periodStart, end: periodEnd })) {
        await loadData()
        throw new Error(`ช่วงเวลา ${periodStart} ถึง ${periodEnd} มีการบันทึกบัญชีค่าเสื่อมราคาไปแล้ว (กรุณายกเลิกงวดเดิมในแท็บประวัติก่อนหากต้องการคำนวณใหม่)`)
      }
      const totalDepr = Math.round(deprTotals.periodDepr * 100) / 100
      const jvNo = await nextJournalNo('DEP', periodEnd, supabase)
      const { data: coaRows } = await supabase
        .from('chart_of_accounts')
        .select('id, account_code')
        .in('account_code', ['5240-01', '1590-01'])

      const coaMap = (coaRows || []).reduce((acc, c) => ({ ...acc, [c.account_code]: c.id }), {})
      const { data: jvRow, error: jvErr } = await supabase
        .from('journal_entries')
        .insert({
          entry_no: jvNo,
          entry_date: periodEnd,
          source_module: 'manual',
          reference_type: 'ADJ',
          description: `บันทึกค่าเสื่อมราคาสินทรัพย์ถาวร งวด ${periodStart} ถึง ${periodEnd}`,
          // อนุมัติเป็นขั้นสุดท้าย: JV ที่อนุมัติแล้วลบบรรทัดไม่ได้ (trigger) ทำให้ rollback ไม่ได้
          accounting_status: 'รอดำเนินการ',
        })
        .select()
        .single()

      if (jvErr) throw jvErr

      const rollbackDeprJv = async () => {
        if (!jvRow?.id) return
        await supabase.from('journal_entry_lines').delete().eq('journal_entry_id', jvRow.id)
        await supabase.from('journal_entries').delete().eq('id', jvRow.id)
      }
      if (!jvRow?.id || !coaMap['5240-01'] || !coaMap['1590-01']) {
        await rollbackDeprJv()
        throw new Error('ไม่พบผังบัญชี 5240-01 / 1590-01 จึงยกเลิกการบันทึกค่าเสื่อมราคา')
      }
      const { error: linesErr } = await supabase.from('journal_entry_lines').insert([
        {
          journal_entry_id: jvRow.id,
          account_id: coaMap['5240-01'],
          debit: totalDepr,
          credit: 0,
          line_description: `ค่าเสื่อมราคาสินทรัพย์ (${depreciationRows.length} รายการ)`,
        },
        {
          journal_entry_id: jvRow.id,
          account_id: coaMap['1590-01'],
          debit: 0,
          credit: totalDepr,
          line_description: `ค่าเสื่อมราคาสะสม (${periodStart} - ${periodEnd})`,
        },
      ])
      if (linesErr) {
        await rollbackDeprJv()
        throw linesErr
      }

      const { error: postErr } = await supabase
        .from('asset_depreciation_postings')
        .insert({
          posting_no: jvNo,
          period_start: periodStart,
          period_end: periodEnd,
          total_depreciation: totalDepr,
          asset_count: depreciationRows.length,
          journal_entry_id: jvRow?.id || null,
          status: 'posted',
        })
      if (postErr) {
        await rollbackDeprJv()
        throw postErr
      }

      const { error: approveErr } = await supabase.from('journal_entries').update({ accounting_status: 'อนุมัติแล้ว' }).eq('id', jvRow.id)
      if (approveErr) throw new Error(`บันทึกงวดค่าเสื่อม ${jvNo} แล้ว แต่อนุมัติรายการบัญชีไม่สำเร็จ: ${approveErr.message} (ห้ามบันทึกซ้ำ ให้อนุมัติ JV เอง)`)

      setPostingMsg(`บันทึกบัญชีค่าเสื่อมราคาเลขที่ ${jvNo} ยอด ${baht(totalDepr)} บาท ลงสมุดรายวันเรียบร้อยแล้ว`)
      await loadData()
    } catch (err) {
      toast(err.message || 'บันทึกบัญชีค่าเสื่อมราคาไม่สำเร็จ')
    } finally {
      setPostingDepr(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Formal Enterprise Header + Unified Action Bar + 3-Submodule Tabs */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm relative z-20">
        <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="h-10 w-10 rounded-xl bg-[#E3F2FD] text-[#1E88E5] flex items-center justify-center shrink-0">
              <Landmark className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
                จัดการสินทรัพย์และค่าเสื่อมราคา
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                ทะเบียนสินทรัพย์ถาวร ตั้งค่าหมวดหมู่ผังบัญชี 3 ขา และคำนวณบันทึกค่าเสื่อมราคาตามวันใช้งานจริง
              </p>
            </div>
          </div>

          {/* Unified Top-Right Action Bar */}
          {activeSubMenu === 'register' && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const rows = filteredAssets.map((a, idx) => {
                    const calc = computePeriodDepreciation(a, a.start_use_date || a.purchase_date || today, today)
                    return {
                      ลำดับ: idx + 1,
                      รหัสสินทรัพย์: a.asset_code,
                      ชื่อสินทรัพย์: a.asset_name,
                      หมวดหมู่สินทรัพย์: a.category,
                      วันที่เริ่มใช้งาน: formatThaiDateDMY(a.start_use_date || a.purchase_date),
                      ราคาซื้อ: Number(a.purchase_cost || 0),
                      มูลค่าทางบัญชี: calc.netBookValue,
                      สถานะสินทรัพย์: a.status === 'disposed' ? 'จำหน่ายแล้ว' : a.status === 'inactive' ? 'ชำรุด/ตัดจำหน่าย' : 'ใช้งานอยู่',
                    }
                  })
                  exportToCSV(`Assets_${today}`, rows)
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-3.5 py-2 text-sm font-semibold shadow-2xs transition cursor-pointer"
              >
                <Download className="h-4 w-4 text-[#1E88E5]" />
                <span>ดาวน์โหลด</span>
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowAddMenu((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-4 py-2 text-sm font-semibold text-white shadow-2xs transition cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>เพิ่มสินทรัพย์</span>
                  <ChevronDown className="h-3.5 w-3.5 opacity-85" />
                </button>
                {showAddMenu && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setShowAddMenu(false)} />
                    <div className="absolute right-0 mt-1.5 w-56 rounded-xl border border-slate-200 bg-white shadow-xl py-1.5 z-40 text-sm">
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddMenu(false)
                          if (requireWrite(profile?.role, 'accounting')) setShowBuyAssetExpModal(true)
                        }}
                        className="w-full text-left px-3.5 py-2 hover:bg-slate-50 font-semibold text-slate-800 cursor-pointer flex items-center gap-2"
                      >
                        <Receipt className="h-3.5 w-3.5 shrink-0 text-[#68B92E]" />
                        <span>ซื้อสินทรัพย์มาใหม่</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddMenu(false)
                          resetAssetForm('opening_balance')
                          if (requireWrite(profile?.role, 'accounting')) setShowRegisterModal(true)
                        }}
                        className="w-full text-left px-3.5 py-2 hover:bg-slate-50 font-semibold text-slate-800 cursor-pointer flex items-center gap-2"
                      >
                        <Package className="h-3.5 w-3.5 shrink-0 text-[#1E88E5]" />
                        <span>เพิ่มสินทรัพย์ยกมา</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {activeSubMenu === 'depreciation' && deprTab === 'calculate' && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <button
                type="button"
                onClick={() => exportToCSV(`Depreciation_${periodStart}_${periodEnd}`, buildDepreciationCsvRows(depreciationRows, periodStart, periodEnd))}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 px-3.5 py-2 font-semibold text-slate-700 dark:text-slate-200 shadow-2xs cursor-pointer"
              >
                <Download className="h-4 w-4 text-[#68B92E]" />
                <span>ดาวน์โหลดเป็น Excel</span>
              </button>
              <button
                type="button"
                disabled={postingDepr || isPeriodLocked}
                onClick={handlePostDepreciationGL}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-4 py-2 font-semibold text-white shadow-2xs cursor-pointer disabled:opacity-50"
              >
                {isPeriodLocked ? <Lock className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
                <span>{isPeriodLocked ? 'งวดนี้ลงบัญชีแล้ว' : postingDepr ? 'กำลังลงบัญชี...' : 'บันทึกบัญชีค่าเสื่อมราคา'}</span>
              </button>
            </div>
          )}

          {activeSubMenu === 'categories' && (
            <button
              type="button"
              onClick={() => openCategoryModal(null)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-4 py-2 text-sm font-semibold text-white shadow-2xs transition cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>เพิ่มหมวดหมู่สินทรัพย์</span>
            </button>
          )}
        </div>

        {/* Formal 3-Submodule Navigation Bar */}
        <div className="px-5 rounded-b-2xl border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 flex flex-wrap gap-1">
          {[
            { id: 'register', label: 'รายการสินทรัพย์ (Asset Register)', icon: Landmark, count: assets.length },
            { id: 'depreciation', label: 'บันทึกค่าเสื่อมราคา', icon: Calculator, count: postings.length },
            { id: 'categories', label: 'ตั้งค่าหมวดหมู่สินทรัพย์', icon: Settings2, count: categories.length },
          ].map((tab) => {
            const Icon = tab.icon
            const isActive = activeSubMenu === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSubMenu(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition cursor-pointer ${
                  isActive
                    ? 'border-[#1E88E5] text-[#1E88E5] bg-white dark:bg-slate-900'
                    : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 hover:bg-white/60'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{tab.label}</span>
                <span
                  className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-md border text-xs font-semibold tabular-nums leading-none ${
                    isActive
                      ? 'bg-sky-50 text-sky-700 border-sky-200'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {/* ==================================================================== */}
      {/* SUB-MENU 1: ASSET REGISTER                                           */}
      {/* ==================================================================== */}
      {activeSubMenu === 'register' && (
        <div className="space-y-4">
          {/* Formal Summary KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5 shadow-sm">
              <div className="text-xs font-semibold text-slate-500">สินทรัพย์ในทะเบียน</div>
              <div className="mt-1 text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {filteredAssets.length} <span className="text-sm font-normal text-slate-500">รายการ</span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5 shadow-sm">
              <div className="text-xs font-semibold text-slate-500">ราคาซื้อรวม (Cost)</div>
              <div className="mt-1 text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {baht(totalRegisterCost)} <span className="text-sm font-normal text-slate-500">บาท</span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5 shadow-sm">
              <div className="text-xs font-semibold text-slate-500">มูลค่าทางบัญชีสุทธิ (NBV)</div>
              <div className="mt-1 text-xl font-bold tabular-nums text-[#1E88E5]">
                {baht(deprTotals.nbv)} <span className="text-sm font-normal text-slate-500">บาท</span>
              </div>
            </div>
          </div>

          {/* Top Toolbar */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-64">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="ค้นหารหัส, ชื่อ, ผู้จำหน่าย, ซีเรียล..."
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setCurrentPage(1) }}
                  className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800 text-sm"
                />
              </div>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => { setDateFrom(e.target.value); setCurrentPage(1) }}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800 px-2.5 py-1.5 text-sm"
                title="ตั้งแต่วันที่"
              />
              <span className="text-slate-400">-</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => { setDateTo(e.target.value); setCurrentPage(1) }}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800 px-2.5 py-1.5 text-sm"
                title="ถึงวันที่"
              />
              <select
                value={statusFilter}
                onChange={(e) => { setStatusFilter(e.target.value); setCurrentPage(1) }}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800 px-3 py-1.5 text-sm font-semibold"
              >
                <option value="ALL">สถานะ: ทั้งหมด</option>
                <option value="in_use">ใช้งานอยู่</option>
                <option value="disposed">จำหน่ายแล้ว</option>
                <option value="inactive">ชำรุด/ตัดจำหน่าย</option>
              </select>
            </div>
            <div className="text-sm text-slate-500">
              รายการทั้งหมด <strong className="text-slate-900 dark:text-white">{filteredAssets.length} รายการ</strong>
            </div>
          </div>

          {/* Register Data Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="erp-thead">
                <tr>
                  <th className="py-3 px-3 w-12 text-center">รูป</th>
                  <th className="py-3 px-3 min-w-[200px]">
                    <button
                      type="button"
                      onClick={() => setSortAsc((v) => !v)}
                      className="inline-flex items-center gap-1 hover:text-[#1E88E5] cursor-pointer"
                    >
                      <span>ชื่อสินทรัพย์ / รหัส</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-3 px-3">หมวดหมู่สินทรัพย์</th>
                  <th className="py-3 px-3 whitespace-nowrap">วันที่เริ่มใช้งาน</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">ราคาซื้อ</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">
                    <span className="inline-flex items-center gap-1" title="ราคาซื้อ - ค่าเสื่อมราคาสะสม">
                      <span>มูลค่าทางบัญชี (NBV)</span>
                      <Info className="h-3 w-3 text-[#1E88E5]" />
                    </span>
                  </th>
                  <th className="py-3 px-3 text-center whitespace-nowrap">สถานะสินทรัพย์</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loading ? (
                  <tr><td colSpan={8} className="erp-empty">กำลังโหลดข้อมูล...</td></tr>
                ) : paginatedAssets.length === 0 ? (
                  <tr><td colSpan={8} className="erp-empty">ยังไม่มีทะเบียนสินทรัพย์</td></tr>
                ) : (
                  paginatedAssets.map((a) => {
                    const nbvCalc = computePeriodDepreciation(a, a.start_use_date || a.purchase_date || today, today)
                    return (
                      <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                        <td className="py-2.5 px-3 text-center">
                          {a.image_url ? (
                            <img src={a.image_url} alt={a.asset_name} className="h-8 w-8 rounded-lg object-cover mx-auto border border-slate-200" />
                          ) : (
                            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-400">
                              <ImageIcon className="h-4 w-4" />
                            </span>
                          )}
                        </td>
                        <td
                          onClick={() => setReportAsset(a)}
                          className="py-2.5 px-3 cursor-pointer group"
                          title="คลิกเพื่อดูรายงานรายละเอียดสินทรัพย์"
                        >
                          <div className="font-semibold text-slate-800 dark:text-slate-100 group-hover:text-[#1E88E5] transition-colors">
                            {a.asset_name}
                          </div>
                          <div className="text-xs font-mono font-bold text-[#1E88E5]">
                            {a.asset_code} {a.serial_no ? `· S/N: ${a.serial_no}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="text-slate-700 dark:text-slate-300 font-medium">{a.category}</div>
                          <div className="text-xs font-mono text-slate-400">{a.asset_account_code || '1520-01'}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {formatThaiDateDMY(a.start_use_date || a.purchase_date)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                          {baht(a.purchase_cost)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold tabular-nums text-[#1E88E5]">
                          {baht(nbvCalc.netBookValue)}
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          {(() => {
                            const curKey = ASSET_STATUS_META[a.status] ? a.status : 'in_use'
                            return (
                              <StatusPillMenu
                                currentMeta={ASSET_STATUS_META[curKey]}
                                currentValue={curKey}
                                options={Object.values(ASSET_STATUS_META)}
                                onSelect={async (nextStatus) => {
                                  if (!requireWrite(profile?.role, 'accounting')) return
                                  await supabase
                                    .from('company_assets')
                                    .update({ status: nextStatus })
                                    .eq('id', a.id)
                                  setAssets((prev) =>
                                    prev.map((x) => (x.id === a.id ? { ...x, status: nextStatus } : x))
                                  )
                                }}
                              />
                            )
                          })()}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <RowActionMenu
                            actions={[
                              {
                                label: 'แก้ไขสินทรัพย์',
                                icon: Pencil,
                                onClick: () => openEditAssetModal(a, false),
                              },
                              {
                                label: 'ทำสำเนา',
                                icon: Copy,
                                onClick: () => openEditAssetModal(a, true),
                              },
                              {
                                label: 'จำหน่ายสินทรัพย์',
                                icon: Ban,
                                warning: true,
                                hidden: a.status === 'disposed',
                                onClick: async () => {
                                  if (!requireWrite(profile?.role, 'accounting')) return
                                  const { error: dispErr } = await supabase.from('company_assets').update({ status: 'disposed' }).eq('id', a.id)
                                  if (dispErr) { toast(`จำหน่ายสินทรัพย์ไม่สำเร็จ: ${dispErr.message}`); return }
                                  await loadData()
                                },
                              },
                              {
                                label: 'ลบรายการ',
                                icon: Trash2,
                                danger: true,
                                onClick: async () => {
                                  if (!requireWrite(profile?.role, 'accounting')) return
                                  // blocked by any non-cancelled DEP posting dated after purchase (conservative rule, migration 158)
                                  try {
                                    const { deleted } = await tryDeleteDocument({
                                      type: 'ASSET',
                                      id: a.id,
                                      docNo: a.asset_code,
                                      remove: async () => {
                                        const { error: delErr } = await supabase.from('company_assets').delete().eq('id', a.id)
                                        if (delErr) throw delErr
                                      },
                                    })
                                    if (deleted) await loadData()
                                  } catch (err) {
                                    toast(`ลบสินทรัพย์ไม่สำเร็จ: ${rpcErrorText(err)}`)
                                  }
                                },
                              },
                            ]}
                          />
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>

            {!loading && filteredAssets.length > 0 && (
              <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex-1 min-w-[260px]">
                  <Pagination
                    currentPage={currentPage}
                    totalItems={filteredAssets.length}
                    pageSize={pageSize}
                    onPageChange={setCurrentPage}
                    onPageSizeChange={(n) => { setPageSize(n); setCurrentPage(1) }}
                    pageSizeOptions={[20, 50, 100]}
                  />
                </div>
                <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                  รวมราคาซื้อทั้งหมด: <strong className="text-sm text-[#1E88E5] tabular-nums">{baht(totalRegisterCost)} บาท</strong>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-MENU 2: DEPRECIATION POSTING (Grouped + Period Lock + History)   */}
      {/* ==================================================================== */}
      {activeSubMenu === 'depreciation' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-sm">
              <button
                type="button"
                onClick={() => setDeprTab('calculate')}
                className={`rounded-lg px-3.5 py-1.5 font-semibold cursor-pointer ${
                  deprTab === 'calculate' ? 'bg-[var(--primary)] text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                ตารางคำนวณค่าเสื่อมราคา
              </button>
              <button
                type="button"
                onClick={() => setDeprTab('history')}
                className={`rounded-lg px-3.5 py-1.5 font-semibold cursor-pointer ${
                  deprTab === 'history' ? 'bg-[var(--primary)] text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                ประวัติการลงบัญชีค่าเสื่อมราคา ({postings.length})
              </button>
            </div>
          </div>

          {deprTab === 'calculate' ? (
            <>
              {/* Unified Period Picker + 3 KPI Stats Card */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-sm flex flex-wrap items-center justify-between gap-4 text-sm">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    ช่วงเวลาที่ต้องการคิดค่าเสื่อม
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => shiftPeriodYear(-1)}
                      className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
                      title="ปีก่อนหน้า"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <input
                      type="date"
                      value={periodStart}
                      onChange={(e) => setPeriodStart(e.target.value)}
                      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm"
                    />
                    <span className="text-slate-400">-</span>
                    <input
                      type="date"
                      value={periodEnd}
                      onChange={(e) => setPeriodEnd(e.target.value)}
                      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => shiftPeriodYear(1)}
                      className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
                      title="ปีถัดไป"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                    {isPeriodLocked && (
                      <span className="ml-2 inline-flex items-center gap-1 rounded-md bg-amber-100 text-amber-800 px-2.5 py-0.5 text-xs font-semibold">
                        <Lock className="h-3 w-3" /> ลงบัญชีแล้ว
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-6 sm:gap-10">
                  <div>
                    <div className="text-xs font-semibold text-slate-600">รวมรายการสินทรัพย์</div>
                    <div className="mt-0.5 text-xl font-light tabular-nums text-slate-800">
                      {depreciationRows.length} รายการ
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-slate-600">รวมค่าเสื่อมราคาของงวด</div>
                    <div className="mt-0.5 text-xl font-light tabular-nums text-[#00AEEF]">
                      {baht(deprTotals.periodDepr)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-slate-600">รวมราคาตามบัญชีใหม่</div>
                    <div className="mt-0.5 text-xl font-light tabular-nums text-[#00AEEF]">
                      {baht(deprTotals.nbv)}
                    </div>
                  </div>
                </div>
              </div>

              {postingMsg && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm font-semibold text-emerald-800">
                  {postingMsg}
                </div>
              )}

              {/* Clean Uniform White Depreciation Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
                <table className="w-full text-left text-sm border-collapse bg-white">
                  <thead className="erp-thead whitespace-nowrap">
                    <tr>
                      <th className="py-3 px-4">สินทรัพย์ / รหัส</th>
                      <th className="py-3 px-2.5">หมวดหมู่</th>
                      <th className="py-3 px-2.5">เริ่มใช้งาน</th>
                      <th className="py-3 px-2.5 text-right">ราคาซื้อ</th>
                      <th className="py-3 px-2.5 text-right">ค่าเสื่อมยกมา</th>
                      <th className="py-3 px-2.5 text-right">บัญชียกมา</th>
                      <th className="py-3 px-2.5 text-center">อัตรา/ปี</th>
                      <th className="py-3 px-2.5 text-center">วัน</th>
                      <th className="py-3 px-2.5 text-right">ค่าเสื่อมงวดนี้</th>
                      <th className="py-3 px-4 text-right">บัญชีใหม่ (NBV)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {depreciationRows.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="erp-empty">
                          ไม่มีรายการสินทรัพย์สำหรับคำนวณค่าเสื่อมราคา
                        </td>
                      </tr>
                    ) : (
                      depreciationRows.map(({ asset, calc }) => (
                        <tr
                          key={asset.id}
                          onClick={() => setReportAsset(asset)}
                          className="hover:bg-slate-50/60 cursor-pointer transition-colors"
                          title="คลิกเพื่อดูรายงานรายละเอียดสินทรัพย์"
                        >
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-800">{asset.asset_name}</div>
                            <div className="text-xs font-mono font-bold text-[#1E88E5]">{asset.asset_code}</div>
                          </td>
                          <td className="py-3 px-2.5 text-slate-700 whitespace-nowrap">
                            {asset.category || '-'}
                          </td>
                          <td className="py-3 px-2.5 font-mono text-slate-600 whitespace-nowrap">
                            {formatThaiDateDMY(asset.start_use_date || asset.purchase_date)}
                          </td>
                          <td className="py-3 px-2.5 text-right tabular-nums whitespace-nowrap">{baht(calc.cost)}</td>
                          <td className="py-3 px-2.5 text-right tabular-nums text-slate-500 whitespace-nowrap">
                            {baht(calc.broughtForward)}
                          </td>
                          <td className="py-3 px-2.5 text-right tabular-nums whitespace-nowrap">{baht(calc.openingNbv)}</td>
                          <td className="py-3 px-2.5 text-center tabular-nums whitespace-nowrap">
                            {asset.depreciate_enabled === false ? '0.00%' : `${Number(asset.depreciation_rate || 20).toFixed(2)}%`}
                          </td>
                          <td className="py-3 px-2.5 text-center tabular-nums text-slate-600 whitespace-nowrap">{calc.activeDays}</td>
                          <td className="py-3 px-2.5 text-right tabular-nums font-semibold text-amber-600 whitespace-nowrap">
                            {baht(calc.periodDepreciation)}
                          </td>
                          <td className="py-3 px-4 text-right tabular-nums font-semibold text-[#0077A8] whitespace-nowrap">
                            {baht(calc.netBookValue)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  {depreciationRows.length > 0 && (
                    <tfoot className="bg-white border-t border-slate-200 font-bold text-slate-800 whitespace-nowrap">
                      <tr>
                        <td colSpan={3} className="py-3 px-4 text-right">
                          รวมทั้งหมด ({depreciationRows.length} รายการ)
                        </td>
                        <td className="py-3 px-2.5 text-right tabular-nums">
                          {baht(depreciationRows.reduce((s, r) => s + r.calc.cost, 0))}
                        </td>
                        <td className="py-3 px-2.5 text-right tabular-nums text-slate-600">
                          {baht(depreciationRows.reduce((s, r) => s + r.calc.broughtForward, 0))}
                        </td>
                        <td className="py-3 px-2.5 text-right tabular-nums">
                          {baht(depreciationRows.reduce((s, r) => s + r.calc.openingNbv, 0))}
                        </td>
                        <td className="py-3 px-2.5"></td>
                        <td className="py-3 px-2.5"></td>
                        <td className="py-3 px-2.5 text-right tabular-nums text-amber-700">
                          {baht(deprTotals.periodDepr)}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums text-[#0077A8]">
                          {baht(deprTotals.nbv)}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </>
          ) : (
            /* History Tab */
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
              <table className="w-full text-left text-sm">
                <thead className="erp-thead">
                  <tr>
                    <th className="py-3 px-4">เลขที่บันทึกบัญชี</th>
                    <th className="py-3 px-3">ช่วงเวลางวด</th>
                    <th className="py-3 px-3 text-center">จำนวนสินทรัพย์</th>
                    <th className="py-3 px-3 text-right">ยอดค่าเสื่อมราคา</th>
                    <th className="py-3 px-3 text-center">สถานะ</th>
                    <th className="py-3 px-4 text-right">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {postings.length === 0 ? (
                    <tr><td colSpan={6} className="erp-empty">ยังไม่มีประวัติการบันทึกบัญชีค่าเสื่อมราคา</td></tr>
                  ) : (
                    postings.map((p) => (
                      <tr key={p.id}>
                        <td className="py-3 px-4 font-mono font-bold text-[#1E88E5]">{p.posting_no}</td>
                        <td className="py-3 px-3 font-mono">{formatThaiDateDMY(p.period_start)} - {formatThaiDateDMY(p.period_end)}</td>
                        <td className="py-3 px-3 text-center">{p.asset_count} รายการ</td>
                        <td className="py-3 px-3 text-right font-bold tabular-nums">{baht(p.total_depreciation)}</td>
                        <td className="py-3 px-3 text-center">
                          <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            p.status === 'cancelled' ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                          }`}>
                            {p.status === 'cancelled' ? 'ยกเลิกแล้ว' : 'ลงบัญชีแล้ว'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          {p.status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={async () => {
                                if (!requireWrite(profile?.role, 'accounting')) return
                                const reason = await promptDialog(
                                  'ยกเลิกงวด {subject}?\nระบบจะกลับรายการสมุดรายวันค่าเสื่อมราคาของงวดนี้ (ลงวันที่วันนี้) แล้วปลดล็อกช่วงเวลาให้ลงบัญชีใหม่ได้',
                                  { title: 'ยกเลิกงวดค่าเสื่อมราคา', confirmLabel: 'ยกเลิกงวด', cancelLabel: 'ปิด', danger: true, placeholder: 'เหตุผลการยกเลิก (บังคับ)', subject: p.posting_no }
                                )
                                if (!reason?.trim()) return
                                // reverses the approved JV too (migration 163); a status-only update left the depreciation in the ledger
                                const { error: cancelErr } = await supabase.rpc('cancel_asset_depreciation_posting', { p_posting_id: p.id, p_reason: reason.trim() })
                                if (cancelErr) { toast(`ยกเลิกงวดไม่สำเร็จ: ${rpcErrorText(cancelErr)}`); return }
                                await loadData()
                              }}
                              className="rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
                            >
                              ยกเลิกงวด
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-MENU 3: ASSET CATEGORIES (Accounting Rule Engine)                */}
      {/* ==================================================================== */}
      {activeSubMenu === 'categories' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-3 py-1 text-sm font-semibold text-slate-700 shadow-2xs">
              แสดงทั้งหมด ({categories.length})
            </span>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
            <table className="w-full min-w-[780px] text-left text-sm border-collapse">
              <thead className="erp-thead">
                <tr>
                  <th className="py-2.5 px-4">ชื่อหมวดหมู่</th>
                  <th className="py-2.5 px-3">บัญชีสินทรัพย์</th>
                  <th className="py-2.5 px-3">บัญชีที่ลงค่าเสื่อมราคา</th>
                  <th className="py-2.5 px-3">บัญชีที่ลงค่าเสื่อมราคาสะสม</th>
                  <th className="py-2.5 px-4 w-16 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {categories.map((cat) => {
                  const assetAcc = ASSET_COA_OPTIONS.find((c) => c.code === cat.asset_account_code)?.name || cat.asset_account_code
                  const deprAcc = ASSET_COA_OPTIONS.find((c) => c.code === cat.depreciation_account_code)?.name || cat.depreciation_account_code
                  const accumAcc = ASSET_COA_OPTIONS.find((c) => c.code === cat.accum_depr_account_code)?.name || cat.accum_depr_account_code
                  return (
                    <tr key={cat.id || cat.name} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800 dark:text-slate-100">{cat.name}</div>
                        <div className="text-xs text-slate-400">
                          {cat.name_en ? `${cat.name_en} · ` : ''}
                          {cat.depreciate_enabled === false ? 'ไม่คิดค่าเสื่อม' : `${cat.useful_life_years} ปี (${cat.depreciation_rate}%)`}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-slate-700">{assetAcc}</td>
                      <td className="py-3 px-3 text-slate-700">{deprAcc}</td>
                      <td className="py-3 px-3 text-slate-700">{accumAcc}</td>
                      <td className="py-3 px-4 text-right">
                        <RowActionMenu
                          actions={[
                            {
                              label: 'แก้ไขหมวดหมู่',
                              icon: Pencil,
                              onClick: () => openCategoryModal(cat),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* MODAL: BUY NEW ASSET VIA EXPENSE (สร้างค่าใช้จ่าย EXP)              */}
      {/* ==================================================================== */}
      <AssetPurchaseExpenseModal
        isOpen={showBuyAssetExpModal}
        onClose={() => setShowBuyAssetExpModal(false)}
        onSuccess={loadData}
        vendors={vendors}
        projects={projects}
        categories={categories}
      />

      {/* ==================================================================== */}
      {/* MODAL: ASSET DETAIL FORM (2-Column Header + Basic/Depr + Tracking)   */}
      {/* ==================================================================== */}
      {showRegisterModal && (
        <Modal onClose={() => setShowRegisterModal(false)} size="lg">
          <form onSubmit={handleSaveAsset} className="overflow-hidden flex flex-col max-h-[93vh] text-sm">
            {/* Top Header */}
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-4">
                <label className="h-16 w-16 rounded-xl border-2 border-dashed border-slate-300 bg-white flex flex-col items-center justify-center cursor-pointer hover:border-[#1E88E5] overflow-hidden shrink-0">
                  {imageUrl ? (
                    <img src={imageUrl} alt="Asset" className="h-full w-full object-cover" />
                  ) : (
                    <>
                      <ImageIcon className="h-5 w-5 text-slate-400" />
                      <span className="text-[9px] text-slate-400 mt-0.5">อัปโหลดรูป</span>
                    </>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0]
                      if (!f) return
                      const reader = new FileReader()
                      reader.onload = () => setImageUrl(String(reader.result || ''))
                      reader.readAsDataURL(f)
                    }}
                  />
                </label>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">{assetName || 'สินทรัพย์ใหม่'}</h3>
                  <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
                    <span className="rounded-md bg-emerald-100 text-emerald-800 px-2 py-0.5 font-semibold">ใช้งานอยู่</span>
                    <span>ระยะเวลาที่ใช้งาน: <strong>{calcMonthsUsed(startUseDate, today)} เดือน</strong></span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-5">
                <div className="text-right">
                  <div className="text-xs text-slate-400">ราคาซื้อ</div>
                  <div className="text-base font-bold tabular-nums text-slate-800">{baht(formCostNum)} บ.</div>
                </div>
                <div className="text-right">
                  <div className="text-xs text-[#1E88E5] font-semibold">มูลค่าทางบัญชี (NBV)</div>
                  <div className="text-lg font-bold tabular-nums text-[#1E88E5]">{baht(formNbvPreview)} บ.</div>
                </div>
                <button type="button" onClick={() => setShowRegisterModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer"><X className="h-5 w-5" /></button>
              </div>
            </div>

            <div className="p-5 sm:p-6 overflow-y-auto space-y-5">
              {registerMode === 'expense_purchase' && !editingAssetId && (
                <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3">
                  <label className="block font-semibold text-emerald-900 mb-1">ดึงข้อมูลจากเอกสารซื้อสินทรัพย์ (EXP)</label>
                  <SearchableSelect
                    value={selectedExpId}
                    onChange={(v) => handleSelectExpensePurchase(v)}
                    placeholder="-- เลือกเอกสาร EXP --"
                    options={assetExpenses.map((e) => ({
                      value: e.id,
                      badge: e.expense_no,
                      label: e.description,
                      subLabel: `${baht(e.subtotal || e.total_amount)} บาท`,
                    }))}
                  />
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Left Column: Basic Info & Depreciation Method */}
                <div className="lg:col-span-7 space-y-4">
                  <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                    <div className="font-bold text-slate-800 border-b border-slate-100 pb-2">ข้อมูลสินทรัพย์พื้นฐาน</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">รหัสสินทรัพย์</label>
                        <input type="text" required value={assetCode} onChange={(e) => setAssetCode(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono font-bold" />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">ชื่อสินทรัพย์ *</label>
                        <input type="text" required value={assetName} onChange={(e) => setAssetName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5" />
                      </div>
                      <div className="sm:col-span-2">
                        <CollapsibleDetailField value={description} onChange={setDescription} addLabel="เพิ่มรายละเอียดสินทรัพย์" editLabel="รายละเอียดสินทรัพย์" />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">เลขที่เอกสารอ้างอิง</label>
                        <input type="text" placeholder="EXP..." value={referenceDoc} onChange={(e) => setReferenceDoc(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono" />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">หมวดหมู่สินทรัพย์</label>
                        <SearchableSelect
                          size="sm"
                          allowCustom
                          value={categoryName}
                          onChange={(val) => {
                            setCategoryName(val)
                            const cat = categories.find((c) => c.name === val)
                            if (cat) {
                              setUsefulLifeYears(String(cat.useful_life_years))
                              setDepreciateEnabled(cat.depreciate_enabled !== false)
                            }
                          }}
                          onCustomChange={(txt) => setCategoryName(txt)}
                          options={categories.map((c) => ({ value: c.name, label: c.name }))}
                          placeholder="พิมพ์ค้นหา หรือเลือกหมวดหมู่..."
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">จำนวน</label>
                          <input type="number" step="0.01" min="0" value={quantity} onChange={(e) => setQuantity(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-right tabular-nums" />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">หน่วย</label>
                          <input type="text" value={unit} onChange={(e) => setUnit(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
                        </div>
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">วันที่ซื้อ</label>
                        <input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5" />
                      </div>
                    </div>
                  </div>

                  {/* Depreciation Method */}
                  <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/40">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <span className="font-bold text-slate-800">วิธีการคำนวณค่าเสื่อมราคาทางบัญชี</span>
                      <label className="flex items-center gap-1.5 font-semibold text-[#1E88E5] cursor-pointer">
                        <input type="checkbox" checked={depreciateEnabled} onChange={(e) => setDepreciateEnabled(e.target.checked)} className="h-3.5 w-3.5 rounded" />
                        <span>คิดค่าเสื่อมราคาสินทรัพย์นี้</span>
                      </label>
                    </div>
                    {editingAssetId && hasActivePostings && (
                      <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-800 flex items-center gap-1.5">
                        <Lock className="h-3.5 w-3.5 shrink-0" /> ล็อกราคาซื้อและวันที่เริ่มใช้งานเนื่องจากมีงวดค่าเสื่อมราคาที่ลงบัญชีแล้ว
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">วันที่เริ่มต้นใช้งาน</label>
                        <input type="date" disabled={Boolean(editingAssetId && hasActivePostings)} value={startUseDate} onChange={(e) => setStartUseDate(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 disabled:bg-slate-100" />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">ราคาซื้อ (ก่อน VAT)</label>
                        <CurrencyInput disabled={Boolean(editingAssetId && hasActivePostings)} value={purchaseCost} onChange={setPurchaseCost} placeholder="0.00" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-right font-bold tabular-nums disabled:bg-slate-100" />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">มูลค่าซาก (บาท)</label>
                        <CurrencyInput disabled={!depreciateEnabled} value={salvageValue} onChange={setSalvageValue} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-right tabular-nums disabled:bg-slate-100" />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-500 mb-1">มูลค่าที่คิดค่าเสื่อม (อัตโนมัติ)</label>
                        <input type="text" readOnly value={baht(formDepreciableBase)} className="w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-right tabular-nums font-semibold" />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">อายุการใช้งานทางบัญชี (ปี)</label>
                        <input type="number" step="1" min="1" disabled={!depreciateEnabled} value={usefulLifeYears} onChange={(e) => setUsefulLifeYears(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-right tabular-nums disabled:bg-slate-100" />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block font-semibold text-slate-500 mb-1">% ต่อปี</label>
                          <input type="text" readOnly value={`${formRatePct}%`} className="w-full rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1.5 text-right tabular-nums" />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-500 mb-1">ค่าเสื่อม/ปี</label>
                          <input type="text" readOnly value={baht(formAnnualDepr)} className="w-full rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1.5 text-right tabular-nums" />
                        </div>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-200 space-y-2">
                      <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                        <input type="checkbox" disabled={!depreciateEnabled} checked={hasBroughtForward} onChange={(e) => setHasBroughtForward(e.target.checked)} className="h-3.5 w-3.5 rounded" />
                        <span>สินทรัพย์นี้มีค่าเสื่อมสะสมยกมา</span>
                      </label>
                      {hasBroughtForward && depreciateEnabled && (
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block font-semibold text-slate-600 mb-1">ยอดค่าเสื่อมสะสมยกมา</label>
                            <CurrencyInput value={broughtForwardDepr} onChange={setBroughtForwardDepr} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-right tabular-nums" />
                          </div>
                          <div>
                            <label className="block font-semibold text-slate-600 mb-1">วันที่ยกมา</label>
                            <input type="date" value={broughtForwardDate} onChange={(e) => setBroughtForwardDate(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5" />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right Column: Asset Tracking & Attachments */}
                <div className="lg:col-span-5 space-y-4">
                  <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                    <div className="font-bold text-slate-800 border-b border-slate-100 pb-2">ข้อมูลการติดตามสินทรัพย์</div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">ชื่อผู้จำหน่าย</label>
                      <input type="text" value={vendorName} onChange={(e) => setVendorName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5" />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">หมายเลขซีเรียล (Serial Number)</label>
                      <input type="text" value={serialNo} onChange={(e) => setSerialNo(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono" />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">วันหมดอายุประกัน</label>
                      <input type="date" value={warrantyExpiry} onChange={(e) => setWarrantyExpiry(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5" />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">ที่ตั้งสินทรัพย์ (Location)</label>
                      <input type="text" placeholder="เช่น สำนักงานใหญ่ / คลังสินค้า" value={location} onChange={(e) => setLocation(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5" />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">ผู้ใช้งาน (Custodian)</label>
                      <input type="text" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5" />
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                    <div className="font-bold text-slate-800 border-b border-slate-100 pb-2">โน้ตและเอกสารแนบ</div>
                    <CollapsibleDetailField value={notes} onChange={setNotes} addLabel="เพิ่มหมายเหตุ" editLabel="หมายเหตุ" placeholder="หมายเหตุเพิ่มเติม (ใบรับประกัน / คู่มือ)..." rows={3} />
                    <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 cursor-pointer hover:border-[#1E88E5]">
                      <Upload className="h-4 w-4 text-[#1E88E5]" />
                      <span className="font-semibold text-slate-700">แนบเอกสาร/รูปภาพ ({attachments.length})</span>
                      <input
                        type="file"
                        multiple
                        className="hidden"
                        onChange={async (e) => {
                          const files = Array.from(e.target.files || [])
                          for (const f of files) {
                            try {
                              const r = await uploadFile(f, 'delivery-notes')
                              setAttachments((p) => [...p, { name: f.name, url: r?.r2Key || f.name }])
                            } catch (err) {
                              toast(`${f.name}: ${err.message}`, 'error')
                            }
                          }
                        }}
                      />
                    </label>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2 shrink-0">
              <button type="button" onClick={() => setShowRegisterModal(false)} className="rounded-lg border border-slate-200 bg-white px-4 py-2 font-semibold text-slate-600 cursor-pointer">ปิดหน้าต่าง</button>
              <button type="submit" disabled={savingAsset} className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-5 py-2 font-semibold text-white cursor-pointer disabled:opacity-50">
                {savingAsset ? 'กำลังบันทึก...' : 'บันทึกเอกสาร'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ==================================================================== */}
      {/* MODAL: ASSET CATEGORY SETUP                                          */}
      {/* ==================================================================== */}
      {showCatModal && (
        <Modal onClose={() => setShowCatModal(false)} size="sm">
          <form onSubmit={handleSaveCategory} className="overflow-hidden text-sm">
            <div className="px-6 pt-5 pb-3 flex items-start justify-between">
              <div>
                <h3 className="font-bold text-[#0077A8] text-base">
                  {editingCatId ? 'แก้ไขหมวดหมู่สินทรัพย์' : 'สร้างหมวดหมู่สินทรัพย์'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">รายละเอียดหมวดหมู่สินทรัพย์</p>
              </div>
              <button type="button" onClick={() => setShowCatModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="px-6 py-3 space-y-3">
              <div className="grid grid-cols-12 items-center gap-3">
                <label className="col-span-5 font-semibold text-slate-700">ชื่อหมวดหมู่:</label>
                <input
                  type="text"
                  required
                  value={catNameTh}
                  onChange={(e) => setCatNameTh(e.target.value)}
                  className="col-span-7 rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-[#00AEEF] outline-none"
                />
              </div>

              <div className="grid grid-cols-12 items-center gap-3">
                <label className="col-span-5 font-semibold text-slate-700">ชื่อหมวดหมู่(EN):</label>
                <input
                  type="text"
                  value={catNameEn}
                  onChange={(e) => setCatNameEn(e.target.value)}
                  className="col-span-7 rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-[#00AEEF] outline-none"
                />
              </div>

              <div className="grid grid-cols-12 items-center gap-3">
                <div className="col-span-5" />
                <label className="col-span-7 inline-flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={catDeprEnabled}
                    onChange={(e) => setCatDeprEnabled(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#00AEEF]"
                  />
                  <span>คิดค่าเสื่อมราคาสินทรัพย์นี้</span>
                </label>
              </div>

              <div className="grid grid-cols-12 items-center gap-3">
                <label className="col-span-5 font-semibold text-slate-700">อายุการใช้งานทางบัญชี (ปี):</label>
                <input
                  type="number"
                  step="0.5"
                  min="1"
                  disabled={!catDeprEnabled}
                  value={catYears}
                  onChange={(e) => setCatYears(e.target.value)}
                  placeholder="กรุณาระบุอายุการใช้งานทางบัญชี (ปี)"
                  className="col-span-7 rounded-md border border-slate-300 px-3 py-1.5 text-sm disabled:bg-slate-100 focus:border-[#00AEEF] outline-none"
                />
              </div>

              <div className="grid grid-cols-12 items-center gap-3">
                <label className="col-span-5 font-semibold text-slate-700">คำนวณค่าเสื่อมต่อปี (%):</label>
                <input
                  type="text"
                  readOnly
                  value={catDeprEnabled ? `${(100 / Math.max(0.5, Number(catYears) || 5)).toFixed(2)}%` : '0.00%'}
                  className="col-span-7 rounded-md border border-slate-200 bg-slate-100 px-3 py-1.5 text-sm font-semibold text-slate-700"
                />
              </div>

              <div className="border-t border-slate-200 pt-3 space-y-3">
                <div className="grid grid-cols-12 items-center gap-3">
                  <label className="col-span-5 font-semibold text-slate-700 inline-flex items-center gap-1">
                    <span>บัญชีสินทรัพย์:</span>
                    <Info className="h-3.5 w-3.5 text-[#00AEEF]" />
                  </label>
                  <select
                    value={catAssetAcc}
                    onChange={(e) => setCatAssetAcc(e.target.value)}
                    className="col-span-7 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-[#00AEEF] outline-none"
                  >
                    {ASSET_COA_OPTIONS.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                  </select>
                </div>

                <div className="grid grid-cols-12 items-center gap-3">
                  <label className="col-span-5 font-semibold text-slate-700 inline-flex items-center gap-1">
                    <span>บัญชีค่าเสื่อมราคา:</span>
                    <Info className="h-3.5 w-3.5 text-[#00AEEF]" />
                  </label>
                  <select
                    value={catDeprAcc}
                    onChange={(e) => setCatDeprAcc(e.target.value)}
                    className="col-span-7 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-[#00AEEF] outline-none"
                  >
                    {ASSET_COA_OPTIONS.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                  </select>
                </div>

                <div className="grid grid-cols-12 items-center gap-3">
                  <label className="col-span-5 font-semibold text-slate-700 inline-flex items-center gap-1">
                    <span>บัญชีค่าเสื่อมราคาสะสม:</span>
                    <Info className="h-3.5 w-3.5 text-[#00AEEF]" />
                  </label>
                  <select
                    value={catAccumAcc}
                    onChange={(e) => setCatAccumAcc(e.target.value)}
                    className="col-span-7 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-[#00AEEF] outline-none"
                  >
                    {ASSET_COA_OPTIONS.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                  </select>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 bg-white flex justify-center gap-3">
              <button
                type="button"
                onClick={() => setShowCatModal(false)}
                className="rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-6 py-1.5 font-semibold text-slate-600 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-6 py-1.5 font-semibold text-white cursor-pointer"
              >
                บันทึกและปิด
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ==================================================================== */}
      {/* MODAL: DETAILED ASSET & DEPRECIATION REPORT                          */}
      {/* ==================================================================== */}
      {reportAsset && (() => {
        const repCalc = computePeriodDepreciation(reportAsset, periodStart, periodEnd)
        const repStatus = ASSET_STATUS_META[reportAsset.status] || ASSET_STATUS_META.in_use
        const RepStatusIcon = repStatus.Icon
        const monthsUsed = calcMonthsUsed(reportAsset.start_use_date || reportAsset.purchase_date, today)
        return (
          <Modal onClose={() => setReportAsset(null)} size="lg" className="overflow-hidden flex flex-col max-h-[93vh] text-sm">
              {/* Report Header */}
              <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3">
                  <span className="h-10 w-10 rounded-xl bg-[#E3F2FD] text-[#1E88E5] flex items-center justify-center shrink-0">
                    <FileText className="h-5 w-5" />
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-slate-900 text-base">รายงานรายละเอียดสินทรัพย์และค่าเสื่อมราคา</h3>
                      <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold border ${repStatus.pill}`}>
                        <RepStatusIcon className={`h-3 w-3 ${repStatus.iconColor}`} />
                        {repStatus.label}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 font-mono mt-0.5">
                      รหัสสินทรัพย์: <strong className="text-[#1E88E5]">{reportAsset.asset_code}</strong> · ระยะเวลาใช้งาน {monthsUsed} เดือน
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => printElement(e.currentTarget.closest('[role="dialog"]'), `รายงานสินทรัพย์ ${reportAsset.asset_code || ''}`)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 font-semibold text-slate-700 cursor-pointer"
                  >
                    <Printer className="h-3.5 w-3.5 text-[#1E88E5]" />
                    <span>พิมพ์รายงาน</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = reportAsset
                      setReportAsset(null)
                      openEditAssetModal(target)
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-3.5 py-1.5 font-semibold text-white cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>แก้ไขข้อมูล</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportAsset(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>

              {/* Report Body */}
              <div className="p-6 overflow-y-auto space-y-5">
                {/* 4 KPI Summary Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                    <div className="text-xs text-slate-500 font-semibold">ราคาซื้อ (Cost)</div>
                    <div className="mt-1 text-base font-bold tabular-nums text-slate-900">{baht(repCalc.cost)} บ.</div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                    <div className="text-xs text-slate-500 font-semibold">ค่าเสื่อมสะสมยกมา</div>
                    <div className="mt-1 text-base font-bold tabular-nums text-slate-700">{baht(repCalc.broughtForward)} บ.</div>
                  </div>
                  <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3">
                    <div className="text-xs text-amber-700 font-semibold">ค่าเสื่อมราคาของงวด</div>
                    <div className="mt-1 text-base font-bold tabular-nums text-amber-700">{baht(repCalc.periodDepreciation)} บ.</div>
                  </div>
                  <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-3">
                    <div className="text-xs text-[#0077A8] font-semibold">มูลค่าทางบัญชีใหม่ (NBV)</div>
                    <div className="mt-1 text-base font-bold tabular-nums text-[#0077A8]">{baht(repCalc.netBookValue)} บ.</div>
                  </div>
                </div>

                {/* 2-Column Formal Asset Info */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                    <div className="font-bold text-slate-800 border-b border-slate-100 pb-2">ข้อมูลสินทรัพย์และผังบัญชี</div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">ชื่อสินทรัพย์:</span><strong className="text-right text-slate-800">{reportAsset.asset_name}</strong></div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">หมวดหมู่:</span><span className="font-medium text-slate-800">{reportAsset.category || '-'}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">วันที่ซื้อ / เริ่มใช้งาน:</span><span className="font-mono">{formatThaiDateDMY(reportAsset.purchase_date)} / {formatThaiDateDMY(reportAsset.start_use_date || reportAsset.purchase_date)}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">อายุการใช้งาน / อัตรา:</span><span>{reportAsset.useful_life_years || 5} ปี ({Number(reportAsset.depreciation_rate || 20).toFixed(2)}% ต่อปี)</span></div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">มูลค่าซาก:</span><span className="tabular-nums">{baht(reportAsset.salvage_value ?? 1)} บาท</span></div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">บัญชีสินทรัพย์ / ค่าเสื่อม / สะสม:</span><span className="font-mono text-[#1E88E5]">{reportAsset.asset_account_code || '1520-01'} / {reportAsset.depreciation_account_code || '5240-01'} / {reportAsset.accum_depr_account_code || '1590-01'}</span></div>
                  </div>

                  <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                    <div className="font-bold text-slate-800 border-b border-slate-100 pb-2">ข้อมูลการติดตามและผู้รับผิดชอบ</div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">ผู้จำหน่าย:</span><span className="text-right text-slate-800">{reportAsset.vendor_name || '-'}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">หมายเลขซีเรียล (S/N):</span><span className="font-mono">{reportAsset.serial_no || '-'}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">ที่ตั้งสินทรัพย์:</span><span>{reportAsset.location || '-'}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">ผู้ใช้งาน / ผู้รับผิดชอบ:</span><span>{reportAsset.assigned_to || '-'}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">วันหมดอายุประกัน:</span><span className="font-mono">{reportAsset.warranty_expiry_date ? formatThaiDateDMY(reportAsset.warranty_expiry_date) : '-'}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">รายละเอียด / หมายเหตุ:</span><span className="text-right text-slate-600">{reportAsset.description || reportAsset.notes || '-'}</span></div>
                  </div>
                </div>

                {/* Period Calculation Breakdown */}
                <div className="rounded-xl border border-slate-200 overflow-hidden">
                  <div className="bg-[#00AEEF] text-white px-4 py-2.5 font-semibold flex justify-between items-center">
                    <span>ตารางสรุปการคำนวณค่าเสื่อมราคาประจำงวด</span>
                    <span className="font-mono text-xs">{formatThaiDateDMY(periodStart)} - {formatThaiDateDMY(periodEnd)}</span>
                  </div>
                  <table className="w-full text-left text-sm">
                    <thead className="erp-thead">
                      <tr>
                        <th className="py-2.5 px-4">จำนวนวันคิดค่าเสื่อม</th>
                        <th className="py-2.5 px-3 text-right">ราคาซื้อ</th>
                        <th className="py-2.5 px-3 text-right">ค่าเสื่อมสะสมยกมา</th>
                        <th className="py-2.5 px-3 text-right">ราคาตามบัญชียกมา</th>
                        <th className="py-2.5 px-3 text-right">ค่าเสื่อมราคาของงวด</th>
                        <th className="py-2.5 px-4 text-right">ราคาตามบัญชีใหม่ (NBV)</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="py-3 px-4 font-bold tabular-nums">{repCalc.activeDays} วัน</td>
                        <td className="py-3 px-3 text-right tabular-nums">{baht(repCalc.cost)}</td>
                        <td className="py-3 px-3 text-right tabular-nums text-slate-500">{baht(repCalc.broughtForward)}</td>
                        <td className="py-3 px-3 text-right tabular-nums">{baht(repCalc.openingNbv)}</td>
                        <td className="py-3 px-3 text-right tabular-nums font-bold text-amber-600">{baht(repCalc.periodDepreciation)}</td>
                        <td className="py-3 px-4 text-right tabular-nums font-bold text-[#0077A8]">{baht(repCalc.netBookValue)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
          </Modal>
        )
      })()}
    </div>
  )
}
