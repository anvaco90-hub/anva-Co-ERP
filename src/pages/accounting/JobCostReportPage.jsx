import { useState, useEffect, useCallback, useMemo } from 'react'
import { rowClick } from '../../lib/rowClick'
import { Link, useNavigate } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import { baht } from '../../lib/projects'
import { exportToCSV } from '../../lib/accounting'
import SearchableSelect from '../../components/SearchableSelect'
import PageHeader from '../../components/common/PageHeader'
import Button from '../../components/common/Button'
import {
  THAI_MONTH_SHORT,
  buildMonthlyJobCostRows,
  buildMonthlyTrendForProject,
} from '../../lib/monthlyJobCostUtils'
import { loadSiteCosts } from '../../lib/projectCostData'
import { useAuth } from '../../context/AuthContext'
import { can } from '../../lib/permissions'
import {
  BarChart3,
  Download,
  RefreshCw,
  Calendar,
  Building2,
} from 'lucide-react'

const THAI_MONTHS_FULL = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
]

export default function JobCostReportPage() {
  const navigate = useNavigate()
  const now = new Date()
  const [selectedYear, setSelectedYear] = useState(now.getFullYear())
  const [selectedMonth, setSelectedMonth] = useState('ALL') // 'ALL' | 1..12
  const [selectedProjectId, setSelectedProjectId] = useState('ALL')
  const [viewTab, setViewTab] = useState('projects') // 'projects' | 'monthly'
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [projects, setProjects] = useState([])
  const [purchaseOrders, setPurchaseOrders] = useState([])
  const [expenses, setExpenses] = useState([])
  const [stockIssues, setStockIssues] = useState([])
  const [stockAdjustments, setStockAdjustments] = useState([])
  const [salesInvoices, setSalesInvoices] = useState([])
  const [taxReceipts, setTaxReceipts] = useState([])
  const [creditNotes, setCreditNotes] = useState([])
  const [lotUsage, setLotUsage] = useState([])
  const [stockIns, setStockIns] = useState([])
  const [siteCosts, setSiteCosts] = useState({})
  const { profile } = useAuth()
  const canSeeOffice = can(profile?.role, 'accounting')

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [prjRes, poRes, expRes, issRes, adjRes, invRes, rcRes, cnRes, usageRes, stkInRes] = await Promise.all([
        supabase.from('projects').select('id, project_code, project_name').order('project_code'),
        fetchAll(() => supabase.from('purchase_orders').select('id, project_id, order_date, created_at, subtotal, vat_amount, total_amount, grand_total, status, purchase_order_items(item_id, quantity, goods_receipt_items(stock_lots(item_id)))')),
        fetchAll(() => supabase.from('expenses').select('id, project_id, po_id, expense_date, created_at, subtotal, vat_amount, total_amount, status')),
        fetchAll(() => supabase
          .from('stock_issues')
          .select('id, project_id, issue_date, created_at, approval_status, stock_issue_items(id, item_id, quantity, unit_cost, inventory_items(avg_unit_cost))'))
          .then((r) =>
            r.error
              ? fetchAll(() => supabase
                  .from('stock_issues')
                  .select('id, project_id, issue_date, created_at, stock_issue_items(id, item_id, quantity, unit_cost, inventory_items(avg_unit_cost))'))
              : r
          ),
        fetchAll(() => supabase
          .from('stock_adjustments')
          .select('id, source_project_id, item_id, qty_before, qty_after, unit_cost, created_at, inventory_items(avg_unit_cost)')),
        fetchAll(() => supabase
          .from('sales_invoices')
          .select('id, project_id, issue_date, created_at, subtotal, vat_amount, total_amount, status')),
        // cash sales only: receipts without a BL
        fetchAll(() => supabase
          .from('tax_receipts')
          .select('id, project_id, billing_id, issue_date, created_at, subtotal, vat_amount, total_amount, status')
          .is('billing_id', null)),
        fetchAll(() => supabase
          .from('credit_notes')
          .select('id, project_id, invoice_id, tax_receipt_id, issue_date, created_at, subtotal, vat_amount, total_amount, status')),
        // 175: lots each issue line used (own PO lots are not costed again; other projects' use credits the buyer)
        fetchAll(() => supabase
          .from('stock_issue_lot_usage')
          .select('id, issue_item_id, qty, lot_unit_cost, lot_type, source_project_id, stock_issues(project_id, issue_date, created_at, approval_status)')),
        // 177: direct stock-in journals (Dr 1140-01) of projects
        fetchAll(() => supabase
          .from('journal_entries')
          .select('id, project_id, entry_date, accounting_status, journal_entry_lines(debit)')
          .eq('reference_type', 'STK-IN')
          .not('project_id', 'is', null)),
      ])

      const site = await loadSiteCosts({ canSeeOffice, projectIds: (prjRes.data || []).map((p) => p.id) })
      setSiteCosts(site)
      setLoadError(site.warnings.join(' · ') || loadErrorOf(prjRes, poRes, expRes, issRes, adjRes, invRes, rcRes, cnRes, usageRes, stkInRes))
      setProjects(prjRes.data || [])
      setPurchaseOrders(poRes.data || [])
      setExpenses(expRes.data || [])
      setStockIssues(issRes.data || [])
      setStockAdjustments(adjRes.data || [])
      setSalesInvoices(invRes.data || [])
      setTaxReceipts(rcRes.data || [])
      setCreditNotes(cnRes.data || [])
      setLotUsage(usageRes.data || [])
      setStockIns(stkInRes.data || [])
    } finally {
      setLoading(false)
    }
  }, [canSeeOffice])

  useEffect(() => {
    loadData()
  }, [loadData])

  const projectOptions = useMemo(
    () => [
      { value: 'ALL', label: 'ทุกโครงการ' },
      ...projects.map((p) => ({
        value: p.id,
        label: `${p.project_code} - ${p.project_name}`,
      })),
    ],
    [projects]
  )

  const projectRows = useMemo(() => {
    const filteredProjects =
      selectedProjectId === 'ALL' ? projects : projects.filter((p) => p.id === selectedProjectId)
    return buildMonthlyJobCostRows({
      year: selectedYear,
      month: selectedMonth,
      projects: filteredProjects,
      purchaseOrders,
      expenses,
      stockIssues,
      stockAdjustments,
      salesInvoices,
      taxReceipts,
      creditNotes,
      lotUsage,
      stockIns,
      fleet: siteCosts.fleet,
      laborLines: siteCosts.laborLines,
      retentionPayments: siteCosts.retentionPayments,
      payrollEntries: siteCosts.payrollEntries,
      officeByProject: siteCosts.officeByProject,
    })
  }, [
    selectedYear,
    selectedMonth,
    selectedProjectId,
    projects,
    purchaseOrders,
    expenses,
    stockIssues,
    stockAdjustments,
    salesInvoices,
    taxReceipts,
    creditNotes,
    lotUsage,
    stockIns,
    siteCosts,
  ])

  const monthlyTrend = useMemo(
    () =>
      buildMonthlyTrendForProject({
        year: selectedYear,
        projectId: selectedProjectId,
        projects,
        purchaseOrders,
        expenses,
        stockIssues,
        stockAdjustments,
        salesInvoices,
        taxReceipts,
        creditNotes,
        lotUsage,
        stockIns,
        fleet: siteCosts.fleet,
        laborLines: siteCosts.laborLines,
        retentionPayments: siteCosts.retentionPayments,
        payrollEntries: siteCosts.payrollEntries,
        officeByProject: siteCosts.officeByProject,
      }),
    [
      selectedYear,
      selectedProjectId,
      projects,
      purchaseOrders,
      expenses,
      stockIssues,
      stockAdjustments,
      salesInvoices,
      taxReceipts,
      creditNotes,
      lotUsage,
      stockIns,
      siteCosts,
    ]
  )

  const totals = useMemo(() => {
    const revenue = projectRows.reduce((s, r) => s + r.revenue, 0)
    const poCost = projectRows.reduce((s, r) => s + r.poCost, 0)
    const expenseCost = projectRows.reduce((s, r) => s + r.expenseCost, 0)
    const storeNetCost = projectRows.reduce((s, r) => s + r.storeNetCost, 0)
    const laborCost = projectRows.reduce((s, r) => s + r.laborCost, 0)
    const officeCost = projectRows.reduce((s, r) => s + r.officeCost, 0)
    const totalCost = projectRows.reduce((s, r) => s + r.totalCost, 0)
    const grossProfit = revenue - totalCost
    const marginPct = revenue > 0 ? Math.round((grossProfit / revenue) * 10000) / 100 : 0
    return { revenue, poCost, expenseCost, storeNetCost, laborCost, officeCost, totalCost, grossProfit, marginPct }
  }, [projectRows])

  const handleExport = () => {
    if (viewTab === 'projects') {
      const rows = projectRows.map((r) => ({
        รหัสโครงการ: r.project_code,
        ชื่อโครงการ: r.project_name,
        รายได้_วางบิลและขายสด: r.revenue,
        ต้นทุน_PO: r.poCost,
        ค่าใช้จ่าย_EXP: r.expenseCost,
        เบิกสโตร์สุทธิ: r.storeNetCost,
        ค่าแรง_ฟลีต_เงินเดือน: r.laborCost,
        ปันส่วนออฟฟิศ: r.officeCost,
        ต้นทุนรวม: r.totalCost,
        กำไรขั้นต้น: r.grossProfit,
        อัตรากำไร_เปอร์เซ็นต์: r.marginPct,
      }))
      exportToCSV(`JobCost_ByProject_${selectedYear}_${selectedMonth}`, rows)
    } else {
      const rows = monthlyTrend.map((m) => ({
        เดือน: `${m.label} ${Number(selectedYear) + 543}`,
        รายได้_วางบิลและขายสด: m.revenue,
        ต้นทุน_PO: m.poCost,
        ค่าใช้จ่าย_EXP: m.expenseCost,
        เบิกสโตร์สุทธิ: m.storeNetCost,
        ค่าแรง_ฟลีต_เงินเดือน: m.laborCost,
        ปันส่วนออฟฟิศ: m.officeCost,
        ต้นทุนรวม: m.totalCost,
        กำไรขั้นต้น: m.grossProfit,
        อัตรากำไร_เปอร์เซ็นต์: m.marginPct,
      }))
      exportToCSV(`JobCost_Monthly_${selectedYear}`, rows)
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        icon={BarChart3}
        title="ต้นทุนงานรายเดือน"
        subtitle="ยอดก่อน VAT ของแต่ละโครงการ: รายได้วางบิลและขายสด (หักใบลดหนี้) ต้นทุนซื้อ ค่าใช้จ่าย เบิกสโตร์ ค่าแรง ฟลีตการ์ด ค่าประกันงาน เงินเดือน และปันส่วนออฟฟิศ (ตามสิทธิ์ที่เห็น)"
        actions={
          <>
            <Button variant="secondary" icon={<RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />} onClick={loadData} disabled={loading}>รีเฟรช</Button>
            <Button icon={<Download className="h-4 w-4" />} onClick={handleExport}>ส่งออก Excel</Button>
          </>
        }
      />
      <LoadError error={loadError} onRetry={loadData} loading={loading} />

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200">
          <Calendar className="h-4 w-4 text-slate-400" />
          ช่วงเวลา
        </span>
        <select
          value={selectedYear}
          onChange={(e) => setSelectedYear(Number(e.target.value))}
          className="erp-field w-auto"
        >
          {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => (
            <option key={y} value={y}>ปี พ.ศ. {y + 543}</option>
          ))}
        </select>
        <select
          value={selectedMonth}
          onChange={(e) => setSelectedMonth(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
          className="erp-field w-auto"
        >
          <option value="ALL">ทั้งปี</option>
          {THAI_MONTHS_FULL.map((m, idx) => (
            <option key={m} value={idx + 1}>{m}</option>
          ))}
        </select>
        <div className="w-full sm:ml-auto sm:w-80">
          <SearchableSelect
            size="sm"
            value={selectedProjectId}
            onChange={setSelectedProjectId}
            options={projectOptions}
            placeholder="ค้นหาโครงการ"
          />
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['รายได้รวม (วางบิล + ขายสด)', `${baht(totals.revenue)} บ.`, 'text-emerald-700 dark:text-emerald-400'],
          ['ต้นทุนรวม', `${baht(totals.totalCost)} บ.`, 'text-slate-900 dark:text-slate-100'],
          ['กำไรขั้นต้น', `${baht(totals.grossProfit)} บ.`, totals.grossProfit >= 0 ? 'text-sky-600' : 'text-rose-600'],
          ['อัตรากำไรเฉลี่ย', `${totals.marginPct.toFixed(2)}%`, 'text-slate-900 dark:text-slate-100'],
        ].map(([label, v, tone]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs text-slate-500">{label}</div>
            <div className={`text-lg font-bold tabular-nums ${tone}`}>{v}</div>
          </div>
        ))}
      </div>

      {/* Sub-Tabs */}
      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-sm dark:border-slate-800 dark:bg-slate-900">
        <button
          type="button"
          onClick={() => setViewTab('projects')}
          className={`rounded-lg px-4 py-1.5 font-semibold cursor-pointer ${
            viewTab === 'projects' ? 'bg-[var(--primary)] text-white' : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          รายโครงการ ({projectRows.length})
        </button>
        <button
          type="button"
          onClick={() => setViewTab('monthly')}
          className={`rounded-lg px-4 py-1.5 font-semibold cursor-pointer ${
            viewTab === 'monthly' ? 'bg-[var(--primary)] text-white' : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          รายเดือน (12 เดือน)
        </button>
      </div>

      {/* Table View */}
      {viewTab === 'projects' ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full min-w-[1180px] text-left text-sm border-collapse">
            <thead className="erp-thead whitespace-nowrap">
              <tr>
                <th className="py-2 px-3">โครงการ</th>
                <th className="py-2 px-3 text-right">รายได้ (INV)</th>
                <th className="py-2 px-3 text-right">ต้นทุนซื้อ (PO/ซื้อตรง)</th>
                <th className="py-2 px-3 text-right">ค่าใช้จ่าย</th>
                <th className="py-2 px-3 text-right">เบิกสโตร์สุทธิ</th>
                <th className="py-2 px-3 text-right">ค่าแรง/ฟลีต/เงินเดือน</th>
                <th className="py-2 px-3 text-right">ปันส่วนออฟฟิศ</th>
                <th className="py-2 px-3 text-right">ต้นทุนรวม</th>
                <th className="py-2 px-3 text-right">กำไรขั้นต้น</th>
                <th className="py-2 px-3 text-right">อัตรากำไร</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={10} className="erp-empty">กำลังโหลดข้อมูล...</td>
                </tr>
              ) : projectRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="erp-empty">ไม่มีข้อมูลในช่วงเวลาที่เลือก</td>
                </tr>
              ) : (
                projectRows.map((r) => (
                  <tr key={r.project_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50" {...rowClick(r.project_id && (() => navigate(`/projects/${r.project_id}`)))}>
                    <td className="py-1.5 px-3">
                      <Link
                        to={`/projects/${r.project_id}`}
                        className="inline-flex items-center gap-1.5 font-semibold text-slate-800 hover:text-sky-600"
                      >
                        <Building2 className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                        <span className="font-mono text-sky-600">{r.project_code}</span>
                        <span>{r.project_name}</span>
                      </Link>
                    </td>
                    <td className="py-1.5 px-3 text-right tabular-nums font-semibold text-emerald-700">{baht(r.revenue)}</td>
                    <td className="py-1.5 px-3 text-right tabular-nums">{baht(r.poCost)}</td>
                    <td className="py-1.5 px-3 text-right tabular-nums">{baht(r.expenseCost)}</td>
                    <td className="py-1.5 px-3 text-right tabular-nums text-amber-700">{baht(r.storeNetCost)}</td>
                    <td className="py-1.5 px-3 text-right tabular-nums">{baht(r.laborCost)}</td>
                    <td className="py-1.5 px-3 text-right tabular-nums">{baht(r.officeCost)}</td>
                    <td className="py-1.5 px-3 text-right tabular-nums font-bold text-slate-900">{baht(r.totalCost)}</td>
                    <td className={`py-1.5 px-3 text-right tabular-nums font-bold ${r.grossProfit >= 0 ? 'text-sky-600' : 'text-rose-600'}`}>
                      {baht(r.grossProfit)}
                    </td>
                    <td className="py-1.5 px-3 text-right tabular-nums font-semibold">{r.marginPct.toFixed(1)}%</td>
                  </tr>
                ))
              )}
            </tbody>
            {projectRows.length > 0 && (
              <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-bold text-slate-800 dark:bg-slate-800/50 dark:border-slate-700 dark:text-slate-100 whitespace-nowrap">
                <tr>
                  <td className="py-1.5 px-3">รวมทั้งหมด ({projectRows.length} โครงการ)</td>
                  <td className="py-1.5 px-3 text-right tabular-nums text-emerald-700">{baht(totals.revenue)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{baht(totals.poCost)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{baht(totals.expenseCost)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums text-amber-700">{baht(totals.storeNetCost)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{baht(totals.laborCost)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{baht(totals.officeCost)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{baht(totals.totalCost)}</td>
                  <td className={`py-1.5 px-3 text-right tabular-nums ${totals.grossProfit >= 0 ? 'text-sky-600' : 'text-rose-600'}`}>
                    {baht(totals.grossProfit)}
                  </td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{totals.marginPct.toFixed(1)}%</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full min-w-[1120px] text-left text-sm border-collapse">
            <thead className="erp-thead whitespace-nowrap">
              <tr>
                <th className="py-2 px-3">เดือน (พ.ศ. {Number(selectedYear) + 543})</th>
                <th className="py-2 px-3 text-right">รายได้ (INV)</th>
                <th className="py-2 px-3 text-right">ต้นทุนซื้อ (PO/ซื้อตรง)</th>
                <th className="py-2 px-3 text-right">ค่าใช้จ่าย</th>
                <th className="py-2 px-3 text-right">เบิกสโตร์สุทธิ</th>
                <th className="py-2 px-3 text-right">ค่าแรง/ฟลีต/เงินเดือน</th>
                <th className="py-2 px-3 text-right">ปันส่วนออฟฟิศ</th>
                <th className="py-2 px-3 text-right">ต้นทุนรวม</th>
                <th className="py-2 px-3 text-right">กำไรขั้นต้น</th>
                <th className="py-2 px-3 text-right">อัตรากำไร</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {monthlyTrend.map((m) => (
                <tr key={m.month} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="py-1.5 px-3 font-semibold text-slate-800">{THAI_MONTHS_FULL[m.month - 1]}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums font-semibold text-emerald-700">{baht(m.revenue)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{baht(m.poCost)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{baht(m.expenseCost)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums text-amber-700">{baht(m.storeNetCost)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{baht(m.laborCost)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{baht(m.officeCost)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums font-bold text-slate-900">{baht(m.totalCost)}</td>
                  <td className={`py-1.5 px-3 text-right tabular-nums font-bold ${m.grossProfit >= 0 ? 'text-sky-600' : 'text-rose-600'}`}>
                    {baht(m.grossProfit)}
                  </td>
                  <td className="py-1.5 px-3 text-right tabular-nums font-semibold">{m.marginPct.toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
