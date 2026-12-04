import { useState, useEffect, useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { formatBaht, formatThaiDate, exportToCSV, exportRDPrepWHT } from '../../lib/accounting'
import SearchableSelect from '../../components/SearchableSelect'
import SourceItemsBreakdown from '../../components/accounting/SourceItemsBreakdown'
import {
  FileText, Calendar, Filter, Download, Printer, RefreshCw,
  Building2, Percent, CheckCircle2, Search, ArrowUpDown, Eye, X, ExternalLink
} from 'lucide-react'

import { COMPANY_PROFILE } from '../../lib/companyProfile'
import { isCancelledStatus } from '../../lib/projectFinancials'

export default function TaxReportsPage() {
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
        } : null,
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
    })
  }, [taxRecords, whtFormFilter])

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
    const records = whtRows.map((r) => ({
      tax_id: r.contacts?.tax_id || '0000000000000',
      branch_code: r.contacts?.branch_code || '00000',
      contact_name: r.contacts?.company_name || 'คู่ค้า',
      document_date: r.document_date,
      wht_rate: r.wht_rate || 3,
      base_amount: r.base_amount,
      wht_amount: r.wht_amount,
    }))
    exportRDPrepWHT(`RDPREP_WHT_${selectedYear}_${selectedMonth}`, records, whtFormFilter)
  }

  return (
    <div className="space-y-5">
      {/* Official Tax Company Header Box */}
      <div className="bg-white p-5 rounded-xl border border-steel-200 shadow-sm space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-steel-200 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-100 text-sky-800 font-bold">
              <Building2 className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-lg font-bold text-ink">{COMPANY_PROFILE.name}</h1>
              <p className="text-xs text-steel-500">
                เลขประจำตัวผู้เสียภาษีอากร: <span className="font-mono font-bold text-sky-800">{COMPANY_PROFILE.taxId}</span> | {COMPANY_PROFILE.branch}
              </p>
            </div>
          </div>

          {/* Period Selector (Month / Year) */}
          <div className="flex flex-wrap items-center gap-2 bg-slate-50 dark:bg-slate-800/60 p-2 rounded-xl border border-slate-200 dark:border-slate-700 shrink-0">
            <Calendar className="h-4 w-4 text-slate-500 shrink-0" />
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 shrink-0">งวดภาษี:</span>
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
            <button
              type="button"
              onClick={loadData}
              className="p-1.5 text-slate-500 hover:text-sky-700 rounded-lg hover:bg-white transition cursor-pointer"
              title="รีเฟรชข้อมูล"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row justify-between text-xs text-steel-500 gap-2">
          <div>
            <span className="font-semibold text-steel-700">ที่ตั้งสำนักงาน:</span> {COMPANY_PROFILE.address}
          </div>
          <div>
            <span className="font-semibold text-steel-700">โทรศัพท์:</span> {COMPANY_PROFILE.tel}
          </div>
        </div>
      </div>

      {/* VAT Summary Comparison Bar (ภ.พ.30 Net) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-4 bg-sky-50/70 rounded-xl border border-sky-200 shadow-2xs flex items-center justify-between">
          <div>
            <span className="text-[11px] text-sky-700 font-medium block">ภาษีขายเดือนนี้ (Output VAT)</span>
            <span className="text-lg font-bold text-sky-900 font-sans tabular-nums">{formatBaht(totalOutputVat)}</span>
          </div>
          <span className="text-xs bg-sky-200/70 text-sky-800 px-2.5 py-0.5 rounded-full font-semibold">
            {outputVatRows.length} ใบกำกับ
          </span>
        </div>

        <div className="p-4 bg-emerald-50/70 rounded-xl border border-emerald-200 shadow-2xs flex items-center justify-between">
          <div>
            <span className="text-[11px] text-emerald-700 font-medium block">ภาษีซื้อเดือนนี้ (Input VAT)</span>
            <span className="text-lg font-bold text-emerald-900 font-sans tabular-nums">{formatBaht(totalInputVat)}</span>
          </div>
          <span className="text-xs bg-emerald-200/70 text-emerald-800 px-2.5 py-0.5 rounded-full font-semibold">
            {inputVatRows.length} ใบกำกับ
          </span>
        </div>

        <div className={`p-4 rounded-xl border shadow-2xs flex flex-col justify-between gap-2 ${
          netVatPayable >= 0 ? 'bg-amber-50/70 border-amber-200' : 'bg-purple-50/70 border-purple-200'
        }`}>
          <div className="flex items-center justify-between">
            <div>
              <span className={`text-[11px] font-medium block ${netVatPayable >= 0 ? 'text-amber-700' : 'text-purple-700'}`}>
                {netVatPayable >= 0 ? 'ภาษีมูลค่าเพิ่มที่ต้องชำระ (ภ.พ.30)' : 'ภาษีชำระเกิน (ขอคืน/เครดิตยกไป)'}
              </span>
              <span className={`text-lg font-bold font-sans tabular-nums ${netVatPayable >= 0 ? 'text-amber-900' : 'text-purple-900'}`}>
                {formatBaht(Math.abs(netVatPayable))}
              </span>
            </div>
            <span className="text-xs font-semibold text-slate-500">
              {netVatPayable >= 0 ? 'ยื่นแบบนำส่ง' : 'เครดิตภาษี'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-amber-200/70 text-[11px]">
            <span className="text-slate-600">เครดิตภาษียกมาจากเดือนก่อน:</span>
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
              className="w-24 px-2 py-0.5 text-right border border-amber-300 rounded bg-white text-slate-900 font-semibold tabular-nums"
            />
          </div>
        </div>
      </div>

      {/* Tabs Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('output_vat')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-xl border whitespace-nowrap transition cursor-pointer ${
              activeTab === 'output_vat'
                ? 'bg-sky-700 text-white border-sky-800 shadow-2xs'
                : 'bg-white text-slate-700 hover:border-sky-400 hover:text-sky-700 hover:bg-sky-50/40 border-slate-300'
            }`}
          >
            ภาษีขาย (ภ.พ.30)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('input_vat')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-xl border whitespace-nowrap transition cursor-pointer ${
              activeTab === 'input_vat'
                ? 'bg-sky-700 text-white border-sky-800 shadow-2xs'
                : 'bg-white text-slate-700 hover:border-sky-400 hover:text-sky-700 hover:bg-sky-50/40 border-slate-300'
            }`}
          >
            ภาษีซื้อ (ภ.พ.30)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('wht')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-xl border whitespace-nowrap transition cursor-pointer ${
              activeTab === 'wht'
                ? 'bg-sky-700 text-white border-sky-800 shadow-2xs'
                : 'bg-white text-slate-700 hover:border-sky-400 hover:text-sky-700 hover:bg-sky-50/40 border-slate-300'
            }`}
          >
            หัก ณ ที่จ่าย (ภ.ง.ด.3/53)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('credit_notes')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-xl border whitespace-nowrap transition cursor-pointer ${
              activeTab === 'credit_notes'
                ? 'bg-rose-700 text-white border-rose-800 shadow-2xs'
                : 'bg-white text-slate-700 hover:border-rose-400 hover:text-rose-700 hover:bg-rose-50/40 border-slate-300'
            }`}
          >
            ใบลดหนี้ (CN · {creditNotes.length})
          </button>
        </div>

        {/* Action Button for Current Tab */}
        <div className="shrink-0">
          {activeTab === 'output_vat' && (
            <button
              type="button"
              onClick={handleExportOutputVAT}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 text-white rounded-xl text-xs font-semibold hover:bg-emerald-800 transition shadow-2xs whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export ภ.พ.30 ภาษีขาย</span>
            </button>
          )}
          {activeTab === 'input_vat' && (
            <button
              type="button"
              onClick={handleExportInputVAT}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 text-white rounded-xl text-xs font-semibold hover:bg-emerald-800 transition shadow-2xs whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export ภ.พ.30 ภาษีซื้อ</span>
            </button>
          )}
          {activeTab === 'wht' && (
            <button
              type="button"
              onClick={handleExportRDPrep}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-purple-700 text-white rounded-xl text-xs font-semibold hover:bg-purple-800 transition shadow-2xs whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>ส่งออก RD Prep (TXT/CSV)</span>
            </button>
          )}
          {activeTab === 'credit_notes' && (
            <button
              type="button"
              onClick={handleExportCreditNotes}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-rose-700 text-white rounded-xl text-xs font-semibold hover:bg-rose-800 transition shadow-2xs whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export ใบลดหนี้ (CN)</span>
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="p-12 text-center text-steel-400">กำลังโหลดรายงานภาษี...</div>
      ) : activeTab === 'output_vat' ? (
        /* TAB 1: รายงานภาษีขาย (OUTPUT VAT) */
        <div className="rounded-xl border border-steel-200 bg-white shadow-sm overflow-hidden">
          <div className="p-3 bg-steel-50 border-b border-steel-200 flex justify-between items-center text-xs">
            <span className="font-bold text-steel-800">
              รายงานภาษีขาย ประจำเดือน {selectedMonth}/{selectedYear} (ตามมาตรา 87(1) แห่งประมวลรัษฎากร)
            </span>
            <span className="text-steel-500">รวมทั้งสิ้น {outputVatRows.length} รายการ</span>
          </div>

          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-xs text-steel-600">
              <thead className="bg-steel-50/80 text-steel-700 border-b border-steel-200 font-bold text-[11px]">
                <tr>
                  <th className="w-10 px-3 py-2.5 text-center whitespace-nowrap">ลำดับ</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">วัน เดือน ปี</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">เลขที่ใบกำกับภาษี</th>
                  <th className="px-3 py-2.5 min-w-[180px]">ชื่อผู้ซื้อสินค้า / บริการ (ลูกค้า)</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">โครงการ</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">เลขผู้เสียภาษี</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">สาขา</th>
                  <th className="px-3 py-2.5 text-right font-bold text-steel-700 whitespace-nowrap">มูลค่าสินค้า (บาท)</th>
                  <th className="px-3 py-2.5 text-right font-bold text-sky-800 whitespace-nowrap">ภาษีมูลค่าเพิ่ม 7%</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">ดูข้อมูล</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-steel-100">
                {outputVatRows.length === 0 ? (
                  <tr>
                    <td colSpan="10" className="text-center py-10 text-steel-400">
                      ไม่พบข้อมูลภาษีขายในงวดเดือนที่เลือก
                    </td>
                  </tr>
                ) : (
                  outputVatRows.map((row, idx) => (
                    <tr
                      key={row.id}
                      onClick={() => setSelectedTaxDetail(row)}
                      className="hover:bg-sky-50/60 dark:hover:bg-slate-800/80 cursor-pointer transition group"
                    >
                      <td className="px-3 py-2.5 text-center text-steel-400 font-mono whitespace-nowrap">{idx + 1}</td>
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
                      <td className="px-3 py-2.5 font-semibold text-ink min-w-[180px]">{row.contacts?.company_name || 'ลูกค้าทั่วไป'}</td>
                      <td className="px-3 py-2.5 text-steel-600 whitespace-nowrap">{row.projects?.project_code || '-'}</td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-steel-500 whitespace-nowrap">{row.contacts?.tax_id || '-'}</td>
                      <td className="px-3 py-2.5 text-center font-mono text-[11px] whitespace-nowrap">{row.contacts?.branch_code || '00000'}</td>
                      <td className={`px-3 py-2.5 text-right font-mono font-bold whitespace-nowrap tabular-nums ${Number(row.base_amount) < 0 ? 'text-rose-600' : 'text-ink'}`}>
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
                <tfoot className="bg-steel-100/75 font-bold text-xs border-t-2 border-steel-300">
                  <tr>
                    <td colSpan="7" className="px-3 py-2.5 text-right text-steel-700 whitespace-nowrap">
                      ยอดรวมภาษีขายทั้งสิ้น (Total Output VAT):
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-ink whitespace-nowrap tabular-nums">
                      {formatBaht(totalOutputBase)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-sky-900 text-sm whitespace-nowrap tabular-nums">
                      {formatBaht(totalOutputVat)}
                    </td>
                    <td className="px-3 py-2.5 bg-steel-100/75"></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      ) : activeTab === 'input_vat' ? (
        /* TAB 2: รายงานภาษีซื้อ (INPUT VAT) */
        <div className="rounded-xl border border-steel-200 bg-white shadow-sm overflow-hidden">
          <div className="p-3 bg-steel-50 border-b border-steel-200 flex justify-between items-center text-xs">
            <span className="font-bold text-steel-800">
              รายงานภาษีซื้อ ประจำเดือน {selectedMonth}/{selectedYear} (ตามมาตรา 87(2) แห่งประมวลรัษฎากร)
            </span>
            <span className="text-steel-500">รวมทั้งสิ้น {inputVatRows.length} รายการ</span>
          </div>

          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-xs text-steel-600">
              <thead className="bg-steel-50/80 text-steel-700 border-b border-steel-200 font-bold text-[11px]">
                <tr>
                  <th className="w-10 px-3 py-2.5 text-center whitespace-nowrap">ลำดับ</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">วัน เดือน ปี</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">ใบกำกับภาษีผู้ขาย</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">เลขที่เอกสารภายใน</th>
                  <th className="px-3 py-2.5 min-w-[180px]">ชื่อผู้ขาย / ผู้ให้บริการ (คู่ค้า)</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">โครงการ</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">เลขผู้เสียภาษี</th>
                  <th className="px-3 py-2.5 text-right font-bold text-steel-700 whitespace-nowrap">มูลค่าสินค้า (บาท)</th>
                  <th className="px-3 py-2.5 text-right font-bold text-emerald-800 whitespace-nowrap">ภาษีมูลค่าเพิ่ม 7%</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">ดูข้อมูล</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-steel-100">
                {inputVatRows.length === 0 ? (
                  <tr>
                    <td colSpan="10" className="text-center py-10 text-steel-400">
                      ไม่พบข้อมูลภาษีซื้อในงวดเดือนที่เลือก
                    </td>
                  </tr>
                ) : (
                  inputVatRows.map((row, idx) => (
                    <tr
                      key={row.id}
                      onClick={() => setSelectedTaxDetail(row)}
                      className="hover:bg-sky-50/60 dark:hover:bg-slate-800/80 cursor-pointer transition group"
                    >
                      <td className="px-3 py-2.5 text-center text-steel-400 font-mono whitespace-nowrap">{idx + 1}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{formatThaiDate(row.document_date, false)}</td>
                      <td className="px-3 py-2.5 font-mono font-bold text-emerald-800 whitespace-nowrap">
                        {row.vendor_tax_invoice_no || row.document_no}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-steel-500 whitespace-nowrap">{row.document_no}</td>
                      <td className="px-3 py-2.5 font-semibold text-ink min-w-[180px]">{row.contacts?.company_name || 'ผู้จำหน่าย/คู่ค้า'}</td>
                      <td className="px-3 py-2.5 text-steel-600 whitespace-nowrap">{row.projects?.project_code || '-'}</td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-steel-500 whitespace-nowrap">{row.contacts?.tax_id || '-'}</td>
                      <td className="px-3 py-2.5 text-right font-sans tabular-nums font-bold text-ink whitespace-nowrap">{formatBaht(row.base_amount)}</td>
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
                <tfoot className="bg-steel-100/75 font-bold text-xs border-t-2 border-steel-300">
                  <tr>
                    <td colSpan="7" className="px-3 py-2.5 text-right text-steel-700 whitespace-nowrap">
                      ยอดรวมภาษีซื้อทั้งสิ้น (Total Input VAT):
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-ink whitespace-nowrap tabular-nums">
                      {formatBaht(totalInputBase)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-emerald-900 text-sm whitespace-nowrap tabular-nums">
                      {formatBaht(totalInputVat)}
                    </td>
                    <td className="px-3 py-2.5 bg-steel-100/75"></td>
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
          <div className="flex items-center justify-between bg-white p-3 rounded-xl border border-steel-200 shadow-sm">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-steel-700">ประเภทแบบยื่น:</span>
              <div className="flex gap-1">
                <button
                  onClick={() => setWhtFormFilter('ALL')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                    whtFormFilter === 'ALL' ? 'bg-purple-700 text-white' : 'bg-steel-100 text-steel-600 hover:bg-steel-200'
                  }`}
                >
                  ทั้งหมด (All WHT)
                </button>
                <button
                  onClick={() => setWhtFormFilter('WHT_3')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                    whtFormFilter === 'WHT_3' ? 'bg-purple-700 text-white' : 'bg-steel-100 text-steel-600 hover:bg-steel-200'
                  }`}
                >
                  ภ.ง.ด. 3 (บุคคลธรรมดา)
                </button>
                <button
                  onClick={() => setWhtFormFilter('WHT_53')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                    whtFormFilter === 'WHT_53' ? 'bg-purple-700 text-white' : 'bg-steel-100 text-steel-600 hover:bg-steel-200'
                  }`}
                >
                  ภ.ง.ด. 53 (นิติบุคคล)
                </button>
              </div>
            </div>

            <div className="flex items-center gap-4 text-xs font-mono font-bold">
              <div>ฐานภาษีรวม: <span className="text-ink">{formatBaht(totalWhtBase)}</span></div>
              <div>ภาษีหักรวม: <span className="text-purple-800">{formatBaht(totalWhtAmount)}</span></div>
            </div>
          </div>

          <div className="rounded-xl border border-steel-200 bg-white shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="table-auto w-full text-left text-xs text-steel-600">
                <thead className="bg-steel-50/80 text-steel-700 border-b border-steel-200 font-bold text-[11px]">
                  <tr>
                    <th className="w-10 px-3 py-2.5 text-center whitespace-nowrap">ลำดับ</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">วัน เดือน ปี</th>
                    <th className="px-3 py-2.5 text-center whitespace-nowrap">แบบฟอร์ม</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">เลขที่เอกสาร</th>
                    <th className="px-3 py-2.5 min-w-[180px]">ผู้ถูกหักภาษี ณ ที่จ่าย</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">เลขประจำตัวผู้เสียภาษี</th>
                    <th className="px-3 py-2.5 text-center whitespace-nowrap">อัตราภาษี (%)</th>
                    <th className="px-3 py-2.5 text-right font-bold text-steel-700 whitespace-nowrap">ยอดเงินได้ที่จ่าย (บาท)</th>
                    <th className="px-3 py-2.5 text-right font-bold text-purple-800 whitespace-nowrap">ภาษีที่หักและนำส่ง</th>
                    <th className="px-3 py-2.5 text-center whitespace-nowrap">ดูข้อมูล</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-steel-100">
                  {whtRows.length === 0 ? (
                    <tr>
                      <td colSpan="10" className="text-center py-10 text-steel-400">
                        ไม่พบข้อมูลภาษีหัก ณ ที่จ่ายในงวดเดือนและประเภทที่เลือก
                      </td>
                    </tr>
                  ) : (
                    whtRows.map((row, idx) => (
                      <tr
                        key={row.id}
                        onClick={() => setSelectedTaxDetail(row)}
                        className="hover:bg-sky-50/60 dark:hover:bg-slate-800/80 cursor-pointer transition group"
                      >
                        <td className="px-3 py-2.5 text-center text-steel-400 font-mono whitespace-nowrap">{idx + 1}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{formatThaiDate(row.document_date, false)}</td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            row.tax_type === 'WHT_3' ? 'bg-amber-100 text-amber-800' : 'bg-purple-100 text-purple-800'
                          }`}>
                            {row.tax_type === 'WHT_3' ? 'ภ.ง.ด.3' : 'ภ.ง.ด.53'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono font-bold text-ink whitespace-nowrap">{row.document_no}</td>
                        <td className="px-3 py-2.5 font-semibold text-ink min-w-[180px]">{row.contacts?.company_name || 'คู่ค้า'}</td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-steel-500 whitespace-nowrap">{row.contacts?.tax_id || '-'}</td>
                        <td className="px-3 py-2.5 text-center font-mono font-bold text-amber-700 whitespace-nowrap">{row.wht_rate || 3}%</td>
                        <td className="px-3 py-2.5 text-right font-sans tabular-nums font-bold text-ink whitespace-nowrap">{formatBaht(row.base_amount)}</td>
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
                  <tfoot className="bg-steel-100/75 font-bold text-xs border-t-2 border-steel-300">
                    <tr>
                      <td colSpan="7" className="px-3 py-2.5 text-right text-steel-700 whitespace-nowrap">
                        ยอดรวมภาษีหัก ณ ที่จ่ายทั้งสิ้น:
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-ink whitespace-nowrap tabular-nums">
                        {formatBaht(totalWhtBase)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-purple-900 text-sm whitespace-nowrap tabular-nums">
                        {formatBaht(totalWhtAmount)}
                      </td>
                      <td className="px-3 py-2.5 bg-steel-100/75"></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      ) : (
        /* TAB 4: รายงานใบลดหนี้ (Credit Notes) */
        <div className="rounded-xl border border-steel-200 bg-white shadow-sm overflow-hidden">
          <div className="px-4 py-3 bg-rose-50/70 border-b border-rose-200 flex items-center justify-between">
            <span className="text-xs font-bold text-rose-900">
              รายงานใบลดหนี้ (Credit Notes) ประจำเดือน {selectedMonth}/{selectedYear} — แสดงโครงการและรายการที่ขาย
            </span>
            <span className="text-[11px] text-rose-700 font-medium">
              {creditNotes.length} รายการ
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-xs text-steel-600">
              <thead className="bg-steel-50/80 text-steel-700 border-b border-steel-200 font-bold text-[11px]">
                <tr>
                  <th className="px-3.5 py-2.5 w-10 text-center">#</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">วันที่ / เลขที่ CN</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">ใบแจ้งหนี้ / ลูกค้า</th>
                  <th className="px-3 py-2.5 min-w-[160px]">โครงการ</th>
                  <th className="px-3 py-2.5 min-w-[200px]">รายการสินค้า / บริการที่ขาย</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">การรับ-จ่าย / เหตุผล</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">ก่อน VAT</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap text-rose-800">VAT 7%</th>
                  <th className="px-3.5 py-2.5 text-right whitespace-nowrap font-bold text-ink">ยอดลดหนี้รวม</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">ดูข้อมูล</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-steel-100">
                {creditNotes.length === 0 ? (
                  <tr>
                    <td colSpan="10" className="text-center py-10 text-steel-400">
                      ไม่พบรายการใบลดหนี้ในเดือนที่เลือก
                    </td>
                  </tr>
                ) : (
                  creditNotes.map((cn, idx) => (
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
                      className="hover:bg-rose-50/40 dark:hover:bg-slate-800/80 cursor-pointer transition"
                    >
                      <td className="px-3.5 py-2.5 text-center font-mono text-steel-400">{idx + 1}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="font-semibold text-rose-700 block">{cn.cn_no}</span>
                        <span className="text-[11px] text-steel-500">{formatThaiDate(cn.issue_date, false)}</span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="font-medium text-ink block">{cn.contacts?.company_name || 'ลูกค้าทั่วไป'}</span>
                        <span className="text-[11px] text-sky-700 font-mono">อ้างอิง: {cn.invoice_no}</span>
                      </td>
                      <td className="px-3 py-2.5 min-w-[160px]">
                        {cn.projects ? (
                          <span className="text-xs font-medium text-sky-800">
                            [{cn.projects.project_code}] {cn.projects.project_name}
                          </span>
                        ) : (
                          <span className="text-xs text-steel-400">ส่วนกลางบริษัท</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 min-w-[200px]">
                        {cn.items && cn.items.length > 0 ? (
                          <div className="space-y-0.5">
                            {cn.items.slice(0, 2).map((it, i2) => (
                              <div key={it.id || i2} className="text-[11px] text-slate-700 truncate max-w-[240px]">
                                • {it.item_name} ({Number(it.quantity || 0)} {it.unit || ''})
                              </div>
                            ))}
                            {cn.items.length > 2 && (
                              <span className="text-[10px] text-slate-400">+{cn.items.length - 2} รายการ</span>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">-</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="inline-block rounded-full bg-slate-100 text-slate-700 px-2 py-0.5 text-[10px] font-medium mb-0.5">
                          {cn.refund_method === 'cash'
                            ? 'คืนเงินสด'
                            : cn.refund_method === 'bank'
                            ? 'คืนโอนธนาคาร'
                            : 'ลดยอดลูกหนี้ (AR)'}
                        </span>
                        <p className="text-[11px] text-steel-500 truncate max-w-[180px]" title={cn.reason || ''}>
                          {cn.reason || '-'}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-right font-sans tabular-nums whitespace-nowrap">
                        {formatBaht(cn.subtotal || 0)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-sans tabular-nums text-rose-700 whitespace-nowrap">
                        {formatBaht(cn.vat_amount || 0)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-sans tabular-nums font-bold text-ink whitespace-nowrap">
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
                <tfoot className="bg-steel-100/75 font-bold text-xs border-t-2 border-steel-300">
                  <tr>
                    <td colSpan="6" className="px-3.5 py-2.5 text-right text-steel-700">
                      รวมใบลดหนี้ทั้งสิ้นประจำเดือน ({creditNotes.length} ฉบับ):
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
                    <td className="px-3 py-2.5 bg-steel-100/75"></td>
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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fadeIn">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-steel-200 dark:border-slate-800 w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-slate-900 to-steel-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center">
              <FileText className="w-5 h-5 text-sky-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-white font-mono">{row.document_no}</h3>
                <span className={`px-2 py-0.5 rounded text-[11px] font-bold border ${badgeColor}`}>
                  {badgeText}
                </span>
              </div>
              <p className="text-xs text-steel-300">
                รายละเอียดรายการภาษีและแบบแสดงรายการ (Tax Record Audit)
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

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 text-xs text-steel-700 dark:text-slate-300">
          {/* Contact & Document Card */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-steel-50/80 dark:bg-slate-800/50 p-4 rounded-xl border border-steel-200 dark:border-slate-700">
            <div>
              <p className="text-[11px] font-bold text-steel-500 dark:text-slate-400">
                {isOutputVat ? 'ลูกค้า / ผู้ซื้อสินค้า' : 'ผู้ขาย / ผู้ให้บริการ (คู่ค้า)'}
              </p>
              <p className="text-sm font-bold text-steel-900 dark:text-white mt-0.5">
                {row.contacts?.company_name || 'คู่ค้า / ลูกค้า'}
              </p>
              <p className="text-[11px] text-steel-500 font-mono mt-0.5">
                เลขประจำตัวผู้เสียภาษี: {row.contacts?.tax_id || '-'}
              </p>
              <p className="text-[11px] text-steel-500 mt-0.5">
                สาขา: {row.contacts?.branch_code || '00000'} {row.contacts?.address ? `· ${row.contacts.address}` : ''}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-bold text-steel-500 dark:text-slate-400">โครงการ / ไซต์งาน</p>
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
                  <ExternalLink className="w-3 h-3 text-steel-400" />
                </Link>
              ) : (
                <p className="text-sm font-semibold text-steel-700 dark:text-slate-300 mt-0.5">
                  {row.projects?.project_code || 'ส่วนกลางบริษัท'}
                </p>
              )}
            </div>
            <div>
              <p className="text-[11px] font-bold text-steel-500 dark:text-slate-400">วันที่เอกสาร / วันที่เกิดภาษี</p>
              <p className="text-sm font-mono font-bold text-steel-900 dark:text-white mt-0.5">
                {formatThaiDate(row.document_date, false)}
              </p>
              <p className="text-[11px] text-steel-500 mt-0.5">
                งวดภาษี: เดือน {row.tax_month} / ปี {row.tax_year}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-bold text-steel-500 dark:text-slate-400">เลขที่ใบกำกับภาษี / อ้างอิง</p>
              <p className="text-sm font-mono font-bold text-steel-900 dark:text-white mt-0.5">
                {row.vendor_tax_invoice_no || row.document_no}
              </p>
              {row.vendor_tax_invoice_no && (
                <p className="text-[11px] text-steel-500 mt-0.5">เลขเอกสารภายใน: {row.document_no}</p>
              )}
            </div>
          </div>

          {/* Amounts Summary */}
          <div className="grid grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-steel-100/70 dark:bg-slate-800 text-center">
              <span className="text-[11px] text-steel-500 dark:text-slate-400 block font-bold">มูลค่าฐานภาษี (Base Amount)</span>
              <span className="text-base font-mono font-bold text-steel-900 dark:text-white tabular-nums">
                {formatBaht(baseAmount)}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/40 text-center border border-sky-200 dark:border-sky-800">
              <span className="text-[11px] text-sky-700 dark:text-sky-400 block font-bold">
                {isWht ? `ภาษีหัก ณ ที่จ่าย (${row.wht_rate || 3}%)` : 'ภาษีมูลค่าเพิ่ม 7%'}
              </span>
              <span className="text-base font-mono font-bold text-sky-800 dark:text-sky-300 tabular-nums">
                {formatBaht(taxAmount)}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-center border border-emerald-200 dark:border-emerald-800">
              <span className="text-[11px] text-emerald-700 dark:text-emerald-400 block font-bold">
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
            <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 text-xs space-y-1">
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

        {/* Footer */}
        <div className="px-6 py-3 bg-steel-50 dark:bg-slate-800/80 border-t border-steel-200 dark:border-slate-700 flex items-center justify-end">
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

