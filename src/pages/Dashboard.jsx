import { useCompanyProfile } from '../components/useCompanyProfile'
import { rowClick } from '../lib/rowClick'
import { useEffect, useState, useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { supabase, fetchAll } from '../lib/supabase'
import LoadError from '../components/common/LoadError'
import { loadErrorOf } from '../lib/loadError'
import { withPayState, withPaymentSchedules } from '../lib/expensesApi'
import { baht, STATUS_LABELS, STATUS_STYLES } from '../lib/projects'
import { isCancelledStatus } from '../lib/projectFinancials'
import { fetchUnifiedCustomers, fetchUnifiedVendors, buildEntityLookupMap } from '../lib/contactsSync'
import { ROLE_LABELS } from '../lib/roles'
import LowStockAlert from '../components/LowStockAlert'
import ExpenseDashboardSection from '../components/dashboard/ExpenseDashboardSection'
import { Money, PANEL, SplitBar, StatPanel, TONE } from '../components/dashboard/DashboardKit'
import {
  computeDashboardPaymentMetrics,
  dashboardCostRows,
  dashboardRevenueRows,
  getDashboardAgingReferenceDate,
  getDashboardPeriodPresets,
  isCostExpense,
} from '../lib/dashboardUtils'
import { loadSiteCosts } from '../lib/projectCostData'
import { getAvailableAccountingYears } from '../lib/accountingDateFilter'
import {
  SIMULATED_PROJECTS,
  SIMULATED_QUOTATION_ITEMS,
  SIMULATED_INVOICES,
  SIMULATED_ACCOUNTS_PAYABLE,
  SIMULATED_EXPENSES,
  SIMULATED_PAYMENT_TRANSACTIONS,
  SIMULATED_INVENTORY_ITEMS,
  SIMULATED_PURCHASE_ORDERS,
  SIMULATED_GOODS_RECEIPTS,
} from '../lib/dashboardSimulationData'
import {
  CreditCard,
  Filter,
  CheckCircle2,
  Clock,
  AlertCircle,
  FileText,
  Package,
  BarChart3,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  ArrowRight,
  ShoppingCart,
  Boxes,
  Briefcase,
  BookOpen,
  Search,
  X,
} from 'lucide-react'




const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'
]

