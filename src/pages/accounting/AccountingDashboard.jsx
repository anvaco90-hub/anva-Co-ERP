import { toast } from '../../lib/toast'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useOutletContext } from 'react-router-dom'
import { X, Eye, FileText, LayoutDashboard, Plus, Search, Receipt, CalendarClock, ShieldCheck, Fuel } from 'lucide-react'
import { supabase, fetchAll } from '../../lib/supabase'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import { rowClick } from '../../lib/rowClick'
import { withPayState } from '../../lib/expensesApi'
import { PO_PAYMENT_SELECT, poPaymentModalProps } from '../../lib/purchasing'
import { isCancelledStatus } from '../../lib/projectFinancials'
import { fetchUnifiedVendors } from '../../lib/contactsSync'
import { baht } from '../../lib/projects'
import PaymentActionModal from '../../components/PaymentActionModal'
import SourceItemsBreakdown from '../../components/accounting/SourceItemsBreakdown'
import GeneralLedgerView from './GeneralLedgerView'
import { useAuth } from '../../context/AuthContext'
import { requireWrite } from '../../lib/permissions'
import Modal from '../../components/common/Modal'
import StatusBadge from '../../components/common/StatusBadge'
import { apKpiTotals, isApAwaitingReceipt } from '../../lib/apLedger'
import PageHeader from '../../components/common/PageHeader'
import Button from '../../components/common/Button'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import { DetailSection, DetailRow } from '../../components/common/DetailModal'
import { createDefaultAccountingDateFilter, matchesAccountingDateFilter } from '../../lib/accountingDateFilter'
import { formatThaiDate } from '../../lib/accounting'

const sectionCard = 'rounded-xl border border-slate-200 bg-white px-3.5 py-3 shadow-2xs dark:border-slate-800 dark:bg-slate-900'
const SectionTitle = ({ icon: Icon, children, right = null }) => (
  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 p-4 dark:border-slate-800">
    <div className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-300"><Icon className="h-4 w-4 text-slate-400" />{children}</div>
    {right}
  </div>
)

const money = (v) => <span className="tabular-nums">{baht(v || 0)} บาท</span>
const thDate = (d) => (d ? formatThaiDate(d) : '-')
const projectLabel = (p, fallback = 'ส่วนกลางบริษัท') => (p?.project_code ? `${p.project_code} - ${p.project_name || ''}` : fallback)

