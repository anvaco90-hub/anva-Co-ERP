import { useState, useEffect, useCallback, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import { exportToCSV } from '../../lib/accounting'
import SearchableSelect from '../../components/SearchableSelect'
import {
  THAI_MONTH_SHORT,
  buildMonthlyJobCostRows,
  buildMonthlyTrendForProject,
} from '../../lib/monthlyJobCostUtils'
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
  const now = new Date()
  const [selectedYear, setSelectedYear] = useState(now.getFullYear())
  const [selectedMonth, setSelectedMonth] = useState('ALL') // 'ALL' | 1..12
  const [selectedProjectId, setSelectedProjectId] = useState('ALL')
  const [viewTab, setViewTab] = useState('projects') // 'projects' | 'monthly'
  const [loading, setLoading] = useState(true)

  const [projects, setProjects] = useState([])
  const [purchaseOrders, setPurchaseOrders] = useState([])
  const [expenses, setExpenses] = useState([])
  const [stockIssues, setStockIssues] = useState([])
  const [stockAdjustments, setStockAdjustments] = useState([])
  const [costAllocationLines, setCostAllocationLines] = useState([])
  const [salesInvoices, setSalesInvoices] = useState([])

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [prjRes, poRes, expRes, issRes, adjRes, alcRes, invRes] = await Promise.all([
        supabase.from('projects').select('id, project_code, project_name').order('project_code'),
        supabase.from('purchase_orders').select('id, project_id, order_date, created_at, total_amount, grand_total, status'),
        supabase.from('expenses').select('id, project_id, po_id, expense_date, created_at, total_amount, status'),
        supabase
          .from('stock_issues')
          .select('id, project_id, issue_date, created_at, approval_status, stock_issue_items(quantity, unit_cost, inventory_items(avg_unit_cost))')
          .then((r) =>
            r.error
              ? supabase
                  .from('stock_issues')
                  .select('id, project_id, issue_date, created_at, stock_issue_items(quantity, unit_cost, inventory_items(avg_unit_cost))')
              : r
          ),
        supabase
          .from('stock_adjustments')
          .select('id, source_project_id, qty_before, qty_after, unit_cost, created_at, inventory_items(avg_unit_cost)')
          .then((r) => (r.error ? { data: [] } : r)),
        supabase
          .from('cost_allocation_lines')
          .select('id, project_id, allocated_amount, created_at, cost_allocations(allocation_date)')
          .then((r) => (r.error ? { data: [] } : r)),
        supabase
          .from('sales_invoices')
          .select('id, project_id, issue_date, created_at, total_amount, status')
          .then((r) => (r.error ? { data: [] } : r)),
      ])

      setProjects(prjRes.data || [])
      setPurchaseOrders(poRes.data || [])
      setExpenses(expRes.data || [])
      setStockIssues(issRes.data || [])
      setStockAdjustments(adjRes.data || [])
      setCostAllocationLines(alcRes.data || [])
      setSalesInvoices(invRes.data || [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const projectOptions = useMemo(
    () => [
      { value: 'ALL', label: 'ทุกโครงการ (All Projects)' },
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
      costAllocationLines,
      salesInvoices,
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
    costAllocationLines,
    salesInvoices,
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
        costAllocationLines,
        salesInvoices,
      }),
    [
      selectedYear,
      selectedProjectId,
      projects,
      purchaseOrders,
      expenses,
      stockIssues,
      stockAdjustments,
      costAllocationLines,
      salesInvoices,
    ]
  )

  const totals = useMemo(() => {
    const revenue = projectRows.reduce((s, r) => s + r.revenue, 0)
    const poCost = projectRows.reduce((s, r) => s + r.poCost, 0)
    const expenseCost = projectRows.reduce((s, r) => s + r.expenseCost, 0)
    const storeNetCost = projectRows.reduce((s, r) => s + r.storeNetCost, 0)
    const allocatedCost = projectRows.reduce((s, r) => s + r.allocatedCost, 0)
    const totalCost = projectRows.reduce((s, r) => s + r.totalCost, 0)
    const grossProfit = revenue - totalCost
    const marginPct = revenue > 0 ? Math.round((grossProfit / revenue) * 10000) / 100 : 0
    return { revenue, poCost, expenseCost, storeNetCost, allocatedCost, totalCost, grossProfit, marginPct }
  }, [projectRows])

  const handleExport = () => {
    if (viewTab === 'projects') {
      const rows = projectRows.map((r) => ({
        รหัสโครงการ: r.project_code,
        ชื่อโครงการ: r.project_name,
        รายได้วางบิล: r.revenue,
        ต้นทุน_PO: r.poCost,
        ค่าใช้จ่าย_EXP: r.expenseCost,
        เบิกสโตร์สุทธิ: r.storeNetCost,
        ต้นทุนเฉลี่ยร่วม: r.allocatedCost,
        ต้นทุนรวม: r.totalCost,
        กำไรขั้นต้น: r.grossProfit,
        อัตรากำไร_เปอร์เซ็นต์: r.marginPct,
      }))
      exportToCSV(`JobCost_ByProject_${selectedYear}_${selectedMonth}`, rows)
    } else {
      const rows = monthlyTrend.map((m) => ({
        เดือน: `${m.label} ${Number(selectedYear) + 543}`,
        รายได้วางบิล: m.revenue,
        ต้นทุน_PO: m.poCost,
        ค่าใช้จ่าย_EXP: m.expenseCost,
        เบิกสโตร์สุทธิ: m.storeNetCost,
        ต้นทุนเฉลี่ยร่วม: m.allocatedCost,
        ต้นทุนรวม: m.totalCost,
        กำไรขั้นต้น: m.grossProfit,
        อัตรากำไร_เปอร์เซ็นต์: m.marginPct,
      }))
      exportToCSV(`JobCost_Monthly_${selectedYear}`, rows)
    }
  }

  return (
    <div className="space-y-4">
      {/* Header Card */}
      <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="h-10 w-10 rounded-xl bg-[#E3F2FD] text-[#1E88E5] flex items-center justify-center shrink-0">
            <BarChart3 className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
              รายงานต้นทุนและกำไรรายโครงการ (แยกตามเดือน)
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              ตรวจสอบรายได้, ต้นทุน PO, ค่าใช้จ่าย EXP, ต้นทุนเบิกสโตร์สุทธิ และต้นทุนเฉลี่ยร่วมของแต่ละงานในแต่ละช่วงเวลา
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#1E88E5] ${loading ? 'animate-spin' : ''}`} />
            <span>รีเฟรช</span>
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#68B92E] hover:bg-[#529622] px-4 py-2 text-xs font-semibold text-white shadow-2xs cursor-pointer"
          >
            <Download className="h-4 w-4" />
            <span>ส่งออก Excel</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-600 inline-flex items-center gap-1.5">
            <Calendar className="h-4 w-4 text-[#1E88E5]" />
            <span>ช่วงเวลา:</span>
          </span>
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            className="rounded-xl border border-slate-200 px-3 py-1.5 font-semibold bg-white"
          >
            {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => (
              <option key={y} value={y}>ปี พ.ศ. {y + 543}</option>
            ))}
          </select>

          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
            className="rounded-xl border border-slate-200 px-3 py-1.5 font-semibold bg-white"
          >
            <option value="ALL">ทั้งปี (ทุกเดือน)</option>
            {THAI_MONTHS_FULL.map((m, idx) => (
              <option key={m} value={idx + 1}>{m}</option>
            ))}
          </select>
        </div>

        <div className="w-full sm:w-80">
          <SearchableSelect
            size="sm"
            value={selectedProjectId}
            onChange={setSelectedProjectId}
            options={projectOptions}
            placeholder="พิมพ์ค้นหาโครงการ หรือดูทุกโครงการ..."
          />
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-slate-500">รายได้รวม (วางบิล)</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-emerald-700">{baht(totals.revenue)} บ.</div>
        </div>
        <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-slate-500">ต้นทุนรวมทั้งหมด</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-slate-900">{baht(totals.totalCost)} บ.</div>
        </div>
        <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-slate-500">กำไรขั้นต้นสุทธิ</div>
          <div className={`mt-1 text-xl font-bold tabular-nums ${totals.grossProfit >= 0 ? 'text-[#1E88E5]' : 'text-rose-600'}`}>
            {baht(totals.grossProfit)} บ.
          </div>
        </div>
        <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-slate-500">อัตรากำไรเฉลี่ย (Margin)</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-slate-900">{totals.marginPct.toFixed(2)}%</div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs">
        <button
          type="button"
          onClick={() => setViewTab('projects')}
          className={`rounded-lg px-4 py-1.5 font-semibold cursor-pointer ${
            viewTab === 'projects' ? 'bg-[#1E88E5] text-white' : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          สรุปต้นทุน-กำไรรายโครงการ ({projectRows.length})
        </button>
        <button
          type="button"
          onClick={() => setViewTab('monthly')}
          className={`rounded-lg px-4 py-1.5 font-semibold cursor-pointer ${
            viewTab === 'monthly' ? 'bg-[#1E88E5] text-white' : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          ตารางเปรียบเทียบรายเดือน (12 เดือน)
        </button>
      </div>

      {/* Table View */}
      {viewTab === 'projects' ? (
        <div className="overflow-x-auto rounded-2xl border border-slate-200/90 bg-white shadow-sm">
          <table className="w-full min-w-[980px] text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 whitespace-nowrap">
              <tr>
                <th className="py-3 px-4">โครงการ</th>
                <th className="py-3 px-3 text-right">รายได้ (INV)</th>
                <th className="py-3 px-3 text-right">ต้นทุน PO</th>
                <th className="py-3 px-3 text-right">ค่าใช้จ่าย EXP</th>
                <th className="py-3 px-3 text-right">เบิกสโตร์สุทธิ</th>
                <th className="py-3 px-3 text-right">ต้นทุนเฉลี่ยร่วม</th>
                <th className="py-3 px-3 text-right">ต้นทุนรวม</th>
                <th className="py-3 px-3 text-right">กำไรขั้นต้น</th>
                <th className="py-3 px-4 text-right">Margin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">กำลังประมวลผลรายงานต้นทุน...</td>
                </tr>
              ) : projectRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">ไม่มีข้อมูลต้นทุนหรือรายได้ในช่วงเวลาที่เลือก</td>
                </tr>
              ) : (
                projectRows.map((r) => (
                  <tr key={r.project_id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <Link
                        to={`/projects/${r.project_id}`}
                        className="inline-flex items-center gap-1.5 font-semibold text-slate-800 hover:text-[#1E88E5]"
                      >
                        <Building2 className="h-3.5 w-3.5 text-[#1E88E5] shrink-0" />
                        <span className="font-mono text-[#1E88E5]">{r.project_code}</span>
                        <span>{r.project_name}</span>
                      </Link>
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums font-semibold text-emerald-700">{baht(r.revenue)}</td>
                    <td className="py-3 px-3 text-right tabular-nums">{baht(r.poCost)}</td>
                    <td className="py-3 px-3 text-right tabular-nums">{baht(r.expenseCost)}</td>
                    <td className="py-3 px-3 text-right tabular-nums text-amber-700">{baht(r.storeNetCost)}</td>
                    <td className="py-3 px-3 text-right tabular-nums text-purple-700">{baht(r.allocatedCost)}</td>
                    <td className="py-3 px-3 text-right tabular-nums font-bold text-slate-900">{baht(r.totalCost)}</td>
                    <td className={`py-3 px-3 text-right tabular-nums font-bold ${r.grossProfit >= 0 ? 'text-[#1E88E5]' : 'text-rose-600'}`}>
                      {baht(r.grossProfit)}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums font-semibold">{r.marginPct.toFixed(1)}%</td>
                  </tr>
                ))
              )}
            </tbody>
            {projectRows.length > 0 && (
              <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-bold text-slate-800 whitespace-nowrap">
                <tr>
                  <td className="py-3 px-4">รวมทั้งหมด ({projectRows.length} โครงการ)</td>
                  <td className="py-3 px-3 text-right tabular-nums text-emerald-700">{baht(totals.revenue)}</td>
                  <td className="py-3 px-3 text-right tabular-nums">{baht(totals.poCost)}</td>
                  <td className="py-3 px-3 text-right tabular-nums">{baht(totals.expenseCost)}</td>
                  <td className="py-3 px-3 text-right tabular-nums text-amber-700">{baht(totals.storeNetCost)}</td>
                  <td className="py-3 px-3 text-right tabular-nums text-purple-700">{baht(totals.allocatedCost)}</td>
                  <td className="py-3 px-3 text-right tabular-nums">{baht(totals.totalCost)}</td>
                  <td className={`py-3 px-3 text-right tabular-nums ${totals.grossProfit >= 0 ? 'text-[#1E88E5]' : 'text-rose-600'}`}>
                    {baht(totals.grossProfit)}
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums">{totals.marginPct.toFixed(1)}%</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200/90 bg-white shadow-sm">
          <table className="w-full min-w-[920px] text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 whitespace-nowrap">
              <tr>
                <th className="py-3 px-4">เดือน (พ.ศ. {Number(selectedYear) + 543})</th>
                <th className="py-3 px-3 text-right">รายได้ (INV)</th>
                <th className="py-3 px-3 text-right">ต้นทุน PO</th>
                <th className="py-3 px-3 text-right">ค่าใช้จ่าย EXP</th>
                <th className="py-3 px-3 text-right">เบิกสโตร์สุทธิ</th>
                <th className="py-3 px-3 text-right">ต้นทุนเฉลี่ยร่วม</th>
                <th className="py-3 px-3 text-right">ต้นทุนรวม</th>
                <th className="py-3 px-3 text-right">กำไรขั้นต้น</th>
                <th className="py-3 px-4 text-right">Margin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {monthlyTrend.map((m) => (
                <tr key={m.month} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-semibold text-slate-800">{THAI_MONTHS_FULL[m.month - 1]}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-emerald-700">{baht(m.revenue)}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums">{baht(m.poCost)}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums">{baht(m.expenseCost)}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-amber-700">{baht(m.storeNetCost)}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-purple-700">{baht(m.allocatedCost)}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums font-bold text-slate-900">{baht(m.totalCost)}</td>
                  <td className={`py-2.5 px-3 text-right tabular-nums font-bold ${m.grossProfit >= 0 ? 'text-[#1E88E5]' : 'text-rose-600'}`}>
                    {baht(m.grossProfit)}
                  </td>
                  <td className="py-2.5 px-4 text-right tabular-nums font-semibold">{m.marginPct.toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
