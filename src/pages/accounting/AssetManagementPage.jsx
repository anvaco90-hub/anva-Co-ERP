import { printElement } from '../../lib/printElement'
import { rowClick } from '../../lib/rowClick'
import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import { toast } from '../../lib/toast'
import { confirmDialog, promptDialog } from '../../lib/confirmDialog'
import { tryDeleteDocument } from '../../lib/deleteFlow'
import { approveJournalEntry } from '../../lib/journalGuards'
import { rpcErrorText } from '../../lib/rpcErrors'
import { useState, useEffect, useCallback, useMemo } from 'react'
import { localToday } from '../../lib/dates'
import { supabase, fetchAll } from '../../lib/supabase'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import { fetchUnifiedVendors } from '../../lib/contactsSync'
import { baht } from '../../lib/projects'
import { exportToCSV, formatThaiDate } from '../../lib/accounting'
import { ACCEPT_IMAGES, discardUnusedFile, uploadFile } from '../../lib/files'
import R2Image from '../../components/R2Image'
import CurrencyInput from '../../components/CurrencyInput'
import Pagination from '../../components/Pagination'
import RowActionMenu from '../../components/common/RowActionMenu'
import StatusPillMenu from '../../components/common/StatusPillMenu'
import SearchableSelect from '../../components/SearchableSelect'
import AssetPurchaseExpenseModal from './AssetPurchaseExpenseModal'
import AssetDisposalModal from './AssetDisposalModal'
import {
  ASSET_STATUS,
  DEFAULT_ASSET_CATEGORIES,
  generateAssetCode,
  calcMonthsUsed,
  canRepostPeriod,
  computePeriodDepreciation,
  buildDepreciationCsvRows,
  buildDepreciationJournalLines,
  assetPostings,
  computeReportFigures,
} from '../../lib/assetManagementUtils'
import {
  Landmark,
  Plus,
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
import Button from '../../components/common/Button'
import PageHeader from '../../components/common/PageHeader'
import StatusBadge from '../../components/common/StatusBadge'
import StatusTabs from '../../components/common/StatusTabs'
import TableState from '../../components/common/TableState'
import { nextJournalNo } from '../../lib/journalNo'

const ASSET_STATUS_META = {
  in_use: { ...ASSET_STATUS.in_use, Icon: CheckCircle2 },
  disposed: { ...ASSET_STATUS.disposed, Icon: Tag },
  inactive: { ...ASSET_STATUS.inactive, Icon: Ban },
}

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
  const [coaAccounts, setCoaAccounts] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [formError, setFormError] = useState('') // of whichever dialog is open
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
  const [disposingAsset, setDisposingAsset] = useState(null)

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
  const [uploadingImage, setUploadingImage] = useState(false)
  const [attachments, setAttachments] = useState([])
  const [savingAsset, setSavingAsset] = useState(false)

  // Category Modal
  const [showCatModal, setShowCatModal] = useState(false)
  useEffect(() => { setFormError('') }, [showRegisterModal, showCatModal])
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
      const [assetRes, expRes, catRes, postRes, venList, prjRes, coaRes] = await Promise.all([
        fetchAll(() => supabase.from('company_assets').select('*').order('created_at', { ascending: false })),
        fetchAll(() => supabase
          .from('expenses')
          .select('id, expense_no, expense_date, description, subtotal, total_amount, is_asset')
          .eq('is_asset', true)
          .neq('status', 'ยกเลิก')
          .order('expense_date', { ascending: false })),
        supabase
          .from('asset_categories')
          .select('*')
          .order('created_at', { ascending: true }),
        fetchAll(() => supabase
          .from('asset_depreciation_postings')
          .select('*')
          .order('period_end', { ascending: false })),
        fetchUnifiedVendors().catch(() => []),
        supabase.from('projects').select('id, project_code, project_name').order('project_code'),
        fetchAll(() => supabase.from('chart_of_accounts').select('id, account_code, account_name_th, account_category').eq('is_active', true).order('account_code')),
      ])

      setLoadError(loadErrorOf(assetRes, expRes, catRes, postRes, prjRes, coaRes))
      setCoaAccounts(coaRes.data || [])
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

  // a code saved earlier but missing from the chart stays visible, so it can be seen and replaced
  const coaOptions = useMemo(() => {
    // 15xx fixed assets and accumulated depreciation, 52xx expenses
    const known = coaAccounts.filter((a) => /^(15|52)/.test(a.account_code)).map((a) => ({ code: a.account_code, name: `${a.account_code} ${a.account_name_th || ''}`.trim() }))
    const saved = [catAssetAcc, catDeprAcc, catAccumAcc].filter((code, i, all) => code && all.indexOf(code) === i && !known.some((k) => k.code === code))
    return [...known, ...saved.map((code) => ({ code, name: `${code} (ไม่มีในผังบัญชี)` }))]
  }, [coaAccounts, catAssetAcc, catDeprAcc, catAccumAcc])

  // posted depreciation is worked out from these figures again on disposal, so they are locked (also in the DB, 207 and 208)
  const editingAsset = editingAssetId && assets.find((a) => a.id === editingAssetId)
  const figuresLocked = Boolean(editingAsset && (editingAsset.disposal_journal_entry_id || assetPostings(editingAsset, postings).length))
  const editingStatus = ASSET_STATUS[editingAsset?.status] || ASSET_STATUS.in_use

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
    setFormError('')
    setSavingAsset(true)
    try {
      const catObj = categories.find((c) => c.name === categoryName) || categories[0]
      const yearsNum = Math.max(0.1, Number(usefulLifeYears) || catObj?.useful_life_years || 5)
      const payload = {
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
        ...(figuresLocked ? {} : {
          asset_account_code: catObj?.asset_account_code || '1520-01',
          depreciation_account_code: catObj?.depreciation_account_code || '5240-01',
          accum_depr_account_code: catObj?.accum_depr_account_code || '1590-01',
        }),
        ...(editingAssetId ? {} : { status: 'in_use' }), // an edit must not bring a disposed asset back
      }

      const { error: saveErr } = editingAssetId
        ? await supabase.from('company_assets').update(payload).eq('id', editingAssetId)
        : await supabase.from('company_assets').insert(payload)
      if (saveErr) throw saveErr

      discardUnusedFile('company_assets', assets.find((a) => a.id === editingAssetId)?.image_url, imageUrl)
      setShowRegisterModal(false)
      resetAssetForm()
      await loadData()
    } catch (err) {
      setFormError(err.message || 'บันทึกสินทรัพย์ไม่สำเร็จ')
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
      brought_forward_date: hasBroughtForward ? broughtForwardDate : null,
      start_use_date: startUseDate,
      depreciate_enabled: depreciateEnabled,
      status: editingStatus.value,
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
      if (catErr) { setFormError(`บันทึกหมวดสินทรัพย์ไม่สำเร็จ: ${catErr.message}`); return }
      setCategories((prev) => prev.map((c) => (c.id === editingCatId ? { ...c, ...row } : c)))
    } else if (editingCatId) {
      setCategories((prev) => prev.map((c) => (c.id === editingCatId ? { ...c, ...row } : c)))
    } else {
      const { data, error } = await supabase.from('asset_categories').insert(row).select().single()
      if (!error && data) setCategories((prev) => [...prev, data])
      else {
        setCategories((prev) => [...prev, { id: `local-${Date.now()}`, ...row }])
        toast(`หมวด ${row.name} ยังไม่ลงฐานข้อมูล ใช้ได้จนกว่าจะรีเฟรชหน้า: ${error?.message || 'ไม่ทราบสาเหตุ'}`, 'error')
      }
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

  const setAssetStatus = async (asset, status) => {
    if (!requireWrite(profile?.role, 'accounting')) return
    if (status === (asset.status || 'in_use')) return
    if (status === 'disposed') return setDisposingAsset(asset)
    if (asset.disposal_journal_entry_id) {
      const reason = await promptDialog(
        'ยกเลิกการจำหน่าย {subject}?\nระบบจะกลับรายการสมุดรายวันการจำหน่าย (ลงวันที่วันนี้) แล้วเปลี่ยนสถานะเป็นใช้งานอยู่',
        { title: 'ยกเลิกการจำหน่าย', confirmLabel: 'ยกเลิกการจำหน่าย', cancelLabel: 'ปิด', danger: true, placeholder: 'เหตุผลการยกเลิก (บังคับ)', subject: asset.asset_code }
      )
      if (!reason?.trim()) return
      const { error: cancelErr } = await supabase.rpc('cancel_asset_disposal', { p_asset_id: asset.id, p_reason: reason.trim() })
      if (cancelErr) return toast(`ยกเลิกการจำหน่ายไม่สำเร็จ: ${rpcErrorText(cancelErr)}`, 'error')
      return loadData()
    }
    const { error } = await supabase.from('company_assets').update({ status }).eq('id', asset.id)
    if (error) return toast(`เปลี่ยนสถานะไม่สำเร็จ: ${error.message}`, 'error')
    setAssets((prev) => prev.map((x) => (x.id === asset.id ? { ...x, status } : x)))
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
      const { data: freshAssets, error: assetErr } = await fetchAll(() => supabase.from('company_assets').select('id, status'))
      if (assetErr) throw assetErr
      const liveIds = new Set(freshAssets.filter((a) => a.status !== 'disposed').map((a) => a.id))
      if (depreciationRows.some((r) => !liveIds.has(r.asset.id))) {
        await loadData()
        throw new Error('มีสินทรัพย์ถูกจำหน่ายหรือลบไปแล้ว ยังไม่ได้บันทึก กรุณาตรวจยอดใหม่แล้วบันทึกอีกครั้ง')
      }
      const totalDepr = Math.round(deprTotals.periodDepr * 100) / 100
      const jvLines = buildDepreciationJournalLines(depreciationRows)
      const codes = [...new Set(jvLines.map((l) => l.code))]
      const { data: coaRows, error: coaErr } = await supabase
        .from('chart_of_accounts')
        .select('id, account_code')
        .in('account_code', codes)
      if (coaErr) throw coaErr
      const coaMap = (coaRows || []).reduce((acc, c) => ({ ...acc, [c.account_code]: c.id }), {})
      const missingCodes = codes.filter((code) => !coaMap[code])
      if (missingCodes.length) {
        throw new Error(`ไม่พบบัญชี ${missingCodes.join(', ')} ในผังบัญชี จึงยังไม่บันทึกค่าเสื่อมราคา กรุณาเพิ่มบัญชี หรือแก้บัญชีในหมวดแล้วบันทึกสินทรัพย์ใหม่`)
      }
      const jvNo = await nextJournalNo('DEP', periodEnd, supabase)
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
      const { error: linesErr } = await supabase.from('journal_entry_lines').insert(
        jvLines.map((l) => ({
          journal_entry_id: jvRow.id,
          account_id: coaMap[l.code],
          debit: l.debit,
          credit: l.credit,
          line_description: l.debit > 0
            ? `ค่าเสื่อมราคาสินทรัพย์ (${depreciationRows.length} รายการ)`
            : `ค่าเสื่อมราคาสะสม (${periodStart} - ${periodEnd})`,
        }))
      )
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

      await approveJournalEntry(supabase, jvRow.id, profile?.id).catch((approveErr) => {
        throw new Error(`บันทึกงวดค่าเสื่อม ${jvNo} แล้ว แต่อนุมัติรายการบัญชีไม่สำเร็จ: ${approveErr.message} (ห้ามบันทึกซ้ำ ให้อนุมัติ JV เอง)`)
      })

      setPostingMsg(`บันทึกบัญชีค่าเสื่อมราคาเลขที่ ${jvNo} ยอด ${baht(totalDepr)} บาท ลงสมุดรายวันเรียบร้อยแล้ว`)
      await loadData()
    } catch (err) {
      toast(err.message || 'บันทึกบัญชีค่าเสื่อมราคาไม่สำเร็จ')
    } finally {
      setPostingDepr(false)
    }
  }

  return (
    <div className="space-y-3">
      {/* Formal Enterprise Header + Unified Action Bar + 3-Submodule Tabs */}
      <PageHeader
        icon={Landmark}
        title="จัดการสินทรัพย์ (Assets)"
        subtitle="ทะเบียนสินทรัพย์ถาวร หมวดหมู่และผังบัญชี และบันทึกค่าเสื่อมราคา"
        actions={<>
          {/* Unified Top-Right Action Bar */}
          {activeSubMenu === 'register' && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                icon={<Download className="h-4 w-4" />}
                onClick={() => {
                  const rows = filteredAssets.map((a, idx) => {
                    const calc = computePeriodDepreciation(a, a.start_use_date || a.purchase_date || today, today)
                    return {
                      ลำดับ: idx + 1,
                      รหัสสินทรัพย์: a.asset_code,
                      ชื่อสินทรัพย์: a.asset_name,
                      หมวดหมู่สินทรัพย์: a.category,
                      วันที่เริ่มใช้งาน: formatThaiDate(a.start_use_date || a.purchase_date),
                      ราคาซื้อ: Number(a.purchase_cost || 0),
                      มูลค่าทางบัญชี: calc.netBookValue,
                      สถานะสินทรัพย์: (ASSET_STATUS[a.status] || ASSET_STATUS.in_use).label,
                    }
                  })
                  exportToCSV(`Assets_${today}`, rows)
                }}
              >
                ดาวน์โหลด
              </Button>

              <div className="relative">
                <Button size="sm" icon={<Plus className="h-4 w-4" />} aria-haspopup="menu" aria-expanded={showAddMenu} onClick={() => setShowAddMenu((v) => !v)}>
                  <span className="inline-flex items-center gap-1.5">เพิ่มสินทรัพย์ <ChevronDown className="h-3.5 w-3.5 opacity-85" /></span>
                </Button>
                {showAddMenu && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setShowAddMenu(false)} />
                    <div className="absolute right-0 mt-1.5 w-56 rounded-xl border border-slate-200 bg-white shadow-xl py-1.5 z-40 text-sm dark:border-slate-700 dark:bg-slate-900">
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddMenu(false)
                          if (requireWrite(profile?.role, 'accounting')) setShowBuyAssetExpModal(true)
                        }}
                        className="w-full text-left px-3.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold text-slate-800 dark:text-slate-100 cursor-pointer flex items-center gap-2"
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
                        className="w-full text-left px-3.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold text-slate-800 dark:text-slate-100 cursor-pointer flex items-center gap-2"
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
              <Button size="sm" variant="secondary" icon={<Download className="h-4 w-4" />} onClick={() => exportToCSV(`Depreciation_${periodStart}_${periodEnd}`, buildDepreciationCsvRows(depreciationRows, periodStart, periodEnd))}>ดาวน์โหลดเป็น Excel</Button>
              <Button size="sm" loading={postingDepr} disabled={isPeriodLocked} icon={isPeriodLocked ? <Lock className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />} onClick={handlePostDepreciationGL}>
                {isPeriodLocked ? 'งวดนี้ลงบัญชีแล้ว' : postingDepr ? 'กำลังลงบัญชี...' : 'บันทึกบัญชีค่าเสื่อมราคา'}
              </Button>
            </div>
          )}

          {activeSubMenu === 'categories' && (
            <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => openCategoryModal(null)}>เพิ่มหมวดหมู่สินทรัพย์</Button>
          )}
        </>}
      />

      {/* Formal 3-Submodule Navigation Bar */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2">
        <StatusTabs
          ariaLabel="เมนูย่อยสินทรัพย์"
          value={activeSubMenu}
          onChange={setActiveSubMenu}
          items={[
            { key: 'register', label: 'รายการสินทรัพย์ (Asset Register)', count: assets.length },
            { key: 'depreciation', label: 'บันทึกค่าเสื่อมราคา', count: postings.length },
            { key: 'categories', label: 'ตั้งค่าหมวดหมู่สินทรัพย์', count: categories.length },
          ]}
        />
      </div>

      <LoadError error={loadError} onRetry={loadData} loading={loading} />

      {/* ==================================================================== */}
      {/* SUB-MENU 1: ASSET REGISTER                                           */}
      {/* ==================================================================== */}
      {activeSubMenu === 'register' && (
        <div className="space-y-3">
          {/* Formal Summary KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 shadow-sm">
              <div className="text-xs font-semibold text-slate-500">สินทรัพย์ในทะเบียน</div>
              <div className="mt-0.5 text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                {filteredAssets.length} <span className="text-sm font-normal text-slate-500">รายการ</span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 shadow-sm">
              <div className="text-xs font-semibold text-slate-500">ราคาซื้อรวม (Cost)</div>
              <div className="mt-0.5 text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                {baht(totalRegisterCost)} <span className="text-sm font-normal text-slate-500">บาท</span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 shadow-sm">
              <div className="text-xs font-semibold text-slate-500">มูลค่าทางบัญชีสุทธิ (NBV)</div>
              <div className="mt-0.5 text-lg font-bold tabular-nums text-[#1E88E5]">
                {baht(deprTotals.nbv)} <span className="text-sm font-normal text-slate-500">บาท</span>
              </div>
            </div>
          </div>

          {/* Top Toolbar */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 flex flex-wrap items-center justify-between gap-2 text-sm">
            <StatusTabs
              value={statusFilter}
              onChange={(v) => { setStatusFilter(v); setCurrentPage(1) }}
              items={[
                { key: 'ALL', label: 'ทั้งหมด', count: assets.length },
                ...Object.values(ASSET_STATUS_META).map((m) => ({
                  key: m.value,
                  label: m.label,
                  count: assets.filter((a) => (a.status || 'in_use') === m.value).length,
                  tone: m.tone,
                })),
              ]}
            />
            <div className="flex flex-wrap items-center gap-2">
              <input type="date" aria-label="เริ่มใช้งานตั้งแต่วันที่" title="ตั้งแต่วันที่" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setCurrentPage(1) }} className="erp-field !h-9 !w-auto" />
              <span className="text-slate-400">-</span>
              <input type="date" aria-label="เริ่มใช้งานถึงวันที่" title="ถึงวันที่" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setCurrentPage(1) }} className="erp-field !h-9 !w-auto" />
              <div className="relative w-full sm:w-64">
                <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="ค้นหารหัส, ชื่อ, ผู้จำหน่าย, ซีเรียล..."
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setCurrentPage(1) }}
                  className="erp-field !h-9 !pl-9"
                />
              </div>
            </div>
          </div>

          {/* Register Data Table */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="erp-thead">
                <tr>
                  <th className="py-2 px-3 w-12 text-center">รูป</th>
                  <th className="py-2 px-3 min-w-[200px]">
                    <button
                      type="button"
                      onClick={() => setSortAsc((v) => !v)}
                      className="inline-flex items-center gap-1 hover:text-[#1E88E5] cursor-pointer"
                    >
                      <span>ชื่อสินทรัพย์ / รหัส</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-2 px-3">หมวดหมู่สินทรัพย์</th>
                  <th className="py-2 px-3 whitespace-nowrap">วันที่เริ่มใช้งาน</th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">ราคาซื้อ</th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">
                    <span className="inline-flex items-center gap-1" title="ราคาซื้อ - ค่าเสื่อมราคาสะสม">
                      <span>มูลค่าทางบัญชี (NBV)</span>
                      <Info className="h-3 w-3 text-[#1E88E5]" />
                    </span>
                  </th>
                  <th className="py-2 px-3 text-center whitespace-nowrap">สถานะสินทรัพย์</th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                <TableState cols={8} loading={loading} isEmpty={paginatedAssets.length === 0} emptyText={loadError ? 'โหลดทะเบียนไม่สำเร็จ' : assets.length ? 'ไม่พบสินทรัพย์ตามเงื่อนไขที่เลือก' : 'ยังไม่มีทะเบียนสินทรัพย์'}>
                  {paginatedAssets.map((a) => {
                    const nbvCalc = computePeriodDepreciation(a, a.start_use_date || a.purchase_date || today, today)
                    return (
                      <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60" {...rowClick(() => setReportAsset(a))}>
                        <td className="py-1.5 px-3 text-center">
                          {a.image_url ? (
                            <R2Image fileKey={a.image_url} alt={a.asset_name} className="h-8 w-8 rounded-lg object-cover mx-auto border border-slate-200" />
                          ) : (
                            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-400">
                              <ImageIcon className="h-4 w-4" />
                            </span>
                          )}
                        </td>
                        <td
                          onClick={() => setReportAsset(a)}
                          className="py-1.5 px-3 cursor-pointer group"
                          title="คลิกเพื่อดูรายงานรายละเอียดสินทรัพย์"
                        >
                          <div className="font-semibold text-slate-800 dark:text-slate-100 group-hover:text-[#1E88E5] transition-colors">
                            {a.asset_name}
                          </div>
                          <div className="text-sm font-mono font-bold text-[#1E88E5]">
                            {a.asset_code} {a.serial_no ? `· S/N: ${a.serial_no}` : ''}
                          </div>
                        </td>
                        <td className="py-1.5 px-3">
                          <div className="text-slate-700 dark:text-slate-300 font-medium">{a.category}</div>
                          <div className="text-xs font-mono text-slate-400">{a.asset_account_code || '1520-01'}</div>
                        </td>
                        <td className="py-1.5 px-3 tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {formatThaiDate(a.start_use_date || a.purchase_date)}
                        </td>
                        <td className="py-1.5 px-3 text-right font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                          {baht(a.purchase_cost)}
                        </td>
                        <td className="py-1.5 px-3 text-right font-bold tabular-nums text-[#1E88E5]">
                          {baht(nbvCalc.netBookValue)}
                        </td>
                        <td className="py-1.5 px-3 text-center whitespace-nowrap">
                          {(() => {
                            const curKey = ASSET_STATUS_META[a.status] ? a.status : 'in_use'
                            return (
                              <StatusPillMenu
                                currentMeta={ASSET_STATUS_META[curKey]}
                                currentValue={curKey}
                                options={Object.values(ASSET_STATUS_META)}
                                onSelect={(nextStatus) => setAssetStatus(a, nextStatus)}
                              />
                            )
                          })()}
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums whitespace-nowrap">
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
                                onClick: () => setAssetStatus(a, 'disposed'),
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
                                    if (deleted) {
                                      discardUnusedFile('company_assets', a.image_url)
                                      await loadData()
                                    }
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
                  })}
                </TableState>
              </tbody>
            </table>
            </div>

            {filteredAssets.length > 0 && (
              <div className="px-3 border-t border-slate-200 dark:border-slate-800 py-1 flex flex-wrap items-center justify-between gap-3">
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
        <div className="space-y-3">
          <StatusTabs
            ariaLabel="มุมมองค่าเสื่อมราคา"
            value={deprTab}
            onChange={setDeprTab}
            items={[
              { key: 'calculate', label: 'ตารางคำนวณค่าเสื่อมราคา' },
              { key: 'history', label: 'ประวัติการลงบัญชีค่าเสื่อมราคา', count: postings.length },
            ]}
          />

          {deprTab === 'calculate' ? (
            <>
              {/* Unified Period Picker + 3 KPI Stats Card */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 shadow-sm flex flex-wrap items-center justify-between gap-3 text-sm">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    ช่วงเวลาที่ต้องการคิดค่าเสื่อม
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => shiftPeriodYear(-1)}
                      className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer dark:border-slate-700 dark:hover:bg-slate-800"
                      title="ปีก่อนหน้า"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <input
                      type="date"
                      aria-label="เริ่มงวด"
                      value={periodStart}
                      onChange={(e) => setPeriodStart(e.target.value)}
                      className="erp-field !h-9 !w-auto"
                    />
                    <span className="text-slate-400">-</span>
                    <input
                      type="date"
                      aria-label="สิ้นงวด"
                      value={periodEnd}
                      onChange={(e) => setPeriodEnd(e.target.value)}
                      className="erp-field !h-9 !w-auto"
                    />
                    <button
                      type="button"
                      onClick={() => shiftPeriodYear(1)}
                      className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer dark:border-slate-700 dark:hover:bg-slate-800"
                      title="ปีถัดไป"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                    {isPeriodLocked && (
                      <StatusBadge status="warning" label="ลงบัญชีแล้ว" className="ml-1" />
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-6 sm:gap-10">
                  <div>
                    <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">รวมรายการสินทรัพย์</div>
                    <div className="mt-0.5 text-lg font-bold tabular-nums text-slate-800 dark:text-slate-100">
                      {depreciationRows.length} รายการ
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">รวมค่าเสื่อมราคาของงวด</div>
                    <div className="mt-0.5 text-lg font-bold tabular-nums text-sky-700 dark:text-sky-400">
                      {baht(deprTotals.periodDepr)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">รวมราคาตามบัญชีใหม่</div>
                    <div className="mt-0.5 text-lg font-bold tabular-nums text-sky-700 dark:text-sky-400">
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
              <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <table className="w-full text-left text-sm border-collapse">
                  <thead className="erp-thead whitespace-nowrap">
                    <tr>
                      <th className="py-2 px-3">สินทรัพย์ / รหัส</th>
                      <th className="py-2 px-3">หมวดหมู่</th>
                      <th className="py-2 px-3">เริ่มใช้งาน</th>
                      <th className="py-2 px-3 text-right">ราคาซื้อ</th>
                      <th className="py-2 px-3 text-right">ค่าเสื่อมยกมา</th>
                      <th className="py-2 px-3 text-right">บัญชียกมา</th>
                      <th className="py-2 px-3 text-center">อัตรา/ปี</th>
                      <th className="py-2 px-3 text-center">วัน</th>
                      <th className="py-2 px-3 text-right">ค่าเสื่อมงวดนี้</th>
                      <th className="py-2 px-3 text-right">บัญชีใหม่ (NBV)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {depreciationRows.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="erp-empty">
                          {loading ? 'กำลังโหลดข้อมูล...' : loadError ? 'โหลดข้อมูลไม่สำเร็จ' : 'ไม่มีรายการสินทรัพย์สำหรับคำนวณค่าเสื่อมราคา'}
                        </td>
                      </tr>
                    ) : (
                      depreciationRows.map(({ asset, calc }) => (
                        <tr
                          key={asset.id}
                          {...rowClick(() => setReportAsset(asset))}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
                          title="คลิกเพื่อดูรายงานรายละเอียดสินทรัพย์"
                        >
                          <td className="py-1.5 px-3">
                            <div className="font-medium text-slate-800 dark:text-slate-100">{asset.asset_name}</div>
                            <div className="text-sm font-mono font-bold text-[#1E88E5]">{asset.asset_code}</div>
                          </td>
                          <td className="py-1.5 px-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {asset.category || '-'}
                          </td>
                          <td className="py-1.5 px-3 tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {formatThaiDate(asset.start_use_date || asset.purchase_date)}
                          </td>
                          <td className="py-1.5 px-3 text-right tabular-nums whitespace-nowrap">{baht(calc.cost)}</td>
                          <td className="py-1.5 px-3 text-right tabular-nums text-slate-500 whitespace-nowrap">
                            {baht(calc.broughtForward)}
                          </td>
                          <td className="py-1.5 px-3 text-right tabular-nums whitespace-nowrap">{baht(calc.openingNbv)}</td>
                          <td className="py-1.5 px-3 text-center tabular-nums whitespace-nowrap">
                            {asset.depreciate_enabled === false ? '0.00%' : `${Number(asset.depreciation_rate || 20).toFixed(2)}%`}
                          </td>
                          <td className="py-1.5 px-3 text-center tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">{calc.activeDays}</td>
                          <td className="py-1.5 px-3 text-right tabular-nums font-semibold text-amber-600 whitespace-nowrap">
                            {baht(calc.periodDepreciation)}
                          </td>
                          <td className="py-1.5 px-3 text-right tabular-nums font-semibold text-[#0077A8] whitespace-nowrap">
                            {baht(calc.netBookValue)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  {depreciationRows.length > 0 && (
                    <tfoot className="border-t border-slate-200 dark:border-slate-700 font-bold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                      <tr>
                        <td colSpan={3} className="py-1.5 px-3 text-right tabular-nums">
                          รวมทั้งหมด ({depreciationRows.length} รายการ)
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums">
                          {baht(depreciationRows.reduce((s, r) => s + r.calc.cost, 0))}
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {baht(depreciationRows.reduce((s, r) => s + r.calc.broughtForward, 0))}
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums">
                          {baht(depreciationRows.reduce((s, r) => s + r.calc.openingNbv, 0))}
                        </td>
                        <td className="py-1.5 px-3"></td>
                        <td className="py-1.5 px-3"></td>
                        <td className="py-1.5 px-3 text-right tabular-nums text-amber-700">
                          {baht(deprTotals.periodDepr)}
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums text-[#0077A8]">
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
            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <table className="w-full text-left text-sm">
                <thead className="erp-thead">
                  <tr>
                    <th className="py-2 px-3">เลขที่บันทึกบัญชี</th>
                    <th className="py-2 px-3">ช่วงเวลางวด</th>
                    <th className="py-2 px-3 text-center">จำนวนสินทรัพย์</th>
                    <th className="py-2 px-3 text-right">ยอดค่าเสื่อมราคา</th>
                    <th className="py-2 px-3 text-center">สถานะ</th>
                    <th className="py-2 px-3 text-right">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {postings.length === 0 ? (
                    <tr><td colSpan={6} className="erp-empty">{loading ? 'กำลังโหลดข้อมูล...' : loadError ? 'โหลดข้อมูลไม่สำเร็จ' : 'ยังไม่มีประวัติการบันทึกบัญชีค่าเสื่อมราคา'}</td></tr>
                  ) : (
                    postings.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                        <td className="py-1.5 px-3 font-mono font-bold text-[#1E88E5]">{p.posting_no}</td>
                        <td className="py-1.5 px-3 tabular-nums whitespace-nowrap">{formatThaiDate(p.period_start)} - {formatThaiDate(p.period_end)}</td>
                        <td className="py-1.5 px-3 text-center">{p.asset_count} รายการ</td>
                        <td className="py-1.5 px-3 text-right font-bold tabular-nums">{baht(p.total_depreciation)}</td>
                        <td className="py-1.5 px-3 text-center">
                          <StatusBadge status={p.status === 'cancelled' ? 'cancelled' : 'success'} label={p.status === 'cancelled' ? 'ยกเลิกแล้ว' : 'ลงบัญชีแล้ว'} />
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums">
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
          <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <table className="w-full min-w-[780px] text-left text-sm border-collapse">
              <thead className="erp-thead">
                <tr>
                  <th className="py-2 px-3">ชื่อหมวดหมู่</th>
                  <th className="py-2 px-3">บัญชีสินทรัพย์</th>
                  <th className="py-2 px-3">บัญชีที่ลงค่าเสื่อมราคา</th>
                  <th className="py-2 px-3">บัญชีที่ลงค่าเสื่อมราคาสะสม</th>
                  <th className="py-2 px-3 w-16 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {categories.map((cat) => {
                  const assetAcc = coaOptions.find((c) => c.code === cat.asset_account_code)?.name || cat.asset_account_code
                  const deprAcc = coaOptions.find((c) => c.code === cat.depreciation_account_code)?.name || cat.depreciation_account_code
                  const accumAcc = coaOptions.find((c) => c.code === cat.accum_depr_account_code)?.name || cat.accum_depr_account_code
                  return (
                    <tr key={cat.id || cat.name} className="hover:bg-slate-50 dark:hover:bg-slate-800/60" {...rowClick(() => openCategoryModal(cat))}>
                      <td className="py-1.5 px-3">
                        <div className="font-semibold text-slate-800 dark:text-slate-100">{cat.name}</div>
                        <div className="text-xs text-slate-400">
                          {cat.name_en ? `${cat.name_en} · ` : ''}
                          {cat.depreciate_enabled === false ? 'ไม่คิดค่าเสื่อม' : `${cat.useful_life_years} ปี (${cat.depreciation_rate}%)`}
                        </div>
                      </td>
                      <td className="py-1.5 px-3 text-slate-700 dark:text-slate-300">{assetAcc}</td>
                      <td className="py-1.5 px-3 text-slate-700 dark:text-slate-300">{deprAcc}</td>
                      <td className="py-1.5 px-3 text-slate-700 dark:text-slate-300">{accumAcc}</td>
                      <td className="py-1.5 px-3 text-right tabular-nums">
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
      {disposingAsset && (
        <AssetDisposalModal
          asset={disposingAsset}
          postings={postings}
          accounts={coaAccounts}
          onClose={() => setDisposingAsset(null)}
          onDone={(jvNo) => {
            setDisposingAsset(null)
            toast(`จำหน่ายสินทรัพย์แล้ว ลงบัญชีเลขที่ ${jvNo}`, 'success')
            loadData()
          }}
        />
      )}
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
        <Modal onClose={savingAsset || uploadingImage ? undefined : () => setShowRegisterModal(false)} size="lg" label="ข้อมูลสินทรัพย์">
          <form onSubmit={handleSaveAsset} className="overflow-hidden flex flex-col max-h-[93vh] text-sm">
            {/* Top Header */}
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-4">
                <label className="h-16 w-16 rounded-xl border-2 border-dashed border-slate-300 bg-white flex flex-col items-center justify-center cursor-pointer hover:border-[#1E88E5] overflow-hidden shrink-0">
                  {imageUrl ? (
                    <R2Image fileKey={imageUrl} alt="Asset" className="h-full w-full object-cover" />
                  ) : (
                    <>
                      <ImageIcon className="h-5 w-5 text-slate-400" />
                      <span className="text-[11px] text-slate-400 mt-0.5">{uploadingImage ? 'กำลังอัปโหลด' : 'อัปโหลดรูป'}</span>
                    </>
                  )}
                  <input
                    type="file"
                    accept={ACCEPT_IMAGES}
                    disabled={uploadingImage}
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0]
                      if (!f) return
                      setUploadingImage(true)
                      try {
                        const key = (await uploadFile(f, 'company-assets')).r2Key
                        discardUnusedFile('company_assets', imageUrl, key)
                        setImageUrl(key)
                      } catch (err) {
                        toast(err.message, 'error')
                      } finally {
                        setUploadingImage(false)
                        e.target.value = ''
                      }
                    }}
                  />
                </label>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">{assetName || 'สินทรัพย์ใหม่'}</h3>
                  <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
                    <StatusBadge status={editingStatus.tone} label={editingStatus.label} />
                    <span>ระยะเวลาที่ใช้งาน: <strong>{calcMonthsUsed(startUseDate, editingAsset?.disposal_date || today)} เดือน</strong></span>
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
                <button type="button" disabled={uploadingImage} onClick={() => setShowRegisterModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer disabled:opacity-50"><X className="h-5 w-5" /></button>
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
                            if (cat && !figuresLocked) {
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
                        <input type="checkbox" disabled={figuresLocked} checked={depreciateEnabled} onChange={(e) => setDepreciateEnabled(e.target.checked)} className="h-3.5 w-3.5 rounded" />
                        <span>คิดค่าเสื่อมราคาสินทรัพย์นี้</span>
                      </label>
                    </div>
                    {figuresLocked && (
                      <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-800 flex items-center gap-1.5">
                        <Lock className="h-3.5 w-3.5 shrink-0" /> {editingAsset.disposal_journal_entry_id ? 'ล็อกตัวเลขที่ใช้คิดค่าเสื่อมและบัญชี เพราะจำหน่ายสินทรัพย์นี้และลงบัญชีแล้ว ถ้าต้องแก้ ให้ยกเลิกการจำหน่ายก่อน' : 'ล็อกตัวเลขที่ใช้คิดค่าเสื่อมและบัญชี เพราะลงค่าเสื่อมราคาของสินทรัพย์นี้แล้ว ถ้าต้องแก้ ให้ยกเลิกงวดค่าเสื่อมก่อน'}
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">วันที่เริ่มต้นใช้งาน</label>
                        <input type="date" disabled={figuresLocked} value={startUseDate} onChange={(e) => setStartUseDate(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 disabled:bg-slate-100" />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">ราคาซื้อ (ก่อน VAT)</label>
                        <CurrencyInput disabled={figuresLocked} value={purchaseCost} onChange={setPurchaseCost} placeholder="0.00" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-right font-bold tabular-nums disabled:bg-slate-100" />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">มูลค่าซาก (บาท)</label>
                        <CurrencyInput disabled={!depreciateEnabled || figuresLocked} value={salvageValue} onChange={setSalvageValue} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-right tabular-nums disabled:bg-slate-100" />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-500 mb-1">มูลค่าที่คิดค่าเสื่อม (อัตโนมัติ)</label>
                        <input type="text" readOnly value={baht(formDepreciableBase)} className="w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-right tabular-nums font-semibold" />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">อายุการใช้งานทางบัญชี (ปี)</label>
                        <input type="number" step="1" min="1" disabled={!depreciateEnabled || figuresLocked} value={usefulLifeYears} onChange={(e) => setUsefulLifeYears(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-right tabular-nums disabled:bg-slate-100" />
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
                        <input type="checkbox" disabled={!depreciateEnabled || figuresLocked} checked={hasBroughtForward} onChange={(e) => setHasBroughtForward(e.target.checked)} className="h-3.5 w-3.5 rounded" />
                        <span>สินทรัพย์นี้มีค่าเสื่อมสะสมยกมา</span>
                      </label>
                      {hasBroughtForward && depreciateEnabled && (
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block font-semibold text-slate-600 mb-1">ยอดค่าเสื่อมสะสมยกมา</label>
                            <CurrencyInput disabled={figuresLocked} value={broughtForwardDepr} onChange={setBroughtForwardDepr} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-right tabular-nums" />
                          </div>
                          <div>
                            <label className="block font-semibold text-slate-600 mb-1">วันที่ยกมา</label>
                            <input type="date" disabled={figuresLocked} value={broughtForwardDate} onChange={(e) => setBroughtForwardDate(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5" />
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

            {formError && <p role="alert" className="mx-6 mb-3 rounded-lg border border-rose-300 bg-rose-50 p-2.5 text-sm font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">{formError}</p>}
            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2 shrink-0">
              <button type="button" disabled={uploadingImage} onClick={() => setShowRegisterModal(false)} className="rounded-lg border border-slate-200 bg-white px-4 py-2 font-semibold text-slate-600 cursor-pointer disabled:opacity-50">ปิดหน้าต่าง</button>
              <button type="submit" disabled={savingAsset || uploadingImage} className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-5 py-2 font-semibold text-white cursor-pointer disabled:opacity-50">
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
        <Modal onClose={() => setShowCatModal(false)} size="sm" label="หมวดหมู่สินทรัพย์">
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
                    {coaOptions.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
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
                    {coaOptions.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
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
                    {coaOptions.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                  </select>
                </div>
              </div>
            </div>

            {formError && <p role="alert" className="mx-6 rounded-lg border border-rose-300 bg-rose-50 p-2.5 text-sm font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">{formError}</p>}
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
        const repCalc = computeReportFigures(reportAsset, periodStart, periodEnd)
        const repStatus = ASSET_STATUS_META[reportAsset.status] || ASSET_STATUS_META.in_use
        const monthsUsed = calcMonthsUsed(reportAsset.start_use_date || reportAsset.purchase_date, reportAsset.disposal_date || today)
        return (
          <Modal onClose={() => setReportAsset(null)} size="lg" label={`รายงานสินทรัพย์ ${reportAsset.asset_code || ''}`} className="overflow-hidden flex flex-col max-h-[93vh] text-sm">
              {/* Report Header */}
              <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3">
                  <span className="h-10 w-10 rounded-xl bg-[#E3F2FD] text-[#1E88E5] flex items-center justify-center shrink-0">
                    <FileText className="h-5 w-5" />
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-slate-900 text-base">รายงานรายละเอียดสินทรัพย์และค่าเสื่อมราคา</h3>
                      <StatusBadge status={repStatus.tone} label={repStatus.label} />
                    </div>
                    <p className="text-xs text-slate-500 font-mono mt-0.5">
                      รหัสสินทรัพย์: <strong className="text-[#1E88E5]">{reportAsset.asset_code}</strong> · ระยะเวลาใช้งาน {monthsUsed} เดือน
                      {reportAsset.disposal_date && ` · จำหน่ายเมื่อ ${formatThaiDate(reportAsset.disposal_date)}`}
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
              <div className="p-6 overflow-y-auto space-y-5 print:space-y-3 print:py-3">
                {reportAsset.image_url && (
                  <R2Image fileKey={reportAsset.image_url} alt={reportAsset.asset_name} loading="eager" className="mx-auto h-64 w-full rounded-xl border border-slate-200 bg-slate-50 object-contain print:w-40" />
                )}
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
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 print:grid-cols-2">
                  <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                    <div className="font-bold text-slate-800 border-b border-slate-100 pb-2">ข้อมูลสินทรัพย์และผังบัญชี</div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">ชื่อสินทรัพย์:</span><strong className="text-right text-slate-800">{reportAsset.asset_name}</strong></div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">หมวดหมู่:</span><span className="font-medium text-slate-800">{reportAsset.category || '-'}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">วันที่ซื้อ / เริ่มใช้งาน:</span><span className="font-mono">{formatThaiDate(reportAsset.purchase_date)} / {formatThaiDate(reportAsset.start_use_date || reportAsset.purchase_date)}</span></div>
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
                    <div className="flex justify-between gap-2"><span className="text-slate-500">วันหมดอายุประกัน:</span><span className="font-mono">{reportAsset.warranty_expiry_date ? formatThaiDate(reportAsset.warranty_expiry_date) : '-'}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-slate-500">รายละเอียด / หมายเหตุ:</span><span className="text-right text-slate-600">{reportAsset.description || reportAsset.notes || '-'}</span></div>
                  </div>
                </div>

                {/* Period Calculation Breakdown */}
                <div className="rounded-xl border border-slate-200 overflow-hidden print:break-inside-avoid">
                  <div className="bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100 px-4 py-2 font-semibold flex justify-between items-center">
                    <span>ตารางสรุปการคำนวณค่าเสื่อมราคาประจำงวด</span>
                    <span className="font-mono text-xs">{formatThaiDate(periodStart)} - {formatThaiDate(periodEnd)}</span>
                  </div>
                  <table className="w-full text-left text-sm">
                    <thead className="erp-thead">
                      <tr>
                        <th className="py-2 px-3">จำนวนวันคิดค่าเสื่อม</th>
                        <th className="py-2 px-3 text-right">ราคาซื้อ</th>
                        <th className="py-2 px-3 text-right">ค่าเสื่อมสะสมยกมา</th>
                        <th className="py-2 px-3 text-right">ราคาตามบัญชียกมา</th>
                        <th className="py-2 px-3 text-right">ค่าเสื่อมราคาของงวด</th>
                        <th className="py-2 px-3 text-right">ราคาตามบัญชีใหม่ (NBV)</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="py-1.5 px-3 font-bold tabular-nums">{repCalc.activeDays} วัน</td>
                        <td className="py-1.5 px-3 text-right tabular-nums">{baht(repCalc.cost)}</td>
                        <td className="py-1.5 px-3 text-right tabular-nums text-slate-500">{baht(repCalc.broughtForward)}</td>
                        <td className="py-1.5 px-3 text-right tabular-nums">{baht(repCalc.openingNbv)}</td>
                        <td className="py-1.5 px-3 text-right tabular-nums font-bold text-amber-600">{baht(repCalc.periodDepreciation)}</td>
                        <td className="py-1.5 px-3 text-right tabular-nums font-bold text-[#0077A8]">{baht(repCalc.netBookValue)}</td>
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
