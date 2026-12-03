import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  Info,
  Layers,
  Percent,
  PieChart,
  Plus,
  Receipt,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import { baht } from '../../lib/projects'
import { computeExpenseDashboardData } from '../../lib/expenseDashboardUtils'

const DONUT_COLORS = ['#0284c7', '#10b981', '#f59e0b', '#f43f5e', '#6366f1']

function InfoTip({ text }) {
  return (
    <span className="group relative inline-flex items-center ml-1 align-middle">
      <Info className="h-3.5 w-3.5 text-slate-400 hover:text-sky-600 cursor-help" aria-label={text} />
      <span className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 w-56 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-normal leading-snug text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100 z-40">
        {text}
      </span>
    </span>
  )
}

function SvgDonutChart({ items = [], total = 0 }) {
  const radius = 42
  const circumference = 2 * Math.PI * radius
  let cumulative = 0

  return (
    <div className="relative h-36 w-36 shrink-0">
      <svg viewBox="0 0 110 110" className="h-full w-full -rotate-90">
        <circle
          cx="55"
          cy="55"
          r={radius}
          fill="transparent"
          stroke="currentColor"
          strokeWidth="14"
          className="text-slate-100 dark:text-slate-800"
        />
        {total > 0 &&
          items.map((item, idx) => {
            const frac = item.amount / total
            const dash = frac * circumference
            const offset = -cumulative * circumference
            cumulative += frac
            return (
              <circle
                key={item.name}
                cx="55"
                cy="55"
                r={radius}
                fill="transparent"
                stroke={DONUT_COLORS[idx % DONUT_COLORS.length]}
                strokeWidth="14"
                strokeDasharray={`${dash} ${circumference}`}
                strokeDashoffset={offset}
              />
            )
          })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2">
        <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">ยอดรวม</span>
        <span className="text-xs font-bold font-sans tabular-nums text-slate-900 dark:text-white truncate max-w-[84px]">
          {total >= 1000000
            ? `${(total / 1000000).toFixed(2)}M`
            : total >= 1000
              ? `${(total / 1000).toFixed(1)}k`
              : baht(total)}
        </span>
      </div>
    </div>
  )
}

const TODO_TABS = [
  { id: 'all', label: 'ทั้งหมด' },
  { id: 'due', label: 'ครบ/เกินกำหนด' },
  { id: 'approval', label: 'รออนุมัติ/คืนเงิน' },
  { id: 'missing_tax', label: 'ขาดใบกำกับภาษี' },
]

export default function ExpenseDashboardSection({
  expenses = [],
  allExpenses = [],
  apList = [],
  taxRecords = [],
  projects = [],
  referenceDate = new Date(),
  trendYear = new Date().getFullYear(),
}) {
  const [projectFilter, setProjectFilter] = useState('all')
  const [donutTab, setDonutTab] = useState('category') // 'category' | 'project'
  const [todoTab, setTodoTab] = useState('all')

  const data = useMemo(
    () =>
      computeExpenseDashboardData({
        expenses,
        allExpensesForMom: allExpenses.length > 0 ? allExpenses : expenses,
        apList,
        taxRecords,
        projectFilter,
        referenceDate,
        trendYear,
      }),
    [expenses, allExpenses, apList, taxRecords, projectFilter, referenceDate, trendYear]
  )

  const donutSource = donutTab === 'category' ? data.byCategory : data.byProject

  const filteredTodos = useMemo(() => {
    if (todoTab === 'all') return data.todos
    if (todoTab === 'due') return data.todos.filter((t) => t.kind === 'overdue' || t.kind === 'due_soon')
    if (todoTab === 'approval') return data.todos.filter((t) => t.kind === 'approval')
    if (todoTab === 'missing_tax') return data.todos.filter((t) => t.kind === 'missing_tax')
    return data.todos
  }, [data.todos, todoTab])

  const projectQuery = projectFilter !== 'all' && projectFilter !== 'internal' ? `&project=${projectFilter}` : ''

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-sm space-y-5">
      {/* Row 1: Header + Global Project Filter + Quick Actions */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300">
            <Wallet className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
              <span>แดชบอร์ดสรุปผลค่าใช้จ่าย (Expense Dashboard)</span>
              <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                เชื่อมโยง EXP · AP · WT · ทรัพย์สิน
              </span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              แยกชัดเจนระหว่างเกณฑ์คงค้าง (ยอดบิล) กับเกณฑ์เงินสด (โอนจ่ายจริง) พร้อมกดเจาะลึกเพื่อดำเนินการต่อทันที
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5">
            <Building2 className="h-3.5 w-3.5 text-slate-500 shrink-0" />
            <label htmlFor="expense-dashboard-project-filter" className="sr-only">
              กรองตามโครงการ
            </label>
            <select
              id="expense-dashboard-project-filter"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="bg-transparent text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none cursor-pointer max-w-[200px]"
            >
              <option value="all">ทุกโครงการ & สำนักงาน</option>
              <option value="internal">เฉพาะค่าใช้จ่ายสำนักงาน (OPEX)</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.project_code ? `${p.project_code} · ` : ''}{p.project_name}
                </option>
              ))}
            </select>
          </div>

          <Link
            to="/accounting/expenses?action=create"
            className="inline-flex items-center gap-1 rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-3 py-1.5 text-xs font-bold shadow-2xs transition"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>สร้างค่าใช้จ่าย</span>
          </Link>
          <Link
            to="/accounting/internal-expenses"
            className="inline-flex items-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-3 py-1.5 text-xs font-semibold transition"
          >
            <Receipt className="h-3.5 w-3.5 text-amber-600" />
            <span>OPEX สำนักงาน</span>
          </Link>
        </div>
      </div>

      {/* Row 2: 4 Actionable KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* KPI 1: Accrual Expenses */}
        <Link
          to={`/accounting/expenses?status=all${projectQuery}`}
          className="group rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 hover:border-rose-300 hover:bg-rose-50/30 dark:hover:bg-rose-950/20 transition flex flex-col justify-between"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              ค่าใช้จ่ายรวม (เกณฑ์คงค้าง)
              <InfoTip text="ยอดก่อน VAT ของเอกสารค่าใช้จ่าย (EXP) สถานะไม่ยกเลิกทั้งหมดในช่วงที่เลือก" />
            </span>
            {data.momChangePct !== null ? (
              <span
                className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                  data.momChangePct > 0
                    ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300'
                    : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                }`}
              >
                {data.momChangePct > 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                {data.momChangePct > 0 ? '+' : ''}{data.momChangePct}% เดือนก่อน
              </span>
            ) : (
              <span className="rounded-full bg-slate-200/70 dark:bg-slate-700 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300">
                {data.expenseCount} รายการ
              </span>
            )}
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black font-sans tabular-nums text-slate-900 dark:text-white">
              {baht(data.totalAccrualExpense)} <span className="text-xs font-semibold text-slate-500">บาท</span>
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>รวม VAT: {baht(data.totalGrossExpense)} บ.</span>
              <span className="text-rose-700 dark:text-rose-400 font-semibold group-hover:underline inline-flex items-center gap-0.5">
                ดูรายการ <ArrowRight className="h-3 w-3" />
              </span>
            </div>
          </div>
        </Link>

        {/* KPI 2: Outstanding Payables */}
        <Link
          to={`/accounting/expenses?status=pending${projectQuery}`}
          className="group rounded-xl border border-amber-200/90 dark:border-amber-800/60 bg-amber-50/50 dark:bg-amber-950/20 p-4 hover:border-amber-400 transition flex flex-col justify-between"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-amber-900 dark:text-amber-200">
              ยอดค้างชำระ &amp; เจ้าหนี้ (AP)
              <InfoTip text="รวมค่าใช้จ่ายสถานะรอดำเนินการ/รอคืนเงินสำรองจ่าย และยอดหนี้เจ้าหนี้การค้าค้างจ่าย" />
            </span>
            <span className="rounded-full bg-amber-100 dark:bg-amber-900/60 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-200">
              {data.unpaidExpCount + data.unpaidApCount} บิล
            </span>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black font-sans tabular-nums text-amber-900 dark:text-amber-300">
              {baht(data.totalOutstandingPayables)} <span className="text-xs font-semibold text-amber-700">บาท</span>
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-amber-800/80 dark:text-amber-300/80">
              <span className="truncate">EXP {baht(data.unpaidExpTotal)} · AP {baht(data.unpaidApTotal)}</span>
              <span className="font-semibold group-hover:underline inline-flex items-center gap-0.5 shrink-0">
                กรองรอจ่าย <ArrowRight className="h-3 w-3" />
              </span>
            </div>
          </div>
        </Link>

        {/* KPI 3: Cash Paid vs Pending Approval */}
        <Link
          to={`/accounting/expenses?status=paid${projectQuery}`}
          className="group rounded-xl border border-emerald-200/90 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 hover:border-emerald-400 transition flex flex-col justify-between"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
              จ่ายจริงแล้ว (เกณฑ์เงินสด)
              <InfoTip text="ยอดรวมค่าใช้จ่ายที่โอน/จ่ายชำระจริงแล้ว แยกจากยอดที่ยังรออนุมัติลงบัญชี" />
            </span>
            <span className="rounded-full bg-emerald-100 dark:bg-emerald-900/60 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:text-emerald-200">
              {data.pendingApprovalCount > 0 ? `รออนุมัติ ${data.pendingApprovalCount}` : 'อนุมัติครบ'}
            </span>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black font-sans tabular-nums text-emerald-800 dark:text-emerald-300">
              {baht(data.paidExpensesTotal)} <span className="text-xs font-semibold text-emerald-700">บาท</span>
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
              <span>รออนุมัติบัญชี: {baht(data.pendingApprovalTotal)} บ.</span>
              <span className="font-semibold group-hover:underline inline-flex items-center gap-0.5 shrink-0">
                ดูที่จ่ายแล้ว <ArrowRight className="h-3 w-3" />
              </span>
            </div>
          </div>
        </Link>

        {/* KPI 4: WHT Payable */}
        <Link
          to="/accounting/tax-reports?tab=wht"
          className="group rounded-xl border border-sky-200/90 dark:border-sky-800/60 bg-sky-50/50 dark:bg-sky-950/20 p-4 hover:border-sky-400 transition flex flex-col justify-between"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-sky-900 dark:text-sky-200">
              ภาษีหัก ณ ที่จ่าย (WHT) รอนำส่ง
              <InfoTip text="ยอดภาษีหัก ณ ที่จ่าย (ภ.ง.ด.3 / ภ.ง.ด.53) ที่หักไว้จากค่าใช้จ่ายและรอนำส่งกรมสรรพากร" />
            </span>
            <Percent className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black font-sans tabular-nums text-sky-900 dark:text-sky-300">
              {baht(data.whtTotalPayable)} <span className="text-xs font-semibold text-sky-700">บาท</span>
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-sky-800/80 dark:text-sky-300/80">
              <span>{data.whtCount} รายการที่หักไว้</span>
              <span className="font-semibold group-hover:underline inline-flex items-center gap-0.5 shrink-0">
                ไปหน้าภาษี WHT <ArrowRight className="h-3 w-3" />
              </span>
            </div>
          </div>
        </Link>
      </div>

      {/* Row 3: 60% Monthly Paid vs Unpaid Trend | 40% Category / Project Donut */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left (60% -> 7 cols): Expense Trend Bar Chart */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/20 p-4 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-slate-600 dark:text-slate-300" />
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                แนวโน้มค่าใช้จ่ายรายเดือน ปี {Number(trendYear) + 543} (ชำระแล้ว vs รอชำระ)
              </h3>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> ชำระแล้ว
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-amber-400" /> รอชำระ/ค้างจ่าย
              </span>
            </div>
          </div>

          <div className="h-44 flex items-end gap-1.5 sm:gap-2 pt-4 border-b border-slate-200 dark:border-slate-700 pb-1">
            {data.monthlyTrend.map((m) => {
              const paidPct = Math.round((m.paid / data.maxTrendValue) * 100)
              const unpaidPct = Math.round((m.unpaid / data.maxTrendValue) * 100)
              return (
                <div key={m.monthIndex} className="group relative flex-1 flex flex-col items-center h-full justify-end">
                  {/* Hover Tooltip */}
                  <div className="pointer-events-none absolute -top-12 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-slate-900 px-2 py-1 text-[10px] text-white opacity-0 group-hover:opacity-100 transition-opacity z-20 shadow-md">
                    <div className="font-bold">{m.label}: {baht(m.total)} บ.</div>
                    <div className="text-emerald-300">จ่ายแล้ว: {baht(m.paid)}</div>
                    <div className="text-amber-300">รอชำระ: {baht(m.unpaid)}</div>
                  </div>

                  <div className="w-full max-w-[26px] flex flex-col justify-end h-full rounded-t-md overflow-hidden bg-slate-100/80 dark:bg-slate-800/60">
                    {m.unpaid > 0 && (
                      <div
                        className="w-full bg-amber-400 transition-all duration-300"
                        style={{ height: `${Math.max(unpaidPct, 3)}%` }}
                      />
                    )}
                    {m.paid > 0 && (
                      <div
                        className="w-full bg-emerald-500 transition-all duration-300"
                        style={{ height: `${Math.max(paidPct, 3)}%` }}
                      />
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          <div className="flex gap-1.5 sm:gap-2 pt-1.5 text-[10px] text-slate-500 dark:text-slate-400 text-center font-medium">
            {data.monthlyTrend.map((m) => (
              <div key={m.monthIndex} className="flex-1 truncate">
                {m.label}
              </div>
            ))}
          </div>
        </div>

        {/* Right (40% -> 5 cols): Donut Chart Breakdown */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/20 p-4 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <PieChart className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100">สัดส่วนค่าใช้จ่าย</h3>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setDonutTab('category')}
                className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                  donutTab === 'category' ? 'bg-sky-700 text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                ตามหมวดหมู่
              </button>
              <button
                type="button"
                onClick={() => setDonutTab('project')}
                className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                  donutTab === 'project' ? 'bg-sky-700 text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                ตามโครงการ
              </button>
            </div>
          </div>

          {donutSource.items.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">ยังไม่มีข้อมูลค่าใช้จ่ายในช่วงที่เลือก</div>
          ) : (
            <div className="flex flex-col sm:flex-row items-center gap-4 my-auto">
              <SvgDonutChart items={donutSource.items} total={donutSource.total} />
              <div className="flex-1 w-full space-y-2 min-w-0">
                {donutSource.items.map((item, idx) => (
                  <div key={item.name} className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: DONUT_COLORS[idx % DONUT_COLORS.length] }}
                      />
                      <span className="truncate text-slate-700 dark:text-slate-200 font-medium" title={item.name}>
                        {item.name}
                      </span>
                    </div>
                    <div className="text-right shrink-0 font-sans tabular-nums">
                      <span className="font-bold text-slate-900 dark:text-white">{baht(item.amount)}</span>
                      <span className="text-[10px] text-slate-400 ml-1">({item.percent}%)</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Row 4: 60% Actionable To-Do List | 40% Assets & Depreciation Mini Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left (60% -> 7 cols): Actionable To-Do List */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                รายการแจ้งเตือนที่ต้องจัดการ (Actionable To-Do)
              </h3>
              <span className="rounded-full bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                {filteredTodos.length} รายการ
              </span>
            </div>

            <div className="flex flex-wrap gap-1">
              {TODO_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTodoTab(t.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition ${
                    todoTab === t.id
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {filteredTodos.length === 0 ? (
            <div className="rounded-xl border border-dashed border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/40 dark:bg-emerald-950/20 py-6 text-center text-xs text-emerald-800 dark:text-emerald-300 flex flex-col items-center gap-1.5">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              <span>ไม่มีรายการค้างจัดการในหมวดนี้</span>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto pr-1">
              {filteredTodos.slice(0, 8).map((todo) => {
                const badgeCls =
                  todo.kind === 'overdue'
                    ? 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800'
                    : todo.kind === 'due_soon'
                      ? 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800'
                      : todo.kind === 'approval'
                        ? 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800'
                        : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                const badgeText =
                  todo.kind === 'overdue'
                    ? 'เกินกำหนด'
                    : todo.kind === 'due_soon'
                      ? 'ใกล้ครบกำหนด'
                      : todo.kind === 'approval'
                        ? 'รอจัดการ'
                        : 'ขาดใบกำกับ'
                return (
                  <Link
                    key={todo.id}
                    to={todo.to}
                    className="py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded-lg px-2 transition"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold shrink-0 ${badgeCls}`}>
                          {badgeText}
                        </span>
                        <span className="font-mono text-[11px] font-bold text-slate-700 dark:text-slate-300 shrink-0">
                          {todo.docNo}
                        </span>
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {todo.title}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {todo.subLabel}
                      </div>
                    </div>
                    <div className="text-right shrink-0 flex items-center gap-2">
                      <span className="font-sans tabular-nums text-xs font-bold text-slate-900 dark:text-white">
                        {baht(todo.amount)} บ.
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                    </div>
                  </Link>
                )
              })}
            </div>
          )}
        </div>

        {/* Right (40% -> 5 cols): Assets & Depreciation Mini Summary */}
        <div className="lg:col-span-5 rounded-xl border border-indigo-200/80 dark:border-indigo-800/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-4 flex flex-col justify-between space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 shrink-0">
                <Layers className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-xs font-bold text-slate-900 dark:text-white flex items-center">
                  <span>สรุปภาพรวมทรัพย์สินและค่าเสื่อม</span>
                  <InfoTip text="คำนวณจากรายการค่าใช้จ่ายที่บันทึกเป็นสินทรัพย์ (is_asset = true) พร้อมประมาณการค่าเสื่อมเส้นตรง 20%/ปี" />
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  สินทรัพย์ที่บันทึกในระบบ {data.assetsSummary.count} รายการ
                </p>
              </div>
            </div>
            <Link
              to="/accounting/expenses"
              className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:underline inline-flex items-center gap-0.5 shrink-0"
            >
              <span>จัดการ</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-indigo-100 dark:border-indigo-800/50 p-3.5 space-y-2.5">
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                มูลค่าทรัพย์สินคงเหลือทางบัญชี (Net Book Value)
              </div>
              <div className="text-2xl font-black font-sans tabular-nums text-indigo-900 dark:text-indigo-200 mt-0.5">
                {baht(data.assetsSummary.netBookValue)} <span className="text-xs font-semibold text-slate-500">บาท</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
              <div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">ราคาทุนทรัพย์สินรวม</div>
                <div className="font-sans tabular-nums font-bold text-slate-800 dark:text-slate-100">
                  {baht(data.assetsSummary.grossCost)} บ.
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">ค่าเสื่อมสะสม (ประมาณการ)</div>
                <div className="font-sans tabular-nums font-bold text-rose-600 dark:text-rose-400">
                  -{baht(data.assetsSummary.accumulatedDepreciation)} บ.
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" /> อิงอายุการใช้งานมาตรฐาน 5 ปี (20%/ปี)
            </span>
          </div>
        </div>
      </div>
    </section>
  )
}
