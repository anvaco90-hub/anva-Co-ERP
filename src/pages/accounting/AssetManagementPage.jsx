import { useState, useEffect, useCallback, useMemo } from 'react'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import { exportToCSV } from '../../lib/accounting'
import CurrencyInput from '../../components/CurrencyInput'
import {
  DEFAULT_ASSET_CATEGORIES,
  generateAssetCode,
  computePeriodDepreciation,
  buildDepreciationCsvRows,
} from '../../lib/assetManagementUtils'
import {
  Landmark,
  Plus,
  Settings2,
  Calculator,
  FileSpreadsheet,
  CheckCircle2,
  X,
  Receipt,
  Package,
  Search,
} from 'lucide-react'

const ASSET_COA_OPTIONS = [
  { code: '1510-01', name: '1510-01 อาคารสำนักงานและสโตร์' },
  { code: '1520-01', name: '1520-01 ยานพาหนะและเครื่องจักรกลหนัก' },
  { code: '1590-01', name: '1590-01 ค่าเสื่อมราคาสะสม' },
  { code: '5240-01', name: '5240-01 ค่าเสื่อมราคาและค่าตัดจำหน่าย' },
]

export default function AssetManagementPage() {
  const today = new Date().toISOString().slice(0, 10)
  const yearStart = `${today.slice(0, 4)}-01-01`

  const [activeSubMenu, setActiveSubMenu] = useState('register') // 'register' | 'categories' | 'depreciation'
  const [assets, setAssets] = useState([])
  const [assetExpenses, setAssetExpenses] = useState([])
  const [categories, setCategories] = useState(DEFAULT_ASSET_CATEGORIES)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')

  // Register Modal
  const [showRegisterModal, setShowRegisterModal] = useState(false)
  const [registerMode, setRegisterMode] = useState('opening_balance') // 'opening_balance' | 'expense_purchase'
  const [selectedExpId, setSelectedExpId] = useState('')
  const [assetCode, setAssetCode] = useState(() => generateAssetCode(today))
  const [assetName, setAssetName] = useState('')
  const [categoryName, setCategoryName] = useState(DEFAULT_ASSET_CATEGORIES[0].name)
  const [purchaseDate, setPurchaseDate] = useState(today)
  const [startUseDate, setStartUseDate] = useState(today)
  const [purchaseCost, setPurchaseCost] = useState('')
  const [salvageValue, setSalvageValue] = useState('1')
  const [usefulLifeYears, setUsefulLifeYears] = useState('5')
  const [broughtForwardDepr, setBroughtForwardDepr] = useState('0')
  const [serialNo, setSerialNo] = useState('')
  const [warrantyExpiry, setWarrantyExpiry] = useState('')
  const [location, setLocation] = useState('')
  const [assignedTo, setAssignedTo] = useState('')
  const [savingAsset, setSavingAsset] = useState(false)

  // Category Form
  const [newCatName, setNewCatName] = useState('')
  const [newCatYears, setNewCatYears] = useState('5')
  const [newCatAssetAcc, setNewCatAssetAcc] = useState('1520-01')
  const [newCatDeprAcc, setNewCatDeprAcc] = useState('5240-01')
  const [newCatAccumAcc, setNewCatAccumAcc] = useState('1590-01')

  // Depreciation Posting Period
  const [periodStart, setPeriodStart] = useState(yearStart)
  const [periodEnd, setPeriodEnd] = useState(today)
  const [postingDepr, setPostingDepr] = useState(false)
  const [postingMsg, setPostingMsg] = useState('')

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [assetRes, expRes, catRes] = await Promise.all([
        supabase.from('company_assets').select('*').order('created_at', { ascending: false }),
        supabase
          .from('expenses')
          .select('id, expense_no, expense_date, description, subtotal, total_amount, is_asset')
          .eq('is_asset', true)
          .order('expense_date', { ascending: false }),
        supabase
          .from('asset_categories')
          .select('*')
          .order('created_at', { ascending: true })
          .then((r) => (r.error ? { data: null } : r)),
      ])

      setAssets(assetRes.data || [])
      setAssetExpenses(expRes.data || [])
      if (Array.isArray(catRes.data) && catRes.data.length > 0) {
        setCategories(catRes.data)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Prefill from EXP asset purchase
  const handleSelectExpensePurchase = (expId) => {
    setSelectedExpId(expId)
    const exp = assetExpenses.find((e) => e.id === expId)
    if (exp) {
      setAssetName(exp.description || '')
      setPurchaseDate(exp.expense_date || today)
      setStartUseDate(exp.expense_date || today)
      setPurchaseCost(String(Number(exp.subtotal || exp.total_amount || 0)))
      setBroughtForwardDepr('0')
    }
  }

  const handleSaveAsset = async (e) => {
    e.preventDefault()
    if (!assetName.trim()) return
    setSavingAsset(true)
    try {
      const catObj = categories.find((c) => c.name === categoryName) || categories[0]
      let payload = {
        asset_code: assetCode.trim() || generateAssetCode(purchaseDate),
        asset_name: assetName.trim(),
        category: categoryName,
        serial_no: serialNo.trim() || null,
        assigned_to: assignedTo.trim() || null,
        purchase_date: purchaseDate,
        start_use_date: startUseDate || purchaseDate,
        purchase_cost: Math.max(0, Number(purchaseCost) || 0),
        salvage_value: Math.max(0, Number(salvageValue) || 0),
        useful_life_years: Math.max(0.1, Number(usefulLifeYears) || catObj?.useful_life_years || 5),
        depreciation_rate: Math.round((100 / Math.max(0.1, Number(usefulLifeYears) || 5)) * 100) / 100,
        brought_forward_depreciation: Math.max(0, Number(broughtForwardDepr) || 0),
        warranty_expiry_date: warrantyExpiry || null,
        location: location.trim() || null,
        source_type: registerMode,
        source_expense_id: registerMode === 'expense_purchase' ? selectedExpId || null : null,
        asset_account_code: catObj?.asset_account_code || '1520-01',
        depreciation_account_code: catObj?.depreciation_account_code || '5240-01',
        accum_depr_account_code: catObj?.accum_depr_account_code || '1590-01',
        status: 'in_use',
      }

      for (let i = 0; i < 12; i++) {
        const { error: insErr } = await supabase.from('company_assets').insert(payload)
        if (!insErr) break
        const colMatch =
          insErr?.message?.match(/column "(.*?)" of relation "company_assets" does not exist/i) ||
          insErr?.message?.match(/Could not find the '(.*?)' column of 'company_assets'/i)
        if (colMatch && colMatch[1]) {
          delete payload[colMatch[1]]
          continue
        }
        throw insErr
      }

      setShowRegisterModal(false)
      setAssetCode(generateAssetCode(today))
      setAssetName('')
      setPurchaseCost('')
      setSerialNo('')
      setLocation('')
      setAssignedTo('')
      await loadData()
    } catch (err) {
      alert(err.message || 'บันทึกสินทรัพย์ไม่สำเร็จ')
    } finally {
      setSavingAsset(false)
    }
  }

  const handleAddCategory = async (e) => {
    e.preventDefault()
    if (!newCatName.trim()) return
    const years = Math.max(0.5, Number(newCatYears) || 5)
    const rate = Math.round((100 / years) * 100) / 100
    const row = {
      name: newCatName.trim(),
      useful_life_years: years,
      depreciation_rate: rate,
      asset_account_code: newCatAssetAcc,
      depreciation_account_code: newCatDeprAcc,
      accum_depr_account_code: newCatAccumAcc,
    }
    const { data, error } = await supabase.from('asset_categories').insert(row).select().single()
    if (!error && data) {
      setCategories((prev) => [...prev, data])
    } else {
      setCategories((prev) => [...prev, { id: `local-${Date.now()}`, ...row }])
    }
    setNewCatName('')
  }

  const depreciationRows = useMemo(() => {
    return assets.map((asset) => ({
      asset,
      calc: computePeriodDepreciation(asset, periodStart, periodEnd),
    }))
  }, [assets, periodStart, periodEnd])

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

  const handlePostDepreciationGL = async () => {
    if (deprTotals.periodDepr <= 0) {
      alert('ไม่มียอดค่าเสื่อมราคาสำหรับช่วงเวลาที่เลือก')
      return
    }
    if (!window.confirm(`ยืนยันบันทึกบัญชีค่าเสื่อมราคาประจำงวด ${periodStart} ถึง ${periodEnd} ยอดรวม ${baht(deprTotals.periodDepr)} บาท?`)) {
      return
    }
    setPostingDepr(true)
    setPostingMsg('')
    try {
      const totalDepr = Math.round(deprTotals.periodDepr * 100) / 100
      const jvNo = `DEP${periodEnd.replace(/-/g, '').slice(0, 6)}${Math.floor(100 + Math.random() * 900)}`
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
          reference_type: 'ASSET_DEPR',
          description: `บันทึกค่าเสื่อมราคาสินทรัพย์ถาวร งวด ${periodStart} ถึง ${periodEnd}`,
          accounting_status: 'อนุมัติแล้ว',
        })
        .select()
        .single()

      if (jvErr) throw jvErr

      if (jvRow?.id && coaMap['5240-01'] && coaMap['1590-01']) {
        await supabase.from('journal_entry_lines').insert([
          {
            journal_entry_id: jvRow.id,
            account_id: coaMap['5240-01'],
            debit: totalDepr,
            credit: 0,
            line_description: `ค่าเสื่อมราคาสินทรัพย์ (${assets.length} รายการ)`,
          },
          {
            journal_entry_id: jvRow.id,
            account_id: coaMap['1590-01'],
            debit: 0,
            credit: totalDepr,
            line_description: `ค่าเสื่อมราคาสะสม (${periodStart} - ${periodEnd})`,
          },
        ])
      }

      await supabase
        .from('asset_depreciation_postings')
        .insert({
          posting_no: jvNo,
          period_start: periodStart,
          period_end: periodEnd,
          total_depreciation: totalDepr,
          asset_count: assets.length,
          journal_entry_id: jvRow?.id || null,
        })
        .then(() => {})

      setPostingMsg(`บันทึกบัญชีค่าเสื่อมราคาเลขที่ ${jvNo} ยอด ${baht(totalDepr)} บาท ลงสมุดรายวันเรียบร้อยแล้ว`)
    } catch (err) {
      alert(err.message || 'บันทึกบัญชีค่าเสื่อมราคาไม่สำเร็จ')
    } finally {
      setPostingDepr(false)
    }
  }

  const filteredAssets = useMemo(() => {
    if (!search.trim()) return assets
    const q = search.toLowerCase().trim()
    return assets.filter(
      (a) =>
        a.asset_code?.toLowerCase().includes(q) ||
        a.asset_name?.toLowerCase().includes(q) ||
        a.serial_no?.toLowerCase().includes(q) ||
        a.assigned_to?.toLowerCase().includes(q)
    )
  }, [assets, search])

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            จัดการสินทรัพย์และค่าเสื่อมราคา
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            ทะเบียนสินทรัพย์ถาวร ตั้งค่าหมวดหมู่ผังบัญชี 3 ขา และคำนวณบันทึกค่าเสื่อมราคาตามวันใช้งานจริง
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setAssetCode(generateAssetCode(today))
            setShowRegisterModal(true)
          }}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#68B92E] hover:bg-[#529622] px-4 py-2 text-xs font-semibold text-white shadow-2xs transition cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>ขึ้นทะเบียนสินทรัพย์ใหม่</span>
        </button>
      </div>

      {/* 3 Sub-Menus */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          { id: 'register', label: 'รายการสินทรัพย์ (Asset Register)', icon: Landmark },
          { id: 'categories', label: 'ตั้งค่าหมวดหมู่สินทรัพย์', icon: Settings2 },
          { id: 'depreciation', label: 'บันทึกค่าเสื่อมราคา', icon: Calculator },
        ].map((tab) => {
          const Icon = tab.icon
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubMenu(tab.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold border transition cursor-pointer ${
                activeSubMenu === tab.id
                  ? 'bg-[#1E88E5] text-white border-[#1E88E5] shadow-2xs'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          )
        })}
      </div>

      {/* Sub-menu 1: Asset Register */}
      {activeSubMenu === 'register' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 shadow-sm">
            <div className="text-xs text-slate-600">
              สินทรัพย์ทั้งหมด <strong className="text-slate-900">{assets.length} รายการ</strong> · มีเอกสารซื้อจาก EXP ที่ติ๊กสินทรัพย์ <strong className="text-[#1E88E5]">{assetExpenses.length} รายการ</strong>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="ค้นหารหัส, ชื่อสินทรัพย์, Serial, ผู้ใช้งาน..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs"
              />
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">รหัสสินทรัพย์</th>
                  <th className="py-3 px-3">ชื่อสินทรัพย์ / หมวดหมู่</th>
                  <th className="py-3 px-3">วันที่เริ่มใช้</th>
                  <th className="py-3 px-3">Serial / ประกัน / ที่ตั้ง</th>
                  <th className="py-3 px-3 text-right">ราคาซื้อ</th>
                  <th className="py-3 px-3 text-center">อายุ (ปี)</th>
                  <th className="py-3 px-3 text-right">มูลค่าซาก</th>
                  <th className="py-3 px-4">ผู้ใช้งาน</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr><td colSpan={8} className="py-8 text-center text-slate-400">กำลังโหลดข้อมูล...</td></tr>
                ) : filteredAssets.length === 0 ? (
                  <tr><td colSpan={8} className="py-8 text-center text-slate-400">ยังไม่มีทะเบียนสินทรัพย์</td></tr>
                ) : (
                  filteredAssets.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono font-bold text-[#1E88E5] whitespace-nowrap">{a.asset_code}</td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-800">{a.asset_name}</div>
                        <div className="text-[11px] text-slate-500">{a.category}</div>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-600 whitespace-nowrap">{a.start_use_date || a.purchase_date || '-'}</td>
                      <td className="py-3 px-3 text-[11px] text-slate-600">
                        <div>S/N: {a.serial_no || '-'}</div>
                        <div className="text-slate-400">ประกัน: {a.warranty_expiry_date || '-'} · {a.location || '-'}</div>
                      </td>
                      <td className="py-3 px-3 text-right font-bold tabular-nums">{baht(a.purchase_cost)}</td>
                      <td className="py-3 px-3 text-center tabular-nums">{a.useful_life_years || 5} ปี</td>
                      <td className="py-3 px-3 text-right tabular-nums text-slate-600">{baht(a.salvage_value ?? 1)}</td>
                      <td className="py-3 px-4 text-slate-700">{a.assigned_to || '-'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sub-menu 2: Category Setup */}
      {activeSubMenu === 'categories' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleAddCategory} className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs h-fit">
            <div className="font-bold text-slate-900 text-sm">เพิ่มหมวดหมู่สินทรัพย์ & จับคู่ผังบัญชี 3 ขา</div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">ชื่อหมวดหมู่</label>
              <input type="text" required placeholder="เช่น เครื่องจักรงานติดตั้ง" value={newCatName} onChange={(e) => setNewCatName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">อายุการใช้งานมาตรฐาน (ปี)</label>
              <input type="number" step="0.5" min="1" value={newCatYears} onChange={(e) => setNewCatYears(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">1. บัญชีสินทรัพย์</label>
              <select value={newCatAssetAcc} onChange={(e) => setNewCatAssetAcc(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2">
                {ASSET_COA_OPTIONS.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">2. บัญชีค่าเสื่อมราคา</label>
              <select value={newCatDeprAcc} onChange={(e) => setNewCatDeprAcc(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2">
                {ASSET_COA_OPTIONS.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">3. บัญชีค่าเสื่อมราคาสะสม</label>
              <select value={newCatAccumAcc} onChange={(e) => setNewCatAccumAcc(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2">
                {ASSET_COA_OPTIONS.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </select>
            </div>
            <button type="submit" className="w-full rounded-xl bg-[#68B92E] hover:bg-[#529622] py-2 font-bold text-white cursor-pointer">
              + เพิ่มหมวดหมู่สินทรัพย์
            </button>
          </form>

          <div className="lg:col-span-8 overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">หมวดหมู่สินทรัพย์</th>
                  <th className="py-3 px-3 text-center">อายุ / อัตรา/ปี</th>
                  <th className="py-3 px-3">บัญชีสินทรัพย์</th>
                  <th className="py-3 px-3">บัญชีค่าเสื่อมราคา</th>
                  <th className="py-3 px-4">บัญชีค่าเสื่อมสะสม</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {categories.map((cat) => (
                  <tr key={cat.id || cat.name}>
                    <td className="py-3 px-4 font-semibold text-slate-800">{cat.name}</td>
                    <td className="py-3 px-3 text-center">{cat.useful_life_years} ปี ({cat.depreciation_rate}%)</td>
                    <td className="py-3 px-3 font-mono text-sky-700">{cat.asset_account_code}</td>
                    <td className="py-3 px-3 font-mono text-amber-700">{cat.depreciation_account_code}</td>
                    <td className="py-3 px-4 font-mono text-purple-700">{cat.accum_depr_account_code}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sub-menu 3: Depreciation Posting */}
      {activeSubMenu === 'depreciation' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-end justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">ตั้งแต่วันที่</label>
                <input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">ถึงวันที่</label>
                <input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5" />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => exportToCSV(`Depreciation_${periodStart}_${periodEnd}`, buildDepreciationCsvRows(depreciationRows, periodStart, periodEnd))}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 font-semibold text-slate-700 cursor-pointer"
              >
                <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                <span>ดาวน์โหลด Excel</span>
              </button>
              <button
                type="button"
                disabled={postingDepr}
                onClick={handlePostDepreciationGL}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E88E5] hover:bg-[#0D47A1] px-4 py-2 font-bold text-white shadow-2xs cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>{postingDepr ? 'กำลังลงบัญชี...' : 'บันทึกบัญชีค่าเสื่อมราคา'}</span>
              </button>
            </div>
          </div>

          {postingMsg && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs font-semibold text-emerald-800">
              {postingMsg}
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">สินทรัพย์</th>
                  <th className="py-3 px-3 text-center">วันใช้งานจริง</th>
                  <th className="py-3 px-3 text-right">ราคาทุน</th>
                  <th className="py-3 px-3 text-right">ค่าเสื่อมยกมา</th>
                  <th className="py-3 px-3 text-right">ค่าเสื่อมงวดนี้</th>
                  <th className="py-3 px-3 text-right">ค่าเสื่อมสะสมรวม</th>
                  <th className="py-3 px-4 text-right">มูลค่าคงเหลือ (NBV)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {depreciationRows.length === 0 ? (
                  <tr><td colSpan={7} className="py-8 text-center text-slate-400">ไม่มีรายการสินทรัพย์สำหรับคำนวณ</td></tr>
                ) : (
                  depreciationRows.map(({ asset, calc }) => (
                    <tr key={asset.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800">{asset.asset_code} · {asset.asset_name}</div>
                        <div className="text-[11px] text-slate-400">{asset.category}</div>
                      </td>
                      <td className="py-3 px-3 text-center tabular-nums">{calc.activeDays} วัน</td>
                      <td className="py-3 px-3 text-right tabular-nums">{baht(calc.cost)}</td>
                      <td className="py-3 px-3 text-right tabular-nums text-slate-500">{baht(calc.broughtForward)}</td>
                      <td className="py-3 px-3 text-right tabular-nums font-bold text-amber-600">{baht(calc.periodDepreciation)}</td>
                      <td className="py-3 px-3 text-right tabular-nums">{baht(calc.totalAccumulated)}</td>
                      <td className="py-3 px-4 text-right tabular-nums font-bold text-[#1E88E5]">{baht(calc.netBookValue)}</td>
                    </tr>
                  ))
                )}
              </tbody>
              {depreciationRows.length > 0 && (
                <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                  <tr>
                    <td colSpan={2} className="py-3 px-4 text-right">รวมทั้งหมด</td>
                    <td className="py-3 px-3 text-right tabular-nums">{baht(deprTotals.cost)}</td>
                    <td className="py-3 px-3"></td>
                    <td className="py-3 px-3 text-right tabular-nums text-amber-700">{baht(deprTotals.periodDepr)}</td>
                    <td className="py-3 px-3 text-right tabular-nums">{baht(deprTotals.accumDepr)}</td>
                    <td className="py-3 px-4 text-right tabular-nums text-[#1E88E5]">{baht(deprTotals.nbv)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Register Modal */}
      {showRegisterModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <form onSubmit={handleSaveAsset} className="w-full max-w-3xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden text-xs">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-sm">ขึ้นทะเบียนสินทรัพย์ถาวร</h3>
              <button type="button" onClick={() => setShowRegisterModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer"><X className="h-5 w-5" /></button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              {/* 2 Registration Paths */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setRegisterMode('opening_balance')}
                  className={`rounded-xl border p-3 text-left flex items-center gap-2.5 cursor-pointer ${
                    registerMode === 'opening_balance' ? 'border-[#1E88E5] bg-[#E3F2FD]/50' : 'border-slate-200'
                  }`}
                >
                  <Package className="h-4 w-4 text-[#1E88E5]" />
                  <div>
                    <div className="font-bold text-slate-800">เพิ่มสินทรัพย์ยกมา</div>
                    <div className="text-[11px] text-slate-500">กรอกทะเบียนและตั้งค่าค่าเสื่อมสะสมยกมา</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setRegisterMode('expense_purchase')}
                  className={`rounded-xl border p-3 text-left flex items-center gap-2.5 cursor-pointer ${
                    registerMode === 'expense_purchase' ? 'border-[#1E88E5] bg-[#E3F2FD]/50' : 'border-slate-200'
                  }`}
                >
                  <Receipt className="h-4 w-4 text-[#68B92E]" />
                  <div>
                    <div className="font-bold text-slate-800">ดึงจากเอกสารซื้อสินทรัพย์ (EXP)</div>
                    <div className="text-[11px] text-slate-500">ส่งรายการจากหน้า EXP มาขึ้นทะเบียน</div>
                  </div>
                </button>
              </div>

              {registerMode === 'expense_purchase' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">เลือกเอกสารซื้อสินทรัพย์ (EXP)</label>
                  <select
                    value={selectedExpId}
                    onChange={(e) => handleSelectExpensePurchase(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  >
                    <option value="">-- เลือกเอกสาร EXP --</option>
                    {assetExpenses.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.expense_no} · {e.description} ({baht(e.subtotal || e.total_amount)} บาท)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">รหัสสินทรัพย์</label>
                  <input type="text" required value={assetCode} onChange={(e) => setAssetCode(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono font-bold" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">ชื่อสินทรัพย์ *</label>
                  <input type="text" required value={assetName} onChange={(e) => setAssetName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">หมวดหมู่</label>
                  <select
                    value={categoryName}
                    onChange={(e) => {
                      setCategoryName(e.target.value)
                      const cat = categories.find((c) => c.name === e.target.value)
                      if (cat) setUsefulLifeYears(String(cat.useful_life_years))
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  >
                    {categories.map((c) => <option key={c.id || c.name} value={c.name}>{c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">วันที่ซื้อ</label>
                  <input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">วันที่เริ่มใช้งาน</label>
                  <input type="date" value={startUseDate} onChange={(e) => setStartUseDate(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ราคาซื้อ (บาท) *</label>
                  <CurrencyInput value={purchaseCost} onChange={setPurchaseCost} placeholder="0.00" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-right font-bold tabular-nums" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">มูลค่าซาก (บาท)</label>
                  <CurrencyInput value={salvageValue} onChange={setSalvageValue} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-right tabular-nums" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">อายุการใช้งาน (ปี)</label>
                  <input type="number" step="0.5" min="1" value={usefulLifeYears} onChange={(e) => setUsefulLifeYears(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-right tabular-nums" />
                </div>
                {registerMode === 'opening_balance' && (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">ค่าเสื่อมสะสมยกมา (บาท)</label>
                    <CurrencyInput value={broughtForwardDepr} onChange={setBroughtForwardDepr} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-right tabular-nums" />
                  </div>
                )}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Serial Number</label>
                  <input type="text" value={serialNo} onChange={(e) => setSerialNo(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">วันหมดประกัน</label>
                  <input type="date" value={warrantyExpiry} onChange={(e) => setWarrantyExpiry(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ที่ตั้ง (Location)</label>
                  <input type="text" value={location} onChange={(e) => setLocation(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ผู้ใช้งาน / ผู้รับผิดชอบ</label>
                  <input type="text" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button type="button" onClick={() => setShowRegisterModal(false)} className="rounded-xl border border-slate-200 bg-white px-4 py-2 font-semibold text-slate-600 cursor-pointer">ยกเลิก</button>
              <button type="submit" disabled={savingAsset} className="rounded-xl bg-[#68B92E] hover:bg-[#529622] px-5 py-2 font-bold text-white cursor-pointer disabled:opacity-50">
                {savingAsset ? 'กำลังบันทึก...' : 'บันทึกทะเบียนสินทรัพย์'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