export default function AccountingDashboard() {
  const { profile } = useAuth()
  const [activeTab, setActiveTab] = useState('expenses') // 'expenses' | 'ap' | 'gl' | 'retention' | 'fleet'
  const [apList, setApList] = useState([])
  const [receivedPoIds, setReceivedPoIds] = useState(null) // Set of PO ids that have a goods receipt
  const [retentionList, setRetentionList] = useState([])
  const [fleetList, setFleetList] = useState([])
  const [expensesList, setExpensesList] = useState([])
  const [projects, setProjects] = useState([])
  const [vendors, setVendors] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  // Modals & Actions
  const navigate = useNavigate()
  const [paymentModalData, setPaymentModalData] = useState(null)
  const [selectedDetail, setSelectedDetail] = useState(null) // { type: 'expense' | 'ap' | 'retention' | 'fleet', data }

  // Dual-status filter for Expenses
  const [docFilterMode, setDocFilterMode] = useState('all') // 'all' | 'business' | 'accounting'
  const [q, setQ] = useState('')
  const outletCtx = useOutletContext() || {}
  const [localDateFilter, setLocalDateFilter] = useState(createDefaultAccountingDateFilter)
  const dateFilter = outletCtx.dateFilter || localDateFilter
  const setDateFilter = outletCtx.setDateFilter || setLocalDateFilter

  const loadData = async () => {
    setLoading(true)
    try {
      const [apRes, grRes, retRes, fltRes, expRes, prjRes, vndRes] = await Promise.all([
        fetchAll(() => supabase.from('accounts_payable').select('*').order('created_at', { ascending: false })),
        fetchAll(() => supabase.from('goods_receipts').select('po_id').not('po_id', 'is', null)),
        fetchAll(() => supabase.from('retention_guarantees').select('*, projects(project_code, project_name)').order('created_at', { ascending: false })),
        fetchAll(() => supabase.from('fleet_card_expenses').select('*, projects(project_code, project_name)').order('transaction_date', { ascending: false }).order('created_at', { ascending: false })),
        fetchAll(() => supabase
          .from('expenses')
          .select('*, projects(project_code, project_name)')
          .order('expense_date', { ascending: false })
          .order('created_at', { ascending: false })),
        supabase.from('projects').select('id, project_code, project_name').order('project_code'),
        fetchUnifiedVendors().then((data) => ({ data, error: null })).catch((error) => ({ data: [], error })),
      ])

      setLoadError(loadErrorOf(apRes, grRes, retRes, fltRes, expRes, prjRes, vndRes))
      setApList(apRes.data || [])
      // if the receipts cannot be read, keep null so no AP row is left out of the totals
      setReceivedPoIds(grRes.error ? null : new Set((grRes.data || []).map((g) => g.po_id)))
      setRetentionList(retRes.data || [])
      setFleetList(fltRes.data || [])
      setExpensesList((await withPayState(expRes.data)).rows)
      setProjects(prjRes.data || [])
      setVendors(vndRes.data || [])
    } catch (err) {
      console.error('Error loading accounting data:', err)
      setLoadError(loadErrorOf({ error: err }))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  // a PO payable is paid as its PO, so the PO and accounts_payable are both reduced; the rest are opening balances
  const openApPayment = async (item) => {
    let data = {
      docType: 'AP',
      docId: item.id,
      docNo: item.invoice_no || item.ap_no,
      contactName: item.vendor_name,
      totalAmount: item.total_debt,
      alreadyPaid: item.paid_amount || 0,
    }
    if (item.po_id) {
      const { data: po, error } = await supabase
        .from('purchase_orders')
        .select(PO_PAYMENT_SELECT)
        .eq('id', item.po_id)
        .maybeSingle()
      if (error || !po) return toast(error?.message || 'ไม่พบใบสั่งซื้อ (PO)', 'error')
      if (po.status === 'cancelled') return toast(`ใบสั่งซื้อ ${po.po_no} ถูกยกเลิกแล้ว`, 'error')
      data = poPaymentModalProps(po)
    }
    if (!requireWrite(profile?.role, 'accounting')) return
    setPaymentModalData({ ...data })
  }

  // Filtered expenses based on dual-status filter
  const qText = q.trim().toLowerCase()
  // Search + date filter shared by every tab list; KPI totals stay on the full lists.
  const hit = (fields, date) => (!qText || fields.some((v) => String(v || '').toLowerCase().includes(qText))) && matchesAccountingDateFilter(date, dateFilter)
  const filteredAp = apList.filter((i) => hit([i.vendor_name, i.invoice_no, i.po_no], i.due_date))
  const filteredRetention = retentionList.filter((i) => hit([i.contractor_name, i.customer_name, i.projects?.project_code, i.projects?.project_name], i.release_date))
  const filteredFleet = fleetList.filter((i) => hit([i.vehicle_plate, i.station_name, i.driver_name, i.site_name, i.projects?.project_name], i.transaction_date))
  const filteredExpenses = expensesList.filter((item) => {
    if (!hit([item.expense_no, item.vendor_name, item.description, item.projects?.project_code, item.projects?.project_name], item.expense_date)) return false
    if (docFilterMode === 'business') {
      return item.status !== 'ยกเลิก'
    }
    if (docFilterMode === 'accounting') {
      return item.accounting_status === 'อนุมัติแล้ว' || item.accounting_status === 'รอดำเนินการ'
    }
    return true
  })

  // Calculations for KPI Cards
  const { debt: totalApDebt, remaining: totalApRemaining } = apKpiTotals(apList, receivedPoIds)
  const totalExpenses = expensesList.filter((item) => !isCancelledStatus(item.status)).reduce((sum, item) => sum + Number(item.total_amount || 0), 0)
  const totalRetention = retentionList.reduce((sum, item) => sum + Number(item.retention_amount || 0), 0)
  const totalFuel = fleetList.reduce((sum, item) => sum + Number(item.amount || 0), 0)

  // Status badges
  const getBusinessStatusBadge = (status) => {
    switch (status) {
      case 'รอดำเนินการ': return <StatusBadge status="warning" label="รอดำเนินการ" />
      case 'อนุมัติแล้ว': return <StatusBadge status="approved" />
      case 'จ่ายเงินแล้ว': return <StatusBadge status="paid" label="จ่ายเงินแล้ว" />
      case 'ยกเลิก': return <StatusBadge status="cancelled" />
      default: return <StatusBadge status="draft" label={status || 'ฉบับร่าง'} />
    }
  }

  const getAccountingStatusBadge = (accStatus) => {
    switch (accStatus) {
      case 'อนุมัติแล้ว': return <StatusBadge variant="plain" status="success" label="บันทึก GL แล้ว" />
      case 'ยกเลิก': return <StatusBadge variant="plain" status="cancelled" />
      case 'รอดำเนินการ': return <StatusBadge variant="plain" status="warning" label="รอดำเนินการ" />
      default: return <StatusBadge variant="plain" status="draft" label="รอดำเนินการ" />
    }
  }

  // Helper for AP due-date status badge
  const getDueBadge = (dueDateStr, remaining) => {
    if (Number(remaining) <= 0) {
      return <span className="inline-block whitespace-nowrap bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 text-xs px-2.5 py-0.5 rounded-md font-medium">ชำระแล้ว</span>
    }
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const due = new Date(dueDateStr)
    const diffDays = Math.ceil((due - today) / (1000 * 60 * 60 * 24))

    if (diffDays < 0) {
      return <span className="inline-block whitespace-nowrap bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300 text-xs px-2.5 py-0.5 rounded-md font-bold">เกินกำหนด {Math.abs(diffDays)} วัน</span>
    }
    if (diffDays <= 3) {
      return <span className="inline-block whitespace-nowrap bg-rose-50 text-rose-700 border border-rose-300 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800 text-xs px-2.5 py-0.5 rounded-md font-bold animate-pulse">ด่วน! ครบใน {diffDays} วัน</span>
    }
    if (diffDays <= 7) {
      return <span className="inline-block whitespace-nowrap bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 text-xs px-2.5 py-0.5 rounded-md font-medium">เตือน: อีก {diffDays} วัน</span>
    }
    return <span className="inline-block whitespace-nowrap bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300 text-xs px-2.5 py-0.5 rounded-md font-medium">ปกติ (เหลือ {diffDays} วัน)</span>
  }

  return (
    <div className="space-y-4">
      <PageHeader
        icon={LayoutDashboard}
        title="ศูนย์รวมงานหน้างาน"
        subtitle="ดูภาพรวมค่าใช้จ่าย เจ้าหนี้ ค่าประกันงาน และค่าน้ำมันในหน้าเดียว"
        actions={<Button icon={<Plus className="h-4 w-4" />} onClick={() => navigate('/accounting/expenses/new')}>บันทึกค่าใช้จ่าย</Button>}
      />
      <LoadError error={loadError} onRetry={loadData} loading={loading} />

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className={sectionCard}>
          <div className="text-xs text-slate-500 dark:text-slate-400">ค่าใช้จ่ายรวม</div>
          <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">{baht(totalExpenses)}</div>
        </div>
        <div className={sectionCard}>
          <div className="text-xs text-slate-500 dark:text-slate-400">ยอดหนี้ AP รวม</div>
          <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">{baht(totalApDebt)}</div>
        </div>
        <div className={sectionCard}>
          <div className="text-xs text-slate-500 dark:text-slate-400">ค้างชำระ</div>
          <div className="text-lg font-bold tabular-nums text-rose-600">{baht(totalApRemaining)}</div>
        </div>
        <div className={sectionCard}>
          <div className="text-xs text-slate-500 dark:text-slate-400">เงินประกันผลงาน</div>
          <div className="text-lg font-bold tabular-nums text-amber-700">{baht(totalRetention)}</div>
        </div>
        <div className={sectionCard}>
          <div className="text-xs text-slate-500 dark:text-slate-400">ค่าน้ำมัน</div>
          <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">{baht(totalFuel)}</div>
        </div>
      </div>

      {/* Main Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          { id: 'expenses', label: 'ค่าใช้จ่าย' },
          { id: 'gl', label: 'สมุดรายวัน & ผังบัญชี' },
          { id: 'ap', label: 'เจ้าหนี้การค้า' },
          { id: 'retention', label: 'เงินประกันผลงาน' },
          { id: 'fleet', label: 'ค่าน้ำมัน' },
        ].map((tab) => {
          const active = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2 text-sm font-semibold rounded-lg border transition whitespace-nowrap cursor-pointer ${active
                  ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-2xs'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-sky-400 hover:text-sky-700 hover:bg-sky-50/40 dark:hover:bg-slate-800'
                }`}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      {activeTab !== 'gl' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="relative min-w-[220px] flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input className="erp-field pl-9" placeholder="ค้นหาเลขที่ คู่ค้า ผู้รับเหมา ทะเบียนรถ หน้างาน..." value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          </div>
          <AccountingDateFilter value={dateFilter} onChange={setDateFilter} dateLabel="วันที่" />
        </div>
      )}

      {loading ? (
        <div className="erp-empty">กำลังโหลดข้อมูล...</div>
      ) : activeTab === 'expenses' ? (
        /* TAB: ค่าใช้จ่าย (EXPENSES) */
        <div className="space-y-4">
          {/* Dual-Status Filter Bar */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm text-slate-500 font-medium mr-1 whitespace-nowrap dark:text-slate-400">มุมมอง:</span>
              <button
                onClick={() => setDocFilterMode('all')}
                className={`px-3 py-1 text-sm rounded-lg border font-semibold transition whitespace-nowrap cursor-pointer ${docFilterMode === 'all'
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 dark:hover:bg-slate-700'
                  }`}
              >
                ทั้งหมด ({expensesList.length})
              </button>
              <button
                onClick={() => setDocFilterMode('business')}
                className={`px-3 py-1 text-sm rounded-lg border font-semibold transition whitespace-nowrap cursor-pointer ${docFilterMode === 'business'
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-sky-400 hover:text-sky-700 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 dark:hover:border-sky-500/50'
                  }`}
              >
                เอกสารธุรกิจ
              </button>
              <button
                onClick={() => setDocFilterMode('accounting')}
                className={`px-3 py-1 text-sm rounded-lg border font-semibold transition whitespace-nowrap cursor-pointer ${docFilterMode === 'accounting'
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-emerald-400 hover:text-emerald-700 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 dark:hover:border-emerald-500/50'
                  }`}
              >
                เอกสารบัญชี
              </button>
            </div>
          </div>

          {/* Expenses Table */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden dark:border-slate-800 dark:bg-slate-900 dark:shadow-none">
            <SectionTitle icon={Receipt}>รายการค่าใช้จ่าย ({filteredExpenses.length})</SectionTitle>
            <div className="overflow-x-auto">
              <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-400 dark:text-slate-300">
                <thead className="erp-thead">
                  <tr>
                    <th className="px-3 py-2 whitespace-nowrap">เลขที่ / วันที่</th>
                    <th className="px-3 py-2 whitespace-nowrap">คู่ค้า / หน้างาน</th>
                    <th className="px-3 py-2 whitespace-nowrap">หมวดบัญชี / รายละเอียด</th>
                    <th className="px-3 py-2 whitespace-nowrap">ภาษี (VAT / WHT)</th>
                    <th className="px-3 py-2 text-right whitespace-nowrap">ยอดสุทธิ</th>
                    <th className="px-3 py-2 text-center whitespace-nowrap">สถานะธุรกิจ</th>
                    <th className="px-3 py-2 text-center whitespace-nowrap">สถานะบัญชี</th>
                    <th className="px-3 py-2 text-center whitespace-nowrap">จัดการ</th>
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
                            {...rowClick(() => setSelectedDetail({ type: 'expense', data: exp }))}
                            className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                            title="คลิกเพื่อดูรายละเอียดค่าใช้จ่าย"
                          >
                            <td className="px-3 py-1.5 whitespace-nowrap">
                              <span className="font-mono font-bold text-sky-800 block">{exp.expense_no}</span>
                              <span className="text-xs text-slate-400 dark:text-slate-500 font-mono">{exp.expense_date}</span>
                            </td>
                            <td className="px-3 py-1.5 min-w-[140px]">
                              <div className="font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[180px]" title={vendorName}>
                                {vendorName}
                              </div>
                              <div className="mt-0.5">
                                {exp.projects?.project_code ? (
                                  <span className="inline-block whitespace-nowrap font-mono text-xs font-medium text-sky-700 dark:text-sky-300">
                                    {exp.projects.project_code}
                                  </span>
                                ) : (
                                  <span className="text-slate-400 dark:text-slate-500 text-xs whitespace-nowrap">ส่วนกลางบริษัท</span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-1.5 min-w-[180px] max-w-[260px]">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  {exp.account_code || '5110-01'}
                                </span>
                                {exp.is_asset && (
                                  <span className="text-xs font-medium text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-500/30 px-1.5 py-px rounded-md whitespace-nowrap">
                                    สินทรัพย์ถาวร
                                  </span>
                                )}
                              </div>
                              <span className="text-slate-900 dark:text-slate-100 truncate block text-xs mt-0.5" title={exp.description}>
                                {exp.description}
                              </span>
                            </td>
                            <td className="px-3 py-1.5 whitespace-nowrap">
                              {Number(exp.vat_amount) > 0 ? (
                                <div>
                                  <span className="font-mono font-bold text-sky-900 block text-sm">
                                    {exp.vendor_tax_invoice_no || '-'}
                                  </span>
                                  <span className="text-xs text-slate-500 dark:text-slate-400 font-sans tabular-nums">
                                    VAT: {baht(exp.vat_amount)} บ.
                                  </span>
                                </div>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500 text-xs">ยกเว้น VAT</span>
                              )}
                              {Number(exp.wht_rate) > 0 && (
                                <div className="mt-0.5 flex items-center gap-1">
                                  <span className="font-bold text-amber-700 text-xs font-sans tabular-nums">
                                    หัก {exp.wht_rate}% ({baht(exp.wht_amount)} บ.)
                                  </span>
                                  <span className="inline-block text-[11px] bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 dark:bg-amber-500/15 px-1 rounded font-bold">
                                    {whtForm}
                                  </span>
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-1.5 text-right font-sans tabular-nums font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {baht(exp.total_amount)}
                            </td>
                            <td className="px-3 py-1.5 text-center whitespace-nowrap">
                              {getBusinessStatusBadge(exp.status)}
                            </td>
                            <td className="px-3 py-1.5 text-center whitespace-nowrap">
                              {getAccountingStatusBadge(exp.accounting_status)}
                            </td>
                            <td className="px-3 py-1.5 text-center whitespace-nowrap">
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
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden dark:border-slate-800 dark:bg-slate-900">
          <SectionTitle icon={CalendarClock} right={<span className="text-xs text-slate-500 dark:text-slate-400">แดง: ครบกำหนดภายใน 3 วัน · เหลือง: ภายใน 7 วัน</span>}>ตารางนัดจ่ายเจ้าหนี้</SectionTitle>
          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-400">
              <thead className="erp-thead">
                <tr>
                  <th className="px-3 py-2 whitespace-nowrap">กำหนดจ่าย</th>
                  <th className="px-3 py-2 whitespace-nowrap">ผู้จำหน่าย / คู่ค้า</th>
                  <th className="px-3 py-2 whitespace-nowrap">เลขที่ใบกำกับ / PO</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">ยอดหนี้สุทธิ</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">จ่ายแล้ว</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">ยอดคงค้าง</th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">เครดิต (วัน)</th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">สถานะนัดจ่าย</th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAp.length === 0 && <tr><td colSpan={9} className="erp-empty">ไม่มีรายการเจ้าหนี้</td></tr>}
                {filteredAp.map((item) => (
                    <tr
                      key={item.id}
                      {...rowClick(() => setSelectedDetail({ type: 'ap', data: item }))}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                      title="คลิกเพื่อดูรายละเอียดเจ้าหนี้การค้า"
                    >
                      <td className="px-3 py-1.5 font-mono font-bold text-slate-900 dark:text-slate-100 text-sm whitespace-nowrap">{item.due_date}</td>
                      <td className="px-3 py-1.5 font-semibold text-slate-900 dark:text-slate-100 min-w-[140px]">{item.vendor_name}</td>
                      <td className="px-3 py-1.5 text-sm font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">{item.invoice_no || item.po_no || '-'}
                        {isApAwaitingReceipt(item, receivedPoIds) && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-xs font-sans" title="ยังไม่รับของ: ไม่นับในยอดหนี้ AP รวม">ยังไม่รับของ</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right font-sans tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">{baht(item.total_debt)}</td>
                      <td className="px-3 py-1.5 text-right font-sans tabular-nums text-emerald-600 whitespace-nowrap">{baht(item.paid_amount || 0)}</td>
                      <td className="px-3 py-1.5 text-right font-sans tabular-nums font-bold text-rose-600 whitespace-nowrap">{baht(item.remaining_amount)}</td>
                      <td className="px-3 py-1.5 text-center font-sans tabular-nums text-sm whitespace-nowrap">{item.credit_days || 30}</td>
                      <td className="px-3 py-1.5 text-center whitespace-nowrap">{getDueBadge(item.due_date, item.remaining_amount)}</td>
                      <td className="px-3 py-1.5 text-center whitespace-nowrap">
                        {Number(item.remaining_amount) > 0 && (
                          <button
                              onClick={(e) => {
                            e.stopPropagation()
                            openApPayment(item)
                          }}
                        className="px-2.5 py-1 bg-[var(--primary)] text-white rounded-lg text-sm font-semibold hover:bg-[var(--primary-hover)] shadow-2xs whitespace-nowrap cursor-pointer"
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
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden dark:border-slate-800 dark:bg-slate-900">
          <SectionTitle icon={ShieldCheck}>เงินประกันผลงาน</SectionTitle>
          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-400">
              <thead className="erp-thead">
                <tr>
                  <th className="px-3 py-2 whitespace-nowrap">หน้างาน</th>
                  <th className="px-3 py-2 whitespace-nowrap">ผู้ว่าจ้าง / ลูกค้า</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">ยอดเงินประกันผลงาน</th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">หัก (%)</th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">ระยะเวลารับประกัน</th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">วันที่ครบกำหนดคืนเงิน</th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">สถานะ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRetention.length === 0 && <tr><td colSpan={7} className="erp-empty">ไม่มีรายการเงินประกันผลงาน</td></tr>}
                {filteredRetention.map((item) => (
                    <tr
                      key={item.id}
                      {...rowClick(() => setSelectedDetail({ type: 'retention', data: item }))}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                      title="คลิกเพื่อดูรายละเอียดเงินประกันผลงาน"
                    >
                      <td className="px-3 py-1.5 font-semibold text-slate-900 dark:text-slate-100 min-w-[160px]">
                        {item.projects?.project_code} - {item.projects?.project_name || item.project_name}
                      </td>
                      <td className="px-3 py-1.5 text-sm text-slate-700 dark:text-slate-300 min-w-[130px]">{item.customer_name}</td>
                      <td className="px-3 py-1.5 text-right font-sans tabular-nums font-bold text-amber-700 whitespace-nowrap">{baht(item.retention_amount)}</td>
                      <td className="px-3 py-1.5 text-center font-sans tabular-nums text-sm whitespace-nowrap">{item.percentage || 5}%</td>
                      <td className="px-3 py-1.5 text-center text-sm whitespace-nowrap">{item.warranty_period_months} เดือน</td>
                      <td className="px-3 py-1.5 text-center font-mono text-sm font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">{item.release_date}</td>
                      <td className="px-3 py-1.5 text-center whitespace-nowrap">
                        {item.status === 'released'
                          ? <StatusBadge status="success" label="รับเงินคืนแล้ว" />
                          : <StatusBadge status="warning" label="รอครบกำหนดคืนเงิน" />}
                      </td>
                    </tr>
                ))}
                  </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* TAB: บัตรน้ำมัน FLEET CARD */
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden dark:border-slate-800 dark:bg-slate-900">
          <SectionTitle icon={Fuel}>ค่าน้ำมันตามหน้างาน</SectionTitle>
          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-400">
              <thead className="erp-thead">
                <tr>
                  <th className="px-3 py-2 whitespace-nowrap">วันที่ทำรายการ</th>
                  <th className="px-3 py-2 whitespace-nowrap">ทะเบียนรถ</th>
                  <th className="px-3 py-2 whitespace-nowrap">ผู้ขับขี่</th>
                  <th className="px-3 py-2 whitespace-nowrap">หน้างาน</th>
                  <th className="px-3 py-2 whitespace-nowrap">ปั๊ม</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">ลิตร</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">ยอด</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredFleet.length === 0 && <tr><td colSpan={7} className="erp-empty">ไม่มีรายการค่าน้ำมัน</td></tr>}
                {filteredFleet.map((item) => (
                    <tr
                      key={item.id}
                      {...rowClick(() => setSelectedDetail({ type: 'fleet', data: item }))}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                      title="คลิกเพื่อดูรายละเอียดบัตรน้ำมัน"
                    >
                      <td className="px-3 py-1.5 text-sm font-mono whitespace-nowrap">{item.transaction_date}</td>
                      <td className="px-3 py-1.5 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">{item.vehicle_plate}</td>
                      <td className="px-3 py-1.5 text-sm text-slate-700 dark:text-slate-300 whitespace-nowrap">{item.card_holder}</td>
                      <td className="px-3 py-1.5 text-sm text-sky-700 whitespace-nowrap">
                        {item.projects?.project_code || 'ทั่วไป'}
                      </td>
                      <td className="px-3 py-1.5 text-sm text-slate-500 dark:text-slate-400 min-w-[120px]">{item.station_name}</td>
                      <td className="px-3 py-1.5 text-right font-sans tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">{item.liters} L</td>
                      <td className="px-3 py-1.5 text-right font-sans tabular-nums font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">{baht(item.amount)}</td>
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
          {...paymentModalData}
        />
      )}

      {/* Detail Modal when clicking any table row */}
      {selectedDetail && (() => {
        const { type, data: d } = selectedDetail
        const meta = {
          expense: { icon: Receipt, kind: 'ค่าใช้จ่าย', no: d.expense_no, status: <div className="flex flex-wrap justify-end gap-1">{getBusinessStatusBadge(d.status)}{getAccountingStatusBadge(d.accounting_status)}</div> },
          ap: { icon: FileText, kind: 'เจ้าหนี้การค้า', no: d.invoice_no || d.po_no, status: getDueBadge(d.due_date, d.remaining_amount) },
          retention: { icon: ShieldCheck, kind: 'เงินประกันผลงาน', no: d.contractor_name || d.customer_name, status: null },
          fleet: { icon: Fuel, kind: 'ค่าน้ำมัน (ฟีดการ์ด)', no: d.vehicle_plate, status: null },
        }[type]
        const Icon = meta.icon
        return (
          <Modal onClose={() => setSelectedDetail(null)} size="md" dismissOnBackdrop className="overflow-hidden">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-700">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400"><Icon className="h-5 w-5" /></span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">รายละเอียด{meta.kind}</p>
                  <h3 className="truncate font-mono text-lg font-bold text-slate-900 dark:text-slate-100">{meta.no || '-'}</h3>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {meta.status}
                <button type="button" onClick={() => setSelectedDetail(null)} aria-label="ปิด" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer dark:hover:bg-slate-800 dark:hover:text-slate-200">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="max-h-[70vh] space-y-4 overflow-y-auto px-5 py-4 text-sm">
              {type === 'expense' && (
                <>
                  <DetailSection title="ข้อมูลเอกสาร">
                    <DetailRow label="วันที่เอกสาร">{thDate(d.expense_date)}</DetailRow>
                    <DetailRow label="ผู้รับเงิน">{d.vendors?.vendor_name || d.vendor_name}</DetailRow>
                    <DetailRow label="โครงการ">{projectLabel(d.projects)}</DetailRow>
                    <DetailRow label="รหัสบัญชี"><span className="font-mono">{d.account_code || '-'}</span></DetailRow>
                    <DetailRow label="เลขที่ใบกำกับภาษี"><span className="font-mono">{d.vendor_tax_invoice_no || '-'}</span></DetailRow>
                    {d.description && <DetailRow label="รายละเอียด"><span className="whitespace-pre-line text-left block">{d.description}</span></DetailRow>}
                  </DetailSection>
                  <DetailSection title="สรุปยอดเงิน">
                    <DetailRow label="ภาษีมูลค่าเพิ่ม">{money(d.vat_amount)}</DetailRow>
                    <DetailRow label={`หัก ณ ที่จ่าย (${d.wht_rate || 0}%)`}>{money(d.wht_amount)}</DetailRow>
                    <DetailRow label="ยอดสุทธิ" strong>{money(d.total_amount)}</DetailRow>
                  </DetailSection>
                </>
              )}

              {type === 'ap' && (
                <>
                  <DetailSection title="ข้อมูลเจ้าหนี้">
                    <DetailRow label="ผู้จำหน่าย">{d.vendor_name}</DetailRow>
                    <DetailRow label="เลขที่ใบกำกับ / PO"><span className="font-mono">{d.invoice_no || d.po_no || '-'}</span></DetailRow>
                    <DetailRow label="วันครบกำหนดจ่าย">{thDate(d.due_date)}</DetailRow>
                    <DetailRow label="เครดิตเทอม">{d.credit_days ?? '-'} วัน</DetailRow>
                  </DetailSection>
                  <DetailSection title="สรุปยอดเงิน">
                    <DetailRow label="ยอดหนี้">{money(d.total_debt)}</DetailRow>
                    <DetailRow label="จ่ายแล้ว">{money(d.paid_amount)}</DetailRow>
                    <DetailRow label="ยอดคงค้าง" strong>{money(d.remaining_amount)}</DetailRow>
                  </DetailSection>
                  {d.po_id && <SourceItemsBreakdown sourceType="PO" poId={d.po_id} title={`รายการสินค้าที่สั่งซื้อ (${d.po_no || 'PO'})`} />}
                </>
              )}

              {type === 'retention' && (
                <>
                  <DetailSection title="ข้อมูลสัญญา">
                    <DetailRow label="ผู้รับเหมา / คู่สัญญา">{d.contractor_name || d.customer_name}</DetailRow>
                    <DetailRow label="โครงการ">{projectLabel(d.projects, d.project_name || '-')}</DetailRow>
                    <DetailRow label="วันครบกำหนดคืน">{thDate(d.release_date)}</DetailRow>
                  </DetailSection>
                  <DetailSection title="สรุปยอดเงิน">
                    <DetailRow label="เงินประกันผลงาน" strong>{money(d.retention_amount)}</DetailRow>
                  </DetailSection>
                </>
              )}

              {type === 'fleet' && (
                <>
                  <DetailSection title="ข้อมูลการเติมน้ำมัน">
                    <DetailRow label="วันที่ทำรายการ">{thDate(d.transaction_date)}</DetailRow>
                    <DetailRow label="ทะเบียนรถ">{d.vehicle_plate}</DetailRow>
                    <DetailRow label="ผู้ขับขี่">{d.driver_name || d.card_holder || '-'}</DetailRow>
                    <DetailRow label="หน้างาน / โครงการ">{[d.site_name, d.projects?.project_name].filter(Boolean).join(' · ') || 'ทั่วไป'}</DetailRow>
                    <DetailRow label="สถานีบริการ">{d.station_name || '-'}</DetailRow>
                  </DetailSection>
                  <DetailSection title="สรุปยอดเงิน">
                    {d.liters != null && <DetailRow label="จำนวนลิตร"><span className="tabular-nums">{d.liters} ลิตร</span></DetailRow>}
                    <DetailRow label="ยอดเงิน" strong>{money(d.amount)}</DetailRow>
                  </DetailSection>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-700 dark:bg-slate-800">
              <Button variant="secondary" onClick={() => setSelectedDetail(null)}>ปิด</Button>
            </div>
          </Modal>
        )
      })()}
    </div>
  )
}
