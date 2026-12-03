import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Building2,
  Calculator,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileCheck2,
  FolderOpen,
  Info,
  Landmark,
  ListChecks,
  Paperclip,
  Percent,
  Plus,
  Receipt,
  Scale,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import { baht } from '../../lib/projects'
import { computeExpenseDashboardData } from '../../lib/expenseDashboardUtils'

const DONUT_COLORS = ['#68B92E', '#F59E0B', '#1E88E5', '#8B5CF6', '#EC4899']

function InfoTip({ text }) {
  return (
    <span className="group relative inline-flex items-center ml-1 align-middle">
      <Info className="h-3.5 w-3.5 text-slate-400 hover:text-[#1E88E5] cursor-help" aria-label={text} />
      <span className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-60 rounded-lg bg-slate-800 px-3 py-2 text-[11px] font-normal leading-relaxed text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100 z-40">
        {text}
      </span>
    </span>
  )
}

function SvgDonutChart({ items = [], total = 0 }) {
  const radius = 44
  const circumference = 2 * Math.PI * radius
  let cumulative = 0

  return (
    <div className="relative h-44 w-44 mx-auto shrink-0">
      <svg viewBox="0 0 116 116" className="h-full w-full -rotate-90">
        <circle
          cx="58"
          cy="58"
          r={radius}
          fill="transparent"
          stroke="currentColor"
          strokeWidth="15"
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
                cx="58"
                cy="58"
                r={radius}
                fill="transparent"
                stroke={DONUT_COLORS[idx % DONUT_COLORS.length]}
                strokeWidth="15"
                strokeDasharray={`${dash} ${circumference}`}
                strokeDashoffset={offset}
              />
            )
          })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3">
        <span className="text-[10px] font-medium text-slate-400">ยอดรวม</span>
        <span className="text-sm font-bold font-sans tabular-nums text-slate-800 dark:text-white truncate max-w-[96px]">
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
  const [todoTab, setTodoTab] = useState('due') // 'due' | 'approval' | 'missing_tax'
  const [quickMenuOpen, setQuickMenuOpen] = useState(false)
  const dropdownRef = useRef(null)
  const todoSectionRef = useRef(null)

  useEffect(() => {
    const onOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setQuickMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onOutside)
    return () => document.removeEventListener('mousedown', onOutside)
  }, [])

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

  const dueTodos = useMemo(
    () => data.todos.filter((t) => t.kind === 'overdue' || t.kind === 'due_soon'),
    [data.todos]
  )
  const approvalTodos = useMemo(
    () => data.todos.filter((t) => t.kind === 'approval'),
    [data.todos]
  )
  const missingTaxTodos = useMemo(
    () => data.todos.filter((t) => t.kind === 'missing_tax'),
    [data.todos]
  )

  const activeTodos =
    todoTab === 'due' ? dueTodos : todoTab === 'approval' ? approvalTodos : missingTaxTodos

  const projectQuery =
    projectFilter !== 'all' && projectFilter !== 'internal' ? `&project=${projectFilter}` : ''

  const remainingAssetPct =
    data.assetsSummary.grossCost > 0
      ? Math.round((data.assetsSummary.netBookValue / data.assetsSummary.grossCost) * 1000) / 10
      : 0
  const deprAssetPct = Math.max(0, Math.round((100 - remainingAssetPct) * 10) / 10)

  const yTicks = [
    data.maxTrendValue,
    Math.round(data.maxTrendValue * 0.5),
    0,
  ]

  const jumpToTodo = (tab) => {
    setTodoTab(tab)
    todoSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  return (
    <section className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-[#F4F7FA] dark:bg-slate-900/80 p-4 sm:p-6 shadow-sm space-y-6">
      {/* Header & Global Filter Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 px-4 sm:px-5 py-4 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4 shadow-2xs">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg sm:text-xl font-bold text-[#1E88E5] dark:text-sky-400">
              แดชบอร์ดสรุปผลค่าใช้จ่าย
            </h2>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
              อัปเดตเรียลไทม์
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            ค่าใช้จ่าย &gt; แดชบอร์ดสรุปผลภาพรวม (EXP • WT • AP • Assets)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Project Filter */}
          <div className="relative">
            <label htmlFor="expense-dashboard-project-filter" className="sr-only">
              เลือกโครงการ
            </label>
            <select
              id="expense-dashboard-project-filter"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="appearance-none bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-100 text-xs sm:text-sm rounded-xl pl-3.5 pr-9 py-2 font-medium focus:outline-none focus:ring-2 focus:ring-[#1E88E5]/30 focus:border-[#1E88E5] cursor-pointer max-w-[240px] truncate"
            >
              <option value="all">โปรเจ็ค: ทั้งหมด</option>
              <option value="internal">ค่าใช้จ่ายสำนักงาน (OPEX)</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.project_code ? `${p.project_code} · ` : ''}{p.project_name}
                </option>
              ))}
            </select>
            <FolderOpen className="h-3.5 w-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          <div className="hidden sm:block h-6 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" />

          {/* Primary Green CTA */}
          <Link
            to="/accounting/expenses?action=create"
            className="bg-[#68B92E] hover:bg-[#529622] text-white text-xs sm:text-sm font-medium px-3.5 py-2 rounded-xl shadow-xs transition inline-flex items-center gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>สร้างค่าใช้จ่าย (EXP)</span>
          </Link>

          {/* Secondary Quick Create Dropdown */}
          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={() => setQuickMenuOpen((v) => !v)}
              className="bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-medium px-3 py-2 rounded-xl shadow-2xs transition inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span>สร้างอื่นๆ</span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            </button>

            {quickMenuOpen && (
              <div className="absolute right-0 mt-2 w-60 bg-white dark:bg-slate-900 rounded-xl shadow-lg border border-slate-100 dark:border-slate-800 py-1.5 z-30">
                <Link
                  to="/accounting/internal-expenses"
                  onClick={() => setQuickMenuOpen(false)}
                  className="px-4 py-2.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-[#E3F2FD] dark:hover:bg-slate-800 hover:text-[#1E88E5] flex items-center gap-2.5"
                >
                  <Building2 className="h-4 w-4 text-amber-500 shrink-0" />
                  <div>
                    <div className="font-semibold">+ ค่าใช้จ่ายสำนักงาน (OPEX)</div>
                    <div className="text-[11px] text-slate-400">บันทึกค่าน้ำ ไฟ ซ่อมบำรุง ออฟฟิศ</div>
                  </div>
                </Link>
                <Link
                  to="/accounting/ap-aging"
                  onClick={() => setQuickMenuOpen(false)}
                  className="px-4 py-2.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-[#E3F2FD] dark:hover:bg-slate-800 hover:text-[#1E88E5] flex items-center gap-2.5"
                >
                  <Clock className="h-4 w-4 text-sky-600 shrink-0" />
                  <div>
                    <div className="font-semibold">+ จัดการเจ้าหนี้การค้า (AP)</div>
                    <div className="text-[11px] text-slate-400">ตรวจสอบบิลค้างจ่ายและบันทึกจ่าย</div>
                  </div>
                </Link>
                <div className="border-t border-slate-100 dark:border-slate-800 my-1" />
                <Link
                  to="/accounting/tax-reports?tab=wht"
                  onClick={() => setQuickMenuOpen(false)}
                  className="px-4 py-2.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-[#E3F2FD] dark:hover:bg-slate-800 hover:text-[#1E88E5] flex items-center gap-2.5"
                >
                  <Percent className="h-4 w-4 text-purple-500 shrink-0" />
                  <div>
                    <div className="font-semibold">+ หัก ณ ที่จ่าย (WT)</div>
                    <div className="text-[11px] text-slate-400">ดูรายการภาษีหัก ณ ที่จ่าย ภ.ง.ด.3/53</div>
                  </div>
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ROW 1: 4 Clean White KPI Summary Cards (FlowAccount Style) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* KPI 1: ยอดค่าใช้จ่ายรวม (EXP) */}
        <Link
          to={`/accounting/expenses?status=all${projectQuery}`}
          className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm hover:shadow-md transition flex flex-col justify-between group"
        >
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center text-sm font-medium text-slate-600 dark:text-slate-300">
                <span>ยอดค่าใช้จ่ายรวม (EXP)</span>
                <InfoTip text="คำนวณจากยอดก่อนภาษีมูลค่าเพิ่ม (Pre-VAT) ของเอกสารค่าใช้จ่ายทั้งหมดที่ไม่ถูกยกเลิกในช่วงเวลาที่เลือก" />
              </div>
              <div className="w-9 h-9 rounded-xl bg-[#E3F2FD] dark:bg-sky-950/70 text-[#1E88E5] dark:text-sky-400 flex items-center justify-center shrink-0">
                <Receipt className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-1.5">
              <span className="text-2xl sm:text-3xl font-bold font-sans tabular-nums text-slate-800 dark:text-white">
                {baht(data.totalAccrualExpense)}
              </span>
              <span className="text-xs font-medium text-slate-400">บาท</span>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            {data.momChangePct !== null ? (
              <span
                className={`inline-flex items-center gap-1 font-medium px-2 py-0.5 rounded-full tabular-nums ${
                  data.momChangePct > 0
                    ? 'text-rose-700 bg-rose-50 dark:bg-rose-950/60 dark:text-rose-300'
                    : 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 dark:text-emerald-300'
                }`}
              >
                {data.momChangePct > 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                {data.momChangePct > 0 ? '+' : ''}{data.momChangePct}% จากเดือนก่อน
              </span>
            ) : (
              <span className="text-slate-400">รวม VAT: {baht(data.totalGrossExpense)} บ.</span>
            )}
            <span className="text-slate-400">รวม {data.expenseCount} เอกสาร</span>
          </div>
        </Link>

        {/* KPI 2: ยอดค้างชำระทั้งหมด */}
        <button
          type="button"
          onClick={() => jumpToTodo('due')}
          className="text-left bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm hover:shadow-md hover:border-amber-300 transition flex flex-col justify-between cursor-pointer group"
        >
          <div className="w-full">
            <div className="flex items-center justify-between">
              <div className="flex items-center text-sm font-medium text-slate-600 dark:text-slate-300 group-hover:text-amber-700 transition">
                <span>ยอดค้างชำระทั้งหมด</span>
                <InfoTip text="ยอดสุทธิของค่าใช้จ่ายสถานะรอชำระ/รอคืนเงินสำรองจ่าย และเจ้าหนี้การค้าค้างจ่าย (AP) คลิกเพื่อดูรายการด้านล่าง" />
              </div>
              <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-500 flex items-center justify-center shrink-0">
                <Clock className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-1.5">
              <span className="text-2xl sm:text-3xl font-bold font-sans tabular-nums text-amber-600 dark:text-amber-400">
                {baht(data.totalOutstandingPayables)}
              </span>
              <span className="text-xs font-medium text-slate-400">บาท</span>
            </div>
          </div>
          <div className="w-full mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 rounded-full">
              รอชำระ {data.unpaidExpCount + data.unpaidApCount} บิล
            </span>
            <span className="text-[#1E88E5] font-medium group-hover:underline inline-flex items-center gap-1">
              ดูรายการ <ArrowRight className="h-3 w-3" />
            </span>
          </div>
        </button>

        {/* KPI 3: จ่ายจริงแล้ว / รออนุมัติ */}
        <Link
          to={`/accounting/expenses?status=paid${projectQuery}`}
          className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm hover:shadow-md hover:border-sky-300 transition flex flex-col justify-between group"
        >
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center text-sm font-medium text-slate-600 dark:text-slate-300 group-hover:text-[#1E88E5] transition">
                <span>จ่ายจริงแล้ว (เกณฑ์เงินสด)</span>
                <InfoTip text="ยอดเงินที่โอนจ่ายออกจริงแล้ว (เกณฑ์เงินสด) แยกจากยอดเอกสารที่ยังรออนุมัติลงบัญชี" />
              </div>
              <div className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                <FileCheck2 className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-1.5">
              <span className="text-2xl sm:text-3xl font-bold font-sans tabular-nums text-slate-800 dark:text-white">
                {baht(data.paidExpensesTotal)}
              </span>
              <span className="text-xs font-medium text-slate-400">บาท</span>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="font-medium text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 px-2 py-0.5 rounded-full">
              รออนุมัติ {data.pendingApprovalCount} รายการ
            </span>
            <span className="text-[#1E88E5] font-medium group-hover:underline inline-flex items-center gap-1">
              ดูรายการ <ArrowRight className="h-3 w-3" />
            </span>
          </div>
        </Link>

        {/* KPI 4: ภาษีหัก ณ ที่จ่ายรอนำส่ง (WT) */}
        <Link
          to="/accounting/tax-reports?tab=wht"
          className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm hover:shadow-md transition flex flex-col justify-between group"
        >
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center text-sm font-medium text-slate-600 dark:text-slate-300">
                <span>ภาษีหัก ณ ที่จ่าย (WT)</span>
                <InfoTip text="ยอดรวมภาษีที่หักไว้จากคู่ค้า (ภ.ง.ด.3 และ ภ.ง.ด.53) เพื่อเตรียมยื่นแบบออนไลน์ภายในวันที่ 7 ของเดือนถัดไป" />
              </div>
              <div className="w-9 h-9 rounded-xl bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
                <Landmark className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-1.5">
              <span className="text-2xl sm:text-3xl font-bold font-sans tabular-nums text-purple-700 dark:text-purple-300">
                {baht(data.whtTotalPayable)}
              </span>
              <span className="text-xs font-medium text-slate-400">บาท</span>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-500 dark:text-slate-400">หักไว้ {data.whtCount} รายการ</span>
            <span className="text-purple-600 dark:text-purple-300 font-semibold group-hover:underline">
              เตรียมยื่นแบบ
            </span>
          </div>
        </Link>
      </div>

      {/* ROW 2: Analytics Charts (60% Bar Chart / 40% Donut Chart) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left (7 cols): Monthly Expense Trend Bar Chart */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-2xl p-5 sm:p-6 border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-5">
            <div>
              <h3 className="text-base font-semibold text-slate-800 dark:text-white">
                แนวโน้มรายจ่ายรายเดือน ปี {Number(trendYear) + 543} (เปรียบเทียบสถานะการจ่าย)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                เปรียบเทียบยอดที่ชำระเงินแล้ว (เกณฑ์เงินสด) กับยอดที่รอชำระเงิน (เกณฑ์คงค้าง)
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs font-medium shrink-0">
              <div className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-[#68B92E] inline-block" />
                <span className="text-slate-600 dark:text-slate-300">ชำระเงินแล้ว</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-[#F59E0B] inline-block" />
                <span className="text-slate-600 dark:text-slate-300">รอชำระ/รอดำเนินการ</span>
              </div>
            </div>
          </div>

          <div className="flex-1 flex gap-2 min-h-[230px]">
            {/* Y-axis scale */}
            <div className="flex flex-col justify-between text-[11px] text-slate-400 tabular-nums pr-1 pb-6 text-right select-none">
              {yTicks.map((val, idx) => (
                <span key={idx}>
                  {val >= 1000 ? `${Math.round(val / 1000)}k` : val}
                </span>
              ))}
            </div>

            <div className="flex-1 flex flex-col">
              <div className="relative flex-1 flex items-end gap-1.5 sm:gap-2.5 border-b border-slate-100 dark:border-slate-800 pb-0.5">
                {/* Horizontal subtle grid lines */}
                <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
                  <div className="border-t border-slate-100 dark:border-slate-800/80" />
                  <div className="border-t border-slate-100 dark:border-slate-800/80" />
                  <div />
                </div>

                {data.monthlyTrend.map((m) => {
                  const paidPct = Math.round((m.paid / data.maxTrendValue) * 100)
                  const unpaidPct = Math.round((m.unpaid / data.maxTrendValue) * 100)
                  return (
                    <div key={m.monthIndex} className="group relative flex-1 flex flex-col items-center h-full justify-end z-10">
                      {/* Hover Tooltip */}
                      <div className="pointer-events-none absolute -top-14 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-[#1E293B] px-2.5 py-1.5 text-[11px] text-white opacity-0 group-hover:opacity-100 transition-opacity z-20 shadow-lg">
                        <div className="font-semibold">{m.label}: {baht(m.total)} บาท</div>
                        <div className="text-[#9ae66e]">ชำระแล้ว: {baht(m.paid)} บาท</div>
                        <div className="text-amber-300">รอชำระ: {baht(m.unpaid)} บาท</div>
                      </div>

                      <div className="w-full max-w-[26px] flex flex-col justify-end h-full rounded-t-md overflow-hidden">
                        {m.unpaid > 0 && (
                          <div
                            className="w-full bg-[#F59E0B] transition-all duration-300"
                            style={{ height: `${Math.max(unpaidPct, 3)}%` }}
                          />
                        )}
                        {m.paid > 0 && (
                          <div
                            className="w-full bg-[#68B92E] transition-all duration-300"
                            style={{ height: `${Math.max(paidPct, 3)}%` }}
                          />
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="flex gap-1.5 sm:gap-2.5 pt-2 text-[11px] text-slate-500 dark:text-slate-400 text-center">
                {data.monthlyTrend.map((m) => (
                  <div key={m.monthIndex} className="flex-1 truncate">
                    {m.label}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Right (5 cols): Category / Project Breakdown Donut Chart */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 rounded-2xl p-5 sm:p-6 border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col">
          <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-800 dark:text-white">
                สัดส่วนค่าใช้จ่ายตามหมวดหมู่
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                จำแนกตามหมวดหมู่บัญชีหรือโครงการที่ผูกไว้
              </p>
            </div>
            <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setDonutTab('category')}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition ${
                  donutTab === 'category'
                    ? 'bg-[#1E88E5] text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                หมวดหมู่
              </button>
              <button
                type="button"
                onClick={() => setDonutTab('project')}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition ${
                  donutTab === 'project'
                    ? 'bg-[#1E88E5] text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                โครงการ
              </button>
            </div>
          </div>

          {donutSource.items.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400 my-auto">
              ยังไม่มีข้อมูลค่าใช้จ่ายในช่วงที่เลือก
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 items-center gap-4 flex-1 my-auto">
              <SvgDonutChart items={donutSource.items} total={donutSource.total} />
              <div className="space-y-3 text-xs min-w-0">
                {donutSource.items.map((cat, idx) => (
                  <div key={cat.name} className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: DONUT_COLORS[idx % DONUT_COLORS.length] }}
                      />
                      <span className="text-slate-600 dark:text-slate-300 truncate" title={cat.name}>
                        {cat.name}
                      </span>
                    </div>
                    <div className="text-right shrink-0 ml-2 font-sans tabular-nums">
                      <span className="font-semibold text-slate-800 dark:text-white">{cat.percent}%</span>
                      <span className="text-[11px] text-slate-400 block">{baht(cat.amount)} ฿</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ROW 3: Actionable To-Do List (65% -> 8 cols) & Asset Summary Card (35% -> 4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left (8 cols): Actionable To-Do Table */}
        <div
          ref={todoSectionRef}
          className="lg:col-span-8 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden flex flex-col"
        >
          <div className="p-5 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h3 className="text-base font-semibold text-slate-800 dark:text-white flex items-center gap-2">
                <ListChecks className="h-4 w-4 text-[#1E88E5]" />
                <span>รายการที่ต้องจัดการด่วน (Actionable To-Do List)</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                กดดำเนินการอนุมัติ ตรวจสอบเอกสาร หรือบันทึกชำระเงินได้ทันที
              </p>
            </div>

            <div className="flex flex-wrap gap-2 mt-4">
              <button
                type="button"
                onClick={() => setTodoTab('due')}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer ${
                  todoTab === 'due'
                    ? 'bg-[#1E88E5] text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                }`}
              >
                <span>บิลใกล้ครบกำหนด / ค้างชำระ</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                    todoTab === 'due'
                      ? 'bg-white/20 text-white'
                      : 'bg-amber-100 text-amber-700'
                  }`}
                >
                  {dueTodos.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setTodoTab('approval')}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer ${
                  todoTab === 'approval'
                    ? 'bg-[#1E88E5] text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                }`}
              >
                <span>รออนุมัติ / รอคืนเงินสำรองจ่าย</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                    todoTab === 'approval'
                      ? 'bg-white/20 text-white'
                      : 'bg-amber-100 text-amber-700'
                  }`}
                >
                  {approvalTodos.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setTodoTab('missing_tax')}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer ${
                  todoTab === 'missing_tax'
                    ? 'bg-[#1E88E5] text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                }`}
              >
                <span>ยังไม่ระบุใบกำกับภาษี</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                    todoTab === 'missing_tax'
                      ? 'bg-white/20 text-white'
                      : 'bg-rose-100 text-rose-700'
                  }`}
                >
                  {missingTaxTodos.length}
                </span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/80 dark:bg-slate-800/60 text-slate-500 dark:text-slate-300 text-xs font-semibold border-b border-slate-200/80 dark:border-slate-800">
                  <th className="py-3 px-4">เลขที่เอกสาร</th>
                  <th className="py-3 px-4">รายการ / รายละเอียด</th>
                  <th className="py-3 px-4">วันที่ / ครบกำหนด</th>
                  <th className="py-3 px-4 text-right">ยอดสุทธิ (บาท)</th>
                  <th className="py-3 px-4 text-center">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs sm:text-sm">
                {activeTodos.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-400">
                      <CheckCircle2 className="h-7 w-7 text-emerald-400 mx-auto mb-2" />
                      <div>ไม่มีรายการค้างจัดการในหมวดนี้ ยอดเยี่ยมมาก!</div>
                    </td>
                  </tr>
                ) : (
                  activeTodos.slice(0, 6).map((item) => {
                    const isOverdue = item.kind === 'overdue'
                    const badgeCls =
                      isOverdue || item.kind === 'missing_tax'
                        ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300'
                        : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                    return (
                      <tr key={item.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition">
                        <td className="py-3.5 px-4 font-medium text-[#1E88E5] whitespace-nowrap text-xs">
                          <span
                            className={`inline-block w-2 h-2 rounded-full mr-1.5 ${
                              isOverdue ? 'bg-rose-500' : 'bg-amber-400'
                            }`}
                          />
                          {item.docNo}
                        </td>
                        <td className="py-3.5 px-4 max-w-[260px]">
                          <div className="font-medium text-slate-800 dark:text-slate-100 truncate">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">{item.subLabel}</div>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                            {item.dueDate || '-'}
                          </div>
                          <span className={`inline-block mt-0.5 text-[10px] font-semibold px-2 py-0.5 rounded-full ${badgeCls}`}>
                            {item.kind === 'overdue'
                              ? 'เกินกำหนด'
                              : item.kind === 'due_soon'
                                ? 'ใกล้ครบกำหนด'
                                : item.kind === 'approval'
                                  ? 'รอดำเนินการ'
                                  : 'ขาดใบกำกับภาษี'}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right font-semibold font-sans tabular-nums text-slate-800 dark:text-white whitespace-nowrap text-xs sm:text-sm">
                          {baht(item.amount)}
                        </td>
                        <td className="py-3.5 px-4 text-center whitespace-nowrap">
                          {item.kind === 'missing_tax' ? (
                            <Link
                              to={item.to}
                              className="inline-flex items-center gap-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#1E88E5] text-slate-700 dark:text-slate-200 hover:text-[#1E88E5] text-xs font-medium px-3 py-1.5 rounded-lg transition"
                            >
                              <Paperclip className="h-3 w-3" />
                              <span>แนบข้อมูล</span>
                            </Link>
                          ) : (
                            <Link
                              to={item.to}
                              className="inline-flex items-center gap-1 bg-[#68B92E] hover:bg-[#529622] text-white text-xs font-medium px-3 py-1.5 rounded-lg transition"
                            >
                              <span>จัดการ</span>
                              <ArrowRight className="h-3 w-3" />
                            </Link>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="px-5 py-3 bg-slate-50/70 dark:bg-slate-800/40 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
            <span>แสดงสูงสุด 6 รายการจากทั้งหมด {activeTodos.length} รายการ</span>
            <Link to="/accounting/expenses" className="text-[#1E88E5] font-semibold hover:underline inline-flex items-center gap-1">
              <span>ดูทั้งหมดในเมนูหลัก</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
        </div>

        {/* Right (4 cols): Asset & Depreciation Summary Card */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 rounded-2xl p-5 sm:p-6 border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-[#E3F2FD] dark:bg-sky-950/70 text-[#1E88E5] dark:text-sky-400 flex items-center justify-center shrink-0">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-slate-800 dark:text-white flex items-center">
                    <span>ภาพรวมสินทรัพย์ถาวร</span>
                    <InfoTip text="คำนวณจากรายการค่าใช้จ่ายที่ระบุเป็นสินทรัพย์ (is_asset = true) พร้อมประมาณการค่าเสื่อมเส้นตรง 20%/ปี" />
                  </h3>
                  <p className="text-xs text-slate-400">ปีบัญชี {Number(trendYear) + 543}</p>
                </div>
              </div>
              <span className="text-xs font-semibold bg-blue-50 dark:bg-sky-950/60 text-[#1E88E5] dark:text-sky-300 px-2.5 py-1 rounded-full shrink-0">
                {data.assetsSummary.count} รายการ
              </span>
            </div>

            {/* Gradient Net Book Value Highlight */}
            <div className="bg-gradient-to-br from-[#1B6CA8] to-[#1E88E5] rounded-2xl p-4 text-white shadow-sm mb-4">
              <div className="flex items-center justify-between text-xs text-blue-100">
                <span>มูลค่าทางบัญชีคงเหลือสุทธิ (Net Book Value)</span>
                <Scale className="h-4 w-4 opacity-80 shrink-0" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="text-2xl sm:text-3xl font-bold font-sans tabular-nums">
                  {baht(data.assetsSummary.netBookValue)}
                </span>
                <span className="text-xs text-blue-100">บาท</span>
              </div>
              <div className="mt-3">
                <div className="flex justify-between text-[11px] text-blue-100 mb-1">
                  <span>มูลค่าคงเหลือ {remainingAssetPct}%</span>
                  <span>หักค่าเสื่อมแล้ว {deprAssetPct}%</span>
                </div>
                <div className="w-full h-2 bg-black/20 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#68B92E] rounded-full transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.max(0, remainingAssetPct))}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2.5 text-xs sm:text-sm">
              <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                <span className="text-slate-500 dark:text-slate-400 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-slate-400" />
                  ราคาซื้อสินทรัพย์รวม (Cost)
                </span>
                <span className="font-semibold font-sans tabular-nums text-slate-800 dark:text-slate-100">
                  {baht(data.assetsSummary.grossCost)} บาท
                </span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                <span className="text-slate-500 dark:text-slate-400 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-amber-400" />
                  ค่าเสื่อมราคาสะสม (ประมาณการ)
                </span>
                <span className="font-semibold font-sans tabular-nums text-amber-600 dark:text-amber-400">
                  -{baht(data.assetsSummary.accumulatedDepreciation)} บาท
                </span>
              </div>
              <div className="text-[11px] text-slate-400 pt-1">
                คำนวณเบื้องต้นแบบเส้นตรง 20% ต่อปี (อายุ 5 ปี)
              </div>
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800">
            <Link
              to="/accounting/expenses"
              className="w-full bg-[#E3F2FD] dark:bg-sky-950/60 hover:bg-[#1E88E5] text-[#1E88E5] dark:text-sky-300 hover:text-white font-semibold text-sm py-2.5 px-4 rounded-xl transition flex items-center justify-center gap-2"
            >
              <Calculator className="h-4 w-4" />
              <span>ไปหน้าจัดการสินทรัพย์ &amp; ค่าใช้จ่าย</span>
            </Link>
          </div>
        </div>
      </div>
    </section>
  )
}
