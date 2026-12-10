import { useEffect, useState, useMemo, useCallback } from 'react'
import { supabase, fetchAll } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import { exportToCSV } from '../../lib/accounting'
import {
  computeExpensesAccountingSummary,
  buildExpensesAccountingCsvRows,
} from '../../lib/expenseFormUtils'
import { withPayState, withPaymentSchedules } from '../../lib/expensesApi'
import { fetchUnifiedVendors } from '../../lib/contactsSync'
import { localToday } from '../../lib/dates'
import ExpenseDashboardSection from '../../components/dashboard/ExpenseDashboardSection'
import {
  RefreshCw,
  Calendar,
  FileSpreadsheet,
  Download,
  ChevronDown,
  Percent,
  DollarSign,
  Building2,
  CreditCard,
} from 'lucide-react'

export default function ExpenseModuleDashboardPage() {
  const now = new Date()
  const [expenses, setExpenses] = useState([])
  const [apList, setApList] = useState([])
  const [taxRecords, setTaxRecords] = useState([])
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [periodMode, setPeriodMode] = useState('all') // 'all' | 'year' | 'month'
  const [selectedYear, setSelectedYear] = useState(now.getFullYear())
  const [selectedMonth, setSelectedMonth] = useState(now.getMonth() + 1)
  const [showAccountingSummary, setShowAccountingSummary] = useState(true)

  const loadDashboard = useCallback(async () => {
    setLoading(true)
    try {
      const [expRes, apRes, taxRes, prjRes, vendors] = await Promise.all([
        fetchAll(() => supabase
          .from('expenses')
          .select('*, projects(project_name)')
          .order('expense_date', { ascending: false })),
        fetchAll(() => supabase
          .from('accounts_payable')
          .select('*, purchase_orders(po_no, project_id, projects(project_name))')
          .order('due_date', { ascending: true })),
        supabase
          .from('tax_records')
          .select('*')
          .order('document_date', { ascending: false })
          .then((r) => (r.error ? { data: [] } : r)),
        supabase
          .from('projects')
          .select('id, project_code, project_name, customer_name')
          .order('project_code'),
        fetchUnifiedVendors({ includeInactive: true }).catch(() => []),
      ])
      setExpenses(await withPaymentSchedules((await withPayState(expRes.data, { vendors })).rows))
      setApList(apRes.data || [])
      setTaxRecords(taxRes.data || [])
      setProjects(prjRes.data || [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadDashboard()
  }, [loadDashboard])

  const matchDate = (iso) => {
    if (periodMode === 'all' || !iso) return true
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return true
    if (d.getFullYear() !== Number(selectedYear)) return false
    if (periodMode === 'month' && d.getMonth() + 1 !== Number(selectedMonth)) return false
    return true
  }

  const filteredExpenses = useMemo(() => expenses.filter((e) => matchDate(e.expense_date)), [expenses, periodMode, selectedYear, selectedMonth])
  const filteredAp = useMemo(() => apList.filter((ap) => matchDate(ap.invoice_date || ap.due_date)), [apList, periodMode, selectedYear, selectedMonth])
  const filteredTax = useMemo(() => taxRecords.filter((t) => matchDate(t.document_date)), [taxRecords, periodMode, selectedYear, selectedMonth])
  const accountingSummary = useMemo(
    () => computeExpensesAccountingSummary(filteredExpenses),
    [filteredExpenses]
  )

  const handleExportAccountingCsv = () => {
    const rows = buildExpensesAccountingCsvRows(filteredExpenses)
    exportToCSV(`Expense_Dashboard_Accounting_${localToday()}`, rows)
  }

  return (
    <div className="space-y-4">
      {/* Standardized Module Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            แดชบอร์ดสรุปผลค่าใช้จ่าย
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            ภาพรวมภาษีหัก ณ ที่จ่าย (WT), การเตรียมจ่ายเงิน (PAY) และสถานะเจ้าหนี้การค้า
          </p>
        </div>
        <button
          type="button"
          onClick={loadDashboard}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3.5 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 shadow-2xs transition cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 text-[#1E88E5] ${loading ? 'animate-spin' : ''}`} />
          <span>รีเฟรชข้อมูล</span>
        </button>
      </div>

      {/* Global Period Filter Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-slate-700 inline-flex items-center gap-1.5">
            <Calendar className="h-4 w-4 text-[#1E88E5]" />
            <span>ช่วงเวลาแสดงผล:</span>
          </span>
          {[
            { id: 'all', label: 'ทั้งหมด' },
            { id: 'year', label: 'รายปี' },
            { id: 'month', label: 'รายเดือน' },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setPeriodMode(m.id)}
              className={`rounded-lg px-3 py-1 font-semibold border transition cursor-pointer ${
                periodMode === m.id
                  ? 'bg-[var(--primary)] text-white border-[#1E88E5]'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {m.label}
            </button>
          ))}

          {periodMode !== 'all' && (
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="rounded-lg border border-slate-300 px-2.5 py-1 font-semibold"
            >
              {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => (
                <option key={y} value={y}>พ.ศ. {y + 543}</option>
              ))}
            </select>
          )}
          {periodMode === 'month' && (
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(Number(e.target.value))}
              className="rounded-lg border border-slate-300 px-2.5 py-1 font-semibold"
            >
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <option key={m} value={m}>เดือน {m}</option>
              ))}
            </select>
          )}
        </div>

        <button
          type="button"
          onClick={loadDashboard}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 font-semibold text-slate-700 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>รีเฟรชข้อมูล</span>
        </button>
      </div>

      {/* Collapsible Accounting & Tax Summary Panel */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        <div className="px-4 py-3 bg-slate-50/80 dark:bg-slate-800/60 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowAccountingSummary((v) => !v)}
            className="flex flex-wrap items-center gap-2 text-left cursor-pointer"
          >
            <FileSpreadsheet className="h-4 w-4 text-[#1E88E5] shrink-0" />
            <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
              สรุปยอดสำหรับฝ่ายบัญชี &amp; ภาษี ({accountingSummary.activeCount} รายการตามช่วงเวลา)
            </span>
            {!showAccountingSummary && (
              <span className="text-xs font-mono text-slate-500">
                · ฐาน {baht(accountingSummary.subtotalTotal)} · VAT {baht(accountingSummary.vatTotal)} · WHT {baht(accountingSummary.whtTotal)} · สุทธิ {baht(accountingSummary.netPayableTotal)} บ.
              </span>
            )}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportAccountingCsv}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-xs font-semibold text-[#1E88E5] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>ส่งออกรายงานบัญชี (CSV)</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAccountingSummary((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-600 cursor-pointer"
            >
              <span>{showAccountingSummary ? 'พับเก็บ' : 'แสดงสรุป'}</span>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAccountingSummary ? 'rotate-180' : ''}`} />
            </button>
          </div>
        </div>

        {showAccountingSummary && (
          <div className="p-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 text-sm">
            <div className="rounded-xl border border-sky-200 bg-sky-50/40 p-3.5 space-y-1.5">
              <div className="font-bold text-sky-900 flex items-center justify-between border-b border-sky-200/70 pb-1.5">
                <span>ภาษี &amp; ฐานค่าใช้จ่าย (ภ.พ.30 / ภ.ง.ด.)</span>
                <Percent className="h-3.5 w-3.5 text-sky-600" />
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">ยอดก่อนภาษี (Base)</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">{baht(accountingSummary.subtotalTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">ภาษีซื้อ (VAT 7%)</span>
                <span className="font-mono font-semibold text-sky-700 tabular-nums">{baht(accountingSummary.vatTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">หัก ณ ที่จ่าย (ภ.ง.ด.3 / 53)</span>
                <span className="font-mono font-semibold text-purple-700 tabular-nums">-{baht(accountingSummary.whtTotal)} บ.</span>
              </div>
              <div className="text-xs text-slate-500 flex justify-between">
                <span>ภ.ง.ด.3: {baht(accountingSummary.wht3Total)} บ.</span>
                <span>ภ.ง.ด.53: {baht(accountingSummary.wht53Total)} บ.</span>
              </div>
              <div className="flex justify-between border-t border-sky-200/70 pt-1.5 font-bold text-slate-900">
                <span>ยอดสุทธิหลังหัก WHT</span>
                <span className="font-mono tabular-nums">{baht(accountingSummary.netPayableTotal)} บ.</span>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-1.5">
              <div className="font-bold text-emerald-900 flex items-center justify-between border-b border-emerald-200/70 pb-1.5">
                <span>สถานะการจ่ายเงิน (AP &amp; Cashflow)</span>
                <DollarSign className="h-3.5 w-3.5 text-emerald-600" />
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">จ่ายชำระแล้ว ({accountingSummary.paidCount})</span>
                <span className="font-mono font-semibold text-emerald-700 tabular-nums">{baht(accountingSummary.paidTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">ค้างจ่าย / รอดำเนินการ ({accountingSummary.pendingApCount})</span>
                <span className="font-mono font-semibold text-orange-700 tabular-nums">{baht(accountingSummary.pendingApTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">รอคืนเงินสำรองจ่าย ({accountingSummary.pendingReimburseCount})</span>
                <span className="font-mono font-semibold text-amber-700 tabular-nums">{baht(accountingSummary.pendingReimburseTotal)} บ.</span>
              </div>
              {accountingSummary.cancelledCount > 0 && (
                <div className="text-xs text-slate-400 pt-1">
                  * ไม่รวมรายการที่ยกเลิก ({accountingSummary.cancelledCount} รายการ)
                </div>
              )}
            </div>

            <div className="rounded-xl border border-purple-200 bg-purple-50/40 p-3.5 space-y-1.5">
              <div className="font-bold text-purple-900 flex items-center justify-between border-b border-purple-200/70 pb-1.5">
                <span>แยกโครงสร้างต้นทุน (P&amp;L / CAPEX)</span>
                <Building2 className="h-3.5 w-3.5 text-purple-600" />
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">ต้นทุนโครงการ COGS ({accountingSummary.projectCount})</span>
                <span className="font-mono font-semibold text-sky-800 tabular-nums">{baht(accountingSummary.projectTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">ค่าใช้จ่ายสำนักงาน OPEX ({accountingSummary.opexCount})</span>
                <span className="font-mono font-semibold text-slate-800 tabular-nums">{baht(accountingSummary.opexTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">สินทรัพย์ถาวร CAPEX ({accountingSummary.assetCount})</span>
                <span className="font-mono font-semibold text-purple-700 tabular-nums">{baht(accountingSummary.assetTotal)} บ.</span>
              </div>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5 space-y-1.5">
              <div className="font-bold text-amber-900 flex items-center justify-between border-b border-amber-200/70 pb-1.5">
                <span>แหล่งเงิน &amp; ตรวจสอบบัญชี (GL)</span>
                <CreditCard className="h-3.5 w-3.5 text-amber-600" />
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">โอน KBANK (สุทธิ)</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">{baht(accountingSummary.kbankTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">โอน SCB (สุทธิ)</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">{baht(accountingSummary.scbTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">เงินสำรองจ่ายพนักงาน</span>
                <span className="font-mono font-semibold text-amber-800 tabular-nums">{baht(accountingSummary.advanceTotal)} บ.</span>
              </div>
              <div className="flex justify-between border-t border-amber-200/70 pt-1.5 text-xs">
                <span className="text-emerald-700 font-semibold">GL อนุมัติแล้ว: {accountingSummary.glApprovedCount}</span>
                <span className="text-amber-700 font-semibold">รอลง GL: {accountingSummary.glPendingCount}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <ExpenseDashboardSection
        expenses={filteredExpenses}
        allExpenses={expenses}
        apList={filteredAp}
        taxRecords={filteredTax}
        projects={projects}
        referenceDate={now}
        trendYear={Number(selectedYear)}
      />
    </div>
  )
}
