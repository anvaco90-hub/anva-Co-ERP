import { usePaymentAccounts } from '../../components/usePaymentAccounts'
import { paymentAccountLabel, NO_PAYMENT_ACCOUNTS_MSG } from '../../lib/paymentAccountOptions'
import { useCompanyProfile } from '../../components/useCompanyProfile'
import { toast } from '../../lib/toast'
import { escHtml } from '../../lib/printElement'
import { useState, useEffect, useCallback, useMemo } from 'react'
import FloatingMenu from '../../components/common/FloatingMenu'
import { Link, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import { isCancelledStatus } from '../../lib/projectFinancials'
import { localToday } from '../../lib/dates'
import { fetchUnifiedVendors } from '../../lib/contactsSync'
import { baht } from '../../lib/projects'
import { exportToCSV } from '../../lib/accounting'
import { openFile, uploadFile } from '../../lib/files'
import { getRoleCodes } from '../../lib/accountRoles'
import {
  createDefaultAccountingDateFilter,
  matchesAccountingDateFilter,
  formatAccountingDateFilterLabel,
} from '../../lib/accountingDateFilter'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import PayExpenseModal from '../../components/expenses/PayExpenseModal'
import { ReasonDialog } from '../expenses/ExpenseDetailPage'
import { cancelExpense, createExpense, setExpenseStatus, withPayState } from '../../lib/expensesApi'
import Pagination from '../../components/Pagination'
import SearchableSelect from '../../components/SearchableSelect'
import {
  Plus,
  Search,
  Filter,
  CheckCircle2,
  Clock,
  DollarSign,
  ArrowRightLeft,
  Building2,
  Eye,
  X,
  FileText,
  Printer,
  ExternalLink,
  Receipt,
  User,
  CreditCard,
  Paperclip,
  Upload,
  Download,
  Pencil,
  Trash2,
  FileSpreadsheet,
  ShoppingCart,
  Percent,
  Users,
  ChevronDown,
  XCircle,
} from 'lucide-react'
import {
  expenseStatusOptionsFor,
  expenseStatusAction,
  isRpcDoc,
  computeExpensesAccountingSummary,
  buildExpensesAccountingCsvRows,
  parseBillCsv,
} from '../../lib/expenseFormUtils'
import { useAuth } from '../../context/AuthContext'
import { requireWrite } from '../../lib/permissions'
import Modal from '../../components/common/Modal'
import { nextJournalNo, randomJournalNo } from '../../lib/journalNo'
import StatusBadge from '../../components/common/StatusBadge'

const EXPENSE_BUSINESS_STATUS_META = {
  'รอดำเนินการ': {
    Icon: Clock,
    pillCls: 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100',
    dotCls: 'bg-slate-400',
    menuItemCls: 'text-slate-700 hover:bg-slate-50',
  },
  'รอชำระเงิน': {
    Icon: CreditCard,
    pillCls: 'bg-orange-50 text-orange-800 border-orange-300 hover:bg-orange-100',
    dotCls: 'bg-orange-500',
    menuItemCls: 'text-orange-800 hover:bg-orange-50/70',
  },
  // derived from the view's pay_status (deriveExpenseRow), never a stored status
  'ชำระบางส่วน': {
    Icon: CreditCard,
    pillCls: 'bg-sky-50 text-sky-800 border-sky-300 hover:bg-sky-100',
    dotCls: 'bg-sky-500',
    menuItemCls: 'text-sky-800 hover:bg-sky-50/70',
  },
  'รอคืนเงินสำรองจ่าย': {
    Icon: ArrowRightLeft,
    pillCls: 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100',
    dotCls: 'bg-amber-500',
    menuItemCls: 'text-amber-800 hover:bg-amber-50/70',
  },
  'จ่ายเงินแล้ว': {
    Icon: CheckCircle2,
    pillCls: 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100',
    dotCls: 'bg-emerald-500',
    menuItemCls: 'text-emerald-800 hover:bg-emerald-50/70',
  },
  'ยกเลิก': {
    Icon: XCircle,
    pillCls: 'bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100',
    dotCls: 'bg-rose-500',
    menuItemCls: 'text-rose-700 hover:bg-rose-50/70',
  },
}

export default function ExpensesPage() {
  const company = useCompanyProfile()
  const { profile } = useAuth()
  const outletCtx = useOutletContext() || {}
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const initialStatus = searchParams.get('status')
  const initialProject = searchParams.get('project')
  const initialAction = searchParams.get('action')
  useEffect(() => {
    if (initialAction === 'create') navigate('/accounting/expenses/form', { replace: true })
  }, [initialAction, navigate])

  const [localDateFilter, setLocalDateFilter] = useState(createDefaultAccountingDateFilter)
  const dateFilter = outletCtx.dateFilter || localDateFilter
  const setDateFilter = outletCtx.setDateFilter || setLocalDateFilter

  const [expenses, setExpenses] = useState([])
  const [payStatusById, setPayStatusById] = useState({})
  const [paidById, setPaidById] = useState({})
  const [payTarget, setPayTarget] = useState(null) // { row, whtPaid, method }
  const [revertTarget, setRevertTarget] = useState(null) // { row, status }
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // มุมมองและการกรอง
  const [docViewMode, setDocViewMode] = useState('business') // 'business' | 'accounting'
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState(
    ['all', 'pending_reimburse', 'waiting_payment', 'paid', 'pending'].includes(initialStatus) ? initialStatus : 'all'
  ) // 'all' | 'pending_reimburse' | 'waiting_payment' | 'paid' | 'pending'
  const [expenseScopeFilter, setExpenseScopeFilter] = useState('all') // 'all' | 'internal' | 'project'
  const [internalSubFilter, setInternalSubFilter] = useState('all') // 'all' | 'water' | 'electric' | 'repair' | 'internet' | 'other'
  const [selectedProject, setSelectedProject] = useState(initialProject || 'all')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(20) // 10 | 20 | 30 | 50
  const [showAllTotals, setShowAllTotals] = useState(false)
  const [showCreateMenu, setShowCreateMenu] = useState(false)
  const [showAccountingSummary, setShowAccountingSummary] = useState(true)
  const [openStatusRowId, setOpenStatusRowId] = useState(null)

  useEffect(() => {
    if (!openStatusRowId) return undefined
    const closeMenu = () => setOpenStatusRowId(null)
    document.addEventListener('click', closeMenu)
    return () => document.removeEventListener('click', closeMenu)
  }, [openStatusRowId])

  // Modals & Bulk Actions
  const [selectedExpenseDetail, setSelectedExpenseDetail] = useState(null)
  const [selectedIds, setSelectedIds] = useState([])
  const [cancelTargets, setCancelTargets] = useState(null)
  const [showImportModal, setShowImportModal] = useState(false)
  const [importCsvText, setImportCsvText] = useState('')
  const [importErrors, setImportErrors] = useState([])
  const [importing, setImporting] = useState(false)
  const [reimburseTarget, setReimburseTarget] = useState(null)
  const [reimburseBank, setReimburseBank] = useState('')
  const payAccounts = usePaymentAccounts()
  useEffect(() => {
    if (!payAccounts.loading) setReimburseBank((v) => v || payAccounts.banks[0]?.code || '')
  }, [payAccounts.loading, payAccounts.banks])
  const [reimburseDate, setReimburseDate] = useState(localToday())
  const [reimburseSlip, setReimburseSlip] = useState('')
  const [reimburseFile, setReimburseFile] = useState(null)
  const [reimbursing, setReimbursing] = useState(false)

  const loadData = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [expRes, projRes, vendors] = await Promise.all([
        fetchAll(() => supabase
          .from('expenses')
          .select('*, projects(id, project_code, project_name)')
          .order('expense_date', { ascending: false })
          .order('created_at', { ascending: false })),
        supabase.from('projects').select('id, project_code, project_name').order('project_code'),
        // includeInactive: an old document must still show its vendor
        fetchUnifiedVendors({ includeInactive: true }).catch(() => []),
      ])

      if (expRes.error) throw expRes.error
      const state = await withPayState(expRes.data, { vendors })
      setExpenses(state.rows)
      setProjects(projRes.data || [])
      setError(loadErrorOf(projRes))
      setPayStatusById(state.payStatusById)
      setPaidById(state.paidById)
    } catch (err) {
      console.error('Failed to load expenses:', err)
      setError(loadErrorOf({ error: err }))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Keyboard shortcut Alt+N to open Create New Expense
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.altKey && (e.key === 'n' || e.key === 'N')) {
        e.preventDefault()
        navigate('/accounting/expenses/form')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // คำนวณสรุปยอด KPIs
  const liveExpenses = expenses.filter((e) => !isCancelledStatus(e.status))
  const totalAmount = liveExpenses.reduce((s, e) => s + Number(e.total_amount || 0), 0)
  const pendingReimburseItems = liveExpenses.filter(
    (e) => e.status === 'รอคืนเงินสำรองจ่าย' || e.reimbursement_status === 'รอคืนเงินสำรองจ่าย'
  )
  const pendingReimburseTotal = pendingReimburseItems.reduce((s, e) => s + Number(e.total_amount || 0), 0)
  // new EXP keep status 'รอดำเนินการ'; their paid state is the view's pay_status
  const isPaid = (e) =>
    e.status === 'จ่ายเงินแล้ว' || payStatusById[e.id] === 'ชำระเงินแล้ว'
  const paidItems = liveExpenses.filter(isPaid)
  const paidTotal = paidItems.reduce((s, e) => s + Number(e.total_amount || 0), 0)

  // จัดการยืนยันการคืนเงินสำรองจ่าย (Reimbursement Execution)
  const handleConfirmReimburse = async (e) => {
    e.preventDefault()
    if (!reimburseTarget) return
    if (!reimburseBank) return toast(payAccounts.banks.length ? 'กรุณาเลือกบัญชีธนาคารที่ใช้โอนคืน' : NO_PAYMENT_ACCOUNTS_MSG)

    setReimbursing(true)
    try {
      const exp = reimburseTarget
      // pay_expense (059) credited the advance to role employee_advance_payable for the net of its employee_advance payments
      const liabilityCode = (await getRoleCodes()).employee_advance_payable
      if (!liabilityCode) throw new Error('ยังไม่ได้ผูกบัญชี "เงินสำรองจ่ายค้างคืนพนักงาน" (employee_advance_payable) ในหน้าตั้งค่าบัญชี')
      const { data: advPays, error: advErr } = await supabase
        .from('payment_transactions')
        .select('amount_paid, status')
        .eq('document_type', 'EXP')
        .eq('document_id', exp.id)
        .eq('payment_method', 'employee_advance')
      if (advErr) throw advErr
      const netPay = Math.round((advPays || [])
        .filter((p) => (p.status || 'active') !== 'cancelled')
        .reduce((s, p) => s + Number(p.amount_paid || 0), 0) * 100) / 100
      if (!(netPay > 0)) throw new Error('ไม่พบรายการพนักงานสำรองจ่ายที่ยังไม่ยกเลิกของ EXP นี้')
      const dateStr = reimburseDate || localToday()
      const { data: reimbNo } = await supabase.rpc('next_monthly_doc_no', { p_prefix: 'PV-REIMB', p_date: dateStr })
      const pvNo = reimbNo || randomJournalNo('PV-REIMB', dateStr)
      const jvNo = await nextJournalNo('PAY', dateStr, supabase)

      // 0. อัปโหลดไฟล์สลิปหลักฐานการโอนคืน (ถ้ามี)
      let uploadedSlipUrl = null
      if (reimburseFile) {
        uploadedSlipUrl = (await uploadFile(reimburseFile, 'delivery-notes')).r2Key
      }

      // 1. สร้างสมุดรายวันตัดเงินคืนพนักงาน: Dr. เงินสำรองจ่ายค้างคืน (employee_advance_payable) / Cr. บัญชีบริษัท
      const { data: coaRows } = await supabase
        .from('chart_of_accounts')
        .select('id, account_code')
        .in('account_code', [liabilityCode, reimburseBank])

      const coaMap = (coaRows || []).reduce((acc, c) => ({ ...acc, [c.account_code]: c.id }), {})
      const liabilityAccId = coaMap[liabilityCode]
      const bankAccId = coaMap[reimburseBank]
      // a JV without lines would mark the advance as repaid with nothing posted
      if (!liabilityAccId || !bankAccId) throw new Error(`ไม่พบผังบัญชี ${!liabilityAccId ? liabilityCode : reimburseBank}`)

      const { data: jv, error: jvErr } = await supabase
        .from('journal_entries')
        .insert({
          entry_no: jvNo,
          entry_date: dateStr,
          reference_type: 'PAY',
          reference_id: exp.id,
          project_id: exp.project_id || null,
          description: `โอนคืนเงินสำรองจ่ายค่าใช้จ่าย ${exp.expense_no} ให้แก่ ${exp.advance_payer_name || 'ผู้สำรองจ่าย'} [${pvNo}]${reimburseFile ? ` [สลิป: ${reimburseFile.name}]` : ''}`,
          // อนุมัติเป็นขั้นสุดท้าย: JV ที่อนุมัติแล้วลบบรรทัดไม่ได้ (trigger) ทำให้ rollbackJv ไม่ได้
          accounting_status: 'รอดำเนินการ',
        })
        .select()
        .single()
      if (jvErr || !jv?.id) throw new Error(`สร้างสมุดรายวันไม่สำเร็จ: ${jvErr?.message || 'ไม่ทราบสาเหตุ'}`)

      // undo the JV when a later step fails, so a retry does not post the reimbursement twice
      const rollbackJv = async (msg) => {
        await supabase.from('journal_entry_lines').delete().eq('journal_entry_id', jv.id)
        const { error: delErr } = await supabase.from('journal_entries').delete().eq('id', jv.id)
        throw new Error(delErr ? `${msg} (ลบสมุดรายวัน ${jvNo} ไม่สำเร็จ กรุณาลบเอง)` : msg)
      }

      {
        const { error: lineErr } = await supabase.from('journal_entry_lines').insert([
          {
            journal_entry_id: jv.id,
            account_id: liabilityAccId,
            debit: netPay,
            credit: 0,
            line_description: `ตัดเคลียร์ยอดเงินสำรองจ่าย - ${exp.expense_no}`,
          },
          {
            journal_entry_id: jv.id,
            account_id: bankAccId,
            debit: 0,
            credit: netPay,
            line_description: `โอนเงินจากบัญชีบริษัท (${reimburseBank}) คืนแก่ ${exp.advance_payer_name || 'ผู้สำรองจ่าย'}`,
          },
        ])
        if (lineErr) await rollbackJv(`บันทึกรายการสมุดรายวันไม่สำเร็จ: ${lineErr.message}`)
      }

      // 2. บันทึกลง payment_transactions (self-healing: drop columns this DB does not have, like PaymentActionModal)
      const ptPayload = {
        transaction_no: pvNo,
        // not 'EXP': expenses_with_payment sums every EXP-typed row as paid, and pay_expense already counted this advance
        document_type: 'AP',
        document_id: exp.id,
        document_no: exp.expense_no,
        project_id: exp.project_id || null,
        payment_stage: 'advance_reimburse',
        payment_channel: 'โอนเงิน',
        payment_method: 'transfer',
        amount: netPay,
        amount_paid: netPay,
        payment_date: dateStr,
        company_bank_account: reimburseBank,
        slip_reference_no: reimburseSlip || uploadedSlipUrl || null,
        slip_keys: uploadedSlipUrl ? [uploadedSlipUrl] : [],
        notes: `โอนเงินคืนสำรองจ่ายให้แก่ ${exp.advance_payer_name || 'ผู้สำรองจ่าย'}`,
        journal_entry_id: jv.id,
      }
      for (let attempt = 0; ; attempt++) {
        const { error: ptErr } = await supabase.from('payment_transactions').insert(ptPayload)
        if (!ptErr) break
        const colMatch =
          ptErr?.message?.match(/column "(.*?)" of relation "payment_transactions" does not exist/i) ||
          ptErr?.message?.match(/Could not find the '(.*?)' column of 'payment_transactions'/i)
        if (attempt < 5 && colMatch?.[1] && colMatch[1] in ptPayload) {
          delete ptPayload[colMatch[1]]
          continue
        }
        await rollbackJv(`บันทึกรายการจ่ายเงินไม่สำเร็จ: ${ptErr.message}`)
      }

      const { error: approveErr } = await supabase.from('journal_entries').update({ accounting_status: 'อนุมัติแล้ว' }).eq('id', jv.id)
      if (approveErr) throw new Error(`บันทึก ${jvNo} / ${pvNo} แล้ว แต่อนุมัติสมุดรายวันไม่สำเร็จ: ${approveErr.message} (ห้ามกดคืนเงินซ้ำ ให้อนุมัติ JV เอง)`)

      // 3. อัปเดตสถานะ expenses แบบ Self-healing
      let expUpdatePayload = {
        // status/accounting_status belong to the EXP's own JV and payments, leave them alone
        reimbursement_status: 'คืนเงินแล้ว',
        reimbursement_date: dateStr,
        updated_at: new Date().toISOString(),
      }

      for (let attempt = 0; ; attempt++) {
        const { error: upErr } = await supabase
          .from('expenses')
          .update(expUpdatePayload)
          .eq('id', exp.id)

        if (!upErr) break
        const colMatch =
          upErr?.message?.match(/column "(.*?)" of relation "expenses" does not exist/i) ||
          upErr?.message?.match(/Could not find the '(.*?)' column of 'expenses'/i)
        if (attempt < 3 && colMatch && colMatch[1]) {
          delete expUpdatePayload[colMatch[1]]
          continue
        }
        // JV + payment already saved: do not roll back, tell the user so a retry does not post twice
        throw new Error(`บันทึกสมุดรายวัน ${jvNo} / ${pvNo} แล้ว แต่ปรับสถานะ EXP ไม่สำเร็จ: ${upErr.message} (ห้ามกดคืนเงินซ้ำ)`)
      }

      setReimburseTarget(null)
      setReimburseFile(null)
      loadData()
    } catch (err) {
      console.error('Error reimbursing expense:', err)
      toast(err.message || 'บันทึกการคืนเงินไม่สำเร็จ')
    } finally {
      setReimbursing(false)
    }
  }

  const matchesInternalSubFilter = (exp, subKey) => {
    if (subKey === 'all') return true
    const desc = (exp.description || '').toLowerCase()
    if (subKey === 'water') return desc.includes('น้ำประปา') || desc.includes('ค่าน้ำ')
    if (subKey === 'electric') return desc.includes('ไฟฟ้า') || desc.includes('ค่าไฟ')
    if (subKey === 'repair') return exp.account_code === '5260-01' || desc.includes('ซ่อม') || desc.includes('บำรุง')
    if (subKey === 'internet') return desc.includes('อินเทอร์เน็ต') || desc.includes('เน็ต') || desc.includes('โทรศัพท์')
    if (subKey === 'other') {
      const isKnown =
        desc.includes('น้ำประปา') ||
        desc.includes('ค่าน้ำ') ||
        desc.includes('ไฟฟ้า') ||
        desc.includes('ค่าไฟ') ||
        exp.account_code === '5260-01' ||
        desc.includes('ซ่อม') ||
        desc.includes('บำรุง') ||
        desc.includes('อินเทอร์เน็ต') ||
        desc.includes('เน็ต') ||
        desc.includes('โทรศัพท์')
      return !isKnown
    }
    return true
  }

  // ตัวกรองรายการ
  const filteredExpenses = expenses.filter((e) => {
    if (!matchesAccountingDateFilter(e.expense_date, dateFilter)) return false
    if (expenseScopeFilter === 'internal' && e.project_id) return false
    if (expenseScopeFilter === 'project' && !e.project_id) return false
    if (expenseScopeFilter === 'internal' && !matchesInternalSubFilter(e, internalSubFilter)) return false
    if (selectedProject !== 'all' && e.project_id !== selectedProject) return false

    if (statusFilter === 'pending_reimburse') {
      if (e.status !== 'รอคืนเงินสำรองจ่าย' && e.reimbursement_status !== 'รอคืนเงินสำรองจ่าย') return false
    } else if (statusFilter === 'waiting_payment') {
      if (e.status !== 'รอชำระเงิน' && e.status !== 'ชำระบางส่วน') return false // partly paid still owes money
    } else if (statusFilter === 'paid') {
      if (!isPaid(e)) return false
    } else if (statusFilter === 'pending') {
      if (e.status !== 'รอดำเนินการ') return false
    }

    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (
      e.expense_no?.toLowerCase().includes(q) ||
      e.description?.toLowerCase().includes(q) ||
      e.vendor_tax_invoice_no?.toLowerCase().includes(q) ||
      e.advance_payer_name?.toLowerCase().includes(q) ||
      e.vendors?.vendor_name?.toLowerCase().includes(q) ||
      e.projects?.project_code?.toLowerCase().includes(q)
    )
  })

  const accountingSummary = useMemo(
    () => computeExpensesAccountingSummary(filteredExpenses, payStatusById),
    [filteredExpenses, payStatusById]
  )

  const handleExportAccountingCsv = () => {
    const rows = buildExpensesAccountingCsvRows(filteredExpenses)
    exportToCSV(`Expenses_Accounting_Report_${localToday()}`, rows)
  }

  // รีเซ็ตหน้ากลับไปหน้าที่ 1 เมื่อตัวกรองหรือคำค้นหาเปลี่ยน
  useEffect(() => {
    setCurrentPage(1)
  }, [search, statusFilter, selectedProject, dateFilter, expenseScopeFilter, internalSubFilter])

  const handlePrintExpensesReport = () => {
    const win = window.open('', '_blank', 'width=1024,height=760')
    if (!win) return
    const scopeTitle =
      expenseScopeFilter === 'internal'
        ? 'รายงานค่าใช้จ่ายภายในบริษัท (ไม่ผ่านจัดซื้อ)'
        : expenseScopeFilter === 'project'
        ? 'รายงานค่าใช้จ่ายโครงการ'
        : 'รายงานค่าใช้จ่ายบริษัททั้งหมด'
    const periodLabel = formatAccountingDateFilterLabel(dateFilter)
    const reportRows = filteredExpenses.filter((e) => !isCancelledStatus(e.status))
    const sumSubtotal = reportRows.reduce((s, e) => s + Number(e.subtotal || 0), 0)
    const sumVat = reportRows.reduce((s, e) => s + Number(e.vat_amount || 0), 0)
    const sumTotal = reportRows.reduce((s, e) => s + Number(e.total_amount || 0), 0)

    const rowsHtml = reportRows
      .map(
        (r, i) => `
        <tr>
          <td style="text-align:center;">${i + 1}</td>
          <td>${escHtml(r.expense_date)}</td>
          <td style="font-weight:bold;">${escHtml(r.expense_no)}</td>
          <td>${escHtml(r.description || '-')}</td>
          <td>${escHtml(r.projects ? `[${r.projects.project_code}] ${r.projects.project_name || ''}` : 'ส่วนกลางบริษัท')}</td>
          <td>${escHtml(r.advance_payer_name || r.vendors?.vendor_name || r.payment_method || '-')}</td>
          <td style="text-align:right;">${baht(r.subtotal || 0)}</td>
          <td style="text-align:right;">${baht(r.vat_amount || 0)}</td>
          <td style="text-align:right;font-weight:bold;">${baht(r.total_amount || 0)}</td>
        </tr>`
      )
      .join('')

    win.document.write(`<!doctype html>
<html lang="th"><head><meta charset="utf-8" /><title>${scopeTitle}</title>
<style>
  body { font-family: 'Sarabun', 'Prompt', sans-serif; color: #0f172a; padding: 24px; font-size: 12px; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  .meta { font-size: 11px; color: #475569; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; vertical-align: top; }
  th { background: #f1f5f9; font-weight: bold; text-align: left; font-size: 11px; }
  tfoot td { background: #f8fafc; font-weight: bold; }
  .sigs { display: flex; justify-content: space-between; margin-top: 40px; text-align: center; font-size: 11px; }
  .sig-box { width: 28%; border-top: 1px solid #64748b; padding-top: 6px; }
  @media print { body { padding: 0; } }
</style></head><body>
  <h1>${escHtml(company.name)}</h1>
  <div class="meta"><strong>${scopeTitle}</strong> · ช่วงเวลา: ${escHtml(periodLabel)} · จำนวน ${reportRows.length} รายการ</div>
  <table>
    <thead>
      <tr>
        <th style="width:32px;text-align:center;">#</th>
        <th style="width:82px;">วันที่</th>
        <th style="width:110px;">เลขที่เอกสาร</th>
        <th>รายละเอียดรายการ</th>
        <th style="width:130px;">หน่วยงาน / โครงการ</th>
        <th style="width:120px;">ผู้รับเงิน / แหล่งจ่าย</th>
        <th style="width:85px;text-align:right;">ก่อน VAT</th>
        <th style="width:75px;text-align:right;">VAT 7%</th>
        <th style="width:95px;text-align:right;">รวมสุทธิ</th>
      </tr>
    </thead>
    <tbody>${rowsHtml || '<tr><td colspan="9" style="text-align:center;">ไม่มีรายการ</td></tr>'}</tbody>
    <tfoot>
      <tr>
        <td colspan="6" style="text-align:right;">รวมทั้งสิ้น (${reportRows.length} รายการ)</td>
        <td style="text-align:right;">${baht(sumSubtotal)}</td>
        <td style="text-align:right;">${baht(sumVat)}</td>
        <td style="text-align:right;">${baht(sumTotal)} บาท</td>
      </tr>
    </tfoot>
  </table>
  <div class="sigs">
    <div class="sig-box">ผู้จัดทำ / ผู้เบิกจ่าย</div>
    <div class="sig-box">ผู้ตรวจสอบ (ฝ่ายบัญชี)</div>
    <div class="sig-box">ผู้อนุมัติ</div>
  </div>
</body></html>`)
    win.document.close()
    win.focus()
    setTimeout(() => win.print(), 250)
  }

  const handlePrintSingleExpense = (row) => {
    if (!row) return
    const win = window.open('', '_blank', 'width=840,height=700')
    if (!win) return
    win.document.write(`<!doctype html>
<html lang="th"><head><meta charset="utf-8" /><title>ใบสำคัญจ่าย ${escHtml(row.expense_no)}</title>
<style>
  body { font-family: 'Sarabun', 'Prompt', sans-serif; color: #0f172a; padding: 28px; font-size: 13px; }
  .head { display: flex; justify-content: space-between; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 16px; }
  h1 { font-size: 18px; margin: 0; }
  .badge { font-size: 12px; font-weight: bold; border: 1px solid #0f172a; padding: 4px 10px; border-radius: 6px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 16px; background: #f8fafc; padding: 12px; border: 1px solid #cbd5e1; border-radius: 8px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; }
  th { background: #f1f5f9; text-align: left; }
  .sigs { display: flex; justify-content: space-between; margin-top: 52px; text-align: center; font-size: 12px; }
  .sig-box { width: 28%; border-top: 1px solid #475569; padding-top: 6px; }
</style></head><body>
  <div class="head">
    <div>
      <h1>${escHtml(company.name)}</h1>
      <div>ใบสำคัญจ่าย / ใบเบิกค่าใช้จ่าย (${row.project_id ? 'ค่าใช้จ่ายโครงการ' : 'ค่าใช้จ่ายภายในบริษัท'})</div>
    </div>
    <div class="badge">${escHtml(row.expense_no)}</div>
  </div>
  <div class="grid">
    <div><strong>วันที่เอกสาร:</strong> ${escHtml(row.expense_date)}</div>
    <div><strong>สถานะ:</strong> ${escHtml(row.status)}</div>
    <div><strong>หน่วยงาน / โครงการ:</strong> ${escHtml(row.projects ? `[${row.projects.project_code}] ${row.projects.project_name || ''}` : 'ส่วนกลางบริษัท (ไม่ผ่านจัดซื้อ)')}</div>
    <div><strong>รหัสบัญชี:</strong> ${escHtml(row.account_code || '-')}</div>
    <div><strong>ผู้รับเงิน / ผู้สำรองจ่าย:</strong> ${escHtml(row.advance_payer_name || row.vendors?.vendor_name || '-')}</div>
    <div><strong>วิธีชำระ:</strong> ${escHtml(row.payment_method || '-')}</div>
  </div>
  <table>
    <thead>
      <tr>
        <th>รายละเอียดค่าใช้จ่าย</th>
        <th style="width:120px;text-align:right;">ยอดก่อน VAT</th>
        <th style="width:100px;text-align:right;">VAT 7%</th>
        <th style="width:110px;text-align:right;">หัก ณ ที่จ่าย</th>
        <th style="width:130px;text-align:right;">รวมสุทธิ</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>${escHtml(row.description || '-')}</td>
        <td style="text-align:right;">${baht(row.subtotal || 0)}</td>
        <td style="text-align:right;">${baht(row.vat_amount || 0)}</td>
        <td style="text-align:right;">${baht(row.wht_amount || 0)}</td>
        <td style="text-align:right;font-weight:bold;">${baht(row.total_amount || 0)} บาท</td>
      </tr>
    </tbody>
  </table>
  <div class="sigs">
    <div class="sig-box">ผู้เบิก / ผู้บันทึก<br/>วันที่ ....../....../......</div>
    <div class="sig-box">ผู้ตรวจสอบ (บัญชี)<br/>วันที่ ....../....../......</div>
    <div class="sig-box">ผู้อนุมัติจ่าย<br/>วันที่ ....../....../......</div>
  </div>
</body></html>`)
    win.document.close()
    win.focus()
    setTimeout(() => win.print(), 250)
  }

  // คำนวณรายการเฉพาะหน้าปัจจุบัน
  const paginatedExpenses = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filteredExpenses.slice(start, start + pageSize)
  }, [filteredExpenses, currentPage, pageSize])

  // Inline Status Change (Dropdown ในตาราง)
  const openPay = async (row, method = 'transfer') => {
    const { data: pays, error: payErr } = await supabase
      .from('payment_transactions')
      .select('wht_amount')
      .eq('document_type', 'EXP')
      .eq('document_id', row.id)
      .or('status.is.null,status.neq.cancelled')
    if (payErr) return toast(payErr.message)
    if (!requireWrite(profile?.role, 'accounting')) return
    setPayTarget({ row, method, whtPaid: (pays || []).reduce((t, x) => t + (Number(x.wht_amount) || 0), 0) })
  }

  // one reason for all; a doc the RPC refuses (e.g. still has payments) is reported and the rest go through
  const handleConfirmCancel = async (reason) => {
    const failed = []
    for (const row of cancelTargets) {
      try {
        await cancelExpense(row.id, reason)
      } catch (err) {
        failed.push(`${row.expense_no}: ${err.message}`)
      }
    }
    setCancelTargets(null)
    setSelectedIds([])
    if (failed.length) toast(`ยกเลิกไม่สำเร็จ ${failed.length} รายการ — ${failed.join(' | ')}`)
    await loadData()
  }

  const handleInlineStatusChange = async (row, newStatus) => {
    const action = expenseStatusAction(row, payStatusById[row.id], newStatus)
    if (!requireWrite(profile?.role, action === 'cancel' ? 'expenses' : 'accounting')) return
    if (action === 'cancel') setCancelTargets([row])
    else if (action === 'pay') await openPay(row)
    else if (action === 'advance') await openPay(row, 'employee_advance')
    else if (action === 'reimburse') {
      if (!requireWrite(profile?.role, 'accounting')) return
      setReimburseTarget(row)
    }
    else if (action === 'revert') setRevertTarget({ row, status: newStatus })
    else {
      try {
        await setExpenseStatus(row.id, newStatus)
        await loadData()
      } catch (err) {
        toast(err.message, 'error')
      }
    }
  }

  // Bulk Actions
  const toggleSelectAllPage = () => {
    const pageIds = paginatedExpenses.map((r) => r.id)
    const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id))
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)))
    } else {
      setSelectedIds((prev) => [...new Set([...prev, ...pageIds])])
    }
  }

  const toggleSelectRow = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleBulkCancel = async () => {
    if (!requireWrite(profile?.role, 'expenses')) return
    const targets = expenses.filter((r) => selectedIds.includes(r.id) && isRpcDoc(r) && r.status !== 'ยกเลิก')
    if (targets.length) setCancelTargets(targets)
    else toast('ไม่มีรายการที่ยกเลิกได้')
  }

  // Import Bills & Receipts (CSV)
  const handleImportBills = async (e) => {
    e.preventDefault()
    const rows = parseBillCsv(importCsvText)
    if (rows.length === 0) return

    setImporting(true)
    try {
      // ทีละใบ: แถวที่สำเร็จถูกเอาออกจากกล่อง กดนำเข้าซ้ำจึงไม่เกิดใบซ้ำ
      const failed = []
      for (const row of rows) {
        let error = row.error
        if (!error) {
          try {
            await createExpense(row.header, row.items)
          } catch (err) {
            error = err.message || 'นำเข้าไม่สำเร็จ'
          }
        }
        if (error) failed.push({ line: row.line, error })
      }
      const saved = rows.length - failed.length
      setImportCsvText(failed.map((f) => f.line).join('\n'))
      setImportErrors(failed.map((f, i) => `บรรทัด ${i + 1}: ${f.error}`))
      if (failed.length === 0) setShowImportModal(false)
      toast(`นำเข้าสำเร็จ ${saved} ใบ${failed.length ? ` · ไม่สำเร็จ ${failed.length} แถว` : ''}`)
      if (saved > 0) await loadData()
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            บันทึกค่าใช้จ่ายและเงินสำรองจ่าย (Expenses - EXP)
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            บริหารจัดการค่าใช้จ่ายหน้างาน โครงการ EPC โซลาร์รูฟท็อป แหล่งเงินบริษัท และการเคลียร์คืนเงินสำรองจ่าย
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => requireWrite(profile?.role, 'expenses') && setShowImportModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3.5 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 shadow-2xs transition cursor-pointer"
          >
            <FileSpreadsheet className="h-4 w-4 text-[#1E88E5]" />
            <span>นำเข้าบิลและใบเสร็จ</span>
          </button>
          <button
            type="button"
            onClick={handlePrintExpensesReport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3.5 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 shadow-2xs transition cursor-pointer"
            title="พิมพ์รายงานค่าใช้จ่ายตามตัวกรองปัจจุบัน"
          >
            <Printer className="h-4 w-4 text-[#1E88E5]" />
            <span>พิมพ์รายงาน (PDF)</span>
          </button>
          <div className="relative">
            <div className="inline-flex rounded-xl shadow-2xs overflow-hidden">
              <button
                type="button"
                onClick={() => {
                  navigate('/accounting/expenses/form')
                }}
                className="inline-flex items-center gap-1.5 bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-4 py-2 text-sm font-semibold text-white transition cursor-pointer"
                title="คีย์ลัด Alt+N"
              >
                <Plus className="h-4 w-4" />
                <span>สร้างใหม่ (Alt+N)</span>
              </button>
              <button
                type="button"
                onClick={() => setShowCreateMenu((v) => !v)}
                className="bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-2.5 py-2 text-white border-l border-white/20 text-sm flex items-center cursor-pointer"
                aria-label="เลือกประเภทเอกสารที่ต้องการสร้าง"
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </div>
            {showCreateMenu && (
              <div className="absolute right-0 mt-2 w-72 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-2 z-30 text-sm space-y-1">
                <div className="px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  เอกสารค่าใช้จ่าย &amp; จัดซื้อ
                </div>
                <Link
                  to="/accounting/expenses/new"
                  onClick={() => setShowCreateMenu(false)}
                  className="flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/30 transition group"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
                    <Receipt className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 dark:text-slate-100 group-hover:text-emerald-700 dark:group-hover:text-emerald-300">
                      บันทึกค่าใช้จ่าย (EXP)
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      สร้างเอกสารใหม่ / ผูกใบสั่งซื้อ PO
                    </div>
                  </div>
                </Link>
                <Link
                  to="/purchasing?tab=po"
                  onClick={() => setShowCreateMenu(false)}
                  className="flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-sky-50/70 dark:hover:bg-sky-950/30 transition group"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400">
                    <ShoppingCart className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 dark:text-slate-100 group-hover:text-sky-700 dark:group-hover:text-sky-300">
                      สร้างจากใบสั่งซื้อ (PO)
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      เปิด PO แล้วกด &quot;สร้างค่าใช้จ่าย&quot;
                    </div>
                  </div>
                </Link>

                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                <div className="px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  การเงิน ภาษี &amp; บุคคล
                </div>
                <Link
                  to="/expenses/payment-prep"
                  onClick={() => setShowCreateMenu(false)}
                  className="flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-amber-50/70 dark:hover:bg-amber-950/30 transition group"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
                    <CreditCard className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 dark:text-slate-100 group-hover:text-amber-700 dark:group-hover:text-amber-300">
                      เตรียมจ่าย / ชำระหนี้ (PAY)
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      จัดทำใบเตรียมจ่ายและตัดยอดเจ้าหนี้
                    </div>
                  </div>
                </Link>
                <Link
                  to="/expenses/withholding-tax"
                  onClick={() => setShowCreateMenu(false)}
                  className="flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-purple-50/70 dark:hover:bg-purple-950/30 transition group"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-purple-100 text-purple-600 dark:bg-purple-950/60 dark:text-purple-400">
                    <Percent className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 dark:text-slate-100 group-hover:text-purple-700 dark:group-hover:text-purple-300">
                      หัก ณ ที่จ่าย (WT)
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      ออกหนังสือรับรอง ภ.ง.ด. 3 / 53
                    </div>
                  </div>
                </Link>
                <Link
                  to="/hr"
                  onClick={() => setShowCreateMenu(false)}
                  className="flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-rose-50/70 dark:hover:bg-rose-950/30 transition group"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-100 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400">
                    <Users className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 dark:text-slate-100 group-hover:text-rose-700 dark:group-hover:text-rose-300">
                      รายการเงินเดือน (Payroll)
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      บันทึกเงินเดือนและค่าตอบแทน
                    </div>
                  </div>
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>

      <LoadError error={error} onRetry={loadData} loading={loading} />

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-sm font-semibold text-slate-500 dark:text-slate-400">
            ค่าใช้จ่ายรวมทั้งหมด
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {baht(totalAmount)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">บาท</span>
          </div>
          <div className="mt-1 text-xs text-slate-400 dark:text-slate-500">
            บันทึกแล้ว {expenses.length} รายการ
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-sm font-semibold text-amber-700 dark:text-amber-400 flex items-center justify-between">
            <span>รอคืนเงินสำรองจ่าย</span>
            <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
          </div>
          <div className="mt-1 text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums">
            {baht(pendingReimburseTotal)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">บาท</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {pendingReimburseItems.length} รายการที่รอโอนเคลียร์เงินคืน
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-sm font-semibold text-[#68B92E]">
            จ่ายชำระแล้ว
          </div>
          <div className="mt-1 text-2xl font-bold text-[#68B92E] tabular-nums">
            {baht(paidTotal)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">บาท</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            ตัดบัญชีบริษัทสำเร็จ {paidItems.length} รายการ
          </div>
        </div>
      </div>

      {/* Collapsible Accounting Summary Panel */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        <div className="px-4 py-3 bg-slate-50/80 dark:bg-slate-800/60 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowAccountingSummary((v) => !v)}
            className="flex flex-wrap items-center gap-2 text-left cursor-pointer"
          >
            <FileSpreadsheet className="h-4 w-4 text-[#1E88E5] shrink-0" />
            <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
              สรุปยอดสำหรับฝ่ายบัญชี &amp; ภาษี ({accountingSummary.activeCount} รายการตามตัวกรอง)
            </span>
            {!showAccountingSummary && (
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                · ฐาน {baht(accountingSummary.subtotalTotal)} · VAT {baht(accountingSummary.vatTotal)} · WHT {baht(accountingSummary.whtTotal)} · สุทธิ {baht(accountingSummary.netPayableTotal)} บ.
              </span>
            )}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportAccountingCsv}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-xs font-semibold text-[#1E88E5] cursor-pointer dark:bg-slate-900 dark:border-slate-700"
            >
              <Download className="h-3.5 w-3.5" />
              <span>ส่งออกรายงานบัญชี (CSV)</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAccountingSummary((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-600 cursor-pointer dark:text-slate-400 dark:bg-slate-900 dark:border-slate-700"
            >
              <span>{showAccountingSummary ? 'พับเก็บ' : 'แสดงสรุป'}</span>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAccountingSummary ? 'rotate-180' : ''}`} />
            </button>
          </div>
        </div>

        {showAccountingSummary && (
          <div className="p-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 text-sm">
            {/* Card 1: Tax & Base */}
            <div className="rounded-xl border border-sky-200 bg-sky-50/40 p-3.5 space-y-1.5">
              <div className="font-bold text-sky-900 flex items-center justify-between border-b border-sky-200/70 pb-1.5">
                <span>ภาษี &amp; ฐานค่าใช้จ่าย (ภ.พ.30 / ภ.ง.ด.)</span>
                <Percent className="h-3.5 w-3.5 text-sky-600" />
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">ยอดก่อนภาษี (Base)</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">{baht(accountingSummary.subtotalTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">ภาษีซื้อ (VAT 7%)</span>
                <span className="font-mono font-semibold text-sky-700 tabular-nums">{baht(accountingSummary.vatTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">หัก ณ ที่จ่าย (ภ.ง.ด.3 / 53)</span>
                <span className="font-mono font-semibold text-purple-700 tabular-nums">{baht(accountingSummary.whtTotal)} บ.</span>
              </div>
              <div className="text-xs text-slate-500 flex justify-between dark:text-slate-400">
                <span>ภ.ง.ด.3: {baht(accountingSummary.wht3Total)} บ.</span>
                <span>ภ.ง.ด.53: {baht(accountingSummary.wht53Total)} บ.</span>
              </div>
              <div className="flex justify-between border-t border-sky-200/70 pt-1.5 font-bold text-slate-900 dark:text-slate-100">
                <span>ยอดสุทธิหลังหัก WHT</span>
                <span className="font-mono tabular-nums">{baht(accountingSummary.netPayableTotal)} บ.</span>
              </div>
            </div>

            {/* Card 2: Cashflow & AP */}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-1.5">
              <div className="font-bold text-emerald-900 flex items-center justify-between border-b border-emerald-200/70 pb-1.5">
                <span>สถานะการจ่ายเงิน (AP &amp; Cashflow)</span>
                <DollarSign className="h-3.5 w-3.5 text-emerald-600" />
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">จ่ายชำระแล้ว ({accountingSummary.paidCount})</span>
                <span className="font-mono font-semibold text-emerald-700 tabular-nums">{baht(accountingSummary.paidTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">ค้างจ่าย / รอดำเนินการ ({accountingSummary.pendingApCount})</span>
                <span className="font-mono font-semibold text-orange-700 tabular-nums">{baht(accountingSummary.pendingApTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">รอคืนเงินสำรองจ่าย ({accountingSummary.pendingReimburseCount})</span>
                <span className="font-mono font-semibold text-amber-700 tabular-nums">{baht(accountingSummary.pendingReimburseTotal)} บ.</span>
              </div>
              {accountingSummary.cancelledCount > 0 && (
                <div className="text-xs text-slate-400 pt-1 dark:text-slate-500">
                  * ไม่รวมรายการที่ยกเลิก ({accountingSummary.cancelledCount} รายการ)
                </div>
              )}
            </div>

            {/* Card 3: Cost Structure */}
            <div className="rounded-xl border border-purple-200 bg-purple-50/40 p-3.5 space-y-1.5">
              <div className="font-bold text-purple-900 flex items-center justify-between border-b border-purple-200/70 pb-1.5">
                <span>แยกโครงสร้างต้นทุน (P&amp;L / CAPEX)</span>
                <Building2 className="h-3.5 w-3.5 text-purple-600" />
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">ต้นทุนโครงการ COGS ({accountingSummary.projectCount})</span>
                <span className="font-mono font-semibold text-sky-800 tabular-nums">{baht(accountingSummary.projectTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">ค่าใช้จ่ายสำนักงาน OPEX ({accountingSummary.opexCount})</span>
                <span className="font-mono font-semibold text-slate-800 tabular-nums dark:text-slate-200">{baht(accountingSummary.opexTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">สินทรัพย์ถาวร CAPEX ({accountingSummary.assetCount})</span>
                <span className="font-mono font-semibold text-purple-700 tabular-nums">{baht(accountingSummary.assetTotal)} บ.</span>
              </div>
            </div>

            {/* Card 4: Funding Source & GL Audit */}
            <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5 space-y-1.5">
              <div className="font-bold text-amber-900 flex items-center justify-between border-b border-amber-200/70 pb-1.5">
                <span>แหล่งเงิน &amp; ตรวจสอบบัญชี (GL)</span>
                <CreditCard className="h-3.5 w-3.5 text-amber-600" />
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">โอน KBANK (สุทธิ)</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">{baht(accountingSummary.kbankTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">โอน SCB (สุทธิ)</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">{baht(accountingSummary.scbTotal)} บ.</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">เงินสำรองจ่ายพนักงาน</span>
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

      {/* Controls & Dual Status Toggle */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3 dark:bg-slate-900 dark:border-slate-700">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-700">
          {/* Dual Status Switch */}
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-slate-700 dark:text-slate-300">มุมมอง:</span>
            <button
              type="button"
              onClick={() => setDocViewMode('business')}
              className={`px-3 py-1.5 text-sm font-semibold rounded-lg transition border cursor-pointer ${
                docViewMode === 'business'
                  ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                  : 'bg-white text-slate-600 dark:text-slate-300 border-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:border-slate-700'
              }`}
            >
              เอกสารธุรกิจ (Business EXP)
            </button>
            <button
              type="button"
              onClick={() => setDocViewMode('accounting')}
              className={`px-3 py-1.5 text-sm font-semibold rounded-lg transition border cursor-pointer ${
                docViewMode === 'accounting'
                  ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                  : 'bg-white text-slate-600 dark:text-slate-300 border-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:border-slate-700'
              }`}
            >
              เอกสารบัญชี (GL Audit)
            </button>
          </div>

          {/* Status Tabs with Icons, Independent Borders & Active Colors */}
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'all', label: 'ทั้งหมด', Icon: Filter, activeCls: 'bg-sky-700 text-white border-sky-800 shadow-sm font-bold ring-2 ring-sky-500/20', inactiveCls: 'border-slate-300 bg-white text-slate-700 hover:border-sky-400 hover:text-sky-800' },
              { id: 'pending', label: 'รอดำเนินการ', Icon: Clock, activeCls: 'bg-slate-700 text-white border-slate-800 shadow-sm font-bold ring-2 ring-slate-500/20', inactiveCls: 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100' },
              { id: 'waiting_payment', label: 'รอชำระเงิน', Icon: CreditCard, activeCls: 'bg-orange-500 text-white border-orange-600 shadow-sm font-bold ring-2 ring-orange-500/20', inactiveCls: 'border-orange-300/80 bg-orange-50/70 text-orange-800 hover:bg-orange-100' },
              { id: 'pending_reimburse', label: `รอคืนเงินสำรองจ่าย (${pendingReimburseItems.length})`, Icon: ArrowRightLeft, activeCls: 'bg-amber-500 text-white border-amber-600 shadow-sm font-bold ring-2 ring-amber-500/20', inactiveCls: 'border-amber-300/80 bg-amber-50/70 text-amber-800 hover:bg-amber-100' },
              { id: 'paid', label: 'จ่ายเงินแล้ว', Icon: CheckCircle2, activeCls: 'bg-emerald-600 text-white border-emerald-700 shadow-sm font-bold ring-2 ring-emerald-500/20', inactiveCls: 'border-emerald-300/80 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100' },
            ].map((tab) => {
              const TabIcon = tab.Icon
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold rounded-lg border transition shadow-2xs cursor-pointer ${
                    statusFilter === tab.id ? tab.activeCls : tab.inactiveCls
                  }`}
                >
                  <TabIcon className="h-3.5 w-3.5 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
            <input
              type="text"
              placeholder="ค้นหาเลขที่ EXP, รายละเอียด, คู่ค้า, ผู้สำรองจ่าย..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 border border-slate-300 rounded-lg text-sm bg-white text-slate-900 dark:text-slate-100 dark:bg-slate-900 dark:border-slate-700"
            />
          </div>

          <div className="flex items-center gap-1.5 w-full sm:w-[320px]">
            <span className="text-sm font-bold text-slate-700 shrink-0 dark:text-slate-300">โครงการ:</span>
            <SearchableSelect
              value={selectedProject}
              onChange={(val) => setSelectedProject(val)}
              options={[
                { value: 'all', label: '-- ทุกโครงการ (All Projects) --' },
                ...projects.map((p) => ({
                  value: p.id,
                  label: p.project_name,
                  badge: p.project_code,
                  keywords: `${p.project_code} ${p.project_name}`,
                })),
              ]}
              size="sm"
            />
          </div>
        </div>

        {/* Date / Month / Year Filter */}
        <AccountingDateFilter
          value={dateFilter}
          onChange={setDateFilter}
          dateLabel="วันที่ค่าใช้จ่าย"
        />

        {/* Scope & Internal Company Expense Category Filter */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <span className="font-semibold text-slate-700 dark:text-slate-300">ประเภทค่าใช้จ่าย:</span>
            {[
              { key: 'all', label: 'ทั้งหมด' },
              { key: 'internal', label: 'ค่าใช้จ่ายสำนักงาน (OPEX)' },
              { key: 'project', label: 'ค่าใช้จ่ายโครงการ' },
            ].map((sc) => (
              <button
                key={sc.key}
                type="button"
                onClick={() => {
                  setExpenseScopeFilter(sc.key)
                  if (sc.key !== 'internal') setInternalSubFilter('all')
                }}
                className={`rounded-full px-3 py-1 text-sm font-medium border transition cursor-pointer ${
                  expenseScopeFilter === sc.key
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)] font-semibold'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 dark:text-slate-400 dark:bg-slate-900 dark:border-slate-700'
                }`}
              >
                {sc.label}
              </button>
            ))}
          </div>

          {expenseScopeFilter === 'internal' && (
            <div className="flex flex-wrap items-center gap-1.5 text-sm">
              <span className="text-slate-500 font-medium dark:text-slate-400">หมวดย่อย:</span>
              {[
                { key: 'all', label: 'ทุกหมวด' },
                { key: 'water', label: 'ค่าน้ำ' },
                { key: 'electric', label: 'ค่าไฟ' },
                { key: 'repair', label: 'ค่าซ่อม' },
                { key: 'internet', label: 'เน็ต/โทร' },
                { key: 'other', label: 'อื่นๆ' },
              ].map((sub) => (
                <button
                  key={sub.key}
                  type="button"
                  onClick={() => setInternalSubFilter(sub.key)}
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium border transition cursor-pointer ${
                    internalSubFilter === sub.key
                      ? 'bg-amber-500 text-slate-950 border-amber-600 font-semibold'
                      : 'bg-amber-50/70 text-amber-800 border-amber-200 hover:bg-amber-100'
                  }`}
                >
                  {sub.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Bulk Actions Bar */}
      {selectedIds.length > 0 && (
        <div className="rounded-xl border border-sky-200 bg-sky-50/90 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-sm">
          <div className="font-bold text-sky-900">
            เลือกอยู่ {selectedIds.length} รายการ
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleBulkCancel}
              className="rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 px-3 py-1 font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 dark:bg-slate-900"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>ยกเลิกรายการ</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-slate-500 hover:underline px-2 cursor-pointer dark:text-slate-400"
            >
              ล้างการเลือก
            </button>
          </div>
        </div>
      )}

      {/* Expenses Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm min-h-[260px] dark:bg-slate-900 dark:border-slate-700">
        <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-300">
          <thead className="erp-thead">
            <tr className="text-left">
              <th className="py-3 px-2.5 w-9 text-center">
                <input
                  type="checkbox"
                  checked={paginatedExpenses.length > 0 && paginatedExpenses.every((r) => selectedIds.includes(r.id))}
                  onChange={toggleSelectAllPage}
                  className="h-3.5 w-3.5 rounded cursor-pointer"
                  aria-label="เลือกทั้งหมดในหน้านี้"
                />
              </th>
              <th className="py-3 px-3 whitespace-nowrap">เลขที่เอกสาร / วันที่</th>
              <th className="py-3 px-3 min-w-[200px]">รายการ / คู่ค้า &amp; โครงการ</th>
              <th className="py-3 px-3 whitespace-nowrap">แหล่งเงิน</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">มูลค่ารวมสุทธิ (บาท)</th>
              <th className="py-3 px-3 text-center whitespace-nowrap">สถานะธุรกิจ</th>
              <th className="py-3 px-3 text-center whitespace-nowrap">สถานะบัญชี (GL)</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">จัดการ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <tr>
                <td colSpan={8} className="erp-empty">กำลังโหลดรายการค่าใช้จ่าย...</td>
              </tr>
            ) : filteredExpenses.length === 0 ? (
              <tr>
                <td colSpan={8} className="erp-empty">ไม่พบรายการค่าใช้จ่ายตามเงื่อนไขที่เลือก</td>
              </tr>
            ) : (
              paginatedExpenses.map((row) => {
                const isReimbursable = row.is_legacy === false && !isCancelledStatus(row.status) && (row.status === 'รอคืนเงินสำรองจ่าย' || row.reimbursement_status === 'รอคืนเงินสำรองจ่าย')
                const isAdvance = row.payment_source === 'advance_payment'
                const netAmount = Number(row.total_amount) - Number(row.wht_amount || 0)
                const attachCount =
                  (Array.isArray(row.doc_attachments) ? row.doc_attachments.length : 0) +
                  (Array.isArray(row.payment_attachments) ? row.payment_attachments.length : 0) +
                  (Array.isArray(row.attachment_keys) ? row.attachment_keys.length : 0) +
                  (Array.isArray(row.evidence_keys) ? row.evidence_keys.length : 0)
                const currentStatus = row.status || 'รอดำเนินการ'
                const statusMeta = EXPENSE_BUSINESS_STATUS_META[currentStatus] || EXPENSE_BUSINESS_STATUS_META['รอดำเนินการ']
                const StatusIcon = statusMeta.Icon
                const statusOptions = expenseStatusOptionsFor(row, payStatusById[row.id])

                return (
                  <tr
                    key={row.id}
                    onClick={() => setSelectedExpenseDetail(row)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition cursor-pointer group"
                    title="คลิกเพื่อดูรายละเอียดค่าใช้จ่ายทั้งหมด"
                  >
                    <td className="py-2.5 px-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(row.id)}
                        onChange={() => toggleSelectRow(row.id)}
                        className="h-3.5 w-3.5 rounded cursor-pointer"
                      />
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-sky-800">{row.expense_no}</span>
                        {(attachCount > 0 || row.reimbursement_slip_url) && (
                          <span
                            className="inline-flex items-center gap-0.5 text-xs font-medium text-sky-700 dark:text-sky-300"
                            title={`มีไฟล์แนบ ${attachCount || 1} ไฟล์`}
                          >
                            <Paperclip className="h-2.5 w-2.5" />
                            {attachCount || 1}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-xs font-mono text-slate-500 dark:text-slate-400">
                        <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${statusMeta.dotCls}`} />
                        <span>{row.expense_date}</span>
                      </div>
                      {row.vendor_tax_invoice_no && (
                        <div className="text-xs text-emerald-700 font-mono truncate max-w-[150px]" title={row.vendor_tax_invoice_no}>
                          {row.vendor_tax_invoice_no}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 min-w-[200px] max-w-[280px]">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 line-clamp-1" title={row.description}>
                        {row.description}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className="truncate max-w-[140px]">{row.vendors?.vendor_name || 'คู่ค้าทั่วไป'}</span>
                        {row.projects ? (
                          <Link
                            to={`/projects/${row.project_id || row.projects.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-0.5 font-mono text-xs font-medium text-sky-700 dark:text-sky-300 hover:underline"
                            title={`[${row.projects.project_code}] ${row.projects.project_name || ''}`}
                          >
                            <Building2 className="h-2.5 w-2.5 shrink-0" />
                            <span>{row.projects.project_code}</span>
                          </Link>
                        ) : (
                          <span className="text-xs text-slate-400 dark:text-slate-500">
                            ส่วนกลาง
                          </span>
                        )}
                        {row.is_asset && (
                          <span className="text-xs font-medium text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-500/30 px-1.5 py-px rounded-md">
                            สินทรัพย์
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {isAdvance ? (
                        <span className="font-medium text-amber-700 dark:text-amber-300 text-xs">
                          สำรอง: {row.advance_payer_name || 'หัวหน้างาน'}
                        </span>
                      ) : (
                        <span className="font-medium text-sky-700 dark:text-sky-300 text-xs">
                          {row.fundingLabel}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap tabular-nums">
                      {baht(row.total_amount)}
                      {Number(row.wht_amount) > 0 && (
                        <div className="text-xs text-purple-700 font-normal">
                          (สุทธิ {baht(netAmount)})
                        </div>
                      )}
                    </td>

                    {/* Badge 1: Color-coded Business Status Dropdown with Icons & Dividers */}
                    <td className="py-2.5 px-3 text-center whitespace-nowrap relative" onClick={(e) => e.stopPropagation()}>
                      <div className="relative inline-block">
                        <button
                          type="button"
                          disabled={!statusOptions.length}
                          onClick={(e) => {
                            e.stopPropagation()
                            setOpenStatusRowId((prev) => (prev === row.id ? null : row.id))
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-xs font-semibold border transition cursor-pointer disabled:cursor-default ${statusMeta.pillCls}`}
                        >
                          <StatusIcon className="h-3.5 w-3.5 shrink-0" />
                          <span>{currentStatus}</span>
                          {statusOptions.length > 0 && <ChevronDown className="h-3 w-3 opacity-70" />}
                        </button>
                        {openStatusRowId === row.id && (
                          <FloatingMenu align="left" className="min-w-[220px] w-max rounded-xl border border-slate-200 bg-white shadow-xl py-1 divide-y divide-slate-100 text-left dark:bg-slate-900 dark:border-slate-700 dark:divide-slate-800">
                            {statusOptions.map((opt) => {
                              const optMeta = EXPENSE_BUSINESS_STATUS_META[opt.value] || EXPENSE_BUSINESS_STATUS_META['รอดำเนินการ']
                              const OptIcon = optMeta.Icon
                              const isSelected = currentStatus === opt.value
                              return (
                                <button
                                  key={opt.value}
                                  type="button"
                                  disabled={Boolean(opt.hint)}
                                  title={opt.hint || undefined}
                                  onClick={() => {
                                    setOpenStatusRowId(null)
                                    if (!isSelected) handleInlineStatusChange(row, opt.value)
                                  }}
                                  className={`w-full px-3.5 py-2 text-sm font-semibold whitespace-nowrap flex items-center justify-between gap-4 transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${optMeta.menuItemCls} ${
                                    isSelected ? 'bg-slate-50/90 dark:bg-slate-800/60' : ''
                                  }`}
                                >
                                  <span className="inline-flex items-center gap-2">
                                    <OptIcon className="h-3.5 w-3.5 shrink-0" />
                                    <span>{opt.label}</span>
                                  </span>
                                  <span className={`h-2 w-2 rounded-full shrink-0 ${optMeta.dotCls}`} />
                                </button>
                              )
                            })}
                          </FloatingMenu>
                        )}
                      </div>
                    </td>

                    {/* Badge 2: Accounting Status */}
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      {row.accounting_status === 'อนุมัติแล้ว' ? (
                        <StatusBadge variant="plain" status="success" label="อนุมัติแล้ว" />
                      ) : row.accounting_status === 'ยกเลิก' ? (
                        <StatusBadge variant="plain" status="cancelled" />
                      ) : (
                        <StatusBadge variant="plain" status="warning" label="รอดำเนินการ" />
                      )}
                    </td>

                    {/* Actions */}
                    <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1.5">
                        {row.is_legacy === false && !row.po_id && row.status !== 'ยกเลิก' && payStatusById[row.id] !== 'ชำระเงินแล้ว' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              openPay(row)
                            }}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-emerald-50 hover:text-emerald-600 hover:border-emerald-200 transition cursor-pointer"
                            title="บันทึกการจ่ายเงิน (จ่ายได้หลายงวด)"
                            aria-label="บันทึกการจ่ายเงิน"
                          >
                            <CreditCard className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {row.is_legacy === false && (
                          <Link
                            to={`/accounting/expenses/${row.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-violet-50 hover:text-violet-600 hover:border-violet-200 transition"
                            title="หน้าเอกสาร: ยกเลิกการจ่าย / ยกเลิกเอกสาร"
                            aria-label="หน้าเอกสาร"
                          >
                            <FileText className="h-3.5 w-3.5" />
                          </Link>
                        )}
                        {row.is_legacy === false && <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            // RPC docs (058) must go through update_expense so their JV is reposted
                            navigate(`/accounting/expenses/${row.id}?edit=1`)
                          }}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-amber-50 hover:text-amber-600 hover:border-amber-200 transition cursor-pointer"
                          title="แก้ไขค่าใช้จ่าย"
                          aria-label="แก้ไขค่าใช้จ่าย"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setSelectedExpenseDetail(row)
                          }}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-700 hover:text-sky-600 hover:border-sky-200 transition cursor-pointer"
                          title="ดูรายละเอียดค่าใช้จ่าย"
                          aria-label="ดูรายละเอียดค่าใช้จ่าย"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {isReimbursable && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              if (!requireWrite(profile?.role, 'accounting')) return
                              setReimburseTarget(row)
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] px-2.5 py-1 text-sm font-semibold text-white shadow-sm hover:bg-[var(--primary-hover)] transition cursor-pointer"
                            title="กดเพื่อโอนเงินคืนสำรองจ่ายให้พนักงาน"
                          >
                            <ArrowRightLeft className="h-3 w-3" />
                            <span>คืนเงิน</span>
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

        {/* แถบเปลี่ยนหน้า + ปุ่มแสดงยอดรวมทั้งหมด */}
        {!loading && filteredExpenses.length > 0 && (
          <div className="border-t border-slate-200 bg-white px-4 py-2.5 space-y-2 dark:bg-slate-900 dark:border-slate-700">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex-1 min-w-[260px]">
                <Pagination
                  currentPage={currentPage}
                  totalItems={filteredExpenses.length}
                  pageSize={pageSize}
                  onPageChange={setCurrentPage}
                  onPageSizeChange={(newSize) => {
                    setPageSize(newSize)
                    setCurrentPage(1)
                  }}
                  pageSizeOptions={[10, 20, 30, 50]}
                />
              </div>
              <button
                type="button"
                onClick={() => setShowAllTotals((v) => !v)}
                className="rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 text-sm font-semibold text-slate-700 cursor-pointer shrink-0 dark:text-slate-300 dark:bg-slate-800/60 dark:border-slate-700"
              >
                {showAllTotals ? 'ซ่อนยอดรวมทั้งหมด' : 'แสดงยอดรวมทั้งหมด'}
              </button>
            </div>
            {showAllTotals && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-end gap-6 text-sm dark:bg-slate-800/60 dark:border-slate-700">
                <div>จำนวนรายการที่กรอง: <strong>{filteredExpenses.length} รายการ</strong></div>
                <div>มูลค่าก่อน VAT: <strong className="tabular-nums">{baht(filteredExpenses.filter((r) => !isCancelledStatus(r.status)).reduce((s, r) => s + Number(r.subtotal || 0), 0))} บ.</strong></div>
                <div>VAT รวม: <strong className="tabular-nums">{baht(filteredExpenses.filter((r) => !isCancelledStatus(r.status)).reduce((s, r) => s + Number(r.vat_amount || 0), 0))} บ.</strong></div>
                <div className="text-[#1E88E5]">ยอดรวมสุทธิทั้งหมด: <strong className="tabular-nums text-sm">{baht(filteredExpenses.filter((r) => !isCancelledStatus(r.status)).reduce((s, r) => s + Number(r.total_amount || 0), 0))} บาท</strong></div>
              </div>
            )}
          </div>
        )}
      </div>

      {cancelTargets && (
        <ReasonDialog
          title={cancelTargets.length === 1 ? `ยกเลิกเอกสาร ${cancelTargets[0].expense_no}` : `ยกเลิกค่าใช้จ่าย ${cancelTargets.length} รายการ`}
          onClose={() => setCancelTargets(null)}
          onConfirm={handleConfirmCancel}
        />
      )}

      {revertTarget && (
        <ReasonDialog
          title={`${revertTarget.row.expense_no} → ${revertTarget.status}: ยกเลิกการจ่าย${revertTarget.status === 'รอคืนเงินสำรองจ่าย' ? 'คืนพนักงาน' : 'ทุกรายการ'}และกลับรายการบัญชี`}
          onClose={() => setRevertTarget(null)}
          onConfirm={async (reason) => {
            await setExpenseStatus(revertTarget.row.id, revertTarget.status, reason)
            setRevertTarget(null)
            await loadData()
          }}
        />
      )}

      {payTarget && (
        <PayExpenseModal
          expense={payTarget.row}
          paidSoFar={paidById[payTarget.row.id] || 0}
          whtPaidSoFar={payTarget.whtPaid}
          initialMethod={payTarget.method}
          onClose={() => setPayTarget(null)}
          onPaid={() => { setPayTarget(null); loadData() }}
        />
      )}

      {/* Modal นำเข้าบิลและใบเสร็จ (CSV Quick Import) */}
      {showImportModal && (
        <Modal onClose={() => setShowImportModal(false)} size="md">
          <form onSubmit={handleImportBills} className="p-5 space-y-4 text-sm">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-700">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="h-5 w-5 text-[#1E88E5]" />
                <div>
                  <h3 className="font-bold text-slate-900 text-sm dark:text-slate-100">นำเข้าบิลและใบเสร็จ (Import Bills)</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">วางข้อมูลรูปแบบ CSV: วันที่,รายละเอียด,รหัสบัญชี,ยอดก่อนVAT,VAT(0 หรือ 7),เลขใบกำกับภาษี (บังคับเมื่อ VAT 7)</p>
                </div>
              </div>
              <button type="button" onClick={() => setShowImportModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer dark:text-slate-500">
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              rows={7}
              value={importCsvText}
              onChange={(e) => setImportCsvText(e.target.value)}
              placeholder="2026-12-03,ค่าวัสดุสิ้นเปลืองหน้างาน,5110-01,2500,7,IV-0001"
              aria-label="ข้อมูล CSV ที่จะนำเข้า"
              className="w-full rounded-xl border border-slate-300 p-3 font-mono text-sm dark:border-slate-700"
            />
            {importErrors.length > 0 && (
              <ul role="alert" className="max-h-32 overflow-y-auto text-xs text-rose-700 space-y-0.5">
                {importErrors.map((msg) => <li key={msg}>{msg}</li>)}
              </ul>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowImportModal(false)} className="rounded-lg border border-slate-200 px-3.5 py-1.5 font-semibold text-slate-600 cursor-pointer dark:text-slate-400 dark:border-slate-700">
                ยกเลิก
              </button>
              <button type="submit" disabled={importing} className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-4 py-1.5 font-semibold text-white cursor-pointer disabled:opacity-50">
                {importing ? 'กำลังนำเข้า...' : 'นำเข้ารายการ'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Modal โอนเงินคืนสำรองจ่าย (Reimbursement Modal) */}
      {reimburseTarget && (
        <Modal size="sm" className="p-5 zoom-in text-sm space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-700">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-amber-800 font-bold">
                  <ArrowRightLeft className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm">
                    โอนเงินคืนสำรองจ่าย (Reimburse Staff)
                  </h3>
                  <p className="text-slate-500 dark:text-slate-400 text-xs">
                    เอกสาร {reimburseTarget.expense_no} · {reimburseTarget.advance_payer_name || 'ผู้สำรองจ่าย'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setReimburseTarget(null)
                  setReimburseFile(null)
                }}
                className="text-slate-400 hover:text-slate-600 dark:text-slate-300 rounded-lg p-1 transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmReimburse} className="mt-3.5 space-y-3">
              <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 flex justify-between items-center">
                <span className="text-amber-900 font-medium text-sm">ยอดเงินที่ต้องโอนคืนพนักงาน:</span>
                <span className="text-base font-black text-amber-950 font-mono">
                  ตามยอดพนักงานสำรองจ่ายที่บันทึกไว้
                </span>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1 text-sm dark:text-slate-300">
                  เลือกบัญชีธนาคารบริษัทที่ใช้โอนคืน *
                </label>
                {!payAccounts.loading && !payAccounts.banks.length ? (
                  <div className="p-2 rounded-lg border border-rose-300 bg-rose-50 text-sm text-rose-800">{NO_PAYMENT_ACCOUNTS_MSG}</div>
                ) : (
                  <select
                    value={reimburseBank}
                    onChange={(e) => setReimburseBank(e.target.value)}
                    className="w-full p-2 border border-slate-300 rounded-lg bg-white font-medium text-sm dark:bg-slate-900 dark:border-slate-700"
                  >
                    {payAccounts.banks.map((b) => (
                      <option key={b.code} value={b.code}>{paymentAccountLabel(b)}</option>
                    ))}
                  </select>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-sm">
                <div>
                  <label className="font-bold text-slate-700 block mb-1 dark:text-slate-300">วันที่โอนคืน *</label>
                  <input
                    type="date"
                    required
                    value={reimburseDate}
                    onChange={(e) => setReimburseDate(e.target.value)}
                    className="w-full p-2 border border-slate-300 rounded-lg bg-white text-sm font-semibold dark:bg-slate-900 dark:border-slate-700"
                  />
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1 dark:text-slate-300">เลขอ้างอิงสลิปโอนเงิน</label>
                  <input
                    type="text"
                    placeholder="เช่น #KBANK-991204"
                    value={reimburseSlip}
                    onChange={(e) => setReimburseSlip(e.target.value)}
                    className="w-full p-2 border border-slate-300 rounded-lg bg-white font-mono text-sm dark:bg-slate-900 dark:border-slate-700"
                  />
                </div>
              </div>

              {/* แนบสลิปการโอนเงินคืน */}
              <div className="space-y-1">
                <label className="font-bold text-slate-700 block text-sm flex items-center justify-between dark:text-slate-300">
                  <span className="flex items-center gap-1.5">
                    <Paperclip className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                    <span>แนบสลิปการโอนเงินคืนพนักงาน</span>
                  </span>
                  <span className="text-xs text-slate-400 font-normal dark:text-slate-500">JPG, PNG, PDF</span>
                </label>

                {reimburseFile ? (
                  <div className="flex items-center justify-between p-2 rounded-lg bg-amber-50 border border-amber-300 shadow-2xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <Paperclip className="h-4 w-4 text-amber-700 shrink-0" />
                      <span className="font-bold text-sm text-amber-950 truncate">{reimburseFile.name}</span>
                      <span className="text-xs text-amber-700">({(reimburseFile.size / 1024).toFixed(0)} KB)</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReimburseFile(null)}
                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer dark:text-slate-500"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <label className="flex items-center justify-center gap-2 p-2.5 rounded-lg border border-dashed border-slate-300 hover:border-amber-400 hover:bg-amber-50/30 bg-white transition cursor-pointer dark:bg-slate-900 dark:border-slate-700">
                    <Upload className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                    <span className="text-sm text-slate-600 dark:text-slate-300 font-semibold">คลิกเพื่อเลือกไฟล์สลิปโอนคืน</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files && e.target.files[0]) {
                          setReimburseFile(e.target.files[0])
                        }
                      }}
                    />
                  </label>
                )}
              </div>

              <div className="p-2.5 bg-slate-100 rounded-lg text-slate-600 dark:text-slate-300 text-xs leading-relaxed dark:bg-slate-800">
                ระบบจะลงสมุดรายวันตัดเงินทันที: <b>Dr. เงินสำรองจ่ายค้างคืนพนักงาน (ตามการตั้งค่าบัญชี)</b> / <b>Cr. บัญชีธนาคารบริษัท ({reimburseBank})</b>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => {
                    setReimburseTarget(null)
                    setReimburseFile(null)
                  }}
                  disabled={reimbursing}
                  className="px-3.5 py-1.5 border border-slate-300 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-50 font-medium text-sm transition cursor-pointer dark:border-slate-700"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={reimbursing}
                  className="px-4 py-1.5 bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white font-semibold rounded-lg shadow transition disabled:opacity-50 text-sm flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowRightLeft className="h-3.5 w-3.5" />
                  <span>{reimbursing ? 'กำลังบันทึกการโอนคืน...' : 'ยืนยันโอนเงินคืนสำรองจ่าย'}</span>
                </button>
              </div>
            </form>
        </Modal>
      )}
      {/* Modal แสดงรายละเอียดค่าใช้จ่าย (Expense Detail Modal) */}
      {selectedExpenseDetail && (() => {
        const row = selectedExpenseDetail
        const isReimbursable = row.is_legacy === false && !isCancelledStatus(row.status) && (row.status === 'รอคืนเงินสำรองจ่าย' || row.reimbursement_status === 'รอคืนเงินสำรองจ่าย')
        const isAdvance = row.payment_source === 'advance_payment'
        const netAmount = Number(row.total_amount || 0) - Number(row.wht_amount || 0)
        const subtotal = Number(row.subtotal_amount || 0) > 0 ? Number(row.subtotal_amount) : Number(row.total_amount || 0) - Number(row.vat_amount || 0)

        return (
          <Modal onClose={() => setSelectedExpenseDetail(null)} size="md" className="overflow-hidden p-6 space-y-5 max-h-[90vh] overflow-y-auto">
              {/* Header */}
              <div className="flex items-start justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-100 dark:bg-sky-950/80 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                    <Receipt className="h-6 w-6" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">
                        รายละเอียดค่าใช้จ่าย
                      </h3>
                      <span className="font-mono text-sm font-semibold text-sky-800 dark:text-sky-300">
                        {row.expense_no}
                      </span>
                      {row.vendor_tax_invoice_no && (
                        <span className="font-mono text-sm font-semibold text-emerald-800 dark:text-emerald-300">
                          ใบกำกับฯ {row.vendor_tax_invoice_no}
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-slate-500 dark:text-slate-400 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                      <Clock className="h-3 w-3 text-slate-400 dark:text-slate-500" />
                      <span>วันที่บันทึก: {row.expense_date}</span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedExpenseDetail(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:text-slate-600 dark:text-slate-300 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Grid 1: ข้อมูลทั่วไปและโครงการ */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3">
                <span className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  ข้อมูลรายการและคู่ค้า
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">คำอธิบายรายการ:</span>
                    <div className="font-bold text-slate-900 dark:text-slate-100 text-sm mt-0.5">
                      {row.description || '-'}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">คู่ค้า / ผู้รับเงิน:</span>
                    <div className="font-bold text-slate-900 dark:text-slate-100 text-sm mt-0.5">
                      {row.vendors?.vendor_name || row.vendor_name || 'คู่ค้าทั่วไป'}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">โครงการ (Cost Center):</span>
                    <div className="mt-0.5">
                      {row.projects ? (
                        <Link
                          to={`/projects/${row.project_id || row.projects.id}`}
                          className="font-bold text-sky-700 dark:text-sky-400 hover:underline inline-flex items-center gap-1"
                        >
                          <Building2 className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                          <span>[{row.projects.project_code}] {row.projects.project_name}</span>
                        </Link>
                      ) : (
                        <span className="text-slate-600 dark:text-slate-300 font-semibold">ส่วนกลาง / Overhead</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">หมวดบัญชี (Account Code):</span>
                    <div className="font-mono font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                      {row.account_code || '-'} {row.expense_category ? `(${row.expense_category})` : ''}
                    </div>
                  </div>
                </div>
              </div>

              {/* Grid 2: แหล่งเงินและการชำระ */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <span className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  แหล่งที่มาของเงินและสถานะ
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">แหล่งเงินจ่าย:</span>
                    <div className="mt-0.5">
                      {isAdvance ? (
                        <span className="font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 rounded border border-amber-200 inline-block">
                          เงินสำรองจ่าย: {row.advance_payer_name || 'หัวหน้างาน'}
                        </span>
                      ) : (
                        <span className="font-semibold text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 px-2 py-0.5 rounded border border-sky-200 inline-block">
                          {row.fundingLabel}
                        </span>
                      )}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">สถานะการบันทึกบัญชี (GL):</span>
                    <div className="mt-0.5">
                      {isCancelledStatus(row.status) || row.accounting_status === 'ยกเลิก' ? (
                        <>
                          <span className="inline-flex items-center gap-1 bg-rose-100 dark:bg-rose-950/80 text-rose-800 dark:text-rose-300 px-2 py-0.5 rounded text-xs font-bold border border-rose-300">
                            <XCircle className="h-3 w-3" />
                            <span>ยกเลิกแล้ว</span>
                          </span>
                          {row.cancel_reason && <div className="mt-1 text-rose-600">เหตุผล: {row.cancel_reason}</div>}
                        </>
                      ) : row.accounting_status === 'อนุมัติแล้ว' ? (
                        <span className="inline-flex items-center gap-1 bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 px-2 py-0.5 rounded text-xs font-bold border border-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          <span>อนุมัติลงสมุดรายวันแล้ว</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 px-2 py-0.5 rounded text-xs font-bold border border-amber-300">
                          <Clock className="h-3 w-3" />
                          <span>รอดำเนินการทางบัญชี</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Grid 3: ตัวเลขทางการเงินและภาษี */}
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 space-y-3">
                <span className="text-sm font-bold uppercase tracking-wider text-emerald-900 dark:text-emerald-300">
                  สรุปมูลค่าทางการเงินและภาษี
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                  <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-emerald-100 dark:border-emerald-900 shadow-2xs">
                    <span className="text-xs text-slate-500 dark:text-slate-400">ยอดก่อนภาษี</span>
                    <div className="font-mono font-bold text-base text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                      {baht(subtotal)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">บ.</span>
                    </div>
                  </div>

                  <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-emerald-100 dark:border-emerald-900 shadow-2xs">
                    <span className="text-xs text-slate-500 dark:text-slate-400">ภาษีมูลค่าเพิ่ม 7%</span>
                    <div className="font-mono font-bold text-base text-sky-700 dark:text-sky-400 mt-0.5 tabular-nums">
                      {baht(row.vat_amount || 0)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">บ.</span>
                    </div>
                  </div>

                  <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-emerald-100 dark:border-emerald-900 shadow-2xs">
                    <span className="text-xs text-slate-500 dark:text-slate-400">หัก ณ ที่จ่าย (WHT)</span>
                    <div className="font-mono font-bold text-base text-purple-700 dark:text-purple-400 mt-0.5 tabular-nums">
                      {baht(row.wht_amount || 0)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">บ.</span>
                    </div>
                  </div>

                  <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-emerald-100 dark:border-emerald-900 shadow-2xs">
                    <span className="text-xs text-slate-500 dark:text-slate-400">ยอดรวมสุทธิ</span>
                    <div className="font-mono font-bold text-base text-emerald-800 dark:text-emerald-300 mt-0.5 tabular-nums">
                      {baht(row.total_amount)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">บ.</span>
                    </div>
                  </div>
                </div>

                {Number(row.wht_amount) > 0 && (
                  <div className="text-xs text-slate-600 dark:text-slate-300 pt-1 flex items-center justify-between">
                    <span>หักภาษี ณ ที่จ่ายอัตรา {row.wht_rate || 3}%: <b>{baht(row.wht_amount)} บ.</b></span>
                    <span>ยอดจ่ายจริงหลังหักภาษี: <b className="font-mono text-emerald-700 dark:text-emerald-400 font-bold">{baht(netAmount)} บ.</b></span>
                  </div>
                )}
              </div>

              {/* Grid 4: เอกสารหลักฐานประกอบการเบิกจ่าย (Attachments) */}
              <div className="rounded-xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/50 dark:bg-sky-950/20 p-4 space-y-2.5">
                <span className="text-sm font-bold uppercase tracking-wider text-sky-900 dark:text-sky-300 flex items-center gap-1.5">
                  <Paperclip className="h-4 w-4 text-sky-700 dark:text-sky-400" />
                  <span>เอกสารหลักฐานประกอบการเบิกจ่าย (Attachments)</span>
                </span>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {(row.attachment_url || row.receipt_url) ? (
                    <a
                      href={row.attachment_url || row.receipt_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-sky-300 dark:border-sky-700 text-sm font-semibold text-sky-800 dark:text-sky-300 hover:bg-sky-100 transition shadow-2xs"
                    >
                      <FileText className="h-4 w-4 text-sky-600" />
                      <span className="truncate max-w-[200px]">{row.attachment_name || 'ไฟล์หลักฐานค่าใช้จ่าย'}</span>
                      <ExternalLink className="h-3 w-3 text-sky-500 shrink-0" />
                    </a>
                  ) : null}

                  {[...(row.attachment_keys || []), ...(row.evidence_keys || [])].filter(Boolean).map((key, i) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => openFile(key).catch((e) => toast(e.message))}
                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-sky-300 dark:border-sky-700 text-sm font-bold text-sky-800 dark:text-sky-300 hover:bg-sky-100 transition shadow-2xs cursor-pointer"
                    >
                      <FileText className="h-4 w-4 text-sky-600" />
                      <span>ไฟล์แนบ {i + 1}</span>
                    </button>
                  ))}

                  {row.reimbursement_slip_url ? (
                    <button
                      type="button"
                      onClick={() => openFile(row.reimbursement_slip_url).catch((e) => toast(e.message))}
                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-sm font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-100 transition shadow-2xs"
                    >
                      <Paperclip className="h-4 w-4 text-amber-600" />
                      <span>สลิปการโอนเงินคืนสำรองจ่าย</span>
                      <ExternalLink className="h-3 w-3 text-amber-500 shrink-0" />
                    </button>
                  ) : null}

                  {!row.attachment_url && !row.receipt_url && !row.reimbursement_slip_url && !row.attachment_keys?.length && !row.evidence_keys?.length && (
                    <span className="text-sm text-slate-500 italic dark:text-slate-400">
                      {row.vendor_tax_invoice_no
                        ? `อ้างอิงตามเลขที่ใบกำกับภาษี: ${row.vendor_tax_invoice_no} (ไม่มีไฟล์แนบในระบบ)`
                        : 'ไม่มีไฟล์แนบสำหรับรายการนี้'}
                    </span>
                  )}
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-4">
                <div className="text-sm text-slate-400 dark:text-slate-500">
                  รหัสอ้างอิง: <span className="font-mono font-bold text-slate-600 dark:text-slate-300">{row.id?.slice(0, 8)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handlePrintSingleExpense(row)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-slate-700 dark:text-slate-200 font-semibold px-3.5 py-2 text-sm transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span>พิมพ์ใบสำคัญจ่าย (PDF)</span>
                  </button>
                  {isReimbursable && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = row
                        setSelectedExpenseDetail(null)
                        if (!requireWrite(profile?.role, 'accounting')) return
                        setReimburseTarget(target)
                      }}
                      className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white font-semibold px-3.5 py-2 text-sm transition flex items-center gap-1.5 shadow-xs cursor-pointer"
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" />
                      <span>โอนคืนเงินสำรองจ่าย</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedExpenseDetail(null)}
                    className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-950 font-semibold px-4 py-2 text-sm transition cursor-pointer shadow-2xs"
                  >
                    ปิดหน้าต่าง
                  </button>
                </div>
              </div>
          </Modal>
        )
      })()}
    </div>
  )
}

