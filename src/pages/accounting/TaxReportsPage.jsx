import { useCompanyProfile } from '../../components/useCompanyProfile'
import { useState, useEffect, useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { formatBaht, formatThaiDate, exportToCSV, exportRDPrepWHT } from '../../lib/accounting'
import { resolveWhtRow, whtRowsForOutput } from '../../lib/whtPayee'
import { toast } from '../../lib/toast'
import SearchableSelect from '../../components/SearchableSelect'
import SourceItemsBreakdown from '../../components/accounting/SourceItemsBreakdown'
import {
  FileText, Calendar, Filter, Download, Printer, RefreshCw,
  Building2, Percent, CheckCircle2, Search, ArrowUpDown, Eye, X, ExternalLink
} from 'lucide-react'

import { isCancelledStatus } from '../../lib/projectFinancials'
import Modal from '../../components/common/Modal'
import PageHeader from '../../components/common/PageHeader'
import Button from '../../components/common/Button'

export default function TaxReportsPage() {
  const company = useCompanyProfile()
  const [searchParams] = useSearchParams()
  const initialTab = searchParams.get('tab')
  const currentYear = new Date().getFullYear()
  const currentMonth = new Date().getMonth() + 1

  const [activeTab, setActiveTab] = useState(
    ['output_vat', 'input_vat', 'wht', 'credit_notes'].includes(initialTab) ? initialTab : 'output_vat'
  ) // 'output_vat' | 'input_vat' | 'wht' | 'credit_notes'
  const [selectedMonth, setSelectedMonth] = useState(currentMonth)
  const [selectedYear, setSelectedYear] = useState(currentYear)
  const [whtFormFilter, setWhtFormFilter] = useState('ALL') // 'ALL' | 'WHT_3' | 'WHT_53'

  // Data
  const [taxRecords, setTaxRecords] = useState([])
  const [creditNotes, setCreditNotes] = useState([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedTaxDetail, setSelectedTaxDetail] = useState(null)

  // เครดิตภาษียกมาจากเดือนก่อน (ภ.พ.30)
  const carryKey = `anva_vat_carryforward_${selectedYear}_${selectedMonth}`
  const [vatCarryForward, setVatCarryForward] = useState(() => {
    try {
      return Number(window.localStorage.getItem(`anva_vat_carryforward_${currentYear}_${currentMonth}`) || 0)
    } catch {
      return 0
    }
  })
  useEffect(() => {
    try {
      setVatCarryForward(Number(window.localStorage.getItem(carryKey) || 0))
    } catch {
      setVatCarryForward(0)
    }
  }, [carryKey])

  const loadData = async () => {
    setLoading(true)
    try {
      // ดึงข้อมูล tax_records โดยตรงเพื่อป้องกัน HTTP 400 จาก PostgREST เนื่องจาก schema ไม่มี FK constraint ไปยัง contacts
      const { data: taxList, error: taxErr } = await supabase
        .from('tax_records')
        .select('*')
        .eq('tax_year', selectedYear)
        .eq('tax_month', selectedMonth)
        .order('document_date', { ascending: false })
        .order('created_at', { ascending: false })

      if (taxErr) {
        console.warn('Cannot load tax_records:', taxErr)
        setTaxRecords([])
        setCreditNotes([])
        return
      }

      // โหลดใบลดหนี้ (Credit Notes) ประจำเดือน/ปี ที่เลือก
      const pad = (n) => String(n).padStart(2, '0')
      const startIso = `${selectedYear}-${pad(selectedMonth)}-01`
      const endDay = new Date(selectedYear, selectedMonth, 0).getDate()
      const endIso = `${selectedYear}-${pad(selectedMonth)}-${pad(endDay)}`
      const cnRes = await supabase
        .from('credit_notes')
        .select('*, sales_invoices(invoice_no)')
        .gte('issue_date', startIso)
        .lte('issue_date', endIso)
        .order('issue_date', { ascending: false })
        .order('created_at', { ascending: false })
        .then((res) => (res.error ? [] : (res.data || []).filter((c) => !isCancelledStatus(c.status))))
        .catch(() => [])

      const cnQtIds = [...new Set((cnRes || []).map((c) => c.quotation_id).filter(Boolean))]
      const cnItemsByQtId = new Map()
      if (cnQtIds.length > 0) {
        const { data: qtItems } = await supabase
          .from('quotation_items')
          .select('id, quotation_id, item_name, description, quantity, unit, unit_price, total_amount')
          .in('quotation_id', cnQtIds)
          .order('id', { ascending: true })
        ;(qtItems || []).forEach((it) => {
          if (!cnItemsByQtId.has(it.quotation_id)) cnItemsByQtId.set(it.quotation_id, [])
          cnItemsByQtId.get(it.quotation_id).push(it)
        })
      }

      const contactIds = [
        ...new Set([
          ...(taxList || []).map((r) => r.contact_id).filter(Boolean),
          ...(cnRes || []).map((c) => c.contact_id || c.customer_id).filter(Boolean),
        ]),
      ]
      const projectIds = [
        ...new Set([
          ...(taxList || []).map((r) => r.project_id).filter(Boolean),
          ...(cnRes || []).map((c) => c.project_id).filter(Boolean),
        ]),
      ]

      const [contactsRes, vendorsRes, customersRes, projectsRes] = await Promise.all([
        contactIds.length > 0
          ? supabase.from('contacts').select('id, company_name, business_name, tax_id, branch_code, address').in('id', contactIds)
          : { data: [] },
        contactIds.length > 0
          ? supabase.from('vendors').select('id, vendor_name, tax_id, address').in('id', contactIds)
          : { data: [] },
        contactIds.length > 0
          ? supabase.from('customers').select('id, customer_name, tax_id, address').in('id', contactIds)
          : { data: [] },
        projectIds.length > 0
          ? supabase.from('projects').select('id, project_code, project_name').in('id', projectIds)
          : { data: [] },
      ])

      const contactMap = {}
      for (const v of vendorsRes.data || []) {
        contactMap[v.id] = {
          id: v.id,
          company_name: v.vendor_name,
          business_name: v.vendor_name,
          tax_id: v.tax_id,
          branch_code: '00000',
          address: v.address,
        }
      }
      for (const cu of customersRes.data || []) {
        if (!contactMap[cu.id]) {
          contactMap[cu.id] = {
            id: cu.id,
            company_name: cu.customer_name,
            business_name: cu.customer_name,
            tax_id: cu.tax_id,
            branch_code: '00000',
            address: cu.address,
          }
        }
      }
      for (const c of contactsRes.data || []) {
        contactMap[c.id] = c
      }
      const projectMap = Object.fromEntries((projectsRes.data || []).map((p) => [p.id, p]))

      // cancel voids by status: a cancelled record/CN must never reach ภ.พ.30
      const mapped = (taxList || []).filter((r) => !isCancelledStatus(r.status)).map((r) => ({
        ...r,
        contacts: contactMap[r.contact_id] ? {
          ...contactMap[r.contact_id],
          company_name: contactMap[r.contact_id].company_name || contactMap[r.contact_id].business_name,
        } : (r.party_name ? { company_name: r.party_name } : null),
        projects: projectMap[r.project_id] || null,
      }))

      setTaxRecords(mapped)

      const mappedCns = (cnRes || []).map((cn) => {
        const cid = cn.contact_id || cn.customer_id
        const contactObj = cid && contactMap[cid]
          ? {
              ...contactMap[cid],
              company_name: contactMap[cid].company_name || contactMap[cid].business_name,
            }
          : null
        return {
          ...cn,
          contacts: contactObj,
          projects: projectMap[cn.project_id] || null,
          invoice_no: cn.sales_invoices?.invoice_no || '-',
          items: cnItemsByQtId.get(cn.quotation_id) || [],
        }
      })
      setCreditNotes(mappedCns)
    } catch (err) {
      console.error('Error loading tax records:', err)
      setTaxRecords([])
      setCreditNotes([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [selectedMonth, selectedYear])

  // Split into Output VAT, Input VAT, and WHT
  const outputVatRows = useMemo(() => {
    return taxRecords.filter((r) => r.tax_type === 'OUTPUT_VAT')
  }, [taxRecords])

  const inputVatRows = useMemo(() => {
    return taxRecords.filter((r) => r.tax_type === 'INPUT_VAT')
  }, [taxRecords])

  const whtRows = useMemo(() => {
    return taxRecords.filter((r) => {
      if (r.tax_type !== 'WHT_3' && r.tax_type !== 'WHT_53') return false
      if (whtFormFilter !== 'ALL' && r.tax_type !== whtFormFilter) return false
      return true
    }).map((r) => {
      // show the payee the certificate and RD file use
      const payee = resolveWhtRow(r, r.contacts)
      return { ...r, contacts: { ...r.contacts, company_name: payee.name, tax_id: payee.taxId, branch_code: payee.branchCode, address: payee.address } }
    })
  }, [taxRecords, whtFormFilter])

  // Search narrows the tables on screen only; totals and exports always cover the whole tax period.
  const qText = searchQuery.trim().toLowerCase()
  const bySearch = (list) => (!qText ? list : list.filter((r) =>
    [r.document_no, r.vendor_tax_invoice_no, r.tax_invoice_no, r.cn_no, r.doc_no, r.party_name, r.contacts?.company_name, r.projects?.project_code, r.projects?.project_name]
      .some((v) => String(v || '').toLowerCase().includes(qText))))

  // Totals calculations
  const totalOutputBase = outputVatRows.reduce((s, r) => s + Number(r.base_amount || 0), 0)
  const totalOutputVat = outputVatRows.reduce((s, r) => s + Number(r.vat_amount || 0), 0)

  const totalInputBase = inputVatRows.reduce((s, r) => s + Number(r.base_amount || 0), 0)
  const totalInputVat = inputVatRows.reduce((s, r) => s + Number(r.vat_amount || 0), 0)

  const totalWhtBase = whtRows.reduce((s, r) => s + Number(r.base_amount || 0), 0)
  const totalWhtAmount = whtRows.reduce((s, r) => s + Number(r.wht_amount || 0), 0)

  // Net VAT payable or refundable (ภาษีขาย - ภาษีซื้อ - เครดิตภาษียกมาจากเดือนก่อน)
  const netVatPayable = totalOutputVat - totalInputVat - Number(vatCarryForward || 0)

  const totalCnSubtotal = creditNotes.reduce((s, c) => s + Number(c.subtotal || 0), 0)
  const totalCnVat = creditNotes.reduce((s, c) => s + Number(c.vat_amount || 0), 0)
  const totalCnAmount = creditNotes.reduce((s, c) => s + Number(c.total_amount || 0), 0)

  // Export Credit Notes CSV
  const handleExportCreditNotes = () => {
    const headers = [
      'ลำดับ', 'วันที่ออก CN', 'เลขที่ใบลดหนี้', 'อ้างอิงใบแจ้งหนี้', 'ลูกค้า', 'โครงการ',
      'รายการสินค้า/บริการที่ขาย', 'การรับ/จ่ายเงิน', 'เหตุผล', 'มูลค่าก่อน VAT', 'VAT 7%', 'ยอดลดหนี้รวม'
    ]
    const rows = creditNotes.map((cn, i) => [
      i + 1,
      cn.issue_date,
      cn.cn_no,
      cn.invoice_no,
      cn.contacts?.company_name || 'ลูกค้าทั่วไป',
      cn.projects ? `[${cn.projects.project_code}] ${cn.projects.project_name || ''}` : 'ส่วนกลางบริษัท',
      (cn.items || []).map((it) => `${it.item_name} (${it.quantity} ${it.unit || ''})`).join('; ') || '-',
      cn.refund_method === 'cash' ? 'คืนเงินสด' : cn.refund_method === 'bank' ? 'คืนเงินโอนธนาคาร' : 'ลดยอดลูกหนี้ (AR)',
      cn.reason || '-',
      Number(cn.subtotal || 0).toFixed(2),
      Number(cn.vat_amount || 0).toFixed(2),
      Number(cn.total_amount || 0).toFixed(2),
    ])
    exportToCSV(`รายงานใบลดหนี้_CN_${selectedYear}_${selectedMonth}`, headers, rows)
  }

  // Export Output VAT CSV
  const handleExportOutputVAT = () => {
    const headers = [
      'ลำดับ', 'วันที่', 'เลขที่ใบกำกับภาษี', 'ชื่อผู้ซื้อสินค้า/บริการ', 'โครงการ',
      'เลขประจำตัวผู้เสียภาษี', 'สาขา', 'มูลค่าสินค้า/บริการ', 'ภาษีมูลค่าเพิ่ม 7%'
    ]
    const rows = outputVatRows.map((r, i) => [
      i + 1,
      r.document_date,
      r.document_no,
      r.contacts?.company_name || 'ลูกค้าทั่วไป',
      r.projects?.project_code || '-',
      r.contacts?.tax_id || '-',
      r.contacts?.branch_code || '00000',
      r.base_amount,
      r.vat_amount,
    ])
    exportToCSV(`รายงานภาษีขาย_ภพ30_${selectedYear}_${selectedMonth}`, headers, rows)
  }

  // Export Input VAT CSV
  const handleExportInputVAT = () => {
    const headers = [
      'ลำดับ', 'วันที่', 'ใบกำกับภาษีผู้ขาย', 'เลขที่เอกสารภายใน', 'ชื่อผู้ขาย/ผู้ให้บริการ',
      'โครงการ', 'เลขประจำตัวผู้เสียภาษี', 'มูลค่าสินค้า/บริการ', 'ภาษีมูลค่าเพิ่ม 7%'
    ]
    const rows = inputVatRows.map((r, i) => [
      i + 1,
      r.document_date,
      r.vendor_tax_invoice_no || r.document_no,
      r.document_no,
      r.contacts?.company_name || 'ผู้จำหน่าย/คู่ค้า',
      r.projects?.project_code || '-',
      r.contacts?.tax_id || '-',
      r.base_amount,
      r.vat_amount,
    ])
    exportToCSV(`รายงานภาษีซื้อ_ภพ30_${selectedYear}_${selectedMonth}`, headers, rows)
  }

  // Export RD Prep file for WHT
  const handleExportRDPrep = () => {
    const records = whtRowsForOutput(whtRows).map((r) => resolveWhtRow(r, r.contacts))
    if (records.length === 0) { toast('ไม่มีรายการภาษีหัก ณ ที่จ่ายสำหรับส่งออก'); return }
    try {
      exportRDPrepWHT(`RDPREP_WHT_${selectedYear}_${selectedMonth}`, records, whtFormFilter)
    } catch (err) {
      toast(err.message)
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Percent}
        title="ระบบภาษี ภ.พ.30 / WHT"
        subtitle="สรุปภาษีขาย ภาษีซื้อ ภาษีหัก ณ ที่จ่าย และใบลดหนี้ตามงวดภาษีที่เลือก"
        actions={
            <div className="flex flex-wrap items-center gap-2">
              <Calendar className="h-4 w-4 text-slate-500 shrink-0 dark:text-slate-400" />
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-300 shrink-0">งวดภาษี</span>
              <div className="w-[155px]">
                <SearchableSelect
                  value={String(selectedMonth)}
                  onChange={(val) => {
                    if (val) setSelectedMonth(Number(val))
                  }}
                  size="sm"
                  options={[
                    'มกราคม (01)', 'กุมภาพันธ์ (02)', 'มีนาคม (03)', 'เมษายน (04)',
                    'พฤษภาคม (05)', 'มิถุนายน (06)', 'กรกฎาคม (07)', 'สิงหาคม (08)',
                    'กันยายน (09)', 'ตุลาคม (10)', 'พฤศจิกายน (11)', 'ธันวาคม (12)',
                  ].map((m, idx) => ({
                    value: String(idx + 1),
                    label: m,
                    keywords: `${m} ${idx + 1}`,
                  }))}
                />
              </div>
              <div className="w-[175px]">
                <SearchableSelect
                  value={String(selectedYear)}
                  onChange={(val) => {
                    if (val) setSelectedYear(Number(val))
                  }}
                  size="sm"
                  options={[currentYear + 1, currentYear, currentYear - 1, currentYear - 2].map((y) => ({
                    value: String(y),
                    label: `${y} (พ.ศ. ${y + 543})`,
                    keywords: `${y} ${y + 543}`,
                  }))}
                />
              </div>
              <Button variant="secondary" onClick={loadData} icon={<RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />}>
                รีเฟรช
              </Button>
            </div>
        }
      />

      {/* Company tax identity */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
          <Building2 className="h-4 w-4 text-slate-400 dark:text-slate-500" />
          {company.name}
        </div>
        <div className="mt-2 grid grid-cols-1 gap-1 text-sm text-slate-500 sm:grid-cols-3 dark:text-slate-400">
          <div>
            <span className="font-semibold text-slate-600 dark:text-slate-400">เลขผู้เสียภาษี:</span> <span className="font-mono font-bold text-sky-800">{company.taxId || '-'}</span> | {company.branch}
          </div>
          <div>
            <span className="font-semibold text-slate-600 dark:text-slate-400">ที่ตั้ง:</span> {[company.address, company.postcode].filter(Boolean).join(' ') || '-'}
          </div>
          <div>
            <span className="font-semibold text-slate-600 dark:text-slate-400">โทรศัพท์:</span> {company.phone || '-'}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="relative min-w-[220px] flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className="erp-field pl-9" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="ค้นหาเลขที่เอกสาร ใบกำกับ คู่ค้า โครงการ..." />
        </div>
        <span className="text-xs text-slate-500 dark:text-slate-400">ค้นหาเฉพาะรายการในตาราง ยอดรวมและไฟล์ส่งออกยังเป็นทั้งงวดภาษี</span>
      </div>

      {/* VAT Summary Comparison Bar (ภ.พ.30 Net) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-4 bg-sky-50/70 rounded-xl border border-sky-200 shadow-2xs flex items-center justify-between">
          <div>
            <span className="text-xs text-sky-700 font-medium block">ภาษีขายเดือนนี้</span>
            <span className="text-lg font-bold text-sky-900 font-sans tabular-nums">{formatBaht(totalOutputVat)}</span>
          </div>
          <span className="text-sm bg-sky-200/70 text-sky-800 px-2.5 py-0.5 rounded-md font-semibold">
            {outputVatRows.length} ใบกำกับ
          </span>
        </div>

        <div className="p-4 bg-emerald-50/70 rounded-xl border border-emerald-200 shadow-2xs flex items-center justify-between">
          <div>
            <span className="text-xs text-emerald-700 font-medium block">ภาษีซื้อเดือนนี้</span>
            <span className="text-lg font-bold text-emerald-900 font-sans tabular-nums">{formatBaht(totalInputVat)}</span>
          </div>
          <span className="text-sm bg-emerald-200/70 text-emerald-800 px-2.5 py-0.5 rounded-md font-semibold">
            {inputVatRows.length} ใบกำกับ
          </span>
        </div>

        <div className={`p-4 rounded-xl border shadow-2xs flex flex-col justify-between gap-2 ${
          netVatPayable >= 0 ? 'bg-amber-50/70 border-amber-200' : 'bg-purple-50/70 border-purple-200'
        }`}>
          <div className="flex items-center justify-between">
            <div>
              <span className={`text-xs font-medium block ${netVatPayable >= 0 ? 'text-amber-700' : 'text-purple-700'}`}>
                {netVatPayable >= 0 ? 'ภาษีมูลค่าเพิ่มที่ต้องชำระ (ภ.พ.30)' : 'ภาษีชำระเกิน (ขอคืน/เครดิตยกไป)'}
              </span>
              <span className={`text-lg font-bold font-sans tabular-nums ${netVatPayable >= 0 ? 'text-amber-900' : 'text-purple-900'}`}>
                {formatBaht(Math.abs(netVatPayable))}
              </span>
            </div>
            <span className="text-sm font-semibold text-slate-500 dark:text-slate-400">
              {netVatPayable >= 0 ? 'ยื่นแบบนำส่ง' : 'เครดิตภาษี'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-amber-200/70 text-xs">
            <span className="text-slate-600 dark:text-slate-400">เครดิตภาษียกมาจากเดือนก่อน:</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={vatCarryForward || ''}
              placeholder="0.00"
              onChange={(e) => {
                const v = Math.max(0, Number(e.target.value || 0))
                setVatCarryForward(v)
                try {
                  window.localStorage.setItem(carryKey, String(v))
                } catch {}
              }}
              className="w-24 px-2 py-0.5 text-right border border-amber-300 rounded bg-white text-slate-900 font-semibold tabular-nums dark:text-slate-100 dark:bg-slate-900"
            />
          </div>
        </div>
      </div>

      {/* Tabs Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-700">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('output_vat')}
            className={`px-3.5 py-2 text-sm font-semibold rounded-lg border whitespace-nowrap transition cursor-pointer ${
              activeTab === 'output_vat'
                ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-2xs'
                : 'bg-white text-slate-700 hover:border-sky-400 hover:text-sky-700 hover:bg-sky-50/40 border-slate-300 dark:text-slate-300 dark:bg-slate-900 dark:border-slate-700'
            }`}
          >
            ภาษีขาย (ภ.พ.30)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('input_vat')}
            className={`px-3.5 py-2 text-sm font-semibold rounded-lg border whitespace-nowrap transition cursor-pointer ${
              activeTab === 'input_vat'
                ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-2xs'
                : 'bg-white text-slate-700 hover:border-sky-400 hover:text-sky-700 hover:bg-sky-50/40 border-slate-300 dark:text-slate-300 dark:bg-slate-900 dark:border-slate-700'
            }`}
          >
            ภาษีซื้อ (ภ.พ.30)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('wht')}
            className={`px-3.5 py-2 text-sm font-semibold rounded-lg border whitespace-nowrap transition cursor-pointer ${
              activeTab === 'wht'
                ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-2xs'
                : 'bg-white text-slate-700 hover:border-sky-400 hover:text-sky-700 hover:bg-sky-50/40 border-slate-300 dark:text-slate-300 dark:bg-slate-900 dark:border-slate-700'
            }`}
          >
            หัก ณ ที่จ่าย (ภ.ง.ด.3/53)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('credit_notes')}
            className={`px-3.5 py-2 text-sm font-semibold rounded-lg border whitespace-nowrap transition cursor-pointer ${
              activeTab === 'credit_notes'
                ? 'bg-rose-700 text-white border-rose-800 shadow-2xs'
                : 'bg-white text-slate-700 hover:border-rose-400 hover:text-rose-700 hover:bg-rose-50/40 border-slate-300 dark:text-slate-300 dark:bg-slate-900 dark:border-slate-700'
            }`}
          >
            ใบลดหนี้ ({creditNotes.length})
          </button>
        </div>

        {/* Action Button for Current Tab */}
        <div className="shrink-0">
          {activeTab === 'output_vat' && (
            <Button onClick={handleExportOutputVAT} icon={<Download className="h-4 w-4" />}>
              ส่งออกภาษีขาย ภ.พ.30
            </Button>
          )}
          {activeTab === 'input_vat' && (
            <Button onClick={handleExportInputVAT} icon={<Download className="h-4 w-4" />}>
              ส่งออกภาษีซื้อ ภ.พ.30
            </Button>
          )}
          {activeTab === 'wht' && (
            <Button onClick={handleExportRDPrep} icon={<Download className="h-4 w-4" />}>
              ส่งออกไฟล์ RD Prep
            </Button>
          )}
          {activeTab === 'credit_notes' && (
            <Button variant="danger" onClick={handleExportCreditNotes} icon={<Download className="h-4 w-4" />}>
              ส่งออกใบลดหนี้
            </Button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="erp-empty rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">กำลังโหลดรายงานภาษี...</div>
      ) : activeTab === 'output_vat' ? (
        /* TAB 1: รายงานภาษีขาย (OUTPUT VAT) */
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="p-3 bg-slate-50 border-b border-slate-200 flex justify-between items-center text-sm dark:bg-slate-800/60 dark:border-slate-700">
            <span className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300">
              <FileText className="h-4 w-4 text-slate-400 dark:text-slate-500" />
              รายงานภาษีขาย ประจำเดือน {selectedMonth}/{selectedYear} (ตามมาตรา 87(1) แห่งประมวลรัษฎากร)
            </span>
            <span className="text-slate-500 dark:text-slate-400">รวมทั้งสิ้น {outputVatRows.length} รายการ</span>
          </div>

          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-400">
              <thead className="erp-thead">
                <tr>
                  <th className="w-10 px-3 py-2.5 text-center whitespace-nowrap">ลำดับ</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">วัน เดือน ปี</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">เลขที่ใบกำกับภาษี</th>
                  <th className="px-3 py-2.5 min-w-[180px]">ลูกค้า</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">โครงการ</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">เลขผู้เสียภาษี</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">สาขา</th>
                  <th className="px-3 py-2.5 text-right font-bold text-slate-700 whitespace-nowrap dark:text-slate-300">มูลค่าสินค้า (บาท)</th>
                  <th className="px-3 py-2.5 text-right font-bold text-sky-800 whitespace-nowrap">ภาษีมูลค่าเพิ่ม 7%</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">ดู</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {outputVatRows.length === 0 ? (
                  <tr>
                    <td colSpan="10" className="erp-empty">
                      ไม่พบข้อมูลภาษีขายในงวดเดือนที่เลือก
                    </td>
                  </tr>
                ) : (
                  bySearch(outputVatRows).map((row, idx) => (
                    <tr
                      key={row.id}
                      onClick={() => setSelectedTaxDetail(row)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition group"
                    >
                      <td className="px-3 py-2.5 text-center text-slate-400 font-mono whitespace-nowrap dark:text-slate-500">{idx + 1}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{formatThaiDate(row.document_date, false)}</td>
                      <td className="px-3 py-2.5 font-mono font-bold whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className={Number(row.base_amount) < 0 || row.document_no?.startsWith('CN-') ? 'text-rose-700' : 'text-sky-800'}>
                            {row.document_no}
                          </span>
                          {(Number(row.base_amount) < 0 || row.document_no?.startsWith('CN-')) && (
                            <span className="text-[9px] bg-rose-100 text-rose-800 font-bold px-1.5 py-0.5 rounded">
                              ใบลดหนี้
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-slate-900 min-w-[180px] dark:text-slate-100">{row.contacts?.company_name || 'ลูกค้าทั่วไป'}</td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap dark:text-slate-400">{row.projects?.project_code || '-'}</td>
                      <td className="px-3 py-2.5 font-mono text-xs text-slate-500 whitespace-nowrap dark:text-slate-400">{row.contacts?.tax_id || '-'}</td>
                      <td className="px-3 py-2.5 text-center font-mono text-xs whitespace-nowrap">{row.contacts?.branch_code || '00000'}</td>
                      <td className={`px-3 py-2.5 text-right font-mono font-bold whitespace-nowrap tabular-nums ${Number(row.base_amount) < 0 ? 'text-rose-600' : 'text-slate-900 dark:text-slate-100'}`}>
                        {formatBaht(row.base_amount)}
                      </td>
                      <td className={`px-3 py-2.5 text-right font-mono font-bold whitespace-nowrap tabular-nums ${Number(row.vat_amount) < 0 ? 'text-rose-600' : 'text-sky-800'}`}>
                        {formatBaht(row.vat_amount)}
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setSelectedTaxDetail(row)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-700 hover:text-sky-600 hover:border-sky-200 transition cursor-pointer"
                          title="ดูรายละเอียดภาษี"
                          aria-label="ดูรายละเอียดภาษี"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {outputVatRows.length > 0 && (
                <tfoot className="bg-slate-100/75 font-bold text-sm border-t-2 border-slate-300 dark:bg-slate-800 dark:border-slate-700">
                  <tr>
                    <td colSpan="7" className="px-3 py-2.5 text-right text-slate-700 whitespace-nowrap dark:text-slate-300">
                      ยอดรวมภาษีขาย:
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-900 whitespace-nowrap tabular-nums dark:text-slate-100">
                      {formatBaht(totalOutputBase)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-sky-900 text-sm whitespace-nowrap tabular-nums">
                      {formatBaht(totalOutputVat)}
                    </td>
                    <td className="px-3 py-2.5 bg-slate-100/75 dark:bg-slate-800"></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      ) : activeTab === 'input_vat' ? (
        /* TAB 2: รายงานภาษีซื้อ (INPUT VAT) */
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="p-3 bg-slate-50 border-b border-slate-200 flex justify-between items-center text-sm dark:bg-slate-800/60 dark:border-slate-700">
            <span className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300">
              <FileText className="h-4 w-4 text-slate-400 dark:text-slate-500" />
              รายงานภาษีซื้อ ประจำเดือน {selectedMonth}/{selectedYear} (ตามมาตรา 87(2) แห่งประมวลรัษฎากร)
            </span>
            <span className="text-slate-500 dark:text-slate-400">รวมทั้งสิ้น {inputVatRows.length} รายการ</span>
          </div>

          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-400">
              <thead className="erp-thead">
                <tr>
                  <th className="w-10 px-3 py-2.5 text-center whitespace-nowrap">ลำดับ</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">วัน เดือน ปี</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">ใบกำกับภาษีผู้ขาย</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">เลขที่เอกสารภายใน</th>
                  <th className="px-3 py-2.5 min-w-[180px]">ผู้ขาย</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">โครงการ</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">เลขผู้เสียภาษี</th>
                  <th className="px-3 py-2.5 text-right font-bold text-slate-700 whitespace-nowrap dark:text-slate-300">มูลค่าสินค้า (บาท)</th>
                  <th className="px-3 py-2.5 text-right font-bold text-emerald-800 whitespace-nowrap">ภาษีมูลค่าเพิ่ม 7%</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">ดู</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {inputVatRows.length === 0 ? (
                  <tr>
                    <td colSpan="10" className="erp-empty">
                      ไม่พบข้อมูลภาษีซื้อในงวดเดือนที่เลือก
                    </td>
                  </tr>
                ) : (
                  bySearch(inputVatRows).map((row, idx) => (
                    <tr
                      key={row.id}
                      onClick={() => setSelectedTaxDetail(row)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition group"
                    >
                      <td className="px-3 py-2.5 text-center text-slate-400 font-mono whitespace-nowrap dark:text-slate-500">{idx + 1}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{formatThaiDate(row.document_date, false)}</td>
                      <td className="px-3 py-2.5 font-mono font-bold text-emerald-800 whitespace-nowrap">
                        {row.vendor_tax_invoice_no || row.document_no}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs text-slate-500 whitespace-nowrap dark:text-slate-400">{row.document_no}</td>
                      <td className="px-3 py-2.5 font-semibold text-slate-900 min-w-[180px] dark:text-slate-100">{row.contacts?.company_name || 'ผู้จำหน่าย/คู่ค้า'}</td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap dark:text-slate-400">{row.projects?.project_code || '-'}</td>
                      <td className="px-3 py-2.5 font-mono text-xs text-slate-500 whitespace-nowrap dark:text-slate-400">{row.contacts?.tax_id || '-'}</td>
                      <td className="px-3 py-2.5 text-right font-sans tabular-nums font-bold text-slate-900 whitespace-nowrap dark:text-slate-100">{formatBaht(row.base_amount)}</td>
                      <td className="px-3 py-2.5 text-right font-sans tabular-nums font-bold text-emerald-800 whitespace-nowrap">{formatBaht(row.vat_amount)}</td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setSelectedTaxDetail(row)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-slate-700 hover:text-emerald-600 hover:border-emerald-200 transition cursor-pointer"
                          title="ดูรายละเอียดภาษี"
                          aria-label="ดูรายละเอียดภาษี"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {inputVatRows.length > 0 && (
                <tfoot className="bg-slate-100/75 font-bold text-sm border-t-2 border-slate-300 dark:bg-slate-800 dark:border-slate-700">
                  <tr>
                    <td colSpan="7" className="px-3 py-2.5 text-right text-slate-700 whitespace-nowrap dark:text-slate-300">
                      ยอดรวมภาษีซื้อ:
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-900 whitespace-nowrap tabular-nums dark:text-slate-100">
                      {formatBaht(totalInputBase)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-emerald-900 text-sm whitespace-nowrap tabular-nums">
                      {formatBaht(totalInputVat)}
                    </td>
                    <td className="px-3 py-2.5 bg-slate-100/75 dark:bg-slate-800"></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      ) : activeTab === 'wht' ? (
        /* TAB 3: รายงานภาษีหัก ณ ที่จ่าย (WITHHOLDING TAX - ภ.ง.ด.3 / ภ.ง.ด.53) */
        <div className="space-y-4">
          {/* Sub-Filter for WHT */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300"><Filter className="h-4 w-4 text-slate-400 dark:text-slate-500" /> ประเภทแบบยื่น</span>
              <div className="flex gap-1">
                <button
                  onClick={() => setWhtFormFilter('ALL')}
                  className={`px-3 py-1 rounded-lg text-sm font-semibold transition ${
                    whtFormFilter === 'ALL' ? 'bg-[var(--primary)] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:text-slate-400 dark:bg-slate-800'
                  }`}
                >
                  ทั้งหมด
                </button>
                <button
                  onClick={() => setWhtFormFilter('WHT_3')}
                  className={`px-3 py-1 rounded-lg text-sm font-semibold transition ${
                    whtFormFilter === 'WHT_3' ? 'bg-[var(--primary)] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:text-slate-400 dark:bg-slate-800'
                  }`}
                >
                  ภ.ง.ด.3 บุคคลธรรมดา
                </button>
                <button
                  onClick={() => setWhtFormFilter('WHT_53')}
                  className={`px-3 py-1 rounded-lg text-sm font-semibold transition ${
                    whtFormFilter === 'WHT_53' ? 'bg-[var(--primary)] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:text-slate-400 dark:bg-slate-800'
                  }`}
                >
                  ภ.ง.ด.53 นิติบุคคล
                </button>
              </div>
            </div>

            <div className="flex items-center gap-4 text-sm font-bold tabular-nums">
              <div>ฐานภาษีรวม: <span className="text-slate-900 dark:text-slate-100">{formatBaht(totalWhtBase)}</span></div>
              <div>ภาษีหักรวม: <span className="text-purple-800">{formatBaht(totalWhtAmount)}</span></div>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-400">
                <thead className="erp-thead">
                  <tr>
                    <th className="w-10 px-3 py-2.5 text-center whitespace-nowrap">ลำดับ</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">วัน เดือน ปี</th>
                    <th className="px-3 py-2.5 text-center whitespace-nowrap">แบบฟอร์ม</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">เลขที่เอกสาร</th>
                    <th className="px-3 py-2.5 min-w-[180px]">ผู้ถูกหักภาษี</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">เลขผู้เสียภาษี</th>
                    <th className="px-3 py-2.5 text-center whitespace-nowrap">อัตราภาษี (%)</th>
                    <th className="px-3 py-2.5 text-right font-bold text-slate-700 whitespace-nowrap dark:text-slate-300">ยอดเงินได้ (บาท)</th>
                    <th className="px-3 py-2.5 text-right font-bold text-purple-800 whitespace-nowrap">ภาษีที่หัก</th>
                    <th className="px-3 py-2.5 text-center whitespace-nowrap">ดู</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {whtRows.length === 0 ? (
                    <tr>
                      <td colSpan="10" className="erp-empty">
                        ไม่พบข้อมูลภาษีหัก ณ ที่จ่ายในงวดเดือนและประเภทที่เลือก
                      </td>
                    </tr>
                  ) : (
                    bySearch(whtRows).map((row, idx) => (
                      <tr
                        key={row.id}
                        onClick={() => setSelectedTaxDetail(row)}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition group"
                      >
                        <td className="px-3 py-2.5 text-center text-slate-400 font-mono whitespace-nowrap dark:text-slate-500">{idx + 1}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{formatThaiDate(row.document_date, false)}</td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                            row.tax_type === 'WHT_3' ? 'bg-amber-100 text-amber-800' : 'bg-purple-100 text-purple-800'
                          }`}>
                            {row.tax_type === 'WHT_3' ? 'ภ.ง.ด.3' : 'ภ.ง.ด.53'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono font-bold text-slate-900 whitespace-nowrap dark:text-slate-100">{row.document_no}</td>
                        <td className="px-3 py-2.5 font-semibold text-slate-900 min-w-[180px] dark:text-slate-100">{row.contacts?.company_name || 'คู่ค้า'}</td>
                        <td className="px-3 py-2.5 font-mono text-xs text-slate-500 whitespace-nowrap dark:text-slate-400">{row.contacts?.tax_id || '-'}</td>
                        <td className="px-3 py-2.5 text-center font-mono font-bold text-amber-700 whitespace-nowrap">{row.wht_rate || 3}%</td>
                        <td className="px-3 py-2.5 text-right font-sans tabular-nums font-bold text-slate-900 whitespace-nowrap dark:text-slate-100">{formatBaht(row.base_amount)}</td>
                        <td className="px-3 py-2.5 text-right font-sans tabular-nums font-bold text-purple-800 whitespace-nowrap">{formatBaht(row.wht_amount)}</td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => setSelectedTaxDetail(row)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-purple-50 dark:hover:bg-slate-700 hover:text-purple-600 hover:border-purple-200 transition cursor-pointer"
                            title="ดูรายละเอียดภาษี"
                            aria-label="ดูรายละเอียดภาษี"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {whtRows.length > 0 && (
                  <tfoot className="bg-slate-100/75 font-bold text-sm border-t-2 border-slate-300 dark:bg-slate-800 dark:border-slate-700">
                    <tr>
                      <td colSpan="7" className="px-3 py-2.5 text-right text-slate-700 whitespace-nowrap dark:text-slate-300">
                        ยอดรวมภาษีหัก ณ ที่จ่าย:
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-900 whitespace-nowrap tabular-nums dark:text-slate-100">
                        {formatBaht(totalWhtBase)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-purple-900 text-sm whitespace-nowrap tabular-nums">
                        {formatBaht(totalWhtAmount)}
                      </td>
                      <td className="px-3 py-2.5 bg-slate-100/75 dark:bg-slate-800"></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      ) : (
        /* TAB 4: รายงานใบลดหนี้ (Credit Notes) */
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="px-4 py-3 bg-rose-50/70 border-b border-rose-200 flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-rose-900">
              <FileText className="h-4 w-4 text-rose-400" />
              รายงานใบลดหนี้ ประจำเดือน {selectedMonth}/{selectedYear}
            </span>
            <span className="text-xs text-rose-700 font-medium">
              {creditNotes.length} รายการ
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-400">
              <thead className="erp-thead">
                <tr>
                  <th className="px-3.5 py-2.5 w-10 text-center">#</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">วันที่ / เลขที่ CN</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">ใบแจ้งหนี้ / ลูกค้า</th>
                  <th className="px-3 py-2.5 min-w-[160px]">โครงการ</th>
                  <th className="px-3 py-2.5 min-w-[200px]">รายการสินค้า / บริการที่ขาย</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">การรับ-จ่าย / เหตุผล</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">ก่อน VAT</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap text-rose-800">VAT 7%</th>
                  <th className="px-3.5 py-2.5 text-right whitespace-nowrap font-bold text-slate-900 dark:text-slate-100">ยอดลดหนี้รวม</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">ดู</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {creditNotes.length === 0 ? (
                  <tr>
                    <td colSpan="10" className="erp-empty">
                      ไม่พบรายการใบลดหนี้ในเดือนที่เลือก
                    </td>
                  </tr>
                ) : (
                  bySearch(creditNotes).map((cn, idx) => (
                    <tr
                      key={cn.id}
                      onClick={() =>
                        setSelectedTaxDetail({
                          ...cn,
                          isCreditNote: true,
                          document_no: cn.cn_no,
                          document_date: cn.issue_date,
                          tax_month: selectedMonth,
                          tax_year: selectedYear,
                          base_amount: Number(cn.subtotal || 0),
                          vat_amount: Number(cn.vat_amount || 0),
                        })
                      }
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition"
                    >
                      <td className="px-3.5 py-2.5 text-center font-mono text-slate-400 dark:text-slate-500">{idx + 1}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="font-semibold text-rose-700 block">{cn.cn_no}</span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">{formatThaiDate(cn.issue_date, false)}</span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="font-medium text-slate-900 block dark:text-slate-100">{cn.contacts?.company_name || 'ลูกค้าทั่วไป'}</span>
                        <span className="text-xs text-sky-700 font-mono">อ้างอิง: {cn.invoice_no}</span>
                      </td>
                      <td className="px-3 py-2.5 min-w-[160px]">
                        {cn.projects ? (
                          <span className="text-sm font-medium text-sky-800">
                            [{cn.projects.project_code}] {cn.projects.project_name}
                          </span>
                        ) : (
                          <span className="text-sm text-slate-400 dark:text-slate-500">ส่วนกลางบริษัท</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 min-w-[200px]">
                        {cn.items && cn.items.length > 0 ? (
                          <div className="space-y-0.5">
                            {cn.items.slice(0, 2).map((it, i2) => (
                              <div key={it.id || i2} className="text-xs text-slate-700 truncate max-w-[240px] dark:text-slate-300">
                                • {it.item_name} ({Number(it.quantity || 0)} {it.unit || ''})
                              </div>
                            ))}
                            {cn.items.length > 2 && (
                              <span className="text-xs text-slate-400 dark:text-slate-500">+{cn.items.length - 2} รายการ</span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400 dark:text-slate-500">-</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="inline-block rounded-md bg-slate-100 text-slate-700 px-2 py-0.5 text-xs font-medium mb-0.5 dark:text-slate-300 dark:bg-slate-800">
                          {cn.refund_method === 'cash'
                            ? 'คืนเงินสด'
                            : cn.refund_method === 'bank'
                            ? 'คืนโอนธนาคาร'
                            : 'ลดยอดลูกหนี้ (AR)'}
                        </span>
                        <p className="text-xs text-slate-500 truncate max-w-[180px] dark:text-slate-400" title={cn.reason || ''}>
                          {cn.reason || '-'}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-right font-sans tabular-nums whitespace-nowrap">
                        {formatBaht(cn.subtotal || 0)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-sans tabular-nums text-rose-700 whitespace-nowrap">
                        {formatBaht(cn.vat_amount || 0)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-sans tabular-nums font-bold text-slate-900 whitespace-nowrap dark:text-slate-100">
                        {formatBaht(cn.total_amount || 0)}
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedTaxDetail({
                              ...cn,
                              isCreditNote: true,
                              document_no: cn.cn_no,
                              document_date: cn.issue_date,
                              tax_month: selectedMonth,
                              tax_year: selectedYear,
                              base_amount: Number(cn.subtotal || 0),
                              vat_amount: Number(cn.vat_amount || 0),
                            })
                          }
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-rose-50 dark:hover:bg-slate-700 hover:text-rose-600 hover:border-rose-200 transition cursor-pointer"
                          title="ดูรายละเอียดใบลดหนี้"
                          aria-label="ดูรายละเอียดใบลดหนี้"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {creditNotes.length > 0 && (
                <tfoot className="bg-slate-100/75 font-bold text-sm border-t-2 border-slate-300 dark:bg-slate-800 dark:border-slate-700">
                  <tr>
                    <td colSpan="6" className="px-3.5 py-2.5 text-right text-slate-700 dark:text-slate-300">
                      รวมใบลดหนี้ ({creditNotes.length} ฉบับ):
                    </td>
                    <td className="px-3 py-2.5 text-right font-sans tabular-nums whitespace-nowrap">
                      {formatBaht(totalCnSubtotal)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-sans tabular-nums text-rose-800 whitespace-nowrap">
                      {formatBaht(totalCnVat)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-sans tabular-nums text-rose-900 text-sm whitespace-nowrap">
                      {formatBaht(totalCnAmount)}
                    </td>
                    <td className="px-3 py-2.5 bg-slate-100/75 dark:bg-slate-800"></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Detail Modal for Tax Record */}
      {selectedTaxDetail && (
        <TaxRecordDetailModal
          row={selectedTaxDetail}
          onClose={() => setSelectedTaxDetail(null)}
        />
      )}
    </div>
  )
}

function TaxRecordDetailModal({ row, onClose }) {
  if (!row) return null

  const isOutputVat = row.tax_type === 'OUTPUT_VAT'
  const isInputVat = row.tax_type === 'INPUT_VAT'
  const isWht = row.tax_type === 'WHT_3' || row.tax_type === 'WHT_53'

  let badgeText = 'ภาษี'
  let badgeColor = 'bg-sky-500/30 text-sky-300 border-sky-400/40'
  if (row.isCreditNote) {
    badgeText = 'ใบลดหนี้ (Credit Note)'
    badgeColor = 'bg-rose-500/30 text-rose-200 border-rose-400/40'
  } else if (isOutputVat) {
    badgeText = 'ภาษีขาย (Output VAT - ภ.พ.30)'
    badgeColor = 'bg-sky-500/30 text-sky-300 border-sky-400/40'
  } else if (isInputVat) {
    badgeText = 'ภาษีซื้อ (Input VAT - ภ.พ.30)'
    badgeColor = 'bg-emerald-500/30 text-emerald-300 border-emerald-400/40'
  } else if (row.tax_type === 'WHT_3') {
    badgeText = 'ภาษีหัก ณ ที่จ่าย ภ.ง.ด.3 (บุคคลธรรมดา)'
    badgeColor = 'bg-amber-500/30 text-amber-300 border-amber-400/40'
  } else if (row.tax_type === 'WHT_53') {
    badgeText = 'ภาษีหัก ณ ที่จ่าย ภ.ง.ด.53 (นิติบุคคล)'
    badgeColor = 'bg-purple-500/30 text-purple-300 border-purple-400/40'
  }

  const taxAmount = Number(isWht ? (row.wht_amount || 0) : (row.vat_amount || 0))
  const baseAmount = Number(row.base_amount || 0)
  const totalAmount = isWht ? (baseAmount - taxAmount) : (baseAmount + taxAmount)

  return (
    <Modal onClose={onClose} size="md" className="overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-slate-900 to-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center dark:bg-slate-900">
              <FileText className="w-5 h-5 text-sky-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-white font-mono">{row.document_no}</h3>
                <span className={`px-2 py-0.5 rounded text-xs font-bold border ${badgeColor}`}>
                  {badgeText}
                </span>
              </div>
              <p className="text-sm text-slate-300">
                รายละเอียดรายการภาษีและแบบแสดงรายการ (Tax Record Audit)
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition dark:text-slate-500"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 text-sm text-slate-700 dark:text-slate-300">
          {/* Contact & Document Card */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50/80 dark:bg-slate-800/50 p-4 rounded-xl border border-slate-200 dark:border-slate-700">
            <div>
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                {isOutputVat ? 'ลูกค้า / ผู้ซื้อสินค้า' : 'ผู้ขาย / ผู้ให้บริการ (คู่ค้า)'}
              </p>
              <p className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                {row.contacts?.company_name || 'คู่ค้า / ลูกค้า'}
              </p>
              <p className="text-xs text-slate-500 font-mono mt-0.5 dark:text-slate-400">
                เลขประจำตัวผู้เสียภาษี: {row.contacts?.tax_id || '-'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5 dark:text-slate-400">
                สาขา: {row.contacts?.branch_code || '00000'} {row.contacts?.address ? `· ${row.contacts.address}` : ''}
              </p>
            </div>
            <div>
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400">โครงการ / ไซต์งาน</p>
              {row.projects?.id || row.project_id ? (
                <Link
                  to={`/projects/${row.projects?.id || row.project_id}`}
                  className="inline-flex items-center gap-1.5 text-sm font-bold text-sky-700 dark:text-sky-400 hover:underline mt-0.5"
                >
                  <Building2 className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span>
                    [{row.projects?.project_code || 'โครงการ'}]
                    {row.projects?.project_name ? ` ${row.projects.project_name}` : ''}
                  </span>
                  <ExternalLink className="w-3 h-3 text-slate-400 dark:text-slate-500" />
                </Link>
              ) : (
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-300 mt-0.5">
                  {row.projects?.project_code || 'ส่วนกลางบริษัท'}
                </p>
              )}
            </div>
            <div>
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400">วันที่เอกสาร / วันที่เกิดภาษี</p>
              <p className="text-sm font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                {formatThaiDate(row.document_date, false)}
              </p>
              <p className="text-xs text-slate-500 mt-0.5 dark:text-slate-400">
                งวดภาษี: เดือน {row.tax_month} / ปี {row.tax_year}
              </p>
            </div>
            <div>
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400">เลขที่ใบกำกับภาษี / อ้างอิง</p>
              <p className="text-sm font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                {row.vendor_tax_invoice_no || row.document_no}
              </p>
              {row.vendor_tax_invoice_no && (
                <p className="text-xs text-slate-500 mt-0.5 dark:text-slate-400">เลขเอกสารภายใน: {row.document_no}</p>
              )}
            </div>
          </div>

          {/* Amounts Summary */}
          <div className="grid grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-slate-100/70 dark:bg-slate-800 text-center">
              <span className="text-xs text-slate-500 dark:text-slate-400 block font-bold">มูลค่าฐานภาษี (Base Amount)</span>
              <span className="text-base font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                {formatBaht(baseAmount)}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/40 text-center border border-sky-200 dark:border-sky-800">
              <span className="text-xs text-sky-700 dark:text-sky-400 block font-bold">
                {isWht ? `ภาษีหัก ณ ที่จ่าย (${row.wht_rate || 3}%)` : 'ภาษีมูลค่าเพิ่ม 7%'}
              </span>
              <span className="text-base font-mono font-bold text-sky-800 dark:text-sky-300 tabular-nums">
                {formatBaht(taxAmount)}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-center border border-emerald-200 dark:border-emerald-800">
              <span className="text-xs text-emerald-700 dark:text-emerald-400 block font-bold">
                {isWht ? 'ยอดเงินสุทธิที่จ่าย (Net Paid)' : 'มูลค่ารวมทั้งสิ้น (Gross Total)'}
              </span>
              <span className="text-base font-sans tabular-nums font-bold text-emerald-800 dark:text-emerald-300">
                {formatBaht(totalAmount)}
              </span>
            </div>
          </div>

          {/* Source Line Items Breakdown */}
          <SourceItemsBreakdown
            sourceType={row.reference_type}
            sourceId={row.reference_id}
            poId={row.po_id}
            invoiceId={row.invoice_id}
            expenseId={row.expense_id}
            title="ที่มาของฐานภาษี (รายละเอียดสินค้า / ค่าใช้จ่าย)"
          />

          {row.isCreditNote && (
            <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 text-sm space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  วิธีรับ / คืนเงิน:{' '}
                  <strong>
                    {row.refund_method === 'cash'
                      ? 'คืนเงินสด'
                      : row.refund_method === 'bank'
                      ? 'คืนเงินโอนธนาคาร'
                      : 'ลดยอดลูกหนี้ (AR)'}
                  </strong>
                </span>
                <span>อ้างอิงใบแจ้งหนี้: <strong className="font-mono">{row.invoice_no || '-'}</strong></span>
              </div>
              {row.reason && <p>เหตุผล: <strong>{row.reason}</strong></p>}
            </div>
          )}

          {row.items && row.items.length > 0 && (
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-2">
                รายการสินค้า / บริการที่ขาย ({row.items.length} รายการ)
              </h4>
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
                <table className="w-full text-left text-sm">
                  <thead className="erp-thead">
                    <tr>
                      <th className="px-3 py-2 w-10 text-center">#</th>
                      <th className="px-3 py-2">รายการ</th>
                      <th className="px-3 py-2 text-right">จำนวน</th>
                      <th className="px-3 py-2 text-right">ราคา/หน่วย</th>
                      <th className="px-3 py-2 text-right">รวม</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {row.items.map((it, idx) => (
                      <tr key={it.id || idx}>
                        <td className="px-3 py-2 text-center text-slate-400 dark:text-slate-500">{idx + 1}</td>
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

        {/* Footer */}
        <div className="px-6 py-3 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-700 flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 shadow-sm transition dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700"
          >
            ปิดหน้าต่าง
          </button>
        </div>
    </Modal>
  )
}

