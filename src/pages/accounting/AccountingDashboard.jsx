import { toast } from '../../lib/toast'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { X, Eye, FileText } from 'lucide-react'
import { supabase, fetchAll } from '../../lib/supabase'
import { fetchUnifiedVendors } from '../../lib/contactsSync'
import { baht } from '../../lib/projects'
import PaymentActionModal from '../../components/PaymentActionModal'
import SourceItemsBreakdown from '../../components/accounting/SourceItemsBreakdown'
import GeneralLedgerView from './GeneralLedgerView'
import Modal from '../../components/common/Modal'

export default function AccountingDashboard() {
  const [activeTab, setActiveTab] = useState('expenses') // 'expenses' | 'ap' | 'gl' | 'retention' | 'fleet'
  const [apList, setApList] = useState([])
  const [retentionList, setRetentionList] = useState([])
  const [fleetList, setFleetList] = useState([])
  const [expensesList, setExpensesList] = useState([])
  const [projects, setProjects] = useState([])
  const [vendors, setVendors] = useState([])
  const [loading, setLoading] = useState(true)

  // Modals & Actions
  const navigate = useNavigate()
  const [paymentModalData, setPaymentModalData] = useState(null)
  const [selectedDetail, setSelectedDetail] = useState(null) // { type: 'expense' | 'ap' | 'retention' | 'fleet', data }
  const [actionLoading, setActionLoading] = useState(null)

  // Dual-status filter for Expenses
  const [docFilterMode, setDocFilterMode] = useState('all') // 'all' | 'business' | 'accounting'

  const loadData = async () => {
    setLoading(true)
    try {
      const [apRes, retRes, fltRes, expRes, prjRes, vndRes] = await Promise.all([
        fetchAll(() => supabase.from('accounts_payable').select('*').order('created_at', { ascending: false })),
        supabase.from('retention_guarantees').select('*, projects(project_code, project_name)').order('created_at', { ascending: false }),
        supabase.from('fleet_card_expenses').select('*, projects(project_code, project_name)').order('transaction_date', { ascending: false }).order('created_at', { ascending: false }),
        fetchAll(() => supabase
          .from('expenses')
          .select('*, projects(project_code, project_name)')
          .order('expense_date', { ascending: false })
          .order('created_at', { ascending: false })),
        supabase.from('projects').select('id, project_code, project_name').order('project_code'),
        fetchUnifiedVendors().then((data) => ({ data, error: null })).catch((error) => ({ data: [], error })),
      ])

      setApList(apRes.data || [])
      setRetentionList(retRes.data || [])
      setFleetList(fltRes.data || [])
      setExpensesList(expRes.data || [])
      setProjects(prjRes.data || [])
      setVendors(vndRes.data || [])
    } catch (err) {
      console.error('Error loading accounting data:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  // Quick Approve Expense (triggers auto JV & Tax records in PostgreSQL)
  const handleApproveExpense = async (exp) => {
    setActionLoading(exp.id)
    try {
      const { error } = await supabase
        .from('expenses')
        .update({
          status: 'อนุมัติแล้ว',
          accounting_status: 'อนุมัติแล้ว',
          approved_at: new Date().toISOString(),
        })
        .eq('id', exp.id)

      if (error) throw error
      await loadData()
    } catch (err) {
      console.error('Error approving expense:', err)
      toast(err.message || 'ไม่สามารถอนุมัติค่าใช้จ่ายได้')
    } finally {
      setActionLoading(null)
    }
  }

  // Filtered expenses based on dual-status filter
  const filteredExpenses = expensesList.filter((item) => {
    if (docFilterMode === 'business') {
      return item.status !== 'ยกเลิก'
    }
    if (docFilterMode === 'accounting') {
      return item.accounting_status === 'อนุมัติแล้ว' || item.accounting_status === 'รอดำเนินการ'
    }
    return true
  })

  // Calculations for KPI Cards
  const totalApDebt = apList.reduce((sum, item) => sum + Number(item.total_debt || 0), 0)
  const totalApRemaining = apList.reduce((sum, item) => sum + Number(item.remaining_amount || 0), 0)
  const totalExpenses = expensesList.reduce((sum, item) => sum + Number(item.total_amount || 0), 0)
  const totalRetention = retentionList.reduce((sum, item) => sum + Number(item.retention_amount || 0), 0)
  const totalFuel = fleetList.reduce((sum, item) => sum + Number(item.amount || 0), 0)

  // Status badges
  const getBusinessStatusBadge = (status) => {
    switch (status) {
      case 'รอดำเนินการ':
        return <span className="bg-amber-100 text-amber-800 dark:bg-amber-500/15 text-[10px] px-2.5 py-0.5 rounded-full font-bold whitespace-nowrap">รอดำเนินการ</span>
      case 'อนุมัติแล้ว':
        return <span className="bg-sky-100 text-sky-800 dark:bg-sky-500/15 text-[10px] px-2.5 py-0.5 rounded-full font-bold whitespace-nowrap">อนุมัติแล้ว</span>
      case 'จ่ายเงินแล้ว':
        return <span className="bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 text-[10px] px-2.5 py-0.5 rounded-full font-bold whitespace-nowrap">จ่ายเงินแล้ว</span>
      case 'ยกเลิก':
        return <span className="bg-rose-100 text-rose-800 dark:bg-rose-500/15 text-[10px] px-2.5 py-0.5 rounded-full font-bold whitespace-nowrap">ยกเลิก</span>
      default:
        return <span className="bg-steel-100 text-steel-700 dark:bg-slate-800 dark:text-slate-300 text-[10px] px-2.5 py-0.5 rounded-full font-medium whitespace-nowrap">{status || 'ฉบับร่าง'}</span>
    }
  }

  const getAccountingStatusBadge = (accStatus) => {
    switch (accStatus) {
      case 'อนุมัติแล้ว':
        return <span className="inline-block whitespace-nowrap bg-emerald-50 text-emerald-700 border border-emerald-300 dark:bg-emerald-500/10 dark:border-emerald-500/30 text-[10px] px-2.5 py-0.5 rounded-full font-bold">บัญชี: บันทึก GL แล้ว</span>
      case 'รอดำเนินการ':
        return <span className="inline-block whitespace-nowrap bg-amber-50 text-amber-700 border border-amber-300 dark:bg-amber-500/10 dark:border-amber-500/30 text-[10px] px-2.5 py-0.5 rounded-full font-bold">บัญชี: รอดำเนินการ</span>
      case 'ยกเลิก':
        return <span className="inline-block whitespace-nowrap bg-rose-50 text-rose-700 border border-rose-300 dark:bg-rose-500/10 dark:border-rose-500/30 text-[10px] px-2.5 py-0.5 rounded-full font-bold">บัญชี: ยกเลิก</span>
      default:
        return <span className="inline-block whitespace-nowrap bg-steel-50 text-steel-600 border border-steel-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 text-[10px] px-2.5 py-0.5 rounded-full font-medium">บัญชี: รอดำเนินการ</span>
    }
  }

  // Helper for AP due-date status badge
  const getDueBadge = (dueDateStr, remaining) => {
    if (Number(remaining) <= 0) {
      return <span className="inline-block whitespace-nowrap bg-emerald-100 text-emerald-800 text-xs px-2.5 py-0.5 rounded-full font-medium">ชำระแล้ว</span>
    }
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const due = new Date(dueDateStr)
    const diffDays = Math.ceil((due - today) / (1000 * 60 * 60 * 24))

    if (diffDays < 0) {
      return <span className="inline-block whitespace-nowrap bg-rose-100 text-rose-800 text-xs px-2.5 py-0.5 rounded-full font-bold">เกินกำหนด {Math.abs(diffDays)} วัน</span>
    }
    if (diffDays <= 3) {
      return <span className="inline-block whitespace-nowrap bg-rose-50 text-rose-700 border border-rose-300 text-xs px-2.5 py-0.5 rounded-full font-bold animate-pulse">ด่วน! ครบใน {diffDays} วัน</span>
    }
    if (diffDays <= 7) {
      return <span className="inline-block whitespace-nowrap bg-amber-100 text-amber-800 text-xs px-2.5 py-0.5 rounded-full font-medium">เตือน: อีก {diffDays} วัน</span>
    }
    return <span className="inline-block whitespace-nowrap bg-sky-100 text-sky-800 text-xs px-2.5 py-0.5 rounded-full font-medium">ปกติ (เหลือ {diffDays} วัน)</span>
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">ระบบบัญชีและการเงิน (Accounting & Finance)</h1>
          <p className="text-xs text-steel-500">
            ระบบบัญชีคู่ (Double-Entry GL), บันทึกค่าใช้จ่ายโครงการ (EXP), บริหารเจ้าหนี้การค้า (AP) และภาษี ภ.พ.30 / WHT
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => navigate('/accounting/expenses/new')}
            className="px-4 py-2 bg-sky-700 hover:bg-sky-800 text-white rounded-xl text-xs font-bold shadow flex items-center gap-1.5 transition"
          >
            <span></span> บันทึกค่าใช้จ่ายใหม่ (New EXP)
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
        <div className="p-4 bg-white rounded-xl border border-steel-200 shadow-sm">
          <div className="text-xs text-steel-500 font-medium">ยอดค่าใช้จ่ายรวม (EXP)</div>
          <div className="text-xl font-bold text-ink mt-1 font-mono">{baht(totalExpenses)} บ.</div>
        </div>
        <div className="p-4 bg-white rounded-xl border border-steel-200 shadow-sm">
          <div className="text-xs text-steel-500 font-medium">ยอดหนี้ AP รวม</div>
          <div className="text-xl font-bold text-ink mt-1 font-mono">{baht(totalApDebt)} บ.</div>
        </div>
        <div className="p-4 bg-rose-50 rounded-xl border border-rose-200 shadow-sm">
          <div className="text-xs text-rose-700 font-medium">ค้างชำระรอจ่าย (Outstanding)</div>
          <div className="text-xl font-bold text-rose-700 mt-1 font-mono">{baht(totalApRemaining)} บ.</div>
        </div>
        <div className="p-4 bg-amber-50 rounded-xl border border-amber-200 shadow-sm">
          <div className="text-xs text-amber-700 font-medium">เงินประกันผลงาน (Retention)</div>
          <div className="text-xl font-bold text-amber-800 mt-1 font-mono">{baht(totalRetention)} บ.</div>
        </div>
        <div className="p-4 bg-sky-50 rounded-xl border border-sky-200 shadow-sm">
          <div className="text-xs text-sky-700 font-medium">ค่าน้ำมัน Fleet Card</div>
          <div className="text-xl font-bold text-sky-800 mt-1 font-mono">{baht(totalFuel)} บ.</div>
        </div>
      </div>

      {/* Main Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          { id: 'expenses', label: 'ค่าใช้จ่าย (EXP)' },
          { id: 'gl', label: 'สมุดรายวัน & ผังบัญชี' },
          { id: 'ap', label: 'เจ้าหนี้การค้า (AP)' },
          { id: 'retention', label: 'เงินประกันผลงาน (Retention)' },
          { id: 'fleet', label: 'บัตรน้ำมัน Fleet Card' },
        ].map((tab) => {
          const active = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-xl border transition whitespace-nowrap cursor-pointer ${active
                  ? 'bg-sky-700 text-white border-sky-800 shadow-2xs'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-sky-400 hover:text-sky-700 hover:bg-sky-50/40'
                }`}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      {loading ? (
        <div className="p-12 text-center text-steel-400">กำลังโหลดข้อมูลการเงินและบัญชี...</div>
      ) : activeTab === 'expenses' ? (
        /* TAB: ค่าใช้จ่าย (EXPENSES) */
        <div className="space-y-4">
          {/* Dual-Status Filter Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-steel-500 font-medium mr-1 whitespace-nowrap">มุมมองเอกสาร:</span>
              <button
                onClick={() => setDocFilterMode('all')}
                className={`px-3 py-1 text-xs rounded-lg border font-semibold transition whitespace-nowrap cursor-pointer ${docFilterMode === 'all'
                    ? 'bg-slate-800 text-white border-slate-900 dark:bg-slate-200 dark:text-slate-900 dark:border-slate-200'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 dark:hover:bg-slate-700'
                  }`}
              >
                ทั้งหมด ({expensesList.length})
              </button>
              <button
                onClick={() => setDocFilterMode('business')}
                className={`px-3 py-1 text-xs rounded-lg border font-semibold transition whitespace-nowrap cursor-pointer ${docFilterMode === 'business'
                    ? 'bg-sky-700 text-white border-sky-800'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-sky-400 hover:text-sky-700 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 dark:hover:border-sky-500/50'
                  }`}
              >
                เอกสารธุรกิจ (Business)
              </button>
              <button
                onClick={() => setDocFilterMode('accounting')}
                className={`px-3 py-1 text-xs rounded-lg border font-semibold transition whitespace-nowrap cursor-pointer ${docFilterMode === 'accounting'
                    ? 'bg-emerald-700 text-white border-emerald-800'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-emerald-400 hover:text-emerald-700 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 dark:hover:border-emerald-500/50'
                  }`}
              >
                เอกสารบัญชี (Accounting GL)
              </button>
            </div>
            <span className="text-xs text-steel-500">
              ระบบแสดง Dual-Status Badges: สถานะธุรกิจคู่กับสถานะบัญชี Double-Entry
            </span>
          </div>

          {/* Expenses Table */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden dark:border-slate-800 dark:bg-slate-900 dark:shadow-none">
            <div className="overflow-x-auto">
              <table className="table-auto w-full text-left text-xs text-steel-600 dark:text-slate-300">
                <thead className="erp-thead">
                  <tr>
                    <th className="px-3 py-2.5 whitespace-nowrap">เลขที่ / วันที่</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">คู่ค้า / โครงการ</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">หมวดบัญชี / รายละเอียด</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">ภาษี (VAT / WHT)</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">ยอดสุทธิ (บาท)</th>
                    <th className="px-3 py-2.5 text-center whitespace-nowrap">สถานะธุรกิจ</th>
                    <th className="px-3 py-2.5 text-center whitespace-nowrap">สถานะบัญชี</th>
                    <th className="px-3 py-2.5 text-center whitespace-nowrap">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredExpenses.length === 0 ? (
                    <tr>
                      <td colSpan="8" className="erp-empty">
                        ไม่พบรายการค่าใช้จ่ายในมุมมองนี้
                      </td>
                    </tr>
                  ) : (
                    filteredExpenses.map((exp) => {
                      const vendorName = exp.vendors?.vendor_name || exp.vendor_name || 'ผู้จำหน่าย/ร้านค้า'
                      const isJuristic = /บริษัท|บจก|หจก|ห้างหุ้นส่วน|จำกัด|มหาชน/i.test(vendorName)
                      const whtForm = exp.wht_rate > 0 ? (isJuristic ? 'ภ.ง.ด.53' : 'ภ.ง.ด.3') : null

                      return (
                          <tr
                            key={exp.id}
                            onClick={() => setSelectedDetail({ type: 'expense', data: exp })}
                            className="hover:bg-sky-50/50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                            title="คลิกเพื่อดูรายละเอียดค่าใช้จ่าย"
                          >
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span className="font-mono font-bold text-sky-800 block">{exp.expense_no}</span>
                              <span className="text-[10px] text-steel-400 font-mono">{exp.expense_date}</span>
                            </td>
                            <td className="px-3 py-2.5 min-w-[140px]">
                              <div className="font-semibold text-ink truncate max-w-[180px]" title={vendorName}>
                                {vendorName}
                              </div>
                              <div className="mt-0.5">
                                {exp.projects?.project_code ? (
                                  <span className="inline-block whitespace-nowrap text-[10px] font-medium text-sky-700 bg-sky-50 border border-sky-200 dark:bg-sky-500/10 dark:border-sky-500/25 px-1.5 py-0.5 rounded">
                                    {exp.projects.project_code}
                                  </span>
                                ) : (
                                  <span className="text-steel-400 text-[11px] whitespace-nowrap">ส่วนกลางบริษัท</span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 min-w-[180px] max-w-[260px]">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-bold text-[10px] text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 dark:bg-amber-500/10 dark:border-amber-500/25 whitespace-nowrap">
                                  {exp.account_code || '5110-01'}
                                </span>
                                {exp.is_asset && (
                                  <span className="text-[9px] bg-purple-100 text-purple-800 dark:bg-purple-500/15 px-1.5 py-0.5 rounded font-bold whitespace-nowrap">
                                    สินทรัพย์ถาวร
                                  </span>
                                )}
                              </div>
                              <span className="text-ink truncate block text-[11px] mt-0.5" title={exp.description}>
                                {exp.description}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              {Number(exp.vat_amount) > 0 ? (
                                <div>
                                  <span className="font-mono font-bold text-sky-900 block text-[11px]">
                                    {exp.vendor_tax_invoice_no || '-'}
                                  </span>
                                  <span className="text-[10px] text-steel-500 font-sans tabular-nums">
                                    VAT: {baht(exp.vat_amount)} บ.
                                  </span>
                                </div>
                              ) : (
                                <span className="text-steel-400 text-[11px]">ยกเว้น VAT</span>
                              )}
                              {Number(exp.wht_rate) > 0 && (
                                <div className="mt-0.5 flex items-center gap-1">
                                  <span className="font-bold text-amber-700 text-[10px] font-sans tabular-nums">
                                    หัก {exp.wht_rate}% ({baht(exp.wht_amount)} บ.)
                                  </span>
                                  <span className="inline-block text-[9px] bg-amber-100 text-amber-800 dark:bg-amber-500/15 px-1 rounded font-bold">
                                    {whtForm}
                                  </span>
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right font-sans tabular-nums font-bold text-ink whitespace-nowrap">
                              {baht(exp.total_amount)}
                            </td>
                            <td className="px-3 py-2.5 text-center whitespace-nowrap">
                              {getBusinessStatusBadge(exp.status)}
                            </td>
                            <td className="px-3 py-2.5 text-center whitespace-nowrap">
                              {getAccountingStatusBadge(exp.accounting_status)}
                            </td>
                            <td className="px-3 py-2.5 text-center whitespace-nowrap">
                              <div className="flex items-center justify-center gap-1.5">
                                {/* new-style EXP: open dedicated document page; legacy EXP: open detail modal */}
                                {exp.is_legacy === false ? (
                                  <Link
                                    to={`/accounting/expenses/${exp.id}`}
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-sky-200 bg-sky-50/70 text-sky-700 hover:bg-sky-100 dark:border-sky-500/30 dark:bg-sky-500/10 dark:hover:bg-sky-500/20 transition"
                                    title="เปิดเอกสาร"
                                    aria-label="เปิดเอกสาร"
                                  >
                                    <FileText className="h-3.5 w-3.5" />
                                  </Link>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      setSelectedDetail({ type: 'expense', data: exp })
                                    }}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-sky-50 hover:text-sky-600 hover:border-sky-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-sky-300 transition cursor-pointer"
                                    title="ดูรายละเอียดเอกสาร"
                                    aria-label="ดูรายละเอียดเอกสาร"
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                {/* Approve action if pending */}
                                {exp.is_legacy !== false && exp.status === 'รอดำเนินการ' && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      handleApproveExpense(exp)
                                    }}
                                    disabled={actionLoading === exp.id}
                                    className="px-2.5 py-1 bg-sky-600 text-white rounded-lg text-[11px] font-semibold hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                                  >
                                    {actionLoading === exp.id ? '...' : 'อนุมัติ'}
                                  </button>
                                )}

                                {/* Pay action if not paid */}
                                {exp.is_legacy !== false && exp.status !== 'จ่ายเงินแล้ว' && exp.status !== 'ยกเลิก' && (
                                  <button
                                      onClick = {(e) => {
                                  e.stopPropagation()
                                    setPaymentModalData({
                                  docId: exp.id,
                                docNo: exp.expense_no,
                                contactName: vendorName,
                                totalAmount: exp.total_amount,
                                alreadyPaid: 0,
                                projectId: exp.project_id,
                                projectName: exp.projects?.project_name || '',
                                whtDeducted: exp.wht_amount || 0,
                                    })
                                  }}
                                className="px-2.5 py-1 bg-emerald-600 text-white rounded-lg text-[11px] font-semibold hover:bg-emerald-700 shadow-2xs inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                                >
                                จ่ายชำระ
                              </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : activeTab === 'gl' ? (
        /* TAB: สมุดรายวันและผังบัญชี (GENERAL LEDGER & COA) */
        <GeneralLedgerView />
      ) : activeTab === 'ap' ? (
        /* TAB: เจ้าหนี้การค้า (AP) */
        <div className="rounded-xl border border-steel-200 bg-white shadow-sm overflow-hidden">
          <div className="p-4 bg-steel-50 border-b border-steel-200 flex items-center justify-between">
            <h3 className="font-bold text-ink text-sm">ตารางนัดจ่ายเจ้าหนี้การค้าและเครดิตเทอม (Payment Due Scheduler)</h3>
            <span className="text-xs text-steel-500">ระบบแจ้งเตือนสีแดง: ครบกำหนดภายใน 3 วัน / สีเหลือง: ภายใน 7 วัน</span>
          </div>
          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-xs text-steel-600">
              <thead className="erp-thead">
                <tr>
                  <th className="px-3 py-2.5 whitespace-nowrap">กำหนดจ่าย</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">ผู้จำหน่าย / คู่ค้า</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">เลขที่ใบกำกับ/PO</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">ยอดหนี้สุทธิ</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">จ่ายแล้ว</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">ยอดคงค้าง</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">เครดิต (วัน)</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">สถานะนัดจ่าย</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {apList.map((item) => (
                    <tr
                      key={item.id}
                      onClick={() => setSelectedDetail({ type: 'ap', data: item })}
                      className="hover:bg-sky-50/50 transition-colors cursor-pointer"
                      title="คลิกเพื่อดูรายละเอียดเจ้าหนี้การค้า"
                    >
                      <td className="px-3 py-2.5 font-mono font-bold text-ink text-xs whitespace-nowrap">{item.due_date}</td>
                      <td className="px-3 py-2.5 font-semibold text-ink min-w-[140px]">{item.vendor_name}</td>
                      <td className="px-3 py-2.5 text-xs font-mono text-steel-500 whitespace-nowrap">{item.invoice_no || item.po_no || '-'}</td>
                      <td className="px-3 py-2.5 text-right font-sans tabular-nums text-ink whitespace-nowrap">{baht(item.total_debt)}</td>
                      <td className="px-3 py-2.5 text-right font-sans tabular-nums text-emerald-600 whitespace-nowrap">{baht(item.paid_amount || 0)}</td>
                      <td className="px-3 py-2.5 text-right font-sans tabular-nums font-bold text-rose-600 whitespace-nowrap">{baht(item.remaining_amount)}</td>
                      <td className="px-3 py-2.5 text-center font-sans tabular-nums text-xs whitespace-nowrap">{item.credit_days || 30}</td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">{getDueBadge(item.due_date, item.remaining_amount)}</td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        {Number(item.remaining_amount) > 0 && (
                          <button
                              onClick = {(e) => {
                          e.stopPropagation()
                            setPaymentModalData({
                          docId: item.po_id || item.id,
                        docNo: item.po_no || item.invoice_no || 'AP-DUE',
                        contactName: item.vendor_name,
                        totalAmount: item.total_debt,
                        alreadyPaid: item.paid_amount || 0,
                        projectId: null,
                        projectName: '',
                            })
                          }}
                        className="px-2.5 py-1 bg-emerald-600 text-white rounded-lg text-xs font-semibold hover:bg-emerald-700 shadow-2xs whitespace-nowrap cursor-pointer"
                        >
                        จ่ายชำระ
                      </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : activeTab === 'retention' ? (
        /* TAB: เงินประกันผลงาน (RETENTION) */
        <div className="rounded-xl border border-steel-200 bg-white shadow-sm overflow-hidden">
          <div className="p-4 bg-steel-50 border-b border-steel-200 flex items-center justify-between">
            <h3 className="font-bold text-ink text-sm">รายการเงินค้ำประกันผลงานโครงการ (Retention Guarantees 5-10%)</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-xs text-steel-600">
              <thead className="erp-thead">
                <tr>
                  <th className="px-3 py-2.5 whitespace-nowrap">โครงการ</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">ผู้ว่าจ้าง / ลูกค้า</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">ยอดเงินประกันผลงาน</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">หัก (%)</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">ระยะเวลารับประกัน</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">วันที่ครบกำหนดคืนเงิน</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">สถานะ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {retentionList.map((item) => (
                    <tr
                      key={item.id}
                      onClick={() => setSelectedDetail({ type: 'retention', data: item })}
                      className="hover:bg-sky-50/50 transition-colors cursor-pointer"
                      title="คลิกเพื่อดูรายละเอียดเงินประกันผลงาน"
                    >
                      <td className="px-3 py-2.5 font-semibold text-ink min-w-[160px]">
                        {item.projects?.project_code} - {item.projects?.project_name || item.project_name}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-steel-700 min-w-[130px]">{item.customer_name}</td>
                      <td className="px-3 py-2.5 text-right font-sans tabular-nums font-bold text-amber-700 whitespace-nowrap">{baht(item.retention_amount)}</td>
                      <td className="px-3 py-2.5 text-center font-sans tabular-nums text-xs whitespace-nowrap">{item.percentage || 5}%</td>
                      <td className="px-3 py-2.5 text-center text-xs whitespace-nowrap">{item.warranty_period_months} เดือน</td>
                      <td className="px-3 py-2.5 text-center font-mono text-xs font-bold text-ink whitespace-nowrap">{item.release_date}</td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        <span className={`inline-block whitespace-nowrap text-xs px-2.5 py-0.5 rounded-full font-medium ${item.status === 'released' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                          }`}>
                          {item.status === 'released' ? 'รับเงินคืนแล้ว' : 'รอครบกำหนดคืนเงิน'}
                        </span>
                      </td>
                    </tr>
                ))}
                  </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* TAB: บัตรน้ำมัน FLEET CARD */
        <div className="rounded-xl border border-steel-200 bg-white shadow-sm overflow-hidden">
          <div className="p-4 bg-steel-50 border-b border-steel-200 flex items-center justify-between">
            <h3 className="font-bold text-ink text-sm">บันทึกการใช้จ่ายบัตรน้ำมัน Fleet Card ตามโครงการ</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-xs text-steel-600">
              <thead className="erp-thead">
                <tr>
                  <th className="px-3 py-2.5 whitespace-nowrap">วันที่ทำรายการ</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">ทะเบียนรถยนต์</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">ผู้ถือบัตร / ผู้ขับขี่</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">โครงการที่ตัดค่าใช้จ่าย</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">สถานีบริการน้ำมัน</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">จำนวนลิตร</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">จำนวนเงิน (บาท)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {fleetList.map((item) => (
                    <tr
                      key={item.id}
                      onClick={() => setSelectedDetail({ type: 'fleet', data: item })}
                      className="hover:bg-sky-50/50 transition-colors cursor-pointer"
                      title="คลิกเพื่อดูรายละเอียดบัตรน้ำมัน"
                    >
                      <td className="px-3 py-2.5 text-xs font-mono whitespace-nowrap">{item.transaction_date}</td>
                      <td className="px-3 py-2.5 font-semibold text-ink whitespace-nowrap">{item.vehicle_plate}</td>
                      <td className="px-3 py-2.5 text-xs text-steel-700 whitespace-nowrap">{item.card_holder}</td>
                      <td className="px-3 py-2.5 text-xs text-sky-700 whitespace-nowrap">
                        {item.projects?.project_code || 'ทั่วไป'}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-steel-500 min-w-[120px]">{item.station_name}</td>
                      <td className="px-3 py-2.5 text-right font-sans tabular-nums text-steel-700 whitespace-nowrap">{item.liters} L</td>
                      <td className="px-3 py-2.5 text-right font-sans tabular-nums font-bold text-ink whitespace-nowrap">{baht(item.amount)}</td>
                    </tr>
                ))}
                  </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Payment Action Modal (Disbursement PAY) */}
      {paymentModalData && (
        <PaymentActionModal
          isOpen={true}
          onClose={() => setPaymentModalData(null)}
          onSuccess={() => {
            loadData()
          }}
          type="disburse"
          docType="EXP"
          docId={paymentModalData.docId}
          docNo={paymentModalData.docNo}
          contactName={paymentModalData.contactName}
          totalAmount={paymentModalData.totalAmount}
          alreadyPaid={paymentModalData.alreadyPaid}
          projectId={paymentModalData.projectId}
          projectName={paymentModalData.projectName}
          whtDeducted={paymentModalData.whtDeducted}
        />
      )}

      {/* Detail Modal when clicking any table row */}
      {selectedDetail && (
        <Modal onClose={() => setSelectedDetail(null)} size="sm" dismissOnBackdrop className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {selectedDetail.type === 'expense' && `รายละเอียดค่าใช้จ่าย: ${selectedDetail.data.expense_no || '-'}`}
                  {selectedDetail.type === 'ap' && `รายละเอียดเจ้าหนี้การค้า: ${selectedDetail.data.invoice_no || selectedDetail.data.po_no || '-'}`}
                  {selectedDetail.type === 'retention' && 'รายละเอียดเงินค้ำประกันผลงาน'}
                  {selectedDetail.type === 'fleet' && `รายละเอียดบัตรน้ำมัน: ${selectedDetail.data.vehicle_plate || '-'}`}
                </h3>
                <p className="text-[11px] text-slate-500">ข้อมูลรายการจากระบบบัญชีและการเงิน</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              {selectedDetail.type === 'expense' && (() => {
                const exp = selectedDetail.data
                const vendorName = exp.vendors?.vendor_name || exp.vendor_name || 'ผู้จำหน่าย/ร้านค้า'
                return (
                  <div className="grid grid-cols-2 gap-3">
                    <div><span className="text-slate-400 block">เลขที่เอกสาร</span><span className="font-mono font-bold text-sky-800">{exp.expense_no}</span></div>
                    <div><span className="text-slate-400 block">วันที่เอกสาร</span><span className="font-mono font-semibold text-slate-800">{exp.expense_date}</span></div>
                    <div><span className="text-slate-400 block">ผู้จำหน่าย / ผู้รับเงิน</span><span className="font-semibold text-slate-800">{vendorName}</span></div>
                    <div><span className="text-slate-400 block">โครงการ</span><span className="font-semibold text-slate-800">{exp.projects?.project_code ? `${exp.projects.project_code} - ${exp.projects.project_name || ''}` : 'ส่วนกลางบริษัท'}</span></div>
                    <div className="col-span-2"><span className="text-slate-400 block">รายละเอียด</span><span className="text-slate-800">{exp.description || '-'}</span></div>
                    <div><span className="text-slate-400 block">รหัสบัญชี</span><span className="font-mono font-bold text-amber-800">{exp.account_code || '5110-01'}</span></div>
                    <div><span className="text-slate-400 block">ใบกำกับภาษี</span><span className="font-mono text-slate-800">{exp.vendor_tax_invoice_no || '-'}</span></div>
                    <div><span className="text-slate-400 block">VAT 7%</span><span className="font-sans tabular-nums font-semibold text-slate-800">{baht(exp.vat_amount || 0)} บาท</span></div>
                    <div><span className="text-slate-400 block">หัก ณ ที่จ่าย ({exp.wht_rate || 0}%)</span><span className="font-sans tabular-nums font-semibold text-amber-700">{baht(exp.wht_amount || 0)} บาท</span></div>
                    <div><span className="text-slate-400 block">ยอดสุทธิ</span><span className="font-sans tabular-nums font-bold text-base text-slate-900">{baht(exp.total_amount)} บาท</span></div>
                    <div className="flex flex-col gap-1"><span className="text-slate-400 block">สถานะ</span><div className="flex flex-wrap gap-1">{getBusinessStatusBadge(exp.status)}{getAccountingStatusBadge(exp.accounting_status)}</div></div>
                  </div>
                )
              })()}

              {selectedDetail.type === 'ap' && (() => {
                const item = selectedDetail.data
                return (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div><span className="text-slate-400 block">ผู้จำหน่าย / คู่ค้า</span><span className="font-semibold text-slate-800">{item.vendor_name}</span></div>
                      <div><span className="text-slate-400 block">เลขที่ใบกำกับ / PO</span><span className="font-mono font-semibold text-slate-800">{item.invoice_no || item.po_no || '-'}</span></div>
                      <div><span className="text-slate-400 block">วันครบกำหนดจ่าย</span><span className="font-mono font-bold text-slate-800">{item.due_date}</span></div>
                      <div><span className="text-slate-400 block">เครดิตเทอม</span><span className="font-sans tabular-nums text-slate-800">{item.credit_days || 30} วัน</span></div>
                      <div><span className="text-slate-400 block">ยอดหนี้สุทธิ</span><span className="font-sans tabular-nums font-semibold text-slate-800">{baht(item.total_debt)} บาท</span></div>
                      <div><span className="text-slate-400 block">จ่ายแล้ว</span><span className="font-sans tabular-nums font-semibold text-emerald-700">{baht(item.paid_amount || 0)} บาท</span></div>
                      <div><span className="text-slate-400 block">ยอดคงค้าง</span><span className="font-sans tabular-nums font-bold text-base text-rose-600">{baht(item.remaining_amount)} บาท</span></div>
                      <div><span className="text-slate-400 block">สถานะนัดจ่าย</span>{getDueBadge(item.due_date, item.remaining_amount)}</div>
                    </div>
                    {item.po_id && (
                      <SourceItemsBreakdown
                        sourceType="PO"
                        poId={item.po_id}
                        title={`รายการสินค้าที่สั่งซื้อ (${item.po_no || 'PO'})`}
                      />
                    )}
                  </div>
                )
              })()}

              {selectedDetail.type === 'retention' && (() => {
                const item = selectedDetail.data
                return (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2"><span className="text-slate-400 block">โครงการ</span><span className="font-semibold text-slate-800">{item.projects?.project_code} - {item.projects?.project_name || item.project_name}</span></div>
                    <div><span className="text-slate-400 block">ผู้ว่าจ้าง / ลูกค้า</span><span className="font-semibold text-slate-800">{item.customer_name || '-'}</span></div>
                    <div><span className="text-slate-400 block">วันที่ครบกำหนดคืนเงิน</span><span className="font-mono font-bold text-slate-800">{item.release_date}</span></div>
                    <div><span className="text-slate-400 block">ยอดเงินประกันผลงาน</span><span className="font-sans tabular-nums font-bold text-base text-amber-700">{baht(item.retention_amount)} บาท</span></div>
                    <div><span className="text-slate-400 block">หัก / ระยะเวลารับประกัน</span><span className="text-slate-800">{item.percentage || 5}% · {item.warranty_period_months} เดือน</span></div>
                  </div>
                )
              })()}

              {selectedDetail.type === 'fleet' && (() => {
                const item = selectedDetail.data
                return (
                  <div className="grid grid-cols-2 gap-3">
                    <div><span className="text-slate-400 block">วันที่ทำรายการ</span><span className="font-mono font-semibold text-slate-800">{item.transaction_date}</span></div>
                    <div><span className="text-slate-400 block">ทะเบียนรถยนต์</span><span className="font-semibold text-slate-800">{item.vehicle_plate}</span></div>
                    <div><span className="text-slate-400 block">ผู้ถือบัตร / ผู้ขับขี่</span><span className="text-slate-800">{item.card_holder || '-'}</span></div>
                    <div><span className="text-slate-400 block">โครงการ</span><span className="font-semibold text-sky-700">{item.projects?.project_code || 'ทั่วไป'}</span></div>
                    <div><span className="text-slate-400 block">สถานีบริการน้ำมัน</span><span className="text-slate-800">{item.station_name || '-'}</span></div>
                    <div><span className="text-slate-400 block">จำนวนลิตร / ยอดเงิน</span><span className="font-sans tabular-nums font-bold text-slate-900">{item.liters} L · {baht(item.amount)} บาท</span></div>
                  </div>
                )
              })()}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                ปิดหน้าต่าง
              </button>
            </div>
        </Modal>
      )}
    </div>
  )
}
