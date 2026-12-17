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
import { Money, PANEL, SplitBar, SummaryPanel, TONE } from '../../components/dashboard/DashboardKit'
import { THAI_MONTHS } from '../../lib/accountingDateFilter'
import { AlertCircle, Building2, CreditCard, Download, RefreshCw, Wallet } from 'lucide-react'

const heroBtn = 'flex h-10 items-center gap-2 rounded-lg border border-[#2B5F4B] px-4 text-sm font-semibold transition-colors hover:bg-[#0E4A35] disabled:opacity-60'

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
  const [loadError, setLoadError] = useState('')

  const loadDashboard = useCallback(async () => {
    setLoading(true)
    setLoadError('')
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
      setLoadError([expRes, apRes, prjRes].find((r) => r.error)?.error.message || '')
      setExpenses(await withPaymentSchedules((await withPayState(expRes.data, { vendors })).rows))
      setApList(apRes.data || [])
      setTaxRecords(taxRes.data || [])
      setProjects(prjRes.data || [])
    } catch (err) {
      setLoadError(err.message)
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

  const s = accountingSummary
  const periodLabel = periodMode === 'all' ? 'ทุกช่วงเวลา'
    : periodMode === 'year' ? `ปี ${selectedYear + 543}`
      : `${THAI_MONTHS[selectedMonth - 1]} ${selectedYear + 543}`

  return (
    <div className="space-y-5">
      {/* Hero: ยอดสุทธิของช่วงที่เลือก และที่มาของยอด */}
      <section className="rounded-3xl bg-[#06261B] bg-[radial-gradient(90%_120%_at_100%_0%,#0E4A35_0%,#07382A_38%,#06261B_75%)] p-6 text-[#F5F4EC] shadow-[0_24px_48px_-28px_rgba(6,38,27,0.7)] sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold">แดชบอร์ดค่าใช้จ่าย</h1>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={handleExportAccountingCsv} disabled={loading || filteredExpenses.length === 0} className={heroBtn}>
              <Download className="h-4 w-4" />ส่งออก CSV
            </button>
            <button type="button" onClick={loadDashboard} disabled={loading} className={heroBtn}>
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />{loading ? 'กำลังโหลด' : 'รีเฟรช'}
            </button>
          </div>
        </div>

        <div className="mt-8 grid gap-8 lg:grid-cols-[1.3fr_1fr] lg:items-end">
          <div className="min-w-0">
            <p className="text-base text-[#A9C4B6]">ยอดสุทธิหลังหัก ณ ที่จ่าย · {periodLabel}</p>
            <div className="mt-3"><Money value={s.netPayableTotal} tone="hero" size="text-4xl sm:text-5xl xl:text-6xl" /></div>
            <p className="mt-4 text-sm text-[#A9C4B6]">
              จาก {s.activeCount} เอกสาร{s.cancelledCount > 0 && ` · ไม่รวมที่ยกเลิก ${s.cancelledCount} รายการ`}
            </p>
          </div>
          <dl className="space-y-3 rounded-2xl border border-[#1D4D3A] bg-[#052016] p-5">
            {[
              ['ยอดก่อนภาษี', s.subtotalTotal],
              ['ภาษีซื้อ VAT', s.vatTotal],
              ['หัก ณ ที่จ่าย', s.whtTotal, `ภ.ง.ด.3 ${baht(s.wht3Total)} · ภ.ง.ด.53 ${baht(s.wht53Total)}`],
            ].map(([label, value, note]) => (
              <div key={label}>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-sm text-[#A9C4B6]">{label}</dt>
                  <dd className="text-lg font-semibold tabular-nums">{baht(value)}</dd>
                </div>
                {note && <p className="mt-0.5 text-right text-sm tabular-nums text-[#7FA091]">{note}</p>}
              </div>
            ))}
          </dl>
        </div>
      </section>

      {loadError && (
        <p role="alert" className="flex items-start gap-2 rounded-xl border border-[#F3C3B2] bg-[#FFF3EE] px-4 py-3 text-sm text-[#7A2A10] dark:border-[#6B3322] dark:bg-[#2B1812] dark:text-[#FFB59E]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />โหลดข้อมูลไม่ครบ ยอดบนหน้านี้อาจไม่ถูกต้อง กดรีเฟรชเพื่อลองใหม่ ({loadError})
        </p>
      )}

      {/* ช่วงเวลา: มีผลกับทั้งหน้า */}
      <div className={`${PANEL} flex flex-wrap items-center gap-2 p-3`}>
        <div className="flex items-center gap-1 rounded-xl bg-[var(--surface-2)] p-1" role="group" aria-label="ช่วงเวลา">
          {[['all', 'ทั้งหมด'], ['year', 'รายปี'], ['month', 'รายเดือน']].map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={periodMode === id}
              onClick={() => setPeriodMode(id)}
              className={`h-8 rounded-lg px-3 text-sm font-semibold transition-colors ${periodMode === id
                ? 'bg-[#07382A] text-[#F5F4EC] dark:bg-[#8FD4B1] dark:text-[#06261B]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {periodMode === 'month' && (
          <select aria-label="เลือกเดือน" className="erp-field !w-auto" value={selectedMonth} onChange={(e) => setSelectedMonth(Number(e.target.value))}>
            {THAI_MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
        )}
        {periodMode !== 'all' && (
          <select aria-label="เลือกปี" className="erp-field !w-auto" value={selectedYear} onChange={(e) => setSelectedYear(Number(e.target.value))}>
            {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => <option key={y} value={y}>พ.ศ. {y + 543}</option>)}
          </select>
        )}
      </div>

      {loading && expenses.length === 0 ? (
        <div className={`${PANEL} erp-empty`}>กำลังโหลดข้อมูล...</div>
      ) : (
        <>
          {/* สรุปสำหรับฝ่ายบัญชี */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <SummaryPanel icon={Wallet} title="สถานะการจ่าย">
              <SplitBar parts={[
                { label: `จ่ายแล้ว (${s.paidCount})`, value: s.paidTotal, text: baht(s.paidTotal), color: 'bg-[#2E8B62]' },
                { label: `รอจ่าย (${s.pendingApCount})`, value: s.pendingApTotal, text: baht(s.pendingApTotal), color: 'bg-[#E0A84A]' },
                { label: `รอคืนเงินสำรองจ่าย (${s.pendingReimburseCount})`, value: s.pendingReimburseTotal, text: baht(s.pendingReimburseTotal), color: 'bg-[#FF7049]' },
              ]} />
            </SummaryPanel>
            <SummaryPanel icon={Building2} title="ใช้ไปกับอะไร">
              <SplitBar parts={[
                { label: `ต้นทุนโครงการ (${s.projectCount})`, value: s.projectTotal, text: baht(s.projectTotal), color: 'bg-[#2E8B62]' },
                { label: `สำนักงาน (${s.opexCount})`, value: s.opexTotal, text: baht(s.opexTotal), color: 'bg-[#8FD4B1]' },
                { label: `สินทรัพย์ถาวร (${s.assetCount})`, value: s.assetTotal, text: baht(s.assetTotal), color: 'bg-[#E0A84A]' },
              ]} />
            </SummaryPanel>
            <SummaryPanel icon={CreditCard} title="จ่ายจากไหน" footer={<><span>ลงบัญชีแล้ว {s.glApprovedCount}</span><span className={s.glPendingCount > 0 ? `font-semibold ${TONE.alert}` : ''}>รอลงบัญชี {s.glPendingCount}</span></>}>
              <SplitBar parts={[
                { label: 'โอน KBANK', value: s.kbankTotal, text: baht(s.kbankTotal), color: 'bg-[#2E8B62]' },
                { label: 'โอน SCB', value: s.scbTotal, text: baht(s.scbTotal), color: 'bg-[#8FD4B1]' },
                { label: 'พนักงานสำรองจ่าย', value: s.advanceTotal, text: baht(s.advanceTotal), color: 'bg-[#E0A84A]' },
              ]} />
            </SummaryPanel>
          </div>

          <ExpenseDashboardSection
            standalone
            expenses={filteredExpenses}
            allExpenses={expenses}
            apList={filteredAp}
            taxRecords={filteredTax}
            projects={projects}
            referenceDate={now}
            trendYear={Number(selectedYear)}
          />
        </>
      )}
    </div>
  )
}
