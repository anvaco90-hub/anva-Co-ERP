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
import SearchableSelect from '../SearchableSelect'

const DONUT_COLORS = ['#68B92E', '#F59E0B', '#1E88E5', '#8B5CF6', '#EC4899']
const ROW_LIMIT_OPTIONS = [
  { id: '5', label: '5 รายการ' },
  { id: '10', label: '10 รายการ' },
  { id: '20', label: '20 รายการ' },
  { id: 'all', label: 'ทั้งหมด' },
]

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
  const radius = 42
  const circumference = 2 * Math.PI * radius
  let cumulative = 0

  return (
    <div className="relative h-36 w-36 mx-auto shrink-0">
      <svg viewBox="0 0 112 112" className="h-full w-full -rotate-90">
        <circle
          cx="56"
          cy="56"
          r={radius}
          fill="transparent"
          stroke="currentColor"
          strokeWidth="14"
          className="text-slate-200/70 dark:text-slate-700"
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
                cx="56"
                cy="56"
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
        <span className="text-[10px] font-medium text-slate-400">ยอดรวม</span>
        <span className="text-xs font-bold font-sans tabular-nums text-slate-800 dark:text-white truncate max-w-[84px]">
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
  id = 'expense-dashboard',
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
  const [todoLimit, setTodoLimit] = useState('5') // '5' | '10' | '20' | 'all'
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

  const displayedTodos = useMemo(() => {
    if (todoLimit === 'all') return activeTodos
    return activeTodos.slice(0, Number(todoLimit) || 5)
  }, [activeTodos, todoLimit])

  const projectQuery =
    projectFilter !== 'all' && projectFilter !== 'internal' ? `&project=${projectFilter}` : ''

  const remainingAssetPct =
    data.assetsSummary.grossCost > 0
      ? Math.round((data.assetsSummary.netBookValue / data.assetsSummary.grossCost) * 1000) / 10
      : 0
  const deprAssetPct = Math.max(0, Math.round((100 - remainingAssetPct) * 10) / 10)

  const yTicks = [data.maxTrendValue, Math.round(data.maxTrendValue * 0.5), 0]

  const jumpToTodo = (tab) => {
    setTodoTab(tab)
    todoSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  return (
    <section
      id={id}
      className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-sm space-y-6"
    >
      {/* Header & Global Controls (แยกแถวหัวข้อ-ปุ่มดำเนินการ และแถบกรองโครงการให้อ่านชัดไม่ถูกบีบ) */}
      <div className="space-y-4 border-b border-slate-100 dark:border-slate-800 pb-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E3F2FD] dark:bg-sky-950/70 text-[#1E88E5] dark:text-sky-400 flex items-center justify-center shrink-0">
              <Receipt className="h-5 w-5" />
            </div>
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-bold text-[#1E88E5] dark:text-sky-400">
                  แดชบอร์ดสรุปผลค่าใช้จ่าย
                </h2>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                  อัปเดตเรียลไทม์
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                สรุปค่าใช้จ่าย เกณฑ์คงค้างและเกณฑ์เงินสด ภาษีหัก ณ ที่จ่าย และสินทรัพย์ถาวร
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Link
              to="/accounting/expenses?action=create"
              className="bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-semibold px-3.5 py-2 rounded-lg shadow-2xs transition inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>สร้างค่าใช้จ่าย</span>
            </Link>

            <div className="relative" ref={dropdownRef}>
              <button
                type="button"
                onClick={() => setQuickMenuOpen((v) => !v)}
                className="bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-semibold px-3 py-2 rounded-lg transition inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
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
                      <div className="font-semibold">ค่าใช้จ่ายสำนักงาน</div>
                      <div className="text-[11px] text-slate-400">บันทึกค่าน้ำ ไฟ ซ่อมบำรุง ออฟฟิศ</div>
                    </div>
                  </Link>
                  <Link
                    to="/accounting/payment-prep"
                    onClick={() => setQuickMenuOpen(false)}
                    className="px-4 py-2.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-[#E3F2FD] dark:hover:bg-slate-800 hover:text-[#1E88E5] flex items-center gap-2.5"
                  >
                    <FileCheck2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    <div>
                      <div className="font-semibold">เตรียมจ่ายเงิน (PAY)</div>
                      <div className="text-[11px] text-slate-400">รวมบิลขออนุมัติจ่ายและส่งออกโอนเงิน</div>
                    </div>
                  </Link>
                  <Link
                    to="/accounting/ap-aging"
                    onClick={() => setQuickMenuOpen(false)}
                    className="px-4 py-2.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-[#E3F2FD] dark:hover:bg-slate-800 hover:text-[#1E88E5] flex items-center gap-2.5"
                  >
                    <Clock className="h-4 w-4 text-sky-600 shrink-0" />
                    <div>
                      <div className="font-semibold">จัดการเจ้าหนี้การค้า</div>
                      <div className="text-[11px] text-slate-400">ตรวจสอบบิลค้างจ่ายและบันทึกจ่าย</div>
                    </div>
                  </Link>
                  <div className="border-t border-slate-100 dark:border-slate-800 my-1" />
                  <Link
                    to="/accounting/withholding-tax"
                    onClick={() => setQuickMenuOpen(false)}
                    className="px-4 py-2.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-[#E3F2FD] dark:hover:bg-slate-800 hover:text-[#1E88E5] flex items-center gap-2.5"
                  >
                    <Percent className="h-4 w-4 text-purple-500 shrink-0" />
                    <div>
                      <div className="font-semibold">ภาษีหัก ณ ที่จ่าย</div>
                      <div className="text-[11px] text-slate-400">ดูรายการภาษีหัก ณ ที่จ่าย ภ.ง.ด.3/53</div>
                    </div>
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Dedicated Project Filter Bar (พื้นที่กว้าง อ่านชื่อโครงการได้ครบ) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl bg-slate-50/90 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800 px-3.5 py-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 flex-1 min-w-0">
            <label
              htmlFor="expense-dashboard-project-filter"
              className="text-xs font-semibold text-slate-600 dark:text-slate-300 shrink-0"
            >
              กรองตามโครงการ:
            </label>
            <div className="w-full sm:w-96 lg:w-[440px]">
              <SearchableSelect
                id="expense-dashboard-project-filter"
                size="sm"
                icon={FolderOpen}
                value={projectFilter}
                onChange={(val) => setProjectFilter(val || 'all')}
                placeholder="พิมพ์รหัส หรือชื่อโครงการเพื่อค้นหา..."
                options={[
                  {
                    value: 'all',
                    badge: 'ทั้งหมด',
                    label: 'ทุกโครงการและค่าใช้จ่ายสำนักงาน',
                    subLabel: '',
                    keywords: 'all ทั้งหมด ทุกโครงการ',
                  },
                  {
                    value: 'internal',
                    badge: 'OPEX',
                    label: 'ค่าใช้จ่ายสำนักงาน (ส่วนกลาง)',
                    subLabel: 'รายการที่ไม่ผูกโครงการ',
                    keywords: 'opex office internal สำนักงาน ส่วนกลาง',
                  },
                  ...projects.map((p) => ({
                    value: p.id,
                    badge: p.project_code || 'PRJ',
                    label: p.project_name || '-',
                    subLabel: p.customer_name || '',
                    keywords: `${p.project_code || ''} ${p.project_name || ''} ${p.customer_name || ''}`,
                  })),
                ]}
              />
            </div>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
            {projectFilter === 'all'
              ? `รวมข้อมูลทั้งหมด ${projects.length} โครงการ`
              : projectFilter === 'internal'
                ? 'กำลังแสดงเฉพาะค่าใช้จ่ายส่วนกลาง'
                : 'กำลังแสดงข้อมูลเฉพาะโครงการที่เลือก'}
          </span>
        </div>
      </div>

      {/* ROW 1: 4 Balanced KPI Cards (แยกบรรทัดภาษาไทยสม่ำเสมอ) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* KPI 1 */}
        <Link
          to={`/accounting/expenses?status=all${projectQuery}`}
          className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 p-4 hover:bg-white dark:hover:bg-slate-800/70 hover:shadow-sm transition flex flex-col justify-between group"
        >
          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center">
                  <span>ยอดค่าใช้จ่ายรวม</span>
                  <InfoTip text="คำนวณจากยอดก่อนภาษีมูลค่าเพิ่ม ของเอกสารค่าใช้จ่ายทั้งหมดที่ไม่ถูกยกเลิกในช่วงเวลาที่เลือก" />
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">เกณฑ์คงค้าง (ก่อน VAT)</div>
              </div>
              <div className="w-8 h-8 rounded-lg bg-[#E3F2FD] dark:bg-sky-950/70 text-[#1E88E5] dark:text-sky-400 flex items-center justify-center shrink-0">
                <Receipt className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-1.5">
              <span className="text-xl xl:text-2xl font-bold font-sans tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                {baht(data.totalAccrualExpense)}
              </span>
              <span className="text-xs font-medium text-slate-400">บาท</span>
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-200/70 dark:border-slate-700/60 flex items-center justify-between gap-2 text-[11px]">
            {data.momChangePct !== null ? (
              <span
                className={`inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-md tabular-nums ${
                  data.momChangePct > 0
                    ? 'text-rose-700 bg-rose-50 dark:bg-rose-950/60 dark:text-rose-300'
                    : 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 dark:text-emerald-300'
                }`}
              >
                {data.momChangePct > 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                {data.momChangePct > 0 ? '+' : ''}{data.momChangePct}% เดือนก่อน
              </span>
            ) : (
              <span className="text-slate-500">รวม VAT {baht(data.totalGrossExpense)} บ.</span>
            )}
            <span className="text-slate-400 shrink-0">{data.expenseCount} เอกสาร</span>
          </div>
        </Link>

        {/* KPI 2 */}
        <button
          type="button"
          onClick={() => jumpToTodo('due')}
          className="text-left rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 p-4 hover:bg-white dark:hover:bg-slate-800/70 hover:border-amber-300 hover:shadow-sm transition flex flex-col justify-between cursor-pointer group"
        >
          <div className="w-full">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100 group-hover:text-amber-700 transition flex items-center">
                  <span>ยอดค้างชำระทั้งหมด</span>
                  <InfoTip text="ยอดสุทธิของค่าใช้จ่ายสถานะรอชำระ/รอคืนเงินสำรองจ่าย และเจ้าหนี้การค้าค้างจ่าย" />
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">ค่าใช้จ่ายรอจ่าย และเจ้าหนี้การค้า</div>
              </div>
              <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-500 flex items-center justify-center shrink-0">
                <Clock className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-1.5">
              <span className="text-xl xl:text-2xl font-bold font-sans tabular-nums text-amber-600 dark:text-amber-400 whitespace-nowrap">
                {baht(data.totalOutstandingPayables)}
              </span>
              <span className="text-xs font-medium text-slate-400">บาท</span>
            </div>
          </div>
          <div className="w-full mt-3 pt-2.5 border-t border-slate-200/70 dark:border-slate-700/60 flex items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 rounded-md">
              รอชำระ {data.unpaidExpCount + data.unpaidApCount} บิล
            </span>
            <span className="text-[#1E88E5] font-semibold group-hover:underline inline-flex items-center gap-0.5 shrink-0">
              ดูรายการ <ArrowRight className="h-3 w-3" />
            </span>
          </div>
        </button>

        {/* KPI 3 */}
        <Link
          to={`/accounting/expenses?status=paid${projectQuery}`}
          className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 p-4 hover:bg-white dark:hover:bg-slate-800/70 hover:border-sky-300 hover:shadow-sm transition flex flex-col justify-between group"
        >
          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100 group-hover:text-[#1E88E5] transition flex items-center">
                  <span>ยอดจ่ายเงินจริงแล้ว</span>
                  <InfoTip text="ยอดเงินที่โอนจ่ายออกจริงแล้ว (เกณฑ์เงินสด) แยกจากยอดเอกสารที่ยังรออนุมัติลงบัญชี" />
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">เกณฑ์เงินสด (โอนจ่ายแล้ว)</div>
              </div>
              <div className="w-8 h-8 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                <FileCheck2 className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-1.5">
              <span className="text-xl xl:text-2xl font-bold font-sans tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                {baht(data.paidExpensesTotal)}
              </span>
              <span className="text-xs font-medium text-slate-400">บาท</span>
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-200/70 dark:border-slate-700/60 flex items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 px-2 py-0.5 rounded-md">
              รออนุมัติ {data.pendingApprovalCount} รายการ
            </span>
            <span className="text-[#1E88E5] font-semibold group-hover:underline inline-flex items-center gap-0.5 shrink-0">
              ดูรายการ <ArrowRight className="h-3 w-3" />
            </span>
          </div>
        </Link>

        {/* KPI 4 */}
        <Link
          to="/accounting/withholding-tax"
          className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 p-4 hover:bg-white dark:hover:bg-slate-800/70 hover:border-purple-300 hover:shadow-sm transition flex flex-col justify-between group"
        >
          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center">
                  <span>ภาษีหัก ณ ที่จ่าย</span>
                  <InfoTip text="ยอดรวมภาษีที่หักไว้จากคู่ค้า (ภ.ง.ด.3 และ ภ.ง.ด.53) เพื่อเตรียมยื่นแบบออนไลน์ภายในวันที่ 7 ของเดือนถัดไป" />
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">ยอดรอนำส่งกรมสรรพากร</div>
              </div>
              <div className="w-8 h-8 rounded-lg bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
                <Landmark className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-1.5">
              <span className="text-xl xl:text-2xl font-bold font-sans tabular-nums text-purple-700 dark:text-purple-300 whitespace-nowrap">
                {baht(data.whtTotalPayable)}
              </span>
              <span className="text-xs font-medium text-slate-400">บาท</span>
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-200/70 dark:border-slate-700/60 flex items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-500 dark:text-slate-400">หักไว้ {data.whtCount} รายการ</span>
            <span className="text-purple-600 dark:text-purple-300 font-semibold group-hover:underline">
              เตรียมยื่นแบบ
            </span>
          </div>
        </Link>
      </div>

      {/* ROW 2: Balanced Charts (7 cols Bar Chart | 5 cols Donut Chart) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left (7 cols): Monthly Bar Chart */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/25 p-4 sm:p-5 flex flex-col justify-between">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
            <div className="space-y-0.5">
              <h3 className="text-sm font-bold text-slate-800 dark:text-white">
                แนวโน้มรายจ่ายรายเดือน ปี {Number(trendYear) + 543}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                เปรียบเทียบยอดที่ชำระแล้วกับยอดที่รอชำระในแต่ละเดือน
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-medium shrink-0">
              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#68B92E]" /> ชำระแล้ว
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#F59E0B]" /> รอชำระ
              </span>
            </div>
          </div>

          <div className="flex gap-2 h-48">
            <div className="flex flex-col justify-between text-[10px] text-slate-400 tabular-nums pr-1 pb-6 text-right select-none">
              {yTicks.map((val, idx) => (
                <span key={idx}>{val >= 1000 ? `${Math.round(val / 1000)}k` : val}</span>
              ))}
            </div>

            <div className="flex-1 flex flex-col">
              <div className="relative flex-1 flex items-end gap-1.5 sm:gap-2 border-b border-slate-200 dark:border-slate-700 pb-0.5">
                <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
                  <div className="border-t border-slate-200/60 dark:border-slate-700/60" />
                  <div className="border-t border-slate-200/60 dark:border-slate-700/60" />
                  <div />
                </div>

                {data.monthlyTrend.map((m) => {
                  const paidPct = Math.round((m.paid / data.maxTrendValue) * 100)
                  const unpaidPct = Math.round((m.unpaid / data.maxTrendValue) * 100)
                  return (
                    <div key={m.monthIndex} className="group relative flex-1 flex flex-col items-center h-full justify-end z-10">
                      <div className="pointer-events-none absolute -top-14 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1.5 text-[10px] text-white opacity-0 group-hover:opacity-100 transition-opacity z-20 shadow-lg">
                        <div className="font-semibold">{m.label}: {baht(m.total)} บาท</div>
                        <div className="text-[#9ae66e]">ชำระแล้ว: {baht(m.paid)}</div>
                        <div className="text-amber-300">รอชำระ: {baht(m.unpaid)}</div>
                      </div>

                      <div className="w-full max-w-[24px] flex flex-col justify-end h-full rounded-t-md overflow-hidden">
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

              <div className="flex gap-1.5 sm:gap-2 pt-2 text-[10px] text-slate-500 dark:text-slate-400 text-center">
                {data.monthlyTrend.map((m) => (
                  <div key={m.monthIndex} className="flex-1 truncate">
                    {m.label}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Right (5 cols): Donut Chart Breakdown */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/25 p-4 sm:p-5 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="space-y-0.5">
              <h3 className="text-sm font-bold text-slate-800 dark:text-white">สัดส่วนค่าใช้จ่าย</h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                จำแนกตามหมวดหมู่หรือโครงการ
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setDonutTab('category')}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition ${
                  donutTab === 'category'
                    ? 'bg-[var(--primary)] text-white'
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
                    ? 'bg-[var(--primary)] text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                โครงการ
              </button>
            </div>
          </div>

          {donutSource.items.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400 my-auto">
              ยังไม่มีข้อมูลค่าใช้จ่ายในช่วงที่เลือก
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row items-center gap-4 my-auto">
              <SvgDonutChart items={donutSource.items} total={donutSource.total} />
              <div className="flex-1 w-full space-y-2.5 text-xs min-w-0">
                {donutSource.items.map((cat, idx) => (
                  <div key={cat.name} className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: DONUT_COLORS[idx % DONUT_COLORS.length] }}
                      />
                      <span className="text-slate-700 dark:text-slate-200 truncate" title={cat.name}>
                        {cat.name}
                      </span>
                    </div>
                    <div className="text-right shrink-0 font-sans tabular-nums">
                      <div className="font-semibold text-slate-900 dark:text-white">{cat.percent}%</div>
                      <div className="text-[11px] text-slate-400">{baht(cat.amount)} บาท</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ROW 3 (Full Width): Actionable To-Do Table + ตัวเลือกจำนวนแถวเมื่อมากกว่า 5 */}
      <div
        ref={todoSectionRef}
        className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/25 overflow-hidden"
      >
        <div className="p-4 sm:p-5 border-b border-slate-200/70 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="space-y-0.5">
              <h3 className="text-sm font-bold text-slate-800 dark:text-white flex items-center gap-2">
                <ListChecks className="h-4 w-4 text-[#1E88E5]" />
                <span>รายการที่ต้องจัดการด่วน</span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                ตรวจสอบบิลค้างจ่าย รายการรออนุมัติ และเอกสารที่ยังขาดใบกำกับภาษี
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeTodos.length > 5 && (
                <div className="flex items-center gap-1 text-xs">
                  <span className="text-slate-500 dark:text-slate-400 font-semibold text-[11px]">แสดง:</span>
                  {ROW_LIMIT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTodoLimit(opt.id)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                        todoLimit === opt.id
                          ? 'bg-[var(--primary)] text-white shadow-2xs'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
              <Link
                to="/accounting/expenses"
                className="text-xs font-semibold text-[#1E88E5] hover:underline inline-flex items-center gap-1"
              >
                <span>ไปหน้าจัดการทั้งหมด</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setTodoTab('due')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer ${
                todoTab === 'due'
                  ? 'bg-[var(--primary)] text-white shadow-2xs'
                  : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100'
              }`}
            >
              <span>ครบกำหนด / ค้างชำระ</span>
              <span className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-md border text-[10px] font-semibold tabular-nums leading-none ${todoTab === 'due' ? 'bg-white/20 text-white border-white/30' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
                {dueTodos.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setTodoTab('approval')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer ${
                todoTab === 'approval'
                  ? 'bg-[var(--primary)] text-white shadow-2xs'
                  : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100'
              }`}
            >
              <span>รออนุมัติ / คืนเงินสำรองจ่าย</span>
              <span className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-md border text-[10px] font-semibold tabular-nums leading-none ${todoTab === 'approval' ? 'bg-white/20 text-white border-white/30' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
                {approvalTodos.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setTodoTab('missing_tax')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer ${
                todoTab === 'missing_tax'
                  ? 'bg-[var(--primary)] text-white shadow-2xs'
                  : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100'
              }`}
            >
              <span>ยังไม่ระบุใบกำกับภาษี</span>
              <span className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-md border text-[10px] font-semibold tabular-nums leading-none ${todoTab === 'missing_tax' ? 'bg-white/20 text-white border-white/30' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
                {missingTaxTodos.length}
              </span>
            </button>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 overflow-x-auto">
          {activeTodos.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              <CheckCircle2 className="h-6 w-6 text-emerald-400 mx-auto mb-1.5" />
              <div>ไม่มีรายการค้างจัดการในหมวดนี้</div>
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="erp-thead">
                <tr>
                  <th className="py-2.5 px-4">รายการ / รายละเอียด</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">เลขที่เอกสาร</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">ครบกำหนด</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">ยอดสุทธิ (บาท)</th>
                  <th className="py-2.5 px-4 text-center whitespace-nowrap">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {displayedTodos.map((item) => {
                  const isOverdue = item.kind === 'overdue'
                  const badgeCls =
                    isOverdue || item.kind === 'missing_tax'
                      ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300'
                      : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                  return (
                    <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition">
                      <td className="py-3 px-4 max-w-[340px]">
                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-block w-2 h-2 rounded-full shrink-0 ${
                              isOverdue ? 'bg-rose-500' : 'bg-amber-400'
                            }`}
                          />
                          <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {item.title}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate pl-4 mt-0.5">
                          {item.subLabel}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-[#1E88E5] whitespace-nowrap">
                        {item.docNo}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-slate-700 dark:text-slate-300 tabular-nums">{item.dueDate || '-'}</div>
                        <span className={`inline-block mt-0.5 text-[10px] font-semibold px-2 py-0.2 rounded-full ${badgeCls}`}>
                          {item.kind === 'overdue'
                            ? 'เกินกำหนด'
                            : item.kind === 'due_soon'
                              ? 'ใกล้ครบกำหนด'
                              : item.kind === 'approval'
                                ? 'รอดำเนินการ'
                                : 'ขาดใบกำกับภาษี'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-bold font-sans tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                        {baht(item.amount)}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        {item.kind === 'missing_tax' ? (
                          <Link
                            to={item.to}
                            className="inline-flex items-center gap-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#1E88E5] text-slate-700 dark:text-slate-200 hover:text-[#1E88E5] text-[11px] font-semibold px-3 py-1.5 rounded-lg transition"
                          >
                            <Paperclip className="h-3 w-3" />
                            <span>แนบข้อมูล</span>
                          </Link>
                        ) : (
                          <Link
                            to={item.to}
                            className="inline-flex items-center gap-1 bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[11px] font-semibold px-3 py-1.5 rounded-lg transition"
                          >
                            <span>จัดการ</span>
                            <ArrowRight className="h-3 w-3" />
                          </Link>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-slate-800/40 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
          <span>
            กำลังแสดง {displayedTodos.length} จากทั้งหมด {activeTodos.length} รายการ
          </span>
          <Link to="/accounting/expenses" className="text-[#1E88E5] font-semibold hover:underline">
            เปิดหน้าจัดการค่าใช้จ่าย &rarr;
          </Link>
        </div>
      </div>

      {/* ROW 4 (Full-Width Compact Strip): ภาพรวมสินทรัพย์ถาวรและค่าเสื่อม */}
      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/25 p-4 sm:p-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Col 1: Header + Net Book Value Gradient */}
          <div className="lg:col-span-5 bg-gradient-to-br from-[#1B6CA8] to-[#1E88E5] rounded-xl p-4 text-white shadow-sm flex flex-col justify-between gap-3 h-full">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-blue-100 shrink-0" />
                <span className="text-xs font-semibold text-blue-50">
                  ภาพรวมสินทรัพย์ถาวร ({data.assetsSummary.count} รายการ)
                </span>
              </div>
              <Scale className="h-4 w-4 text-blue-100 opacity-80 shrink-0" />
            </div>
            <div>
              <div className="text-[11px] text-blue-100">มูลค่าทางบัญชีคงเหลือสุทธิ</div>
              <div className="text-2xl font-bold font-sans tabular-nums mt-0.5">
                {baht(data.assetsSummary.netBookValue)} <span className="text-xs font-normal text-blue-100">บาท</span>
              </div>
            </div>
            <div>
              <div className="flex justify-between text-[11px] text-blue-100 mb-1">
                <span>คงเหลือ {remainingAssetPct}%</span>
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

          {/* Col 2: Asset Cost & Depreciation */}
          <div className="lg:col-span-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3 text-xs h-full">
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3.5 flex flex-col justify-center">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">ราคาซื้อสินทรัพย์รวม</div>
              <div className="text-base font-bold font-sans tabular-nums text-slate-900 dark:text-white mt-0.5">
                {baht(data.assetsSummary.grossCost)} บาท
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3.5 flex flex-col justify-center">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">ค่าเสื่อมราคาสะสม (ประมาณการ 20%/ปี)</div>
              <div className="text-base font-bold font-sans tabular-nums text-amber-600 dark:text-amber-400 mt-0.5">
                -{baht(data.assetsSummary.accumulatedDepreciation)} บาท
              </div>
            </div>
          </div>

          {/* Col 3: Reference & Action */}
          <div className="lg:col-span-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 flex flex-col justify-between gap-3 h-full text-xs">
            <div className="space-y-1">
              <div className="font-bold text-slate-800 dark:text-slate-100">ข้อมูลอ้างอิงสินทรัพย์</div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                อ้างอิงจากค่าใช้จ่ายที่บันทึกเป็นสินทรัพย์ถาวร ปีบัญชี {Number(trendYear) + 543}
              </p>
            </div>
            <Link
              to="/accounting/assets"
              className="w-full bg-[#E3F2FD] dark:bg-sky-950/60 hover:bg-[#1E88E5] text-[#1E88E5] dark:text-sky-300 hover:text-white font-semibold text-xs py-2.5 px-3.5 rounded-lg transition flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <Calculator className="h-4 w-4 shrink-0" />
              <span>จัดการสินทรัพย์ &amp; ค่าเสื่อม</span>
            </Link>
          </div>
        </div>
      </div>
    </section>
  )
}