export default function Dashboard() {
  const navigate = useNavigate()
  const company = useCompanyProfile()
  const { profile } = useAuth()

  // ----------------------------------------------------------------------------
  // 1. Data States
  // ----------------------------------------------------------------------------
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [lastRefreshed, setLastRefreshed] = useState(new Date())

  // Department Datasets
  const [invoices, setInvoices] = useState([])
  const [cashSales, setCashSales] = useState([]) // receipts without a BL
  const [creditNotes, setCreditNotes] = useState([])
  const [quotations, setQuotations] = useState([])
  const [quotationItems, setQuotationItems] = useState([])
  const [apList, setApList] = useState([])
  const [expenses, setExpenses] = useState([])
  const [paymentTx, setPaymentTx] = useState([])
  const [projects, setProjects] = useState([])
  const [inventoryItems, setInventoryItems] = useState([])
  const [purchaseOrders, setPurchaseOrders] = useState([])
  const [siteCosts, setSiteCosts] = useState({})
  const [goodsReceipts, setGoodsReceipts] = useState([])
  const [taxRecords, setTaxRecords] = useState([])

  // Simulation / Demo Mode State
  const [isDemoMode, setIsDemoMode] = useState(false)
  const [liveDbData, setLiveDbData] = useState(null)

  // ----------------------------------------------------------------------------
  // 2. Period Filter States
  // ----------------------------------------------------------------------------
  // Presets: 'all' | 'year' | 'quarter' | 'month' | 'prevMonth' | 'custom'
  const [periodPreset, setPeriodPreset] = useState('all')
  const [filterYear, setFilterYear] = useState('all') // 'all' | current year and previous years (dynamic)
  const [filterMonth, setFilterMonth] = useState('all') // 'all' | '1'..'12'
  const [customStartDate, setCustomStartDate] = useState('')
  const [customEndDate, setCustomEndDate] = useState('')

  // UI view toggles & Filters
  const [productViewTab, setProductViewTab] = useState('products') // 'products' | 'projects'
  const [salesSearch, setSalesSearch] = useState('')
  const [salesLimit, setSalesLimit] = useState('5') // '5' | '10' | '20' | 'all'
  const [salesCollapsed, setSalesCollapsed] = useState(false)

  const [recentDocTab, setRecentDocTab] = useState('all') // 'all' | 'revenue' | 'receivables' | 'expenses' | 'purchasing'
  const [recentDocSearch, setRecentDocSearch] = useState('')
  const [recentDocLimit, setRecentDocLimit] = useState('5') // '5' | '10' | '20' | 'all'
  const [recentDocCollapsed, setRecentDocCollapsed] = useState(false)
  const [apLimit, setApLimit] = useState('5') // '5' | '10' | '20' | 'all'

  const [showReceivablesInChart, setShowReceivablesInChart] = useState(true)

  // Helper to switch to Simulation Demo Data
  const applyDemoData = () => {
    setIsDemoMode(true)
    setInvoices(SIMULATED_INVOICES)
    setCashSales([])
    setCreditNotes([])
    setQuotations([])
    setQuotationItems(SIMULATED_QUOTATION_ITEMS)
    setApList(SIMULATED_ACCOUNTS_PAYABLE)
    setExpenses(SIMULATED_EXPENSES)
    setPaymentTx(SIMULATED_PAYMENT_TRANSACTIONS)
    setProjects(SIMULATED_PROJECTS)
    setInventoryItems(SIMULATED_INVENTORY_ITEMS)
    setSiteCosts({})
    setPurchaseOrders(SIMULATED_PURCHASE_ORDERS)
    setGoodsReceipts(SIMULATED_GOODS_RECEIPTS)
    setTaxRecords([])
  }

  // Helper to switch back to Live Database Data
  const applyLiveDbData = (data) => {
    const d = data || liveDbData || {}
    setIsDemoMode(false)
    setInvoices(d.invoices || [])
    setCashSales(d.cashSales || [])
    setCreditNotes(d.creditNotes || [])
    setQuotations(d.quotations || [])
    setQuotationItems(d.quotationItems || [])
    setApList(d.apList || [])
    setExpenses(d.expenses || [])
    setPaymentTx(d.paymentTx || [])
    setProjects(d.projects || [])
    setInventoryItems(d.inventoryItems || [])
    setPurchaseOrders(d.purchaseOrders || [])
    setSiteCosts(d.siteCosts || {})
    setGoodsReceipts(d.goodsReceipts || [])
    setTaxRecords(d.taxRecords || [])
  }

  const toggleDemoMode = () => {
    if (isDemoMode) {
      applyLiveDbData()
    } else {
      applyDemoData()
    }
  }

  // ----------------------------------------------------------------------------
  // 3. Fetch Data from Supabase (Cross-Department Integration)
  // ----------------------------------------------------------------------------
  const fetchDashboardData = async () => {
    setLoading(true)
    try {
      const [
        invRes,
        cashRes,
        cnRes,
        qtRes,
        qtItemsRes,
        apRes,
        expRes,
        payRes,
        prjRes,
        invItemsRes,
        poRes,
        taxRes,
        grRes,
        unifiedCusts,
        unifiedVendors,
      ] = await Promise.all([
        fetchAll(() => supabase
          .from('sales_invoices')
          .select('id, invoice_no, issue_date, due_date, subtotal, vat_rate, vat_amount, total_amount, paid_amount, remaining_amount, is_opening_balance, status, notes, customer_id, contact_id, project_id, projects(project_code, project_name)')
          .order('issue_date', { ascending: false })),

        fetchAll(() => supabase
          .from('tax_receipts')
          .select('id, issue_date, subtotal, vat_amount, total_amount, status, notes, project_id, projects(project_code, project_name)')
          .is('billing_id', null)),

        fetchAll(() => supabase
          .from('credit_notes')
          .select('id, invoice_id, tax_receipt_id, issue_date, subtotal, vat_amount, total_amount, refund_method, status, project_id')),

        fetchAll(() => supabase
          .from('quotations')
          .select('id, quotation_no, issue_date, quotation_date, customer_name, total_amount, grand_total, status, project_id')
          .order('issue_date', { ascending: false })),

        fetchAll(() => supabase
          .from('quotation_items')
          .select('id, quotation_id, item_id, item_name, description, quantity, unit, unit_price, total_amount, quotations(issue_date, quotation_date, status, customer_name)')),

        fetchAll(() => supabase
          .from('accounts_payable')
          .select('id, ap_no, vendor_id, vendor_name, invoice_no, invoice_date, due_date, credit_days, total_debt, paid_amount, remaining_amount, status, payment_method, alert_level, po_id, purchase_orders(po_no, project_id, projects(project_name))')
          .order('due_date', { ascending: true })),

        fetchAll(() => supabase
          .from('expenses')
          .select('id, expense_no, expense_date, due_date, expense_category, account_code, description, payment_method, payment_source, company_bank_account, advance_payer_name, reimbursement_status, subtotal, vat_amount, wht_amount, total_amount, vendor_tax_invoice_no, is_asset, accounting_status, status, project_id, projects(project_name), vendor_id, contact_id, po_id, is_legacy')
          .order('expense_date', { ascending: false })),

        fetchAll(() => supabase
          .from('payment_transactions')
          .select('*')
          .order('payment_date', { ascending: false })),

        supabase
          .from('projects')
          .select('id, project_code, project_name, customer_name, contract_amount, status, start_date, end_date')
          .order('project_code'),

        fetchAll(() => supabase
          .from('inventory_items')
          .select('id, item_code, item_name, unit, qty_on_hand, avg_unit_cost, reorder_point, is_active')),

        fetchAll(() => supabase
          .from('purchase_orders')
          .select('id, po_no, order_date, subtotal, vat_amount, grand_total, total_amount, status, vendor_id, project_id, custom_vendor_name, vendors(vendor_name), projects(project_name, project_code)')
          .order('order_date', { ascending: false }))
          .then((res) => (res.error
            ? fetchAll(() => supabase.from('purchase_orders').select('*').order('order_date', { ascending: false }))
            : res)),

        fetchAll(() => supabase
          .from('tax_records')
          .select('id, tax_type, tax_month, tax_year, document_date, document_no, project_id, base_amount, vat_amount, status')
          .order('document_date', { ascending: false })),

        fetchAll(() => supabase
          .from('goods_receipts')
          .select('id, grn_no, po_id, received_date')
          .order('received_date', { ascending: false })),

        fetchUnifiedCustomers().catch(() => []),
        fetchUnifiedVendors().catch(() => []),
      ])

      const custMap = buildEntityLookupMap(unifiedCusts || [])
      const enrichedInvoices = (invRes?.data || []).map((inv) => {
        const matched = custMap.get(inv.customer_id) || custMap.get(inv.contact_id) || null
        return {
          ...inv,
          customers: matched
            ? { ...matched, company_name: matched.name, customer_name: matched.name }
            : inv.customers || null,
        }
      })

      const vendorMap = buildEntityLookupMap(unifiedVendors || [])
      const enrichedExpenses = (await withPaymentSchedules((await withPayState(expRes?.data)).rows)).map((exp) => {
        const matched = vendorMap.get(exp.vendor_id) || vendorMap.get(exp.contact_id) || null
        return {
          ...exp,
          vendors: matched
            ? { ...matched, vendor_name: matched.name }
            : exp.vendors || null,
        }
      })

      const siteCosts = await loadSiteCosts()
      const realData = {
        siteCosts,
        invoices: enrichedInvoices,
        cashSales: cashRes?.data || [],
        creditNotes: cnRes?.data || [],
        quotations: qtRes?.data || [],
        quotationItems: qtItemsRes?.data || [],
        apList: apRes?.data || [],
        expenses: enrichedExpenses,
        paymentTx: payRes?.data || [],
        projects: prjRes?.data || [],
        inventoryItems: invItemsRes?.data || [],
        purchaseOrders: poRes?.data || [],
        goodsReceipts: grRes?.data || [],
        taxRecords: taxRes?.data || [],
      }
      setLiveDbData(realData)

      // ข้อมูลจำลองแสดงเฉพาะเมื่อผู้ใช้กดเอง: โหลดพลาดหรือฐานว่างต้องไม่กลายเป็นตัวเลขจำลอง
      applyLiveDbData(realData)
      setLoadError(siteCosts.warnings.join(' · ') || loadErrorOf(invRes, cashRes, cnRes, qtRes, qtItemsRes, apRes, expRes, payRes, prjRes, invItemsRes, poRes, taxRes, grRes))
      setLastRefreshed(new Date())
    } catch (err) {
      console.error('Could not fetch dashboard data:', err)
      applyLiveDbData({})
      setLoadError(loadErrorOf({ error: err }))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchDashboardData()
  }, [])

  // ----------------------------------------------------------------------------
  // 4. Period Filter Handlers & Filtering Logic
  // ----------------------------------------------------------------------------
  const refYear = getDashboardAgingReferenceDate(isDemoMode).getFullYear()
  const periodPresets = getDashboardPeriodPresets(getDashboardAgingReferenceDate(isDemoMode))

  const handlePresetChange = (preset) => {
    setPeriodPreset(preset)
    const p = periodPresets.find((x) => x.id === preset)
    setFilterYear(p ? p.filterYear : 'all')
    setFilterMonth(p ? p.filterMonth : 'all')
    setCustomStartDate(p ? p.start : '')
    setCustomEndDate(p ? p.end : '')
  }

  const isDateInFilter = (dateStr) => {
    if (!dateStr) return true
    const d = new Date(dateStr)
    if (isNaN(d.getTime())) return true

    const year = d.getFullYear()
    const month = d.getMonth() + 1 // 1-12

    if (customStartDate && customEndDate) {
      const from = new Date(customStartDate)
      const to = new Date(customEndDate)
      to.setHours(23, 59, 59, 999)
      return d >= from && d <= to
    }

    if (filterYear !== 'all' && year !== Number(filterYear)) {
      return false
    }

    if (filterMonth !== 'all' && month !== Number(filterMonth)) {
      return false
    }

    return true
  }

  // Filtered Datasets based on active Period Filter (ตัดรายการที่ถูกยกเลิกออกให้ตรงกับทุกโมดูล)
  const filteredInvoices = useMemo(() => {
    return invoices.filter((inv) => !isCancelledStatus(inv.status) && isDateInFilter(inv.issue_date))
  }, [invoices, filterYear, filterMonth, customStartDate, customEndDate])

  const revenueRows = useMemo(() => dashboardRevenueRows({ invoices, cashSales, creditNotes }), [invoices, cashSales, creditNotes])
  const costRows = useMemo(() => dashboardCostRows({ expenses, purchaseOrders, ...siteCosts }), [expenses, purchaseOrders, siteCosts])
  const filteredRevenue = useMemo(() => revenueRows.filter((r) => isDateInFilter(r.date)), [revenueRows, filterYear, filterMonth, customStartDate, customEndDate])
  const filteredCosts = useMemo(() => costRows.filter((r) => isDateInFilter(r.date)), [costRows, filterYear, filterMonth, customStartDate, customEndDate])
  const filteredCashSales = useMemo(() => {
    return cashSales.filter((d) => !isCancelledStatus(d.status) && isDateInFilter(d.issue_date))
  }, [cashSales, filterYear, filterMonth, customStartDate, customEndDate])

  const filteredExpenses = useMemo(() => {
    return expenses.filter((exp) => !isCancelledStatus(exp.status) && isDateInFilter(exp.expense_date))
  }, [expenses, filterYear, filterMonth, customStartDate, customEndDate])
  // paid totals skip cancelled EXP and PO-linked EXP (the PO/AP already carries that payment)
  const costExpenses = useMemo(() => filteredExpenses.filter(isCostExpense), [filteredExpenses])

  const filteredApList = useMemo(() => {
    return apList.filter((ap) => !isCancelledStatus(ap.status) && isDateInFilter(ap.invoice_date || ap.due_date))
  }, [apList, filterYear, filterMonth, customStartDate, customEndDate])

  const filteredQuotationItems = useMemo(() => {
    return quotationItems.filter((item) => {
      const st = String(item.quotations?.status || '').toLowerCase()
      if (st === 'cancelled' || st === 'ยกเลิก' || st === 'rejected') return false
      return isDateInFilter(item.quotations?.issue_date || item.quotations?.quotation_date)
    })
  }, [quotationItems, filterYear, filterMonth, customStartDate, customEndDate])

  const filteredPaymentTx = useMemo(() => {
    return paymentTx.filter((tx) => isDateInFilter(tx.payment_date || tx.created_at))
  }, [paymentTx, filterYear, filterMonth, customStartDate, customEndDate])

  const filteredPurchaseOrders = useMemo(() => {
    return purchaseOrders.filter((po) => !isCancelledStatus(po.status) && isDateInFilter(po.order_date))
  }, [purchaseOrders, filterYear, filterMonth, customStartDate, customEndDate])

  const filteredTaxRecords = useMemo(() => {
    return taxRecords.filter((t) => isDateInFilter(t.document_date))
  }, [taxRecords, filterYear, filterMonth, customStartDate, customEndDate])

  // ----------------------------------------------------------------------------
  // 5. Calculations for the 6 Core Features & Cross-Department Metrics
  // ----------------------------------------------------------------------------

  // (1) ยอดขายตามสินค้าและบริการ (Sales by Product / Service)
  const salesByProduct = useMemo(() => {
    const map = {}
    filteredQuotationItems.forEach((item) => {
      const name = item.item_name || 'บริการและงานรับเหมาทั่วไป'
      const amount = Number(item.total_amount || 0)
      const qty = Number(item.quantity || 0)
      const unit = item.unit || 'รายการ'

      if (!map[name]) {
        map[name] = { name, totalAmount: 0, totalQty: 0, unit, count: 0 }
      }
      map[name].totalAmount += amount
      map[name].totalQty += qty
      map[name].count += 1
    })

    const list = Object.values(map).sort((a, b) => b.totalAmount - a.totalAmount)
    const grandTotal = list.reduce((sum, item) => sum + item.totalAmount, 0) || 1

    return list.map((item, idx) => ({
      ...item,
      rank: idx + 1,
      percent: ((item.totalAmount / grandTotal) * 100).toFixed(1),
    }))
  }, [filteredQuotationItems])

  // Fallback / Alternate: Sales by Project
  const salesByProject = useMemo(() => {
    const map = {}
    filteredRevenue.forEach((r) => {
      const pName = r.projectName
      if (!map[pName]) {
        map[pName] = { name: pName, code: r.projectCode, projectId: r.projectId, totalAmount: 0, count: 0 }
      }
      map[pName].totalAmount += r.amount
      if (r.isSale) map[pName].count += 1
    })

    const list = Object.values(map).sort((a, b) => b.totalAmount - a.totalAmount)
    const grandTotal = list.reduce((sum, item) => sum + item.totalAmount, 0) || 1

    return list.map((item, idx) => ({
      ...item,
      rank: idx + 1,
      percent: ((item.totalAmount / grandTotal) * 100).toFixed(1),
    }))
  }, [filteredRevenue])

  // Filtered & Limited Sales by Product (ค้นหาและเลือกจำนวนบรรทัด)
  const filteredSalesByProduct = useMemo(() => {
    let list = salesByProduct
    if (salesSearch.trim()) {
      const q = salesSearch.toLowerCase().trim()
      list = list.filter((p) => p.name?.toLowerCase().includes(q))
    }
    return list
  }, [salesByProduct, salesSearch])

  const displayedSalesByProduct = useMemo(() => {
    if (salesLimit === 'all') return filteredSalesByProduct
    return filteredSalesByProduct.slice(0, Number(salesLimit))
  }, [filteredSalesByProduct, salesLimit])

  // Filtered & Limited Sales by Project (ค้นหาและเลือกจำนวนบรรทัด)
  const filteredSalesByProject = useMemo(() => {
    let list = salesByProject
    if (salesSearch.trim()) {
      const q = salesSearch.toLowerCase().trim()
      list = list.filter(
        (p) =>
          p.name?.toLowerCase().includes(q) ||
          p.code?.toLowerCase().includes(q)
      )
    }
    return list
  }, [salesByProject, salesSearch])

  const displayedSalesByProject = useMemo(() => {
    if (salesLimit === 'all') return filteredSalesByProject
    return filteredSalesByProject.slice(0, Number(salesLimit))
  }, [filteredSalesByProject, salesLimit])

  // (2) สรุปยอดเก็บเงิน (Collected Revenue / Receipts Summary)
  // a cash sale is billed and collected at once
  const cashSalesTotal = useMemo(() => {
    return filteredCashSales.reduce((sum, d) => sum + Number(d.total_amount || 0), 0)
  }, [filteredCashSales])

  const totalInvoiced = useMemo(() => {
    return filteredInvoices.reduce((sum, inv) => sum + Number(inv.total_amount || 0), cashSalesTotal)
  }, [filteredInvoices, cashSalesTotal])

  const totalCollected = useMemo(() => {
    return filteredInvoices.reduce((sum, inv) => sum + Number(inv.paid_amount || 0), cashSalesTotal)
  }, [filteredInvoices, cashSalesTotal])

  // money given back to customers on credit notes
  const totalRefunded = useMemo(() => {
    return creditNotes
      .filter((c) => !isCancelledStatus(c.status) && (c.refund_method === 'cash' || c.refund_method === 'bank') && isDateInFilter(c.issue_date))
      .reduce((sum, c) => sum + Number(c.total_amount || 0), 0)
  }, [creditNotes, filterYear, filterMonth, customStartDate, customEndDate])

  const collectionRate = totalInvoiced > 0 ? ((totalCollected / totalInvoiced) * 100).toFixed(1) : '0.0'

  const fullyCollectedCount = filteredInvoices.filter((inv) => Number(inv.remaining_amount || 0) <= 0 && Number(inv.paid_amount || 0) > 0).length
  const partiallyCollectedCount = filteredInvoices.filter((inv) => Number(inv.paid_amount || 0) > 0 && Number(inv.remaining_amount || 0) > 0).length

  // (3) ยอดค้างรับ (Outstanding Receivables / AR Outstanding)
  const totalArRemaining = useMemo(() => {
    return filteredInvoices.reduce((sum, inv) => sum + Number(inv.remaining_amount || 0), 0)
  }, [filteredInvoices, isDemoMode])

  const arInvoicesCount = filteredInvoices.filter((inv) => Number(inv.remaining_amount || 0) > 0).length

  // AR Aging Buckets
  const arAging = useMemo(() => {
    const today = getDashboardAgingReferenceDate(isDemoMode)
    const buckets = { current: 0, days1_30: 0, days31_60: 0, days61_90: 0, over90: 0 }

    filteredInvoices.forEach((inv) => {
      const rem = Number(inv.remaining_amount || 0)
      if (rem <= 0) return

      if (inv.is_opening_balance) {
        buckets.over90 += rem
        return
      }

      if (!inv.due_date) {
        buckets.current += rem
        return
      }

      const due = new Date(inv.due_date)
      const diffDays = Math.floor((today - due) / (1000 * 60 * 60 * 24))

      if (diffDays <= 0) buckets.current += rem
      else if (diffDays <= 30) buckets.days1_30 += rem
      else if (diffDays <= 60) buckets.days31_60 += rem
      else if (diffDays <= 90) buckets.days61_90 += rem
      else buckets.over90 += rem
    })

    return buckets
  }, [filteredInvoices, isDemoMode])

  // (4) ยอดค้างจ่าย (Outstanding Payables / AP Outstanding)
  const totalApRemaining = useMemo(() => {
    return filteredApList.reduce((sum, ap) => sum + Number(ap.remaining_amount || 0), 0)
  }, [filteredApList])

  const totalApOriginal = useMemo(() => {
    return filteredApList.reduce((sum, ap) => sum + Number(ap.total_debt || 0), 0)
  }, [filteredApList])

  const apCount = filteredApList.filter((ap) => Number(ap.remaining_amount || 0) > 0).length
  const apUrgentCount = filteredApList.filter((ap) => ap.alert_level === 'urgent' && Number(ap.remaining_amount || 0) > 0).length
  const apWarningCount = filteredApList.filter((ap) => ap.alert_level === 'warning' && Number(ap.remaining_amount || 0) > 0).length

  // (5) สรุปยอดชำระเงิน (Payments Executed / Outflow)
  const paymentMetrics = useMemo(
    () =>
      computeDashboardPaymentMetrics({
        apList: filteredApList,
        expenses: costExpenses,
        paymentTx: filteredPaymentTx,
      }),
    [filteredApList, costExpenses, filteredPaymentTx]
  )

  const apPaidAmount = paymentMetrics.apPaidAmount
  const expensesPaidAmount = paymentMetrics.expensesPaidAmount
  const totalPaymentsExecuted = paymentMetrics.totalPaymentsExecuted
  const paymentChannelStats = paymentMetrics

  // (1) & (6) ยอดขายและรายได้ตามเอกสาร (Total Sales & Revenue by Document)
  const totalSalesAmount = useMemo(() => filteredRevenue.reduce((sum, r) => sum + r.amount, 0), [filteredRevenue])

  const totalRevenueDoc = totalSalesAmount

  const totalExpenseDoc = useMemo(() => filteredCosts.reduce((sum, r) => sum + r.amount, 0), [filteredCosts])

  const netCashMargin = totalRevenueDoc - totalExpenseDoc
  const netMarginPct = totalRevenueDoc > 0 ? ((netCashMargin / totalRevenueDoc) * 100).toFixed(1) : '0.0'

  // Monthly Trend Chart (12 Months comparison for the selected/active year)
  const monthlyTrend = useMemo(() => {
    const targetYear = filterYear !== 'all' ? Number(filterYear) : refYear
    const demoBaseline = [
      { rev: 350000, exp: 210000, rec: 50000 },
      { rev: 420000, exp: 260000, rec: 70000 },
      { rev: 580000, exp: 320000, rec: 90000 },
      { rev: 490000, exp: 280000, rec: 80000 },
      { rev: 620000, exp: 350000, rec: 120000 },
      { rev: 550000, exp: 310000, rec: 95000 },
      { rev: 374500, exp: 210000, rec: 60000 },
      { rev: 535000, exp: 290000, rec: 85000 },
      { rev: 428000, exp: 270000, rec: 75000 },
      { rev: 1572900, exp: 783000, rec: 320000 },
      { rev: 1915300, exp: 1047500, rec: 450000 },
      { rev: 650000, exp: 350000, rec: 110000 },
    ]

    const months = Array.from({ length: 12 }, (_, i) => ({
      monthIndex: i + 1,
      monthName: THAI_MONTHS[i],
      shortName: ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'][i],
      revenue: isDemoMode && targetYear === 2026 ? demoBaseline[i].rev : 0,
      expense: isDemoMode && targetYear === 2026 ? demoBaseline[i].exp : 0,
      receivable: isDemoMode && targetYear === 2026 ? demoBaseline[i].rec : 0,
    }))

    if (!isDemoMode) {
      invoices.forEach((inv) => {
        if (isCancelledStatus(inv.status) || !inv.issue_date) return
        const d = new Date(inv.issue_date)
        if (d.getFullYear() === targetYear) {
          const m = d.getMonth()
          months[m].receivable += Number(inv.remaining_amount || 0)
        }
      })

      for (const [key, rows] of [['revenue', revenueRows], ['expense', costRows]]) {
        rows.forEach((r) => {
          const d = new Date(r.date)
          if (r.date && d.getFullYear() === targetYear) months[d.getMonth()][key] += r.amount
        })
      }
    }

    const maxVal = Math.max(
      ...months.map((m) => Math.max(m.revenue, m.expense, m.receivable)),
      100000
    )

    return { months, maxVal, targetYear }
  }, [invoices, revenueRows, costRows, filterYear, isDemoMode, refYear])

  // Cross-Department Integration Overview Numbers
  const purchasingStats = useMemo(() => {
    const totalPoAmt = filteredPurchaseOrders.reduce((sum, po) => sum + Number(po.total_amount || 0), 0)
    const openPos = filteredPurchaseOrders.filter((po) => po.status === 'open')
    return {
      count: filteredPurchaseOrders.length,
      totalAmount: totalPoAmt,
      openCount: openPos.length,
    }
  }, [filteredPurchaseOrders])

  const storeStats = useMemo(() => {
    const lowStockCount = inventoryItems.filter(
      (item) => item.is_active !== false && Number(item.qty_on_hand || 0) <= Number(item.reorder_point || 0)
    ).length
    const totalInventoryValue = inventoryItems.reduce(
      (sum, item) => sum + Number(item.qty_on_hand || 0) * Number(item.avg_unit_cost || 0),
      0
    )
    return {
      itemCount: inventoryItems.length,
      lowStockCount,
      totalInventoryValue,
      receiptCount: goodsReceipts.length,
    }
  }, [inventoryItems, goodsReceipts])

  const projectStats = useMemo(() => {
    const activeProjects = projects.filter((p) => p.status === 'in_progress' || p.status === 'active')
    const totalContract = projects.reduce((sum, p) => sum + Number(p.contract_amount || 0), 0)
    return {
      totalCount: projects.length,
      activeCount: activeProjects.length,
      totalContract,
    }
  }, [projects])

  // Recent Documents Feed (Cross-Department Document Trace)
  const recentDocuments = useMemo(() => {
    const list = []

    filteredInvoices.forEach((inv) => {
      const remAmt = Number(inv.remaining_amount || 0)
      const isUnpaid = remAmt > 0
      list.push({
        id: inv.id,
        docNo: inv.invoice_no,
        date: inv.issue_date,
        dueDate: inv.due_date,
        type: 'INV',
        typeName: 'ใบแจ้งหนี้ / ส่งมอบงาน',
        dept: 'ฝ่ายขาย / AR',
        category: 'revenue',
        isReceivable: isUnpaid,
        remainingAmount: remAmt,
        paidAmount: Number(inv.paid_amount || 0),
        party: inv.customers?.company_name || inv.customers?.customer_name || 'ลูกค้าโครงการ',
        project: inv.projects?.project_name || inv.notes || '-',
        amount: Number(inv.total_amount || 0),
        statusText: inv.status || (isUnpaid ? 'รอเก็บเงิน' : 'เก็บเงินแล้ว'),
        statusColor: !isUnpaid
          ? 'bg-emerald-100 text-emerald-800'
          : remAmt < Number(inv.total_amount || 0)
            ? 'bg-sky-100 text-sky-800'
            : 'bg-amber-100 text-amber-800',
      })
    })

    filteredExpenses.forEach((exp) => {
      list.push({
        id: exp.id,
        docNo: exp.expense_no,
        date: exp.expense_date,
        type: 'EXP',
        typeName: 'ใบสำคัญจ่าย / ค่าใช้จ่าย',
        dept: 'ฝ่ายบัญชี / การเงิน',
        category: 'expense',
        party: exp.vendors?.vendor_name || exp.advance_payer_name || 'ผู้รับเงิน / พนักงาน',
        project: exp.projects?.project_name || exp.description || '-',
        amount: Number(exp.total_amount || 0),
        statusText: exp.status || 'รอดำเนินการ',
        statusColor: exp.status === 'จ่ายเงินแล้ว' ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800',
      })
    })

    filteredApList.forEach((ap) => {
      list.push({
        id: ap.id,
        docNo: ap.ap_no,
        date: ap.invoice_date || ap.due_date,
        type: 'AP',
        typeName: 'เจ้าหนี้การค้า',
        dept: 'ฝ่ายจัดซื้อ / บัญชี',
        category: 'expense',
        party: ap.vendor_name || 'คู่ค้า / ผู้จำหน่าย',
        project: ap.purchase_orders?.projects?.project_name || ap.invoice_no || '-',
        amount: Number(ap.total_debt || 0),
        statusText: ap.alert_level === 'urgent' ? 'เกินกำหนด' : ap.alert_level === 'warning' ? 'ใกล้ครบกำหนด' : 'ปกติ',
        statusColor: ap.alert_level === 'urgent' ? 'bg-rose-100 text-rose-800' : ap.alert_level === 'warning' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700',
      })
    })

    filteredPurchaseOrders.forEach((po) => {
      list.push({
        id: po.id,
        docNo: po.po_no,
        date: po.order_date,
        type: 'PO',
        typeName: 'ใบสั่งซื้อสินค้า/วัสดุ',
        dept: 'ฝ่ายจัดซื้อ',
        category: 'purchasing',
        party: po.custom_vendor_name || po.vendors?.vendor_name || po.vendor_name || 'ผู้ขายวัสดุ',
        project: po.project_name || po.projects?.project_name || '-',
        amount: Number(po.total_amount || 0),
        statusText: po.status_th || (po.status === 'received' ? 'รับของแล้ว' : 'สั่งซื้อแล้ว'),
        statusColor: po.status === 'received' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800',
      })
    })

    // Sort descending by date
    list.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))

    let filtered = list
    if (recentDocTab === 'revenue') filtered = filtered.filter((d) => d.category === 'revenue')
    else if (recentDocTab === 'receivables') filtered = filtered.filter((d) => d.type === 'INV' && d.remainingAmount > 0)
    else if (recentDocTab === 'expenses') filtered = filtered.filter((d) => d.category === 'expense')
    else if (recentDocTab === 'purchasing') filtered = filtered.filter((d) => d.category === 'purchasing')

    if (recentDocSearch.trim()) {
      const q = recentDocSearch.toLowerCase().trim()
      filtered = filtered.filter(
        (d) =>
          d.docNo?.toLowerCase().includes(q) ||
          d.party?.toLowerCase().includes(q) ||
          d.project?.toLowerCase().includes(q)
      )
    }

    return filtered
  }, [filteredInvoices, filteredExpenses, filteredApList, filteredPurchaseOrders, recentDocTab, recentDocSearch])

  // Filtered & Limited Recent Documents (เลือกจำนวนบรรทัดที่ต้องการแสดง)
  const displayedRecentDocs = useMemo(() => {
    if (recentDocLimit === 'all') return recentDocuments
    return recentDocuments.slice(0, Number(recentDocLimit))
  }, [recentDocuments, recentDocLimit])

  // ----------------------------------------------------------------------------
  // Render
  // ----------------------------------------------------------------------------
  const periodLabel = periodPreset === 'all' ? 'ทุกช่วงเวลา'
    : periodPreset === 'custom' ? 'ช่วงที่กำหนดเอง'
      : periodPresets.find((p) => p.id === periodPreset)?.title || ''

  return (
    <div className="space-y-6 pb-14 font-sans text-slate-900 leading-normal dark:text-slate-100">
      {/* ------------------------------------------------------------------------ */}
      {/* 1. Hero: ผลประกอบการของช่วงที่เลือก (ตัวเลขหลักของหน้า)                     */}
      {/* ------------------------------------------------------------------------ */}
      <section className="relative overflow-hidden rounded-3xl bg-[#06261B] bg-[radial-gradient(90%_120%_at_100%_0%,#0E4A35_0%,#07382A_38%,#06261B_75%)] p-6 text-[#F5F4EC] shadow-[0_24px_48px_-28px_rgba(6,38,27,0.7)] sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold">สวัสดีคุณ {profile?.full_name || 'ผู้ใช้งาน'}</h1>
            <p className="mt-1 text-sm text-[#A9C4B6]">{[company.name, ROLE_LABELS[profile?.role] || profile?.role].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleDemoMode}
              className={`h-10 rounded-lg border px-4 text-sm font-semibold transition-colors ${isDemoMode
                ? 'border-[#FF7049] bg-[#FF7049] text-[#2A0E05] hover:bg-[#FF8565]'
                : 'border-[#2B5F4B] text-[#F5F4EC] hover:bg-[#0E4A35]'}`}
              title="สลับระหว่างข้อมูลจำลองกับข้อมูลจริงจากระบบ"
            >
              {isDemoMode ? 'ดูข้อมูลจริง' : 'ดูข้อมูลจำลอง'}
            </button>
            <button
              type="button"
              onClick={fetchDashboardData}
              disabled={loading}
              className="flex h-10 items-center gap-2 rounded-lg border border-[#2B5F4B] px-4 text-sm font-semibold transition-colors hover:bg-[#0E4A35] disabled:opacity-60"
              title={`อัปเดตล่าสุด ${lastRefreshed.toLocaleTimeString('th-TH')} น.`}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              {loading ? 'กำลังโหลด' : 'รีเฟรช'}
            </button>
          </div>
        </div>

        <div className="mt-8 grid gap-8 lg:grid-cols-[1.3fr_1fr] lg:items-end">
          <div className="min-w-0">
            <p className="text-base text-[#A9C4B6]">{netCashMargin >= 0 ? 'กำไรตามเอกสาร' : 'ขาดทุนตามเอกสาร'} · {periodLabel}</p>
            <div className="mt-3">
              <Money value={netCashMargin} tone="hero" size="text-4xl sm:text-5xl xl:text-6xl" className={netCashMargin >= 0 ? 'text-[#F5F4EC]' : 'text-[#FF9B7D]'} />
            </div>
            <p className="mt-4 text-sm text-[#A9C4B6]">
              คิดเป็น <span className="font-semibold text-[#8FD4B1]">{netMarginPct}%</span> ของรายได้ · เงินสดสุทธิรับจริง <span className="font-semibold tabular-nums text-[#F5F4EC]">{baht(totalCollected - totalRefunded - totalPaymentsExecuted)} บาท</span>
            </p>
          </div>

          <div className="rounded-2xl border border-[#1D4D3A] bg-[#052016] p-5">
            <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-[#0E4A35]">
              <div className="bg-[#8FD4B1]" style={{ width: `${(totalRevenueDoc / (totalRevenueDoc + totalExpenseDoc || 1)) * 100}%` }} />
              <div className="bg-[#FF7049]" style={{ width: `${(totalExpenseDoc / (totalRevenueDoc + totalExpenseDoc || 1)) * 100}%` }} />
            </div>
            <dl className="mt-4 space-y-3">
              {[
                ['รายได้', `${filteredRevenue.length} เอกสาร`, totalRevenueDoc, 'bg-[#8FD4B1]'],
                ['ต้นทุนและค่าใช้จ่าย', `${filteredCosts.length} เอกสาร`, totalExpenseDoc, 'bg-[#FF7049]'],
              ].map(([label, count, value, dot]) => (
                <div key={label} className="flex items-baseline justify-between gap-3">
                  <dt className="flex items-center gap-2 text-sm text-[#A9C4B6]"><span className={`h-2.5 w-2.5 rounded-full ${dot}`} />{label} <span className="text-[#7FA091]">({count})</span></dt>
                  <dd className="text-lg font-semibold tabular-nums">{baht(value)}</dd>
                </div>
              ))}
            </dl>
            <a href="#monthly-trend" className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-[#8FD4B1] hover:underline">ดูแนวโน้มรายเดือน<ArrowRight className="h-4 w-4" /></a>
          </div>
        </div>
      </section>

      <LoadError error={loadError} onRetry={fetchDashboardData} loading={loading} />

      {isDemoMode && (
        <p role="status" className="flex items-start gap-2 rounded-xl border border-[#F3C3B2] bg-[#FFF3EE] px-4 py-3 text-sm text-[#7A2A10] dark:border-[#6B3322] dark:bg-[#2B1812] dark:text-[#FFB59E]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          ตัวเลขทั้งหน้านี้เป็นข้อมูลจำลองสำหรับทดลองระบบ กด "ดูข้อมูลจริง" เพื่อดูยอดจริงของบริษัท
        </p>
      )}

      <LowStockAlert />

      {/* ------------------------------------------------------------------------ */}
      {/* 2. ตัวกรองช่วงเวลา (ติดขอบบนเมื่อเลื่อน)                                     */}
      {/* ------------------------------------------------------------------------ */}
      <div className={`${PANEL} z-30 p-3 md:sticky md:top-0`}>
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[var(--surface-2)] p-1" role="group" aria-label="ช่วงเวลา">
            {[{ id: 'all', label: 'ทั้งหมด' }, ...periodPresets].map((preset) => (
              <button
                key={preset.id}
                type="button"
                aria-pressed={periodPreset === preset.id}
                onClick={() => handlePresetChange(preset.id)}
                className={`h-8 rounded-lg px-3 text-sm font-semibold transition-colors ${periodPreset === preset.id
                  ? 'bg-[#07382A] text-[#F5F4EC] dark:bg-[#8FD4B1] dark:text-[#06261B]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:w-[46rem]">
            <select aria-label="เลือกปี" className="erp-field" value={filterYear} onChange={(e) => { setFilterYear(e.target.value); setPeriodPreset('custom') }}>
              <option value="all">ทุกปี</option>
              {getAvailableAccountingYears(refYear).map((y) => (
                <option key={y} value={String(y)}>พ.ศ. {y + 543}{y === refYear ? ' (ปัจจุบัน)' : ''}</option>
              ))}
            </select>
            <select aria-label="เลือกเดือน" className="erp-field" value={filterMonth} onChange={(e) => { setFilterMonth(e.target.value); setPeriodPreset('custom') }}>
              <option value="all">ทุกเดือน</option>
              {THAI_MONTHS.map((m, idx) => <option key={m} value={String(idx + 1)}>{m}</option>)}
            </select>
            <input type="date" aria-label="ตั้งแต่วันที่" title="ตั้งแต่วันที่" className="erp-field dark:[color-scheme:dark]" value={customStartDate} onChange={(e) => { setCustomStartDate(e.target.value); setPeriodPreset('custom') }} />
            <input type="date" aria-label="ถึงวันที่" title="ถึงวันที่" className="erp-field dark:[color-scheme:dark]" value={customEndDate} onChange={(e) => { setCustomEndDate(e.target.value); setPeriodPreset('custom') }} />
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------------------ */}
      {/* 3. เงินที่ต้องตาม (ใหญ่) แล้วตามด้วยเงินเข้า เงินออก และสินค้าขายดี              */}
      {/* ------------------------------------------------------------------------ */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-6">
        <StatPanel className="lg:col-span-3" icon={Clock} title="ลูกหนี้ค้างรับ" note={`${arInvoicesCount} บิล`} value={totalArRemaining} size="text-3xl sm:text-4xl" to="/accounting/ar-aging" linkLabel="ดูอายุลูกหนี้">
          <SplitBar parts={[
            { label: 'ยังไม่ถึงกำหนด', value: arAging.current, text: `${baht(arAging.current)} บาท`, color: 'bg-[#2E8B62]' },
            { label: 'เกินกำหนด ต้องติดตาม', value: totalArRemaining - arAging.current, text: `${baht(totalArRemaining - arAging.current)} บาท`, color: 'bg-[#FF7049]', tone: totalArRemaining - arAging.current > 0 ? 'alert' : 'plain' },
          ]} />
        </StatPanel>

        <StatPanel className="lg:col-span-3" icon={AlertCircle} title="เจ้าหนี้ค้างจ่าย" note={`${apCount} บิล`} value={totalApRemaining} size="text-3xl sm:text-4xl" to="/accounting/ap-aging" linkLabel="ดูกำหนดจ่ายเจ้าหนี้">
          <SplitBar parts={[
            { label: 'ยังไม่ครบกำหนด', value: Math.max(apCount - apUrgentCount - apWarningCount, 0), text: `${Math.max(apCount - apUrgentCount - apWarningCount, 0)} บิล`, color: 'bg-[#2E8B62]' },
            { label: 'ครบกำหนดใน 7 วัน', value: apWarningCount, text: `${apWarningCount} บิล`, color: 'bg-[#E0A84A]' },
            { label: 'เกินกำหนด ต้องจ่ายทันที', value: apUrgentCount, text: `${apUrgentCount} บิล`, color: 'bg-[#FF7049]', tone: apUrgentCount > 0 ? 'alert' : 'plain' },
          ]} />
        </StatPanel>

        <StatPanel className="lg:col-span-2" icon={CheckCircle2} title="เก็บเงินได้แล้ว" note={`${collectionRate}%`} value={totalCollected} tone="good" size="text-2xl sm:text-3xl">
          <div className="h-2.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
            <div className="h-full rounded-full bg-[#2E8B62]" style={{ width: `${Math.min(Number(collectionRate), 100)}%` }} />
          </div>
          <p className="mt-2 text-sm text-[var(--text-muted)]">จากยอดเรียกเก็บ {baht(totalInvoiced)} บาท</p>
          <dl className="mt-4 space-y-2 text-sm">
            {[
              ['เก็บครบแล้ว', fullyCollectedCount],
              ['เก็บได้บางส่วน', partiallyCollectedCount],
              ['ยังเก็บไม่ครบ (รวมบางส่วน)', Math.max(filteredInvoices.length - fullyCollectedCount, 0)],
            ].map(([label, n]) => (
              <div key={label} className="flex justify-between gap-3"><dt className="text-[var(--text-muted)]">{label}</dt><dd className="font-semibold tabular-nums">{n} บิล</dd></div>
            ))}
          </dl>
        </StatPanel>

        <StatPanel className="lg:col-span-2" icon={CreditCard} title="จ่ายเงินออกแล้ว" note={`${filteredExpenses.length + filteredApList.filter((a) => Number(a.paid_amount || 0) > 0).length} รายการ`} value={totalPaymentsExecuted} size="text-2xl sm:text-3xl" href="#expense-dashboard" linkLabel="ดูค่าใช้จ่าย">
          <SplitBar parts={[
            { label: 'เจ้าหนี้และมัดจำ', value: apPaidAmount, text: baht(apPaidAmount), color: 'bg-[#07382A] dark:bg-[#8FD4B1]' },
            { label: 'ค่าใช้จ่ายและสำรองจ่าย', value: expensesPaidAmount, text: baht(expensesPaidAmount), color: 'bg-[#8FD4B1] dark:bg-[#2E8B62]' },
          ]} />
          <p className="mt-4 text-sm text-[var(--text-muted)]">โอน {paymentChannelStats.transferPct}% · เงินสด {paymentChannelStats.cashPct}% · เช็ค {paymentChannelStats.chequePct}%</p>
        </StatPanel>

        <StatPanel className="lg:col-span-2" icon={Package} title="ยอดขาย" note={`${salesByProduct.length} สินค้าและบริการ`} value={totalSalesAmount} size="text-2xl sm:text-3xl" href="#sales-by-product" linkLabel="ดูอันดับทั้งหมด">
          {salesByProduct.length === 0 ? <p className="text-sm text-[var(--text-muted)]">ไม่มียอดขายในช่วงที่เลือก</p> : (
            <ol className="space-y-3 text-sm">
              {salesByProduct.slice(0, 3).map((p) => (
                <li key={p.name}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="line-clamp-1 min-w-0" title={p.name}>{p.name}</span>
                    <span className="shrink-0 font-semibold tabular-nums">{baht(p.totalAmount)}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]"><div className="h-full rounded-full bg-[#2E8B62]" style={{ width: `${Math.min(Number(p.percent), 100)}%` }} /></div>
                </li>
              ))}
            </ol>
          )}
        </StatPanel>
      </div>

      {/* ------------------------------------------------------------------------ */}
      {/* 4. ภาพรวมแต่ละฝ่าย (กดเพื่อเข้าโมดูล)                                         */}
      {/* ------------------------------------------------------------------------ */}
      <nav aria-label="ภาพรวมแต่ละฝ่าย" className={`${PANEL} grid grid-cols-1 divide-y divide-[var(--border)] overflow-hidden sm:grid-cols-2 sm:divide-y-0 xl:grid-cols-4 xl:divide-x`}>
        {[
          { to: '/purchasing', icon: ShoppingCart, name: 'จัดซื้อ', value: purchasingStats.totalAmount, unit: 'มูลค่าใบสั่งซื้อ', note: `${purchasingStats.count} ใบ · รอส่งมอบ ${purchasingStats.openCount} ใบ` },
          { to: '/store', icon: Boxes, name: 'คลังสินค้า', value: storeStats.totalInventoryValue, unit: 'มูลค่าสต็อก', note: `${storeStats.itemCount} รายการ · ใกล้หมด ${storeStats.lowStockCount}`, alert: storeStats.lowStockCount > 0 },
          { to: '/projects', icon: Briefcase, name: 'โครงการ', value: projectStats.totalContract, unit: 'มูลค่าสัญญา', note: `กำลังดำเนินงาน ${projectStats.activeCount} จาก ${projectStats.totalCount}` },
          { to: '/accounting/journals', icon: BookOpen, name: 'บัญชี', value: totalRevenueDoc, unit: 'รายได้ตามเอกสาร', note: 'สมุดรายวันและภาษี' },
        ].map(({ to, icon: Icon, name, value, unit, note, alert }) => (
          <Link key={to} to={to} className="group p-5 transition-colors hover:bg-[var(--surface-2)]">
            <span className="flex items-center justify-between text-sm font-semibold">
              <span className="flex items-center gap-2"><Icon className="h-5 w-5 text-[var(--primary)]" />{name}</span>
              <ArrowRight className="h-4 w-4 text-[var(--text-muted)] transition-transform group-hover:translate-x-0.5" />
            </span>
            <span className="mt-3 block"><Money value={value} size="text-xl" /></span>
            <span className="mt-1.5 block text-sm text-[var(--text-muted)]">{unit}</span>
            <span className={`mt-1 block text-sm ${alert ? `font-semibold ${TONE.alert}` : 'text-[var(--text-muted)]'}`}>{note}</span>
          </Link>
        ))}
      </nav>

      {/* ------------------------------------------------------------------------ */}
      {/* 5. Section 1: ยอดขายตามสินค้าและบริการ (Sales by Product / Project Table)  */}
      {/* ------------------------------------------------------------------------ */}
      <div id="sales-by-product" className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[0_10px_28px_-16px_rgba(6,38,27,0.14)] scroll-mt-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--primary-hover)]">
              <Package className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
                ยอดขายตามสินค้าและบริการ
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                วิเคราะห์สัดส่วนรายได้และปริมาณการขายแยกตามประเภทสินค้า วัสดุอุปกรณ์ และงานบริการ
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap self-start sm:self-center shrink-0">
            {/* Toggle between Product View vs Project View */}
            <div className="flex items-center rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-sm font-bold shrink-0">
              <button
                type="button"
                onClick={() => setProductViewTab('products')}
                className={`rounded-lg px-3 py-1.5 transition cursor-pointer ${productViewTab === 'products'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
              >
                แยกตามสินค้า / วัสดุ ({salesByProduct.length})
              </button>
              <button
                type="button"
                onClick={() => setProductViewTab('projects')}
                className={`rounded-lg px-3 py-1.5 transition cursor-pointer ${productViewTab === 'projects'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
              >
                แยกตามโครงการ ({salesByProject.length})
              </button>
            </div>

            {/* ปุ่มย่อ / ขยาย ตาราง */}
            <button
              type="button"
              onClick={() => setSalesCollapsed(!salesCollapsed)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition cursor-pointer shadow-2xs"
              title={salesCollapsed ? 'ขยายตาราง' : 'ย่อตาราง'}
            >
              {salesCollapsed ? (
                <>
                  <ChevronDown className="h-3.5 w-3.5 text-amber-600" />
                  <span>ขยายตาราง</span>
                </>
              ) : (
                <>
                  <ChevronUp className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                  <span>ย่อตาราง</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* แผงควบคุม ค้นหา และ เลือกจำนวนบรรทัดที่ต้องการให้แสดง (Search & Row Limit Bar) */}
        {!salesCollapsed && (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1 pb-1">
            {/* Search Input Box with proper pl-10 to prevent icon overlapping */}
            <div className="relative flex-1 min-w-[240px]">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 pointer-events-none dark:text-slate-500" />
              <input
                type="text"
                value={salesSearch}
                onChange={(e) => setSalesSearch(e.target.value)}
                placeholder={productViewTab === 'products' ? 'ค้นหาชื่อสินค้า, วัสดุ, บริการ...' : 'ค้นหาชื่อโครงการ, รหัสโครงการ...'}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-10 pr-8 py-1.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-amber-500 focus:bg-white dark:focus:bg-slate-800 focus:outline-none transition shadow-2xs"
              />
              {salesSearch && (
                <button
                  type="button"
                  onClick={() => setSalesSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition cursor-pointer dark:text-slate-500"
                  title="ล้างคำค้นหา"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {/* Row Limit Selector (เลือกจำนวนบรรทัดที่ต้องการแสดง) */}
            <div className="flex items-center gap-1.5 text-sm shrink-0 self-end sm:self-center">
              <span className="text-slate-500 dark:text-slate-400 font-semibold text-xs">แสดง:</span>
              {[
                { id: '5', label: '5 บรรทัด' },
                { id: '10', label: '10 บรรทัด' },
                { id: '20', label: '20 บรรทัด' },
                { id: 'all', label: 'ทั้งหมด' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSalesLimit(opt.id)}
                  className={`rounded-lg px-2.5 py-1 text-sm font-semibold transition cursor-pointer ${
                    salesLimit === opt.id
                      ? 'bg-[var(--primary)] text-white shadow-2xs'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Product / Project Sales Table & Visual Bars */}
        {!salesCollapsed && (
          <div className="overflow-x-auto rounded-xl border border-slate-100 dark:border-slate-800">
            {productViewTab === 'products' ? (
              displayedSalesByProduct.length > 0 ? (
                <table className="w-full text-left text-sm min-w-[720px]">
                  <thead className="erp-thead">
                    <tr>
                      <th className="py-2 px-3 w-14 text-center">อันดับ</th>
                      <th className="py-2 px-3">รายการสินค้า / บริการ</th>
                      <th className="py-2 px-3 text-right">จำนวน</th>
                      <th className="py-2 px-3 text-center">หน่วย</th>
                      <th className="py-2 px-3 text-right">มูลค่ายอดขายรวม (บาท)</th>
                      <th className="py-2 px-3 w-48 text-right">สัดส่วนยอดขาย (%)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50 dark:divide-slate-800 bg-white dark:bg-slate-900">
                    {displayedSalesByProduct.map((p) => (
                      <tr key={p.name} className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition">
                        <td className="py-1.5 px-3 text-center">
                          <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-sm font-semibold ${p.rank === 1 ? 'bg-[#07382A] text-[#F5F4EC] dark:bg-[#8FD4B1] dark:text-[#06261B]' : 'bg-[var(--surface-2)] text-[var(--text-muted)]'}`}>{p.rank}
                          </span>
                        </td>
                        <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100 break-words leading-snug max-w-md" title={p.name}>
                          {p.name}
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums font-mono font-medium text-slate-700 dark:text-slate-300">
                          {Number(p.totalQty).toLocaleString('th-TH')}
                        </td>
                        <td className="py-1.5 px-3 text-center text-slate-500 dark:text-slate-400 font-medium">
                          {p.unit}
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums font-mono font-bold text-slate-900 dark:text-slate-100">
                          {baht(p.totalAmount)}
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums">
                          <div className="flex items-center justify-end gap-2">
                            <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <div
                                className="h-full rounded-full bg-[#2E8B62]"
                                style={{ width: `${p.percent}%` }}
                              />
                            </div>
                            <span className="font-mono font-bold text-slate-700 dark:text-slate-300 w-12 text-right">{p.percent}%</span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="py-12 text-center text-slate-400 text-sm space-y-2 dark:text-slate-500">
                  <p>ไม่พบข้อมูลยอดขายตามสินค้าที่ตรงกับคำค้นหา "{salesSearch}"</p>
                  {salesSearch && (
                    <button
                      type="button"
                      onClick={() => setSalesSearch('')}
                      className="text-sm font-semibold text-amber-700 hover:underline cursor-pointer"
                    >
                      ล้างคำค้นหา
                    </button>
                  )}
                </div>
              )
            ) : (
              /* By Project */
              displayedSalesByProject.length > 0 ? (
                <table className="w-full text-left text-sm min-w-[720px]">
                  <thead className="erp-thead">
                    <tr>
                      <th className="py-2 px-3 w-14 text-center">อันดับ</th>
                      <th className="py-2 px-3">ชื่อโครงการ / สัญญา</th>
                      <th className="py-2 px-3 text-center">รหัส</th>
                      <th className="py-2 px-3 text-center">จำนวนบิล</th>
                      <th className="py-2 px-3 text-right">มูลค่ายอดขายรวม (บาท)</th>
                      <th className="py-2 px-3 w-48 text-right">สัดส่วนยอดขาย (%)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50 dark:divide-slate-800 bg-white dark:bg-slate-900">
                    {displayedSalesByProject.map((p) => (
                      <tr key={p.name} className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition" {...rowClick(p.projectId && (() => navigate(`/projects/${p.projectId}`)))}>
                        <td className="py-1.5 px-3 text-center">
                          <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-sm font-semibold ${p.rank === 1 ? 'bg-[#07382A] text-[#F5F4EC] dark:bg-[#8FD4B1] dark:text-[#06261B]' : 'bg-[var(--surface-2)] text-[var(--text-muted)]'}`}>{p.rank}
                          </span>
                        </td>
                        <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100 break-words leading-snug max-w-md" title={p.name}>
                          {p.name}
                        </td>
                        <td className="py-1.5 px-3 text-center font-mono text-slate-500 dark:text-slate-400 font-medium">
                          {p.code}
                        </td>
                        <td className="py-1.5 px-3 text-center font-medium text-slate-700 dark:text-slate-300">
                          {p.count} งวด
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums font-mono font-bold text-slate-900 dark:text-slate-100">
                          {baht(p.totalAmount)}
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums">
                          <div className="flex items-center justify-end gap-2">
                            <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <div
                                className="h-full rounded-full bg-[#2E8B62]"
                                style={{ width: `${p.percent}%` }}
                              />
                            </div>
                            <span className="font-mono font-bold text-slate-700 dark:text-slate-300 w-12 text-right">{p.percent}%</span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="py-12 text-center text-slate-400 text-sm space-y-2 dark:text-slate-500">
                  <p>ไม่พบข้อมูลยอดขายตามโครงการที่ตรงกับคำค้นหา "{salesSearch}"</p>
                  {salesSearch && (
                    <button
                      type="button"
                      onClick={() => setSalesSearch('')}
                      className="text-sm font-semibold text-blue-700 hover:underline cursor-pointer"
                    >
                      ล้างคำค้นหา
                    </button>
                  )}
                </div>
              )
            )}
          </div>
        )}
      </div>

      {/* ------------------------------------------------------------------------ */}
      {/* 6. Section 2: รายได้และค่าใช้จ่ายตามเอกสาร (Revenue & Expenses by Doc) - อยู่เดี่ยวเต็มความกว้าง */}
      {/* ------------------------------------------------------------------------ */}
      <div id="monthly-trend" className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[0_10px_28px_-16px_rgba(6,38,27,0.14)] space-y-6 scroll-mt-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--primary-hover)]">
              <BarChart3 className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                รายได้และค่าใช้จ่ายรายเดือน
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                เปรียบเทียบผลประกอบการกระแสเงินสดและสัดส่วนต้นทุนจากเอกสารจริงตลอด 12 เดือน
              </p>
            </div>
          </div>

          <div className="text-sm font-bold text-slate-600 dark:text-slate-300 shrink-0 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-1.5 rounded-lg">
            ประจำปี พ.ศ. {monthlyTrend.targetYear + 543} ({monthlyTrend.targetYear})
          </div>
        </div>

        {/* Visual SVG Bar Chart for 12 Months (เปรียบเทียบ รายได้ vs ค้างรับ vs ค่าใช้จ่าย) - กราฟเต็มจอ สบายตา */}
        <div className="rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 p-4">
          <div className="flex items-center justify-between text-sm font-bold text-slate-700 dark:text-slate-300 mb-3 flex-wrap gap-2">
            <span>หน่วย: บาท</span>
            <div className="flex items-center gap-3 text-xs flex-wrap">
              <span className="flex items-center gap-1.5 font-semibold">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#07382A] dark:bg-[#3BB273]" /> รายได้
              </span>
              <button
                type="button"
                onClick={() => setShowReceivablesInChart(!showReceivablesInChart)}
                className={`flex items-center gap-1.5 font-semibold transition px-2 py-0.5 rounded-lg cursor-pointer ${showReceivablesInChart
                  ? 'border border-[var(--border)] bg-[var(--surface)]'
                  : 'text-slate-400 hover:text-slate-600 line-through dark:text-slate-500'
                  }`}
                title="คลิกเพื่อเปิด/ปิดแท่งค้างรับ"
              >
                <span className={`h-2.5 w-2.5 rounded-sm ${showReceivablesInChart ? 'bg-[#8FD4B1]' : 'bg-slate-300'}`} />
                <span>ค้างรับ</span>
              </button>
              <span className="flex items-center gap-1.5 font-semibold">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#FF7049]" /> ต้นทุนและค่าใช้จ่าย
              </span>
            </div>
          </div>

          <div className="h-56 w-full flex items-end justify-between gap-1 sm:gap-3 border-b border-slate-200 dark:border-slate-700 pb-2 pt-4 px-2">
            {monthlyTrend.months.map((m) => {
              const revHeight = (m.revenue / monthlyTrend.maxVal) * 100
              const recHeight = (m.receivable / monthlyTrend.maxVal) * 100
              const expHeight = (m.expense / monthlyTrend.maxVal) * 100

              return (
                <div key={m.monthIndex} className="flex-1 flex flex-col items-center h-full justify-end group relative">
                  {/* Tooltip on hover */}
                  <div className="absolute -top-16 z-20 hidden group-hover:flex flex-col items-start bg-slate-900 text-white text-xs rounded-lg px-2.5 py-1.5 shadow-xl pointer-events-none whitespace-nowrap">
                    <span className="font-bold border-b border-slate-700 pb-0.5 mb-0.5 w-full">{m.monthName}</span>
                    <span className="text-emerald-300">รายได้: {baht(m.revenue)} บ.</span>
                    <span className="text-amber-300">ค้างรับ: {baht(m.receivable)} บ.</span>
                    <span className="text-rose-300">ต้นทุนและค่าใช้จ่าย: {baht(m.expense)} บ.</span>
                  </div>

                  <div className="w-full flex items-end justify-center gap-1 sm:gap-1.5 h-44">
                    {/* Revenue Bar */}
                    <div
                      className="flex-1 max-w-[16px] bg-[#07382A] dark:bg-[#3BB273] rounded-t transition-all duration-300 hover:brightness-110"
                      style={{ height: `${Math.max(revHeight, 2)}%` }}
                      title={`รายได้: ${baht(m.revenue)} บ.`}
                    />
                    {/* Receivable Bar */}
                    {showReceivablesInChart && (
                      <div
                        className="flex-1 max-w-[16px] bg-[#8FD4B1] rounded-t transition-all duration-300 hover:brightness-110"
                        style={{ height: `${Math.max(recHeight, 2)}%` }}
                        title={`ยอดค้างรับ: ${baht(m.receivable)} บ.`}
                      />
                    )}
                    {/* Expense Bar */}
                    <div
                      className="flex-1 max-w-[16px] bg-[#FF7049] rounded-t transition-all duration-300 hover:brightness-110"
                      style={{ height: `${Math.max(expHeight, 2)}%` }}
                      title={`ต้นทุนและค่าใช้จ่าย: ${baht(m.expense)} บ.`}
                    />
                  </div>
                  <span className="text-xs text-slate-600 dark:text-slate-400 mt-2 font-bold">
                    {m.shortName}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------------------ */}
      {/* 6.5 Expense Dashboard (แดชบอร์ดสรุปผลค่าใช้จ่าย, แนวโน้ม, แจ้งเตือน และทรัพย์สิน) */}
      {/* ------------------------------------------------------------------------ */}
      <ExpenseDashboardSection
        expenses={filteredExpenses}
        allExpenses={expenses}
        apList={filteredApList}
        taxRecords={filteredTaxRecords}
        projects={projects}
        referenceDate={getDashboardAgingReferenceDate(isDemoMode)}
        trendYear={filterYear !== 'all' ? Number(filterYear) : (isDemoMode ? 2026 : new Date().getFullYear())}
      />

      {/* ------------------------------------------------------------------------ */}
      {/* 7. เอกสารล่าสุดในระบบ (Cross-Department Recent Documents Trace - อยู่เดี่ยวเต็มความกว้าง) */}
      {/* ------------------------------------------------------------------------ */}
      <div id="recent-documents" className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[0_10px_28px_-16px_rgba(6,38,27,0.14)] space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--primary-hover)]">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base">
                เอกสารล่าสุด
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                ติดตามการเคลื่อนไหวของเอกสารข้ามฝ่าย (ใบแจ้งหนี้, ใบสำคัญจ่าย, ใบสั่งซื้อ, เจ้าหนี้การค้า)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 self-start sm:self-center shrink-0">
            <span className="text-xs font-semibold px-3 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
              {recentDocuments.length} รายการ
            </span>

            {/* ปุ่มย่อ / ขยาย รายการเอกสาร */}
            <button
              type="button"
              onClick={() => setRecentDocCollapsed(!recentDocCollapsed)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition cursor-pointer shadow-2xs"
              title={recentDocCollapsed ? 'ขยายรายการ' : 'ย่อรายการ'}
            >
              {recentDocCollapsed ? (
                <>
                  <ChevronDown className="h-3.5 w-3.5 text-sky-600" />
                  <span>ขยายรายการ</span>
                </>
              ) : (
                <>
                  <ChevronUp className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                  <span>ย่อรายการ</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Search Bar, Row Limit, & Subtabs for Documents Feed (ตัวกรอง, ค้นหา, และเลือกจำนวนบรรทัด) */}
        {!recentDocCollapsed && (
          <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
            {/* Subtabs for Documents Feed */}
            <div className="flex items-center gap-1.5 text-sm font-bold flex-wrap">
              <button
                type="button"
                onClick={() => setRecentDocTab('all')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${recentDocTab === 'all' ? 'bg-[var(--primary)] text-white shadow-xs' : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'}`}
              >
                ทั้งหมด
              </button>
              <button
                type="button"
                onClick={() => setRecentDocTab('revenue')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${recentDocTab === 'revenue' ? 'bg-[var(--primary)] text-white shadow-xs' : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100'}`}
              >
                รายได้ (INV)
              </button>
              <button
                type="button"
                onClick={() => setRecentDocTab('receivables')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1.5 ${recentDocTab === 'receivables'
                  ? 'bg-[var(--primary)] text-white shadow-xs'
                  : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100'
                  }`}
              >
                <span>ค้างรับ (AR)</span>
                {arInvoicesCount > 0 && (
                  <span className={`px-1.5 py-0.2 rounded-full text-xs font-black ${recentDocTab === 'receivables' ? 'bg-white text-amber-800 dark:bg-slate-900' : 'bg-amber-200 text-amber-900'
                    }`}>
                    {arInvoicesCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setRecentDocTab('expenses')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${recentDocTab === 'expenses' ? 'bg-rose-700 text-white shadow-xs' : 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 hover:bg-rose-100'}`}
              >
                รายจ่าย (EXP)
              </button>
              <button
                type="button"
                onClick={() => setRecentDocTab('purchasing')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${recentDocTab === 'purchasing' ? 'bg-[var(--primary)] text-white shadow-xs' : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100'}`}
              >
                จัดซื้อ (PO)
              </button>
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              {/* Search Box in Recent Documents with proper pl-10 (Fix icon overlap) */}
              <div className="relative flex-1 sm:w-64 min-w-[200px]">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 pointer-events-none dark:text-slate-500" />
                <input
                  type="text"
                  value={recentDocSearch}
                  onChange={(e) => setRecentDocSearch(e.target.value)}
                  placeholder="ค้นหาเลขที่บิล, คู่ค้า, โครงการ..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-10 pr-8 py-1.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white dark:focus:bg-slate-800 focus:outline-none transition shadow-2xs"
                />
                {recentDocSearch && (
                  <button
                    type="button"
                    onClick={() => setRecentDocSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition cursor-pointer dark:text-slate-500"
                    title="ล้างคำค้นหา"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              {/* Row Limit Selector (เลือกจำนวนบรรทัดที่ต้องการแสดง) */}
              {recentDocuments.length > 5 && (
                <div className="flex items-center gap-1.5 text-sm shrink-0">
                  <span className="text-slate-500 dark:text-slate-400 font-semibold text-xs">แสดง:</span>
                  {[
                    { id: '5', label: '5 รายการ' },
                    { id: '10', label: '10 รายการ' },
                    { id: '20', label: '20 รายการ' },
                    { id: 'all', label: 'ทั้งหมด' },
                  ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setRecentDocLimit(opt.id)}
                    className={`rounded-lg px-2.5 py-1 text-sm font-semibold transition cursor-pointer ${
                      recentDocLimit === opt.id
                        ? 'bg-[var(--primary)] text-white shadow-2xs'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Spacious 2-Column Responsive Feed Cards - ข้อความอ่านได้ต่อเนื่อง ไม่ถูกตัด ไม่เบียด */}
        {!recentDocCollapsed && (
          displayedRecentDocs.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {displayedRecentDocs.map((doc, idx) => (
                <div
                  key={`${doc.type}-${doc.id}-${idx}`}
                  className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-sky-300 dark:hover:border-sky-600 hover:shadow-xs transition flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`rounded-lg px-2 py-0.5 text-sm font-black shrink-0 ${doc.type === 'INV' ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800' :
                          doc.type === 'EXP' ? 'bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800' :
                            doc.type === 'PO' ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800' : 'bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                          }`}>
                          {doc.type}
                        </span>
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">{doc.docNo}</span>
                      </div>
                      <span className="text-sm text-slate-400 dark:text-slate-500 font-mono shrink-0">{doc.date}</span>
                    </div>

                    {/* Party Name - ข้อความอ่านได้ต่อเนื่อง ไม่ truncate */}
                    <div className="mt-2 text-sm font-bold text-slate-900 dark:text-slate-100 break-words leading-snug" title={doc.party}>
                      {doc.party}
                    </div>

                    {/* Project / Description - ข้อความอ่านได้ต่อเนื่อง */}
                    <div className="text-sm text-slate-600 dark:text-slate-400 mt-1 break-words leading-relaxed" title={doc.project}>
                      {doc.project}
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-2.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${doc.statusColor}`}>
                        {doc.statusText}
                      </span>
                      {doc.type === 'INV' && doc.remainingAmount > 0 && (
                        <span className="text-amber-900 dark:text-amber-300 font-mono text-xs font-semibold">
                          ค้างรับ {baht(doc.remainingAmount)} บ.
                        </span>
                      )}
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">
                        {baht(doc.amount)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">บ.</span>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-12 text-center text-slate-400 text-sm space-y-2 border border-dashed rounded-xl dark:text-slate-500">
              <p>ไม่พบเอกสารที่ตรงกับคำค้นหา "{recentDocSearch}"</p>
              {recentDocSearch && (
                <button
                  type="button"
                  onClick={() => setRecentDocSearch('')}
                  className="text-sm font-semibold text-sky-700 hover:underline cursor-pointer"
                >
                  ล้างคำค้นหา
                </button>
              )}
            </div>
          )
        )}
      </div>

      {/* ------------------------------------------------------------------------ */}
      {/* 7. Section 3: AR & AP Aging Breakdown (วิเคราะห์อายุลูกหนี้ & หนี้เจ้าหนี้) */}
      {/* ------------------------------------------------------------------------ */}
      <div className={`grid grid-cols-1 gap-6 ${apLimit === '5' ? 'lg:grid-cols-2' : ''}`}>
        {/* Left: AR Aging Detail Card */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[0_10px_28px_-16px_rgba(6,38,27,0.14)]">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-700">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--primary-hover)]">
                <Clock className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm dark:text-slate-100">การกระจายอายุลูกหนี้ค้างรับ</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">ยอดค้างรับทั้งหมด {baht(totalArRemaining)} บาท</p>
              </div>
            </div>
            <Link to="/accounting/ar-aging" className="text-sm font-bold text-amber-700 hover:underline flex items-center gap-1">
              <span>รายงานฉบับเต็ม</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>

          <div className="mt-4 space-y-3">
            {[
              { label: 'ยังไม่ถึงกำหนดชำระ (Current)', amount: arAging.current, color: 'bg-emerald-500' },
              { label: 'เกินกำหนด 1 - 30 วัน', amount: arAging.days1_30, color: 'bg-amber-400' },
              { label: 'เกินกำหนด 31 - 60 วัน', amount: arAging.days31_60, color: 'bg-amber-500' },
              { label: 'เกินกำหนด 61 - 90 วัน', amount: arAging.days61_90, color: 'bg-orange-500' },
              { label: 'เกินกำหนดมากกว่า 90 วัน (ค้างนาน)', amount: arAging.over90, color: 'bg-rose-500' },
            ].map((b) => {
              const pct = totalArRemaining > 0 ? ((b.amount / totalArRemaining) * 100).toFixed(1) : 0
              return (
                <div key={b.label}>
                  <div className="flex items-center justify-between text-sm mb-1">
                    <span className="font-medium text-slate-700 dark:text-slate-300">{b.label}</span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100">{baht(b.amount)} บ.</span>
                      <span className="text-xs text-slate-400 font-mono w-10 text-right dark:text-slate-500">({pct}%)</span>
                    </div>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div className={`h-full ${b.color} transition-all duration-300`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* Right: AP Urgency & Vendor Creditors Detail */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[0_10px_28px_-16px_rgba(6,38,27,0.14)]">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-3 dark:border-slate-700">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--primary-hover)]">
                <AlertCircle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm dark:text-slate-100">การกระจายสถานะหนี้เจ้าหนี้การค้า</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">ยอดค้างจ่ายทั้งหมด {baht(totalApRemaining)} บาท</p>
              </div>
            </div>
            <div className="flex items-center gap-3 flex-wrap">
              {filteredApList.length > 5 && (
                <div className="flex items-center gap-1 text-sm">
                  <span className="text-slate-500 font-semibold text-xs dark:text-slate-400">แสดง:</span>
                  {[
                    { id: '5', label: '5 รายการ' },
                    { id: '10', label: '10 รายการ' },
                    { id: '20', label: '20 รายการ' },
                    { id: 'all', label: 'ทั้งหมด' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setApLimit(opt.id)}
                      className={`rounded-md px-2 py-1 text-xs font-semibold transition cursor-pointer ${
                        apLimit === opt.id
                          ? 'bg-rose-600 text-white shadow-xs'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:text-slate-400 dark:bg-slate-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
              <Link to="/accounting/ap-aging" className="text-sm font-bold text-rose-700 hover:underline flex items-center gap-1 shrink-0">
                <span>รายงานฉบับเต็ม</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            {(apLimit === 'all' ? filteredApList : filteredApList.slice(0, Number(apLimit))).map((ap) => (
              <div key={ap.id} className="flex items-center justify-between rounded-xl border border-slate-100 p-3 hover:bg-slate-50 transition dark:border-slate-700">
                <div className="min-w-0 pr-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-sm text-slate-900 break-words leading-snug dark:text-slate-100">{ap.vendor_name}</span>
                    <span className={`rounded-full px-2 py-0.2 text-[11px] font-bold shrink-0 ${ap.alert_level === 'urgent' ? 'bg-rose-100 text-rose-800' :
                      ap.alert_level === 'warning' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                      }`}>
                      {ap.alert_level === 'urgent' ? 'เกินกำหนด' : ap.alert_level === 'warning' ? 'เตือน' : 'ปกติ'}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 break-words leading-relaxed dark:text-slate-400">
                    เลขที่บิล: {ap.invoice_no || ap.ap_no} • ครบกำหนด: {ap.due_date}
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="font-mono font-bold text-sm text-rose-700">{baht(ap.remaining_amount)} บ.</div>
                  <div className="text-xs text-slate-400 dark:text-slate-500">จากยอด {baht(ap.total_debt)} บ.</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------------------ */}
      {/* 8. Quick Navigation to Specialized Departments & Accounting Modules        */}
      {/* ------------------------------------------------------------------------ */}
      <nav aria-label="ทางลัด" className="flex flex-col gap-4 rounded-2xl bg-[#06261B] p-6 text-[#F5F4EC] md:flex-row md:items-center md:justify-between">
        <h3 className="text-base font-semibold">ไปตรวจเอกสารต่อ</h3>
        <div className="flex flex-wrap gap-2">
          {[['/purchasing', 'จัดซื้อ'], ['/store', 'คลังสินค้า'], ['/projects', 'โครงการ'], ['/accounting/journals', 'สมุดรายวัน'], ['/accounting/expenses', 'ค่าใช้จ่าย'], ['/accounting/tax-reports', 'ภาษี ภ.พ.30']].map(([to, label]) => (
            <Link key={to} to={to} className="rounded-lg border border-[#2B5F4B] px-4 py-2 text-sm font-semibold transition-colors hover:bg-[#0E4A35]">{label}</Link>
          ))}
        </div>
      </nav>
    </div>
  )
}
