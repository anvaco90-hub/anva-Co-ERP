import { useState, useEffect, useMemo } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import { createDefaultAccountingDateFilter, matchesAccountingDateFilter } from '../../lib/accountingDateFilter'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import {
  fetchUnifiedCustomers,
  buildEntityLookupMap,
  ensureLegacyCustomerId,
  ensureContactIdForEntity,
} from '../../lib/contactsSync'
import { formatBaht, formatThaiDate, calculateAging, exportToCSV } from '../../lib/accounting'
import { isCancelledStatus } from '../../lib/projectFinancials'
import {
  Users, Calendar, Filter, Search, Download, Plus, RefreshCw, FileText,
  AlertCircle, CheckCircle2, ChevronRight, Check, X, Building2, Eye, Printer, ExternalLink, Receipt
} from 'lucide-react'
import CreditNoteModal from '../../components/accounting/CreditNoteModal'
import SearchableSelect from '../../components/SearchableSelect'
import { useAuth } from '../../context/AuthContext'
import { requireWrite } from '../../lib/permissions'

export default function ArAgingPage() {
  const { profile } = useAuth()
  const outletCtx = useOutletContext() || {}
  const [localDateFilter, setLocalDateFilter] = useState(createDefaultAccountingDateFilter)
  const dateFilter = outletCtx.dateFilter || localDateFilter
  const setDateFilter = outletCtx.setDateFilter || setLocalDateFilter

  const today = new Date().toISOString().slice(0, 10)

  // Filters
  const [asOfDate, setAsOfDate] = useState(today)
  const [agingMethod, setAgingMethod] = useState('due_date') // 'due_date' | 'doc_date'
  const [selectedCustomerId, setSelectedCustomerId] = useState('ALL')
  const [invoiceViewMode, setInvoiceViewMode] = useState('outstanding') // 'outstanding' | 'all' | 'paid'
  const [cnFilter, setCnFilter] = useState('all') // 'all' | 'no_cn' | 'with_cn'
  const [showInvoicesOnly, setShowInvoicesOnly] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')

  // Data
  const [invoices, setInvoices] = useState([])
  const [customers, setCustomers] = useState([])
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [showOpeningModal, setShowOpeningModal] = useState(false)
  const [showInvoiceModal, setShowInvoiceModal] = useState(false)
  const [showCreditNoteModal, setShowCreditNoteModal] = useState(false)
  const [targetCnReceipt, setTargetCnReceipt] = useState(null)
  const [toastMsg, setToastMsg] = useState({ text: '', type: '' })
  const [selectedArDetail, setSelectedArDetail] = useState(null)

  const loadData = async () => {
    setLoading(true)
    try {
      const [invRes, custRes, prjRes] = await Promise.all([
        fetchAll(() => supabase
          .from('sales_invoices')
          .select('*, projects(id, project_code, project_name)')
          .order('issue_date', { ascending: false })
          .order('created_at', { ascending: false })),
        fetchUnifiedCustomers().catch(() => []),
        supabase
          .from('projects')
          .select('id, project_code, project_name')
          .order('project_code'),
        supabase
          .from('credit_notes')
          .select('id, cn_no, invoice_id, quotation_id, total_amount, subtotal, vat_amount, issue_date, reason, mode, return_scope, refund_method')
          .then((res) => (res.error ? [] : res.data || []))
          .catch(() => []),
        supabase
          .from('tax_receipts')
          .select('*')
          .neq('status', 'ยกเลิก')
          .then((res) => (res.error ? [] : res.data || [])),
      ]).then(async ([rawInvRes, unifiedCusts, rawPrjRes, cnList, invList]) => {
        // CN is issued only from an active INV (spec 6.5); one active INV per BL
        const activeInvByBilling = new Map((invList || []).map((r) => [r.billing_id, r]))
        const custList = unifiedCusts || []
        const custMap = buildEntityLookupMap(custList)
        const cnMap = new Map()
        ;(cnList || []).forEach((cn) => {
          if (cn.invoice_id && !cnMap.has(cn.invoice_id) && !isCancelledStatus(cn.status)) {
            cnMap.set(cn.invoice_id, cn)
          }
        })

        // ดึงรายการสินค้าที่ขายจาก quotation_items และ sales_invoice_items สำหรับใบแจ้งหนี้ที่ไม่ได้ผูก QT
        const rawInvs = rawInvRes?.data || []
        const qtIds = [...new Set(rawInvs.map((inv) => inv.quotation_id).filter(Boolean))]
        const noQtInvIds = [...new Set(rawInvs.filter((inv) => !inv.quotation_id).map((inv) => inv.id).filter(Boolean))]
        const itemsByQtId = new Map()
        const itemsByBlId = new Map()
        const [qtItemsRes, blItemsRes] = await Promise.all([
          qtIds.length > 0
            ? supabase
                .from('quotation_items')
                .select('id, quotation_id, item_name, description, quantity, unit, unit_price, total_amount')
                .in('quotation_id', qtIds)
                .order('id', { ascending: true })
            : Promise.resolve({ data: [] }),
          noQtInvIds.length > 0
            ? supabase
                .from('sales_invoice_items')
                .select('id, billing_id, item_name, description, quantity, unit, unit_price, total_amount')
                .in('billing_id', noQtInvIds)
                .order('seq', { ascending: true })
                .then((r) => (r.error ? { data: [] } : r))
                .catch(() => ({ data: [] }))
            : Promise.resolve({ data: [] }),
        ])
        ;(qtItemsRes?.data || []).forEach((it) => {
          if (!itemsByQtId.has(it.quotation_id)) itemsByQtId.set(it.quotation_id, [])
          itemsByQtId.get(it.quotation_id).push(it)
        })
        ;(blItemsRes?.data || []).forEach((it) => {
          if (!itemsByBlId.has(it.billing_id)) itemsByBlId.set(it.billing_id, [])
          itemsByBlId.get(it.billing_id).push(it)
        })

        const enriched = rawInvs.map((inv) => {
          const matched =
            custMap.get(inv.customer_id) ||
            custMap.get(inv.contact_id) ||
            null
          const matchedCn = cnMap.get(inv.id) || null
          const noteMatch = inv.notes?.match(/ออกใบลดหนี้\s+([A-Za-z0-9-]+)/)
          const hasCn =
            Boolean(matchedCn) ||
            inv.status === 'ลดหนี้ครบถ้วน' ||
            Boolean(inv.notes && inv.notes.includes('ออกใบลดหนี้'))
          return {
            ...inv,
            customer_id: inv.customer_id || matched?.id || null,
            customers: matched
              ? { ...matched, company_name: matched.name }
              : inv.customers || null,
            items: itemsByQtId.get(inv.quotation_id) || itemsByBlId.get(inv.id) || [],
            activeInv: activeInvByBilling.get(inv.id) || null,
            hasCn,
            cnNo: matchedCn?.cn_no || (noteMatch ? noteMatch[1] : null),
            cnAmount: matchedCn ? Number(matchedCn.total_amount || 0) : 0,
            cnSubtotal: matchedCn ? Number(matchedCn.subtotal || 0) : 0,
            cnVatAmount: matchedCn ? Number(matchedCn.vat_amount || 0) : 0,
            cnIssueDate: matchedCn?.issue_date || null,
            cnRefundMethod: matchedCn?.refund_method || null,
            cnMode: matchedCn?.mode || null,
            cnReason: matchedCn?.reason || null,
          }
        })
        return [
          { ...rawInvRes, data: enriched },
          { data: custList, error: null },
          rawPrjRes,
        ]
      })

      setInvoices(invRes.data || [])
      setCustomers(custRes.data || [])
      setProjects(prjRes?.data || [])
    } catch (err) {
      console.error('Error loading AR aging data:', err)
      setToastMsg({ text: 'ไม่สามารถโหลดข้อมูลลูกหนี้ได้', type: 'error' })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  // Base filtered invoices (before CN filter) so we can show accurate CN counts
  const baseScopedInvoices = useMemo(() => {
    return invoices.filter((inv) => {
      if (invoiceViewMode === 'outstanding') {
        if (inv.status === 'ยกเลิก' || inv.status === 'เก็บเงินแล้ว') return false
      } else if (invoiceViewMode === 'paid') {
        if (inv.status !== 'เก็บเงินแล้ว') return false
      }
      const docDate = agingMethod === 'due_date' ? (inv.due_date || inv.issue_date) : inv.issue_date
      if (!matchesAccountingDateFilter(docDate, dateFilter)) return false
      if (selectedCustomerId !== 'ALL' && inv.customer_id !== selectedCustomerId) return false
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase()
        const matchNo = (inv.invoice_no || '').toLowerCase().includes(q)
        const matchCust = (inv.customers?.company_name || '').toLowerCase().includes(q)
        const matchPrj = (inv.projects?.project_code || '').toLowerCase().includes(q)
        if (!matchNo && !matchCust && !matchPrj) return false
      }
      return true
    })
  }, [invoices, invoiceViewMode, selectedCustomerId, searchQuery, agingMethod, dateFilter])

  const viewCounts = useMemo(() => {
    const outstanding = invoices.filter((i) => i.status !== 'ยกเลิก' && i.status !== 'เก็บเงินแล้ว').length
    const paid = invoices.filter((i) => i.status === 'เก็บเงินแล้ว').length
    return { outstanding, paid, all: invoices.length }
  }, [invoices])

  const cnCounts = useMemo(() => {
    const withCn = baseScopedInvoices.filter((inv) => inv.hasCn).length
    return {
      all: baseScopedInvoices.length,
      no_cn: baseScopedInvoices.length - withCn,
      with_cn: withCn,
    }
  }, [baseScopedInvoices])

  // Process invoices and calculate aging buckets
  const agingRows = useMemo(() => {
    return baseScopedInvoices
      .filter((inv) => {
        if (cnFilter === 'with_cn') return inv.hasCn
        if (cnFilter === 'no_cn') return !inv.hasCn
        return true
      })
      .map((inv) => {
        const outstanding = Number(inv.remaining_amount ?? inv.total_amount ?? 0)
        const targetDate = agingMethod === 'due_date' ? (inv.due_date || inv.issue_date) : inv.issue_date
        const { diffDays, bucket } = calculateAging(targetDate, asOfDate)

        return {
          id: inv.id,
          invoice_no: inv.invoice_no,
          status: inv.status,
          issue_date: inv.issue_date,
          due_date: inv.due_date,
          customer_name: inv.customers?.company_name || 'ลูกค้าทั่วไป',
          customer_tax_id: inv.customers?.tax_id || '-',
          project_id: inv.project_id || inv.projects?.id || null,
          project_code: inv.projects?.project_code || '-',
          project_name: inv.projects?.project_name || null,
          quotation_id: inv.quotation_id || null,
          items: inv.items || [],
          is_opening_balance: inv.is_opening_balance,
          activeInv: inv.activeInv || null,
          hasCn: Boolean(inv.hasCn),
          cnNo: inv.cnNo || null,
          cnAmount: Number(inv.cnAmount || 0),
          cnSubtotal: Number(inv.cnSubtotal || 0),
          cnVatAmount: Number(inv.cnVatAmount || 0),
          cnIssueDate: inv.cnIssueDate || null,
          cnRefundMethod: inv.cnRefundMethod || null,
          cnMode: inv.cnMode || null,
          cnReason: inv.cnReason || null,
          total_amount: Number(inv.total_amount || 0),
          paid_amount: Number(inv.paid_amount || 0),
          outstanding,
          diffDays,
          bucket,
          current: bucket === 'current' ? outstanding : 0,
          d1_30: bucket === '1-30' ? outstanding : 0,
          d31_60: bucket === '31-60' ? outstanding : 0,
          d61_90: bucket === '61-90' ? outstanding : 0,
          over90: bucket === 'over90' ? outstanding : 0,
        }
      })
  }, [baseScopedInvoices, cnFilter, agingMethod, asOfDate])

  // Aggregate totals
  const totals = useMemo(() => {
    return agingRows.reduce(
      (acc, row) => ({
        current: acc.current + row.current,
        d1_30: acc.d1_30 + row.d1_30,
        d31_60: acc.d31_60 + row.d31_60,
        d61_90: acc.d61_90 + row.d61_90,
        over90: acc.over90 + row.over90,
        outstanding: acc.outstanding + row.outstanding,
      }),
      { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, over90: 0, outstanding: 0 }
    )
  }, [agingRows])

  // Export to Excel / CSV
  const handleExportCSV = () => {
    const headers = [
      'เลขที่เอกสาร',
      'วันที่เอกสาร',
      'วันครบกำหนด',
      'ชื่อลูกค้า',
      'โครงการ',
      'ยอดหนี้รวม',
      'เกินกำหนด (วัน)',
      'ยังไม่ครบกำหนด',
      'เกิน 1-30 วัน',
      'เกิน 31-60 วัน',
      'เกิน 61-90 วัน',
      'เกินกว่า 90 วัน',
      'ยอดค้างรับสุทธิ',
    ]

    const rows = agingRows.map((r) => [
      r.invoice_no,
      r.issue_date,
      r.due_date,
      r.customer_name,
      r.project_code,
      r.total_amount,
      r.diffDays > 0 ? r.diffDays : 0,
      r.current,
      r.d1_30,
      r.d31_60,
      r.d61_90,
      r.over90,
      r.outstanding,
    ])

    exportToCSV(`AR_Aging_Report_${asOfDate}`, headers, rows)
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-100 text-sky-700 shrink-0">
              <Users className="h-4 w-4" />
            </span>
            <h1 className="text-lg sm:text-xl font-bold text-ink">
              รายงานลูกหนี้ตามเอกสาร (Accounts Receivable Aging Report)
            </h1>
          </div>
          <p className="text-xs text-steel-500 mt-1">
            วิเคราะห์อายุหนี้คงค้างของลูกค้าเพื่อบริหารสภาพคล่องทางการเงินและเร่งรัดหนี้สิน
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <Link
            to="/sales/billing/new"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-sky-700 text-white rounded-xl text-xs font-semibold hover:bg-sky-800 shadow-2xs transition whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>ออกใบแจ้งหนี้ใหม่ (แยกรายการ)</span>
          </Link>
          <button
            type="button"
            onClick={() => requireWrite(profile?.role, 'accounting') && setShowOpeningModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 text-slate-700 rounded-xl text-xs font-semibold hover:bg-slate-50 hover:border-slate-400 transition whitespace-nowrap cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5 text-purple-600" />
            <span>ยอดยกมา (Opening Balance)</span>
          </button>
          <button
            type="button"
            onClick={handleExportCSV}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-emerald-300 text-emerald-700 rounded-xl text-xs font-semibold hover:bg-emerald-50 hover:border-emerald-400 transition whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export Excel</span>
          </button>
        </div>
      </div>

      {toastMsg.text && (
        <div
          className={`p-3 rounded-lg text-xs font-semibold flex items-center justify-between animate-in fade-in ${
            toastMsg.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          <span>{toastMsg.text}</span>
          <button onClick={() => setToastMsg({ text: '', type: '' })} className="text-xs"></button>
        </div>
      )}

      {/* KPI Cards (Aging Buckets) */}
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
        <div className="p-3 bg-white rounded-xl border border-steel-200 shadow-sm">
          <div className="text-[10px] text-steel-500 font-medium">ยอดลูกหนี้รวม (Total AR)</div>
          <div className="text-base font-bold text-ink font-sans tabular-nums mt-0.5">{formatBaht(totals.outstanding)}</div>
        </div>
        <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 shadow-sm">
          <div className="text-[10px] text-emerald-700 font-medium">ยังไม่ครบกำหนด (Current)</div>
          <div className="text-base font-bold text-emerald-800 font-sans tabular-nums mt-0.5">{formatBaht(totals.current)}</div>
        </div>
        <div className="p-3 bg-sky-50 rounded-xl border border-sky-200 shadow-sm">
          <div className="text-[10px] text-sky-700 font-medium">เกิน 1-30 วัน</div>
          <div className="text-base font-bold text-sky-800 font-sans tabular-nums mt-0.5">{formatBaht(totals.d1_30)}</div>
        </div>
        <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 shadow-sm">
          <div className="text-[10px] text-amber-700 font-medium">เกิน 31-60 วัน</div>
          <div className="text-base font-bold text-amber-800 font-sans tabular-nums mt-0.5">{formatBaht(totals.d31_60)}</div>
        </div>
        <div className="p-3 bg-orange-50 rounded-xl border border-orange-200 shadow-sm">
          <div className="text-[10px] text-orange-700 font-medium">เกิน 61-90 วัน</div>
          <div className="text-base font-bold text-orange-800 font-sans tabular-nums mt-0.5">{formatBaht(totals.d61_90)}</div>
        </div>
        <div className="p-3 bg-rose-50 rounded-xl border border-rose-200 shadow-sm">
          <div className="text-[10px] text-rose-700 font-medium">มากกว่า 90 วัน</div>
          <div className="text-base font-bold text-rose-800 font-sans tabular-nums mt-0.5">{formatBaht(totals.over90)}</div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-xl border border-steel-200 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          {/* As of Date */}
          <div className="flex items-center gap-1.5 text-xs">
            <span className="font-bold text-steel-700 flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5 text-steel-500" /> ณ วันที่:
            </span>
            <input
              type="date"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              className="px-2.5 py-1.5 border border-steel-200 rounded-lg text-xs font-medium text-ink focus:ring-1 focus:ring-sky-500"
            />
          </div>

          {/* Aging Method */}
          <div className="flex items-center gap-1.5 text-xs">
            <span className="font-bold text-steel-700">วิเคราะห์อายุ:</span>
            <select
              value={agingMethod}
              onChange={(e) => setAgingMethod(e.target.value)}
              className="px-2.5 py-1.5 border border-steel-200 rounded-lg text-xs font-semibold text-ink bg-white"
            >
              <option value="due_date">ตามวันที่ครบกำหนด (Due Date)</option>
              <option value="doc_date">ตามวันที่เอกสาร (Document Date)</option>
            </select>
          </div>

          {/* Customer Selection */}
          <div className="flex items-center gap-1.5 text-xs min-w-[240px]">
            <span className="font-bold text-steel-700 shrink-0">ลูกค้า:</span>
            <SearchableSelect
              value={selectedCustomerId}
              onChange={(val) => setSelectedCustomerId(val)}
              options={[
                { value: 'ALL', label: 'ทุกลูกค้า (All Customers)' },
                ...customers.map((c) => ({
                  value: c.id,
                  label: c.company_name,
                  subLabel: c.tax_id || '',
                  keywords: `${c.company_name} ${c.tax_id || ''}`,
                })),
              ]}
              size="sm"
            />
          </div>

          {/* Checkbox */}
          <label className="flex items-center gap-1.5 text-xs cursor-pointer text-steel-700 font-medium">
            <input
              type="checkbox"
              checked={showInvoicesOnly}
              onChange={(e) => setShowInvoicesOnly(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-steel-300 text-sky-600 focus:ring-sky-500"
            />
            <span>แสดงเอกสารใบแจ้งหนี้ / ใบวางบิล</span>
          </label>
        </div>

        {/* Search */}
        <div className="relative min-w-[200px]">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-steel-400" />
          <input
            type="text"
            placeholder="ค้นหาเลขที่, ลูกค้า..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-steel-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-sky-500"
          />
        </div>
      </div>

      {/* Date / Month / Year Filter */}
      <AccountingDateFilter
        value={dateFilter}
        onChange={setDateFilter}
        dateLabel={agingMethod === 'due_date' ? 'วันครบกำหนด' : 'วันที่เอกสาร'}
      />

      {/* Invoice History / View Mode + Credit Note (CN) Status Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">มุมมองประวัติใบแจ้งหนี้:</span>
          <div className="inline-flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setInvoiceViewMode('outstanding')}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition cursor-pointer whitespace-nowrap ${
                invoiceViewMode === 'outstanding'
                  ? 'bg-sky-700 text-white border-sky-800 font-semibold'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-sky-400 hover:text-sky-700'
              }`}
            >
              ลูกหนี้คงค้าง ({viewCounts.outstanding})
            </button>
            <button
              type="button"
              onClick={() => setInvoiceViewMode('paid')}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition cursor-pointer whitespace-nowrap ${
                invoiceViewMode === 'paid'
                  ? 'bg-emerald-600 text-white border-emerald-700 font-semibold'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-emerald-400 hover:text-emerald-700'
              }`}
            >
              เก็บเงินแล้ว ({viewCounts.paid})
            </button>
            <button
              type="button"
              onClick={() => setInvoiceViewMode('all')}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition cursor-pointer whitespace-nowrap ${
                invoiceViewMode === 'all'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100 font-semibold'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-slate-400 hover:bg-slate-50'
              }`}
            >
              ประวัติใบแจ้งหนี้ทั้งหมด ({viewCounts.all})
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <Receipt className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
            <span>แยกสถานะใบลดหนี้ (CN):</span>
          </span>
          <div className="inline-flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCnFilter('all')}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition cursor-pointer whitespace-nowrap ${
                cnFilter === 'all'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100 font-semibold'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-slate-400 hover:bg-slate-50'
              }`}
            >
              ทั้งหมด ({cnCounts.all})
            </button>
            <button
              type="button"
              onClick={() => setCnFilter('no_cn')}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition cursor-pointer whitespace-nowrap ${
                cnFilter === 'no_cn'
                  ? 'bg-emerald-600 text-white border-emerald-700 font-semibold'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-emerald-400 hover:text-emerald-700'
              }`}
            >
              ยังไม่ออก CN ({cnCounts.no_cn})
            </button>
            <button
              type="button"
              onClick={() => setCnFilter('with_cn')}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition cursor-pointer whitespace-nowrap ${
                cnFilter === 'with_cn'
                  ? 'bg-rose-600 text-white border-rose-700 font-semibold'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-rose-400 hover:text-rose-700'
              }`}
            >
              ออกใบลดหนี้แล้ว ({cnCounts.with_cn})
            </button>
          </div>
        </div>
      </div>

      {/* AR Aging Table */}
      <div className="rounded-xl border border-steel-200 bg-white shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="table-auto w-full text-left text-xs text-steel-600">
            <thead className="bg-steel-50/80 text-steel-700 border-b border-steel-200 font-bold text-[11px]">
              <tr>
                <th className="px-3.5 py-2.5 whitespace-nowrap">เลขที่เอกสาร</th>
                <th className="px-3 py-2.5 whitespace-nowrap">วันที่เอกสาร</th>
                <th className="px-3 py-2.5 whitespace-nowrap">ครบกำหนด</th>
                <th className="px-3.5 py-2.5 min-w-[180px]">ชื่อลูกค้า / โครงการ</th>
                <th className="px-3 py-2.5 text-center whitespace-nowrap">เกิน (วัน)</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap text-emerald-800">ยังไม่ครบกำหนด</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap text-sky-800">1-30 วัน</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap text-amber-800">31-60 วัน</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap text-orange-800">61-90 วัน</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap text-rose-800">&gt; 90 วัน</th>
                <th className="px-3.5 py-2.5 text-right whitespace-nowrap font-bold text-ink">ค้างรับสุทธิ</th>
                <th className="px-3 py-2.5 text-center whitespace-nowrap">ดูข้อมูล</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-steel-100">
              {loading ? (
                <tr>
                  <td colSpan="12" className="text-center py-12 text-steel-400">
                    กำลังโหลดข้อมูลลูกหนี้คงค้าง...
                  </td>
                </tr>
              ) : agingRows.length === 0 ? (
                <tr>
                  <td colSpan="12" className="text-center py-12 text-steel-400">
                    ไม่พบรายการลูกหนี้คงค้าง ณ วันที่เลือก
                  </td>
                </tr>
              ) : (
                agingRows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => setSelectedArDetail(row)}
                    className="hover:bg-sky-50/60 dark:hover:bg-slate-800/80 cursor-pointer transition group"
                  >
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <span className="font-mono font-bold text-sky-800 block">{row.invoice_no}</span>
                      <div className="flex flex-wrap items-center gap-1 mt-0.5">
                        {row.is_opening_balance ? (
                          <span className="inline-block text-[9px] bg-purple-100 text-purple-800 px-1.5 py-0.2 rounded font-bold">
                            ยอดยกมา
                          </span>
                        ) : (
                          <span className="inline-block text-[9px] bg-sky-100 text-sky-800 px-1.5 py-0.2 rounded font-bold">
                            ใบแจ้งหนี้จริง
                          </span>
                        )}
                        {row.hasCn && (
                          <span className="inline-block text-[9px] bg-rose-50 text-rose-700 border border-rose-200 px-1.5 py-0.2 rounded-full font-bold">
                            ออก CN แล้ว{row.cnNo ? ` (${row.cnNo})` : ''}
                          </span>
                        )}
                        {row.status === 'เก็บเงินแล้ว' && (
                          <span className="inline-block text-[9px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-1.5 py-0.2 rounded-full font-bold">
                            เก็บเงินแล้ว
                          </span>
                        )}
                        {row.status === 'ยกเลิก' && (
                          <span className="inline-block text-[9px] bg-slate-100 text-slate-600 border border-slate-200 px-1.5 py-0.2 rounded-full font-bold">
                            ยกเลิก
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{formatThaiDate(row.issue_date, false)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-mono">{row.due_date || '-'}</td>
                    <td className="px-3.5 py-2.5 min-w-[200px]">
                      <span className="font-semibold text-ink block">{row.customer_name}</span>
                      {row.project_id ? (
                        <Link
                          to={`/projects/${row.project_id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="text-[11px] text-sky-700 hover:text-sky-900 hover:underline font-semibold inline-flex items-center gap-1"
                          title={`โครงการ [${row.project_code}] ${row.project_name || ''}`}
                        >
                          <Building2 className="h-3 w-3 text-sky-500 shrink-0" />
                          <span>[{row.project_code}]{row.project_name ? ` ${row.project_name}` : ''}</span>
                        </Link>
                      ) : (
                        <span className="text-[10px] text-steel-400">{row.project_code}</span>
                      )}
                      {row.items && row.items.length > 0 && (
                        <p className="text-[11px] text-slate-500 truncate max-w-[240px] mt-0.5" title={row.items.map((it) => `${it.item_name} (${it.quantity} ${it.unit || ''})`).join(', ')}>
                          รายการ: {row.items[0].item_name}
                          {row.items.length > 1 ? ` (+${row.items.length - 1} รายการ)` : ''}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono font-bold whitespace-nowrap">
                      {row.diffDays > 0 ? (
                        <span className="text-rose-600">+{row.diffDays}</span>
                      ) : (
                        <span className="text-emerald-600">0</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-sans tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                      {row.current > 0 ? formatBaht(row.current) : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-sans tabular-nums font-semibold text-sky-700 whitespace-nowrap">
                      {row.d1_30 > 0 ? formatBaht(row.d1_30) : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-sans tabular-nums font-semibold text-amber-700 whitespace-nowrap">
                      {row.d31_60 > 0 ? formatBaht(row.d31_60) : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-sans tabular-nums font-semibold text-orange-700 whitespace-nowrap">
                      {row.d61_90 > 0 ? formatBaht(row.d61_90) : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-sans tabular-nums font-semibold text-rose-700 whitespace-nowrap">
                      {row.over90 > 0 ? formatBaht(row.over90) : '-'}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-sans tabular-nums font-bold text-ink bg-steel-50/50 whitespace-nowrap">
                      {formatBaht(row.outstanding)}
                    </td>
                    <td className="px-3 py-2.5 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedArDetail(row)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-700 hover:text-sky-600 hover:border-sky-200 transition cursor-pointer"
                          title="ดูรายละเอียดลูกหนี้"
                          aria-label="ดูรายละเอียดลูกหนี้"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {row.activeInv && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!requireWrite(profile?.role, 'sales_docs')) return
                              setTargetCnReceipt(row.activeInv)
                              setShowCreditNoteModal(true)
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg border border-rose-200 transition cursor-pointer"
                            title={`ออกใบลดหนี้จากใบกำกับภาษี ${row.activeInv.receipt_no}`}
                          >
                            <Receipt className="w-3.5 h-3.5" />
                            <span>ใบลดหนี้</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {/* Grand Total Footer */}
            {agingRows.length > 0 && (
              <tfoot className="bg-steel-100/75 font-bold text-xs border-t-2 border-steel-300">
                <tr>
                  <td colSpan="5" className="px-3.5 py-2.5 text-right text-steel-700 whitespace-nowrap">
                    ยอดรวมลูกหนี้ทุกช่วงอายุ (Grand Total):
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-emerald-800 whitespace-nowrap tabular-nums">
                    {formatBaht(totals.current)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-sky-800 whitespace-nowrap tabular-nums">
                    {formatBaht(totals.d1_30)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-amber-800 whitespace-nowrap tabular-nums">
                    {formatBaht(totals.d31_60)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-orange-800 whitespace-nowrap tabular-nums">
                    {formatBaht(totals.d61_90)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-rose-800 whitespace-nowrap tabular-nums">
                    {formatBaht(totals.over90)}
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono text-ink text-sm bg-steel-200/50 whitespace-nowrap tabular-nums">
                    {formatBaht(totals.outstanding)}
                  </td>
                  <td className="px-3 py-2.5 bg-steel-100/75"></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Detail Modal for AR Record */}
      {selectedArDetail && (
        <ArDetailModal
          row={selectedArDetail}
          onClose={() => setSelectedArDetail(null)}
          onOpenCreditNote={
            !selectedArDetail.activeInv
              ? null
              : () => {
                  if (!requireWrite(profile?.role, 'sales_docs')) return
                  setTargetCnReceipt(selectedArDetail.activeInv)
                  setShowCreditNoteModal(true)
                  setSelectedArDetail(null)
                }
          }
        />
      )}

      {/* Credit Note Modal */}
      {showCreditNoteModal && (
        <CreditNoteModal
          isOpen={showCreditNoteModal}
          onClose={() => {
            setShowCreditNoteModal(false)
            setTargetCnReceipt(null)
          }}
          onSuccess={(res) => {
            setShowCreditNoteModal(false)
            setTargetCnReceipt(null)
            loadData()
            setToastMsg({
              text: `ออกใบลดหนี้ ${res?.creditNoteNo || ''} และปรับปรุงบัญชี / ภาษีขาย เรียบร้อยแล้ว`,
              type: 'success',
            })
          }}
          taxReceipt={targetCnReceipt}
        />
      )}

      {/* Create Sales Invoice Modal */}
      {showInvoiceModal && (
        <ArCreateInvoiceModal
          isOpen={showInvoiceModal}
          onClose={() => setShowInvoiceModal(false)}
          onSuccess={() => {
            setShowInvoiceModal(false)
            loadData()
            setToastMsg({ text: 'ออกใบแจ้งหนี้จริง (Sales Invoice) สำเร็จ', type: 'success' })
          }}
          customers={customers}
          projects={projects}
        />
      )}

      {/* Opening Balance Modal */}
      {showOpeningModal && (
        <ArOpeningBalanceModal
          isOpen={showOpeningModal}
          onClose={() => setShowOpeningModal(false)}
          onSuccess={() => {
            setShowOpeningModal(false)
            loadData()
            setToastMsg({ text: 'บันทึกยอดยกมาลูกหนี้เริ่มต้นสำเร็จ', type: 'success' })
          }}
          customers={customers}
        />
      )}
    </div>
  )
}

/**
 * Modal to enter initial AR Opening Balance
 */
function ArOpeningBalanceModal({ isOpen, onClose, onSuccess, customers = [] }) {
  if (!isOpen) return null

  const today = new Date().toISOString().slice(0, 10)
  const [docNo, setDocNo] = useState(`AR-INIT-${Math.floor(1000 + Math.random() * 9000)}`)
  const [customerId, setCustomerId] = useState(customers[0]?.id || '')
  const [issueDate, setIssueDate] = useState(today)
  const [dueDate, setDueDate] = useState(today)
  const [amount, setAmount] = useState('')
  const [notes, setNotes] = useState('ยอดยกมาลูกหนี้ต้นงวด')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    const numAmount = Number(amount) || 0
    if (numAmount <= 0) {
      return setError('กรุณาระบุจำนวนเงินค้างรับที่ถูกต้อง')
    }
    if (!customerId) {
      return setError('กรุณาเลือกลูกค้า')
    }

    setSaving(true)
    try {
      const selectedCust = customers.find((c) => c.id === customerId)
      const resolvedCustomerId = await ensureLegacyCustomerId(selectedCust || customerId)
      const resolvedContactId = await ensureContactIdForEntity(selectedCust || customerId, 'customer')

      const { error: insErr } = await supabase.from('sales_invoices').insert({
        invoice_no: docNo,
        customer_id: resolvedCustomerId || customerId,
        contact_id: resolvedContactId || null,
        issue_date: issueDate,
        due_date: dueDate,
        subtotal: numAmount,
        total_amount: numAmount,
        remaining_amount: numAmount,
        paid_amount: 0,
        vat_amount: 0,
        is_opening_balance: true,
        is_legacy: true,
        status: 'รอเก็บเงิน',
        notes: notes.trim(),
      })

      if (insErr) throw insErr
      onSuccess()
    } catch (err) {
      console.error('Error inserting AR opening balance:', err)
      setError(err.message || 'บันทึกยอดยกมาไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl border border-steel-200 animate-in fade-in zoom-in duration-150">
        <div className="flex items-center justify-between border-b border-steel-200 pb-3">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-purple-100 text-purple-800 font-bold">
              <Plus className="h-5 w-5" />
            </span>
            <div>
              <h3 className="font-bold text-ink text-base">
                บันทึกยอดยกมาลูกหนี้เริ่มต้น (Opening AR Balance)
              </h3>
              <p className="text-xs text-steel-500">
                นำเข้าหนี้ค้างรับก่อนเริ่มใช้ระบบ ERP เพื่อวิเคราะห์อายุหนี้ได้อย่างต่อเนื่อง
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-steel-400 hover:text-steel-600 text-sm"></button>
        </div>

        {error && (
          <div className="mt-3 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5 text-xs">
          <div>
            <label className="font-bold text-steel-700 block mb-1">เลือกลูกค้า (Customer) *</label>
            <SearchableSelect
              value={customerId}
              onChange={(val) => setCustomerId(val)}
              options={customers.map((c) => ({
                value: c.id,
                label: c.company_name,
                subLabel: c.tax_id || '',
                keywords: `${c.company_name} ${c.tax_id || ''}`,
              }))}
              placeholder="พิมพ์ค้นหาชื่อลูกค้า หรือเลขผู้เสียภาษี..."
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-bold text-steel-700 block mb-1">เลขที่เอกสารอ้างอิง *</label>
              <input
                type="text"
                required
                value={docNo}
                onChange={(e) => setDocNo(e.target.value)}
                className="w-full px-3 py-2 border border-steel-300 rounded-lg font-mono font-bold text-ink focus:ring-1 focus:ring-sky-500"
              />
            </div>
            <div>
              <label className="font-bold text-steel-700 block mb-1">ยอดเงินค้างชำระ (บาท) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2 border border-steel-300 rounded-lg font-mono font-bold text-ink focus:ring-1 focus:ring-sky-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-bold text-steel-700 block mb-1">วันที่เอกสารเดิม *</label>
              <input
                type="date"
                required
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="w-full px-3 py-2 border border-steel-300 rounded-lg text-ink focus:ring-1 focus:ring-sky-500"
              />
            </div>
            <div>
              <label className="font-bold text-steel-700 block mb-1">วันครบกำหนดชำระ *</label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 border border-steel-300 rounded-lg text-ink focus:ring-1 focus:ring-sky-500"
              />
            </div>
          </div>

          <div>
            <label className="font-bold text-steel-700 block mb-1">หมายเหตุ / คำอธิบาย</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 border border-steel-300 rounded-lg text-ink focus:ring-1 focus:ring-sky-500"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-steel-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-steel-300 text-steel-600 rounded-lg hover:bg-steel-50 font-medium"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 bg-purple-700 text-white rounded-lg hover:bg-purple-800 font-bold shadow flex items-center gap-1.5 disabled:opacity-50"
            >
              {saving ? 'กำลังบันทึก...' : ' บันทึกยอดยกมา'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

/**
 * Modal to create a real Sales Invoice (ออกใบแจ้งหนี้จริง)
 */
function ArCreateInvoiceModal({ isOpen, onClose, onSuccess, customers = [], projects = [] }) {
  if (!isOpen) return null

  const today = new Date().toISOString().slice(0, 10)
  const defaultDueDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
  const [docNo, setDocNo] = useState(`INV-${new Date().toISOString().slice(0, 7).replace('-', '')}-${Math.floor(1000 + Math.random() * 9000)}`)
  const [customerId, setCustomerId] = useState(customers[0]?.id || '')
  const [projectId, setProjectId] = useState('')
  const [issueDate, setIssueDate] = useState(today)
  const [dueDate, setDueDate] = useState(defaultDueDate)
  const [subtotal, setSubtotal] = useState('')
  const [taxType, setTaxType] = useState('exclude') // 'exclude' (แยกนอก 7%) | 'include' (รวมใน 7%) | 'none' (ไม่มีภาษี 0%)
  const [notes, setNotes] = useState('ใบแจ้งหนี้ค่างวดงาน / ค่าบริการ')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // Compute VAT & Total
  const numSubtotal = Number(subtotal) || 0
  let finalSubtotal = numSubtotal
  let vatAmount = 0
  let totalAmount = numSubtotal

  if (taxType === 'exclude') {
    vatAmount = Math.round(numSubtotal * 0.07 * 100) / 100
    totalAmount = Math.round((numSubtotal + vatAmount) * 100) / 100
  } else if (taxType === 'include') {
    finalSubtotal = Math.round((numSubtotal / 1.07) * 100) / 100
    vatAmount = Math.round((numSubtotal - finalSubtotal) * 100) / 100
    totalAmount = numSubtotal
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    if (totalAmount <= 0) {
      return setError('กรุณาระบุจำนวนเงินที่ถูกต้อง')
    }
    if (!customerId) {
      return setError('กรุณาเลือกลูกค้า')
    }

    setSaving(true)
    try {
      const selectedCust = customers.find((c) => c.id === customerId)
      const resolvedCustomerId = await ensureLegacyCustomerId(selectedCust || customerId)
      const resolvedContactId = await ensureContactIdForEntity(selectedCust || customerId, 'customer')

      const { error: insErr } = await supabase.from('sales_invoices').insert({
        invoice_no: docNo.trim(),
        customer_id: resolvedCustomerId || customerId,
        contact_id: resolvedContactId || null,
        project_id: projectId || null,
        issue_date: issueDate,
        due_date: dueDate,
        subtotal: finalSubtotal,
        vat_rate: taxType === 'none' ? 0 : 7,
        vat_amount: vatAmount,
        total_amount: totalAmount,
        remaining_amount: totalAmount,
        paid_amount: 0,
        is_opening_balance: false,
        is_legacy: true,
        status: 'รอเก็บเงิน',
        notes: notes.trim(),
      })

      if (insErr) throw insErr
      onSuccess()
    } catch (err) {
      console.error('Error inserting sales invoice:', err)
      setError(err.message || 'ออกใบแจ้งหนี้ไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl border border-steel-200 animate-in fade-in zoom-in duration-150">
        <div className="flex items-center justify-between border-b border-steel-200 pb-3">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-100 text-sky-800 font-bold">
              <FileText className="h-5 w-5" />
            </span>
            <div>
              <h3 className="font-bold text-ink text-base">
                ออกใบแจ้งหนี้ขายใหม่ (New Sales Invoice)
              </h3>
              <p className="text-xs text-steel-500">
                สร้างใบแจ้งหนี้จริงในระบบ พร้อมเชื่อมรายงานลูกหนี้ AR และคำนวณอายุหนี้อัตโนมัติ
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg text-steel-400 hover:text-steel-700 hover:bg-steel-100 transition cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div className="mt-3 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5 text-xs">
          <div>
            <label className="font-bold text-steel-700 block mb-1">เลือกลูกค้า (Customer) *</label>
            <SearchableSelect
              value={customerId}
              onChange={(val) => setCustomerId(val)}
              options={customers.map((c) => ({
                value: c.id,
                label: c.company_name,
                subLabel: c.tax_id || '',
                keywords: `${c.company_name} ${c.tax_id || ''}`,
              }))}
              placeholder="พิมพ์ค้นหาชื่อลูกค้า หรือเลขผู้เสียภาษี..."
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-bold text-steel-700 block mb-1">เลขที่ใบแจ้งหนี้ *</label>
              <input
                type="text"
                required
                value={docNo}
                onChange={(e) => setDocNo(e.target.value)}
                className="w-full px-3 py-2 border border-steel-300 rounded-lg font-mono font-bold text-ink focus:ring-1 focus:ring-sky-500"
              />
            </div>
            <div>
              <label className="font-bold text-steel-700 block mb-1">โครงการ (Project)</label>
              <SearchableSelect
                value={projectId}
                onChange={(val) => setProjectId(val)}
                options={[
                  { value: '', label: '-- ไม่ระบุโครงการ --' },
                  ...projects.map((p) => ({
                    value: p.id,
                    label: p.project_name,
                    badge: p.project_code,
                    keywords: `${p.project_code} ${p.project_name}`,
                  })),
                ]}
                placeholder="พิมพ์ค้นหาโครงการ..."
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-bold text-steel-700 block mb-1">วันที่ออกเอกสาร *</label>
              <input
                type="date"
                required
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="w-full px-3 py-2 border border-steel-300 rounded-lg text-ink focus:ring-1 focus:ring-sky-500"
              />
            </div>
            <div>
              <label className="font-bold text-steel-700 block mb-1">วันครบกำหนดชำระ *</label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 border border-steel-300 rounded-lg text-ink focus:ring-1 focus:ring-sky-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-bold text-steel-700 block mb-1">ยอดเงินก่อนภาษี (บาท) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="0.00"
                value={subtotal}
                onChange={(e) => setSubtotal(e.target.value)}
                className="w-full px-3 py-2 border border-steel-300 rounded-lg font-mono font-bold text-ink focus:ring-1 focus:ring-sky-500"
              />
            </div>
            <div>
              <label className="font-bold text-steel-700 block mb-1">การคำนวณภาษีมูลค่าเพิ่ม (VAT)</label>
              <select
                value={taxType}
                onChange={(e) => setTaxType(e.target.value)}
                className="w-full px-3 py-2 border border-steel-300 rounded-lg text-ink focus:ring-1 focus:ring-sky-500 bg-white"
              >
                <option value="exclude">ภาษี 7% (แยกนอก)</option>
                <option value="include">ภาษี 7% (รวมใน)</option>
                <option value="none">ไม่มีภาษี (0%)</option>
              </select>
            </div>
          </div>

          {/* Tax summary breakdown */}
          {numSubtotal > 0 && (
            <div className="p-3 bg-steel-50 rounded-lg border border-steel-200 text-xs space-y-1">
              <div className="flex justify-between text-steel-600">
                <span>มูลค่าก่อน VAT:</span>
                <span className="font-sans tabular-nums">{formatBaht(finalSubtotal)}</span>
              </div>
              <div className="flex justify-between text-steel-600">
                <span>ภาษีขาย VAT (7%):</span>
                <span className="font-sans tabular-nums">{formatBaht(vatAmount)}</span>
              </div>
              <div className="flex justify-between font-bold text-ink border-t border-steel-200 pt-1">
                <span>ยอดรวมทั้งสิ้น (Total AR):</span>
                <span className="font-sans tabular-nums text-sky-800">{formatBaht(totalAmount)}</span>
              </div>
            </div>
          )}

          <div>
            <label className="font-bold text-steel-700 block mb-1">หมายเหตุ / คำอธิบาย</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 border border-steel-300 rounded-lg text-ink focus:ring-1 focus:ring-sky-500"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-steel-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-steel-300 text-steel-600 rounded-lg hover:bg-steel-50 font-medium"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 bg-sky-700 text-white rounded-lg hover:bg-sky-800 font-bold shadow flex items-center gap-1.5 disabled:opacity-50"
            >
              {saving ? 'กำลังออกเอกสาร...' : ' ออกใบแจ้งหนี้'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function ArDetailModal({ row, onClose, onOpenCreditNote }) {
  if (!row) return null

  const isOverdue = row.diffDays > 0

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fadeIn">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-steel-200 dark:border-slate-800 w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-slate-900 to-sky-950 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center">
              <FileText className="w-5 h-5 text-sky-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-white font-mono">{row.invoice_no}</h3>
                <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                  isOverdue ? 'bg-rose-500/30 text-rose-300 border border-rose-400/40' : 'bg-emerald-500/30 text-emerald-300 border border-emerald-400/40'
                }`}>
                  {isOverdue ? `เกินกำหนด ${row.diffDays} วัน` : 'ปกติ (ยังไม่ถึงกำหนด)'}
                </span>
                {row.is_opening_balance && (
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/30 text-purple-300 border border-purple-400/40">
                    ยอดยกมา
                  </span>
                )}
              </div>
              <p className="text-xs text-steel-300">
                รายละเอียดลูกหนี้การค้า (Accounts Receivable Aging Detail)
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-steel-400 hover:text-white hover:bg-white/10 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 text-xs text-steel-700 dark:text-slate-300">
          {/* Customer & Project Info Card */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-steel-50/80 dark:bg-slate-800/50 p-4 rounded-xl border border-steel-200 dark:border-slate-700">
            <div>
              <p className="text-[11px] font-bold text-steel-500 dark:text-slate-400">ลูกค้า / ผู้ว่าจ้าง</p>
              <p className="text-sm font-bold text-steel-900 dark:text-white mt-0.5">{row.customer_name}</p>
              <p className="text-[11px] text-steel-500 font-mono mt-0.5">เลขประจำตัวผู้เสียภาษี: {row.customer_tax_id}</p>
            </div>
            <div>
              <p className="text-[11px] font-bold text-steel-500 dark:text-slate-400">โครงการ / งานสัญญา</p>
              {row.project_id ? (
                <Link
                  to={`/projects/${row.project_id}`}
                  className="inline-flex items-center gap-1.5 text-sm font-bold text-sky-700 dark:text-sky-400 hover:underline mt-0.5"
                >
                  <Building2 className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span>[{row.project_code}]{row.project_name ? ` ${row.project_name}` : ''}</span>
                  <ExternalLink className="w-3 h-3 text-steel-400" />
                </Link>
              ) : (
                <p className="text-sm font-semibold text-steel-700 dark:text-slate-300 mt-0.5">{row.project_code}</p>
              )}
            </div>
            <div>
              <p className="text-[11px] font-bold text-steel-500 dark:text-slate-400">วันที่ออกเอกสาร (Issue Date)</p>
              <p className="text-sm font-mono font-bold text-steel-900 dark:text-white mt-0.5">{formatThaiDate(row.issue_date, false)}</p>
              <p className="text-[11px] text-steel-500 mt-0.5">ประเภท: {row.is_opening_balance ? 'ยอดยกมาต้นงวด' : 'ใบแจ้งหนี้ขายจริง'}</p>
            </div>
            <div>
              <p className="text-[11px] font-bold text-steel-500 dark:text-slate-400">วันครบกำหนดชำระ (Due Date)</p>
              <p className="text-sm font-mono text-steel-900 dark:text-white mt-0.5">{row.due_date || '-'}</p>
              <p className="text-[11px] text-steel-500 mt-0.5">ช่วงอายุ: {row.bucket}</p>
            </div>
          </div>

          {/* Receivable Summary Cards */}
          <div className="grid grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-steel-100/70 dark:bg-slate-800 text-center">
              <span className="text-[11px] text-steel-500 dark:text-slate-400 block font-bold">ยอดหนี้ทั้งสิ้น</span>
              <span className="text-sm font-mono font-bold text-steel-900 dark:text-white tabular-nums">
                {formatBaht(row.total_amount || row.outstanding)}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-center border border-emerald-200 dark:border-emerald-800">
              <span className="text-[11px] text-emerald-700 dark:text-emerald-400 block font-bold">รับชำระแล้ว</span>
              <span className="text-sm font-mono font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
                {formatBaht(row.paid_amount || 0)}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-center border border-rose-200 dark:border-rose-800">
              <span className="text-[11px] text-rose-700 dark:text-rose-400 block font-bold">ยอดค้างรับสุทธิ</span>
              <span className="text-base font-mono font-bold text-rose-800 dark:text-rose-300 tabular-nums">
                {formatBaht(row.outstanding)}
              </span>
            </div>
          </div>

          {/* Aging Distribution */}
          <div>
            <h4 className="text-xs font-bold text-steel-900 dark:text-white mb-2">การกระจายตามช่วงอายุหนี้ (Aging Distribution)</h4>
            <div className="grid grid-cols-5 gap-2 text-center text-xs">
              <div className={`p-2 rounded-lg border ${row.current > 0 ? 'bg-emerald-50 border-emerald-300 dark:bg-emerald-950/40' : 'bg-steel-50 border-steel-200 dark:bg-slate-800'}`}>
                <span className="text-[10px] text-steel-500 block font-bold">ยังไม่ถึงกำหนด</span>
                <span className="font-sans tabular-nums font-bold text-emerald-800 dark:text-emerald-400">{row.current > 0 ? formatBaht(row.current) : '-'}</span>
              </div>
              <div className={`p-2 rounded-lg border ${row.d1_30 > 0 ? 'bg-sky-50 border-sky-300 dark:bg-sky-950/40' : 'bg-steel-50 border-steel-200 dark:bg-slate-800'}`}>
                <span className="text-[10px] text-steel-500 block font-bold">1-30 วัน</span>
                <span className="font-sans tabular-nums font-bold text-sky-800 dark:text-sky-400">{row.d1_30 > 0 ? formatBaht(row.d1_30) : '-'}</span>
              </div>
              <div className={`p-2 rounded-lg border ${row.d31_60 > 0 ? 'bg-amber-50 border-amber-300 dark:bg-amber-950/40' : 'bg-steel-50 border-steel-200 dark:bg-slate-800'}`}>
                <span className="text-[10px] text-steel-500 block font-bold">31-60 วัน</span>
                <span className="font-sans tabular-nums font-bold text-amber-800 dark:text-amber-400">{row.d31_60 > 0 ? formatBaht(row.d31_60) : '-'}</span>
              </div>
              <div className={`p-2 rounded-lg border ${row.d61_90 > 0 ? 'bg-orange-50 border-orange-300 dark:bg-orange-950/40' : 'bg-steel-50 border-steel-200 dark:bg-slate-800'}`}>
                <span className="text-[10px] text-steel-500 block font-bold">61-90 วัน</span>
                <span className="font-sans tabular-nums font-bold text-orange-800 dark:text-orange-400">{row.d61_90 > 0 ? formatBaht(row.d61_90) : '-'}</span>
              </div>
              <div className={`p-2 rounded-lg border ${row.over90 > 0 ? 'bg-rose-50 border-rose-300 dark:bg-rose-950/40' : 'bg-steel-50 border-steel-200 dark:bg-slate-800'}`}>
                <span className="text-[10px] text-steel-500 block font-bold">&gt; 90 วัน</span>
                <span className="font-sans tabular-nums font-bold text-rose-800 dark:text-rose-400">{row.over90 > 0 ? formatBaht(row.over90) : '-'}</span>
              </div>
            </div>
          </div>

          {/* Credit Note Details (if issued) */}
          {row.hasCn && (
            <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-rose-800 dark:text-rose-300 flex items-center gap-1.5">
                  <Receipt className="w-3.5 h-3.5" />
                  <span>รายละเอียดใบลดหนี้ (Credit Note)</span>
                </h4>
                <span className="rounded-full bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200 px-2.5 py-0.5 text-[11px] font-bold">
                  {row.cnNo || 'CN-RECORDED'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block text-[11px]">วันที่ออกใบลดหนี้</span>
                  <strong className="text-slate-900 dark:text-white">{row.cnIssueDate ? formatThaiDate(row.cnIssueDate, false) : '-'}</strong>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block text-[11px]">วิธีรับ / คืนเงิน</span>
                  <strong className="text-slate-900 dark:text-white">
                    {row.cnRefundMethod === 'cash'
                      ? 'คืนเงินสด'
                      : row.cnRefundMethod === 'bank'
                      ? 'คืนเงินโอนธนาคาร'
                      : 'หักลดยอดลูกหนี้ (AR)'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block text-[11px]">ยอดลดหนี้รวม</span>
                  <strong className="font-sans tabular-nums text-rose-700 dark:text-rose-300">
                    {row.cnAmount > 0 ? formatBaht(row.cnAmount) : '-'}
                  </strong>
                </div>
              </div>
              {row.cnReason && (
                <p className="text-xs text-slate-700 dark:text-slate-300 pt-1 border-t border-rose-200/70 dark:border-rose-800/60">
                  เหตุผล: <strong>{row.cnReason}</strong>
                </p>
              )}
            </div>
          )}

          {/* Sold Items List */}
          {row.items && row.items.length > 0 && (
            <div>
              <h4 className="text-xs font-bold text-steel-900 dark:text-white mb-2">
                รายการสินค้า / บริการที่ขาย ({row.items.length} รายการ)
              </h4>
              <div className="rounded-xl border border-steel-200 dark:border-slate-700 overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-steel-50 dark:bg-slate-800 text-steel-700 dark:text-slate-300 font-bold border-b border-steel-200 dark:border-slate-700">
                    <tr>
                      <th className="px-3 py-2 w-10 text-center">#</th>
                      <th className="px-3 py-2">รายการ</th>
                      <th className="px-3 py-2 text-right">จำนวน</th>
                      <th className="px-3 py-2 text-right">ราคา/หน่วย</th>
                      <th className="px-3 py-2 text-right">รวม</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-steel-100 dark:divide-slate-800">
                    {row.items.map((it, idx) => (
                      <tr key={it.id || idx}>
                        <td className="px-3 py-2 text-center text-slate-400">{idx + 1}</td>
                        <td className="px-3 py-2 font-medium text-slate-800 dark:text-slate-200">
                          {it.item_name || it.description || '-'}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                          {Number(it.quantity || 0).toLocaleString('th-TH')} {it.unit || ''}
                        </td>
                        <td className="px-3 py-2 text-right font-sans tabular-nums whitespace-nowrap">
                          {formatBaht(it.unit_price || 0)}
                        </td>
                        <td className="px-3 py-2 text-right font-sans tabular-nums font-semibold whitespace-nowrap">
                          {formatBaht(it.total_amount || Number(it.quantity || 0) * Number(it.unit_price || 0))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3 bg-steel-50 dark:bg-slate-800/80 border-t border-steel-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={`/sales/billing/${row.id}`}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-sky-700 bg-white border border-sky-300 hover:bg-sky-50 rounded-lg shadow-2xs transition"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>เปิดหน้าเอกสารเต็ม</span>
            </Link>
            {onOpenCreditNote && (
              <button
                type="button"
                onClick={onOpenCreditNote}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 rounded-lg shadow transition cursor-pointer"
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>ออกใบลดหนี้ (Credit Note)</span>
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-bold text-steel-700 bg-white border border-steel-300 rounded-lg hover:bg-steel-100 shadow-sm transition"
          >
            ปิดหน้าต่าง
          </button>
        </div>
      </div>
    </div>
  )
}

