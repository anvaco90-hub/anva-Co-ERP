import { useEffect, useState, useMemo, useCallback } from 'react'
import { supabase, fetchAll } from '../../lib/supabase'
import ExpenseDashboardSection from '../../components/dashboard/ExpenseDashboardSection'
import { RefreshCw, Calendar } from 'lucide-react'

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

  const loadDashboard = useCallback(async () => {
    setLoading(true)
    try {
      const [expRes, apRes, taxRes, prjRes] = await Promise.all([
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
      ])
      setExpenses(expRes.data || [])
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

  return (
    <div className="space-y-4">
      {/* Standardized Module Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            แดชบอร์ดสรุปผลค่าใช้จ่าย
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            ภาพรวมภาษีหัก ณ ที่จ่าย (WT), การเตรียมจ่ายเงิน (PAY) และสถานะเจ้าหนี้การค้า
          </p>
        </div>
        <button
          type="button"
          onClick={loadDashboard}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 shadow-2xs transition cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 text-[#1E88E5] ${loading ? 'animate-spin' : ''}`} />
          <span>รีเฟรชข้อมูล</span>
        </button>
      </div>

      {/* Global Period Filter Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-xs">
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
                  ? 'bg-[#1E88E5] text-white border-[#1E88E5]'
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
