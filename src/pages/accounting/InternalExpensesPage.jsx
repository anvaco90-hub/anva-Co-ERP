import { escHtml } from '../../lib/printElement'
import { useState, useEffect, useCallback, useMemo } from 'react'
import { useOutletContext, useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { withPayState, fetchChartAccounts } from '../../lib/expensesApi'
import { pickExpenseAccounts } from '../../lib/expenseFormUtils'
import { toast } from '../../lib/toast'
import { isCancelledStatus } from '../../lib/projectFinancials'
import { fetchUnifiedVendors } from '../../lib/contactsSync'
import { baht } from '../../lib/projects'
import {
  createDefaultAccountingDateFilter,
  matchesAccountingDateFilter,
  formatAccountingDateFilterLabel,
} from '../../lib/accountingDateFilter'
import {
  loadInternalCategories,
  syncInternalCategoriesFromDb,
  addInternalCategoryDb,
  removeInternalCategoryDb,
  matchInternalCategoryKey,
} from '../../lib/internalExpenseCategories'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import Pagination from '../../components/Pagination'
import SearchableSelect from '../../components/SearchableSelect'
import {
  Plus,
  Search,
  Printer,
  Eye,
  X,
  Building2,
  Zap,
  Wrench,
  Briefcase,
  Receipt,
  CheckCircle2,
  Clock,
  Tag,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { requireWrite } from '../../lib/permissions'

function getCategoryBadgeCls(key) {
  switch (key) {
    case 'utilities':
      return 'bg-sky-50 text-sky-700 border-sky-200'
    case 'repair':
      return 'bg-orange-50 text-orange-700 border-orange-200'
    case 'travel':
      return 'bg-amber-50 text-amber-700 border-amber-200'
    case 'fees':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200'
    case 'office':
      return 'bg-slate-100 text-slate-700 border-slate-200'
    default:
      return 'bg-emerald-50 text-emerald-700 border-emerald-200'
  }
}

export default function InternalExpensesPage() {
  const { profile } = useAuth()
  const outletCtx = useOutletContext() || {}
  const [localDateFilter, setLocalDateFilter] = useState(createDefaultAccountingDateFilter)
  const dateFilter = outletCtx.dateFilter || localDateFilter
  const setDateFilter = outletCtx.setDateFilter || setLocalDateFilter

  const [categories, setCategories] = useState(loadInternalCategories)
  const [expenses, setExpenses] = useState([])
  const [vendors, setVendors] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [categoryFilter, setCategoryFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(15)

  const navigate = useNavigate()
  const [selectedDetail, setSelectedDetail] = useState(null)

  // Add custom category modal
  const [showCategoryModal, setShowCategoryModal] = useState(false)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [newCategoryAccount, setNewCategoryAccount] = useState('5270-01')
  const [accounts, setAccounts] = useState([])

  useEffect(() => {
    fetchChartAccounts()
      .then((rows) => setAccounts(pickExpenseAccounts(rows)))
      .catch((err) => toast(`โหลดผังบัญชีไม่สำเร็จ: ${err.message}`, 'error'))
  }, [])

  const loadData = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const latestCats = await syncInternalCategoriesFromDb()
      setCategories(latestCats)

      const [expRes, venRes] = await Promise.all([
        supabase
          .from('expenses')
          .select('*')
          .is('project_id', null)
          .order('expense_date', { ascending: false })
          .order('created_at', { ascending: false }),
        fetchUnifiedVendors().then((data) => ({ data, error: null })).catch(() => ({ data: [], error: null })),
      ])

      if (expRes.error) throw expRes.error
      const vendorMap = new Map((venRes.data || []).map((v) => [v.id, v]))
      const enriched = (await withPayState(expRes.data)).rows.map((e) => ({
        ...e,
        categoryKey: matchInternalCategoryKey(e, latestCats),
        vendorName:
          e.advance_payer_name ||
          vendorMap.get(e.vendor_id)?.name ||
          vendorMap.get(e.vendor_id)?.vendor_name ||
          '-',
      }))
      setExpenses(enriched)
      setVendors(venRes.data || [])
    } catch (err) {
      console.error('Failed to load office/operating expenses:', err)
      setError('ไม่สามารถโหลดข้อมูลค่าใช้จ่ายสำนักงานและดำเนินงานได้')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const getCategoryLabel = useCallback(
    (key) => categories.find((c) => c.key === key)?.label || 'ค่าใช้จ่ายสำนักงาน',
    [categories]
  )

  const dateScopedExpenses = useMemo(
    () => expenses.filter((e) => matchesAccountingDateFilter(e.expense_date, dateFilter)),
    [expenses, dateFilter]
  )

  const filteredExpenses = useMemo(() => {
    return dateScopedExpenses.filter((e) => {
      if (categoryFilter !== 'all' && e.categoryKey !== categoryFilter) return false
      if (search.trim()) {
        const q = search.toLowerCase()
        return (
          (e.expense_no || '').toLowerCase().includes(q) ||
          (e.description || '').toLowerCase().includes(q) ||
          (e.vendorName || '').toLowerCase().includes(q) ||
          (e.vendor_tax_invoice_no || '').toLowerCase().includes(q)
        )
      }
      return true
    })
  }, [dateScopedExpenses, categoryFilter, search])

  useEffect(() => {
    setCurrentPage(1)
  }, [categoryFilter, search, dateFilter])

  const paginatedExpenses = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filteredExpenses.slice(start, start + pageSize)
  }, [filteredExpenses, currentPage, pageSize])

  const kpis = useMemo(() => {
    let total = 0
    let utilities = 0
    let repairAndTravel = 0
    let officeAndOther = 0
    dateScopedExpenses.filter((e) => !isCancelledStatus(e.status)).forEach((e) => {
      const amt = Number(e.total_amount || 0)
      total += amt
      if (e.categoryKey === 'utilities') utilities += amt
      else if (e.categoryKey === 'repair' || e.categoryKey === 'travel') repairAndTravel += amt
      else officeAndOther += amt
    })
    return { total, utilities, repairAndTravel, officeAndOther }
  }, [dateScopedExpenses])

  const handleAddCategory = async (e) => {
    e.preventDefault()
    if (!requireWrite(profile?.role, 'expenses')) return
    if (!newCategoryName.trim()) return
    const updated = await addInternalCategoryDb({
      label: newCategoryName.trim(),
      accountCode: newCategoryAccount,
    })
    setCategories(updated)
    setNewCategoryName('')
    setShowCategoryModal(false)
    loadData()
  }

  const handleDeleteCustomCategory = async (catObj) => {
    if (!requireWrite(profile?.role, 'expenses')) return
    const updated = await removeInternalCategoryDb(catObj)
    setCategories(updated)
    if (categoryFilter === catObj?.key) setCategoryFilter('all')
  }

  const handlePrintReport = () => {
    const win = window.open('', '_blank', 'width=1024,height=760')
    if (!win) return
    const periodLabel = formatAccountingDateFilterLabel(dateFilter)
    const catLabel = categoryFilter === 'all' ? 'ทั้งหมด' : getCategoryLabel(categoryFilter)
    const reportRows = filteredExpenses.filter((e) => !isCancelledStatus(e.status))
    const sumSub = reportRows.reduce((s, e) => s + Number(e.subtotal || 0), 0)
    const sumVat = reportRows.reduce((s, e) => s + Number(e.vat_amount || 0), 0)
    const sumTotal = reportRows.reduce((s, e) => s + Number(e.total_amount || 0), 0)

    const rowsHtml = reportRows
      .map(
        (r, i) => `
        <tr>
          <td style="text-align:center;">${i + 1}</td>
          <td>${escHtml(r.expense_date)}</td>
          <td style="font-weight:bold;">${escHtml(r.expense_no)}</td>
          <td>${escHtml(getCategoryLabel(r.categoryKey))}</td>
          <td>${escHtml(r.description || '-')}</td>
          <td>${escHtml(r.vendorName || '-')}</td>
          <td style="text-align:right;">${baht(r.subtotal || 0)}</td>
          <td style="text-align:right;">${baht(r.vat_amount || 0)}</td>
          <td style="text-align:right;font-weight:bold;">${baht(r.total_amount || 0)}</td>
        </tr>`
      )
      .join('')

    win.document.write(`<!doctype html>
<html lang="th"><head><meta charset="utf-8" /><title>รายงานค่าใช้จ่ายสำนักงานและดำเนินงาน</title>
<style>
  body { font-family: 'Sarabun', 'Prompt', sans-serif; color: #0f172a; padding: 24px; font-size: 12px; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  .meta { font-size: 11px; color: #475569; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; vertical-align: top; }
  th { background: #f1f5f9; font-weight: bold; text-align: left; font-size: 11px; }
  tfoot td { background: #f8fafc; font-weight: bold; }
  .sigs { display: flex; justify-content: space-between; margin-top: 40px; text-align: center; font-size: 11px; }
  .sig-box { width: 28%; border-top: 1px solid #64748b; padding-top: 6px; }
  @media print { body { padding: 0; } }
</style></head><body>
  <h1>บริษัท อันวาแอนด์โค จำกัด (ANVA &amp; CO.)</h1>
  <div class="meta"><strong>รายงานค่าใช้จ่ายสำนักงานและดำเนินงาน (OPEX)</strong> · หมวด: ${escHtml(catLabel)} · ช่วงเวลา: ${escHtml(periodLabel)} · จำนวน ${reportRows.length} รายการ</div>
  <table>
    <thead>
      <tr>
        <th style="width:32px;text-align:center;">#</th>
        <th style="width:82px;">วันที่</th>
        <th style="width:110px;">เลขที่เอกสาร</th>
        <th style="width:130px;">หมวดหมู่</th>
        <th>รายละเอียดรายการ</th>
        <th style="width:120px;">ผู้รับเงิน/ร้านค้า</th>
        <th style="width:85px;text-align:right;">ก่อน VAT</th>
        <th style="width:75px;text-align:right;">VAT 7%</th>
        <th style="width:95px;text-align:right;">รวมสุทธิ</th>
      </tr>
    </thead>
    <tbody>${rowsHtml || '<tr><td colspan="9" style="text-align:center;">ไม่มีรายการ</td></tr>'}</tbody>
    <tfoot>
      <tr>
        <td colspan="6" style="text-align:right;">รวมทั้งสิ้น (${reportRows.length} รายการ)</td>
        <td style="text-align:right;">${baht(sumSub)}</td>
        <td style="text-align:right;">${baht(sumVat)}</td>
        <td style="text-align:right;">${baht(sumTotal)} บาท</td>
      </tr>
    </tfoot>
  </table>
  <div class="sigs">
    <div class="sig-box">ผู้จัดทำ / ผู้เบิกจ่าย</div>
    <div class="sig-box">ผู้ตรวจสอบ (ฝ่ายบัญชี)</div>
    <div class="sig-box">ผู้อนุมัติ</div>
  </div>
</body></html>`)
    win.document.close()
    win.focus()
    setTimeout(() => win.print(), 250)
  }

  const handlePrintVoucher = (row) => {
    if (!row) return
    const win = window.open('', '_blank', 'width=840,height=700')
    if (!win) return
    const cat = getCategoryLabel(row.categoryKey)
    win.document.write(`<!doctype html>
<html lang="th"><head><meta charset="utf-8" /><title>ใบสำคัญจ่าย ${escHtml(row.expense_no)}</title>
<style>
  body { font-family: 'Sarabun', 'Prompt', sans-serif; color: #0f172a; padding: 28px; font-size: 13px; }
  .head { display: flex; justify-content: space-between; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 16px; }
  h1 { font-size: 18px; margin: 0; }
  .badge { font-size: 12px; font-weight: bold; border: 1px solid #0f172a; padding: 4px 10px; border-radius: 6px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 16px; background: #f8fafc; padding: 12px; border: 1px solid #cbd5e1; border-radius: 8px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; }
  th { background: #f1f5f9; text-align: left; }
  .sigs { display: flex; justify-content: space-between; margin-top: 52px; text-align: center; font-size: 12px; }
  .sig-box { width: 28%; border-top: 1px solid #475569; padding-top: 6px; }
</style></head><body>
  <div class="head">
    <div>
      <h1>บริษัท อันวาแอนด์โค จำกัด (ANVA &amp; CO.)</h1>
      <div>ใบสำคัญจ่ายค่าใช้จ่ายสำนักงานและดำเนินงาน (Payment Voucher)</div>
    </div>
    <div class="badge">${escHtml(row.expense_no)}</div>
  </div>
  <div class="grid">
    <div><strong>วันที่จ่าย:</strong> ${escHtml(row.expense_date)}</div>
    <div><strong>หมวดหมู่:</strong> ${escHtml(cat)}</div>
    <div><strong>ผู้รับเงิน / ร้านค้า:</strong> ${escHtml(row.vendorName || '-')}</div>
    <div><strong>ช่องทางชำระเงิน:</strong> ${escHtml(row.payment_method || '-')}</div>
    <div><strong>เลขที่ใบกำกับภาษี:</strong> ${escHtml(row.vendor_tax_invoice_no || '-')}</div>
    <div><strong>รหัสบัญชี:</strong> ${escHtml(row.account_code || '-')}</div>
  </div>
  <table>
    <thead>
      <tr>
        <th>รายละเอียดค่าใช้จ่าย</th>
        <th style="width:120px;text-align:right;">ยอดก่อน VAT</th>
        <th style="width:100px;text-align:right;">VAT 7%</th>
        <th style="width:110px;text-align:right;">หัก ณ ที่จ่าย</th>
        <th style="width:130px;text-align:right;">รวมสุทธิ</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>${escHtml(row.description || '-')}</td>
        <td style="text-align:right;">${baht(row.subtotal || 0)}</td>
        <td style="text-align:right;">${baht(row.vat_amount || 0)}</td>
        <td style="text-align:right;">${baht(row.wht_amount || 0)}</td>
        <td style="text-align:right;font-weight:bold;">${baht(row.total_amount || 0)} บาท</td>
      </tr>
    </tbody>
  </table>
  <div class="sigs">
    <div class="sig-box">ผู้เบิก / ผู้บันทึก<br/>วันที่ ....../....../......</div>
    <div class="sig-box">ผู้ตรวจสอบ (บัญชี)<br/>วันที่ ....../....../......</div>
    <div class="sig-box">ผู้อนุมัติจ่าย<br/>วันที่ ....../....../......</div>
  </div>
</body></html>`)
    win.document.close()
    win.focus()
    setTimeout(() => win.print(), 250)
  }

  return (
    <div className="space-y-4">
      {/* Header Card */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-600 dark:text-amber-400 shrink-0">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
              ค่าใช้จ่ายสำนักงานและดำเนินงาน (OPEX)
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              บริหารจัดการค่าสาธารณูปโภค ค่าซ่อมบำรุง ค่าเดินทาง วัสดุสำนักงาน และค่าใช้จ่ายดำเนินงานส่วนกลาง
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handlePrintReport}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 shadow-2xs transition cursor-pointer"
          >
            <Printer className="h-4 w-4" />
            <span>พิมพ์รายงาน (PDF)</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/accounting/expenses/new?kind=internal')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 px-4 py-2 text-xs font-semibold text-slate-950 shadow-2xs transition cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>บันทึกค่าใช้จ่ายสำนักงาน</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-2xs">
          <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
            <Receipt className="h-3.5 w-3.5 text-slate-400" />
            <span>รวมค่าใช้จ่ายดำเนินงาน</span>
          </div>
          <div className="mt-1.5 text-xl font-bold text-slate-900 dark:text-white font-sans tabular-nums">
            ฿{baht(kpis.total)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">{dateScopedExpenses.length} รายการ</div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-2xs">
          <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
            <Zap className="h-3.5 w-3.5 text-amber-500" />
            <span>สาธารณูปโภค (น้ำ/ไฟ/เน็ต)</span>
          </div>
          <div className="mt-1.5 text-xl font-bold text-slate-900 dark:text-white font-sans tabular-nums">
            ฿{baht(kpis.utilities)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-2xs">
          <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
            <Wrench className="h-3.5 w-3.5 text-orange-500" />
            <span>ซ่อมบำรุงและเดินทาง</span>
          </div>
          <div className="mt-1.5 text-xl font-bold text-slate-900 dark:text-white font-sans tabular-nums">
            ฿{baht(kpis.repairAndTravel)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-2xs">
          <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
            <Briefcase className="h-3.5 w-3.5 text-indigo-500" />
            <span>สำนักงานและค่าธรรมเนียม</span>
          </div>
          <div className="mt-1.5 text-xl font-bold text-slate-900 dark:text-white font-sans tabular-nums">
            ฿{baht(kpis.officeAndOther)}
          </div>
        </div>
      </div>

      {/* Filters & Category Management */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-2xs space-y-3">
        <AccountingDateFilter
          value={dateFilter}
          onChange={setDateFilter}
          dateLabel="วันที่จ่าย"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`rounded-full px-3 py-1 text-xs font-medium border transition cursor-pointer whitespace-nowrap ${
                categoryFilter === 'all'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100 font-semibold'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-slate-400 hover:bg-slate-50'
              }`}
            >
              ทั้งหมด
            </button>

            {categories.map((c) => {
              const active = categoryFilter === c.key
              return (
                <div key={c.key} className="inline-flex items-center">
                  <button
                    type="button"
                    onClick={() => setCategoryFilter(c.key)}
                    className={`rounded-full px-3 py-1 text-xs font-medium border transition cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100 font-semibold'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-slate-400 hover:bg-slate-50'
                    }`}
                  >
                    <span>{c.label}</span>
                    {!c.isDefault && (
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={(e) => {
                          e.stopPropagation()
                          handleDeleteCustomCategory(c)
                        }}
                        className="ml-0.5 text-slate-400 hover:text-rose-500"
                        title="ลบหมวดหมู่นี้"
                      >
                        ×
                      </span>
                    )}
                  </button>
                </div>
              )
            })}

            <button
              type="button"
              onClick={() => setShowCategoryModal(true)}
              className="rounded-full px-3 py-1 text-xs font-semibold border border-dashed border-amber-400 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition cursor-pointer inline-flex items-center gap-1"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>เพิ่มหมวดหมู่</span>
            </button>
          </div>

          <div className="relative min-w-[240px]">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              placeholder="ค้นหาเลขที่ EXP, รายละเอียด, ร้านค้า..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
            />
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="table-auto w-full text-left text-xs text-slate-600 dark:text-slate-300">
            <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-slate-700 font-semibold text-[11px]">
              <tr>
                <th className="py-2.5 px-3.5 whitespace-nowrap">เลขที่เอกสาร</th>
                <th className="py-2.5 px-3 whitespace-nowrap">วันที่จ่าย</th>
                <th className="py-2.5 px-3 whitespace-nowrap">หมวดหมู่</th>
                <th className="py-2.5 px-3 min-w-[220px]">รายละเอียด</th>
                <th className="py-2.5 px-3 whitespace-nowrap">ผู้รับเงิน / ร้านค้า</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">ยอดรวมสุทธิ</th>
                <th className="py-2.5 px-3 text-center whitespace-nowrap">สถานะ</th>
                <th className="py-2.5 px-3.5 text-center whitespace-nowrap">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan="8" className="text-center py-12 text-slate-400">
                    กำลังโหลดข้อมูลค่าใช้จ่ายสำนักงาน...
                  </td>
                </tr>
              ) : paginatedExpenses.length === 0 ? (
                <tr>
                  <td colSpan="8" className="text-center py-12 text-slate-400">
                    ไม่พบรายการค่าใช้จ่ายตามเงื่อนไขที่เลือก
                  </td>
                </tr>
              ) : (
                paginatedExpenses.map((row) => {
                  const isPaid = row.status === 'จ่ายเงินแล้ว'
                  return (
                    <tr
                      key={row.id}
                      onClick={() => setSelectedDetail(row)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition"
                    >
                      <td className="py-2.5 px-3.5 font-semibold text-slate-900 dark:text-white whitespace-nowrap tabular-nums">
                        {row.expense_no}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap tabular-nums">{row.expense_date}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium border ${getCategoryBadgeCls(row.categoryKey)}`}>
                          {getCategoryLabel(row.categoryKey)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-800 dark:text-slate-200 font-medium">
                        {row.description || '-'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">{row.vendorName}</td>
                      <td className="py-2.5 px-3 text-right font-sans tabular-nums font-bold text-slate-900 dark:text-white whitespace-nowrap">
                        ฿{baht(row.total_amount || 0)}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium border ${
                            isPaid
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {isPaid ? <CheckCircle2 className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
                          <span>{row.status || 'จ่ายเงินแล้ว'}</span>
                        </span>
                      </td>
                      <td className="py-2.5 px-3.5 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedDetail(row)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-sky-50 hover:text-sky-600 hover:border-sky-200 transition cursor-pointer"
                            title="ดูรายละเอียด"
                            aria-label="ดูรายละเอียด"
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePrintVoucher(row)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-amber-50 hover:text-amber-700 hover:border-amber-200 transition cursor-pointer"
                            title="พิมพ์ใบสำคัญจ่าย"
                            aria-label="พิมพ์ใบสำคัญจ่าย"
                          >
                            <Printer className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {!loading && filteredExpenses.length > 0 && (
          <div className="border-t border-slate-100 dark:border-slate-800 px-3 py-2">
            <Pagination
              currentPage={currentPage}
              totalItems={filteredExpenses.length}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(s) => {
                setPageSize(s)
                setCurrentPage(1)
              }}
              pageSizeOptions={[10, 15, 30, 50]}
            />
          </div>
        )}
      </div>

      {/* Add Category Modal */}
      {showCategoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleAddCategory}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Tag className="h-4 w-4 text-amber-600" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">เพิ่มหมวดหมู่ค่าใช้จ่ายใหม่</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCategoryModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                  ชื่อหมวดหมู่ <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="เช่น ค่าเช่าสำนักงาน, ค่ารับรองลูกค้า, ค่าประกันภัย..."
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                  ผูกหมวดบัญชี (Chart of Accounts)
                </label>
                <SearchableSelect
                  value={newCategoryAccount}
                  onChange={(val) => setNewCategoryAccount(val)}
                  options={accounts.map((acc) => ({
                    value: acc.code,
                    label: acc.name,
                    badge: acc.code,
                    keywords: `${acc.code} ${acc.name}`,
                  }))}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowCategoryModal(false)}
                className="px-3.5 py-1.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-xl bg-slate-900 text-white font-semibold hover:bg-slate-800 cursor-pointer"
              >
                บันทึกหมวดหมู่
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Detail Modal */}
      {selectedDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden text-xs">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {selectedDetail.expense_no}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {getCategoryLabel(selectedDetail.categoryKey)} · วันที่ {selectedDetail.expense_date}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <div className="grid grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700">
                <div>
                  <span className="text-slate-500 block">ผู้รับเงิน / ร้านค้า</span>
                  <strong className="text-slate-900 dark:text-white">{selectedDetail.vendorName}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">ช่องทางชำระเงิน</span>
                  <strong className="text-slate-900 dark:text-white">{selectedDetail.payment_method || '-'}</strong>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-500 block">รายละเอียด</span>
                  <strong className="text-slate-900 dark:text-white">{selectedDetail.description || '-'}</strong>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <span className="text-[11px] text-slate-500 block">ก่อน VAT</span>
                  <strong className="font-sans tabular-nums text-sm">฿{baht(selectedDetail.subtotal || 0)}</strong>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <span className="text-[11px] text-slate-500 block">VAT 7%</span>
                  <strong className="font-sans tabular-nums text-sm">฿{baht(selectedDetail.vat_amount || 0)}</strong>
                </div>
                <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                  <span className="text-[11px] text-emerald-700 dark:text-emerald-300 block">รวมสุทธิ</span>
                  <strong className="font-sans tabular-nums text-sm text-emerald-800 dark:text-emerald-200">
                    ฿{baht(selectedDetail.total_amount || 0)}
                  </strong>
                </div>
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => handlePrintVoucher(selectedDetail)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold px-3.5 py-2 text-xs transition cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>พิมพ์ใบสำคัญจ่าย (PDF)</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
              >
                ปิด
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
