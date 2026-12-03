import { useState, useEffect, useCallback, useMemo } from 'react'
import { supabase } from '../../lib/supabase'
import { fetchUnifiedVendors, buildEntityLookupMap } from '../../lib/contactsSync'
import { baht } from '../../lib/projects'
import { thaiBahtText, formatThaiDate, exportRDPrepWHT } from '../../lib/accounting'
import SearchableSelect from '../../components/SearchableSelect'
import CurrencyInput from '../../components/CurrencyInput'
import Pagination from '../../components/Pagination'
import RowActionMenu from '../../components/common/RowActionMenu'
import {
  WHT_INCOME_TYPES,
  generateWtDocNo,
  resolveWhtTaxType,
  computeWhtAmount,
} from '../../lib/whtUtils'
import {
  Percent,
  Plus,
  Printer,
  Send,
  Search,
  CheckCircle2,
  X,
  FileCheck2,
  Building2,
  User,
} from 'lucide-react'

const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
]

const PND_FORMS = [
  { id: 'WHT_3', label: 'ภ.ง.ด.3 (บุคคลธรรมดา)', short: 'ภ.ง.ด.3' },
  { id: 'WHT_53', label: 'ภ.ง.ด.53 (นิติบุคคล)', short: 'ภ.ง.ด.53' },
  { id: 'WHT_1', label: 'ภ.ง.ด.1 (เงินเดือน/ค่าจ้าง)', short: 'ภ.ง.ด.1' },
  { id: 'WHT_2', label: 'ภ.ง.ด.2 (ดอกเบี้ย/ปันผล)', short: 'ภ.ง.ด.2' },
]

const WHT_STATUS_OPTIONS = ['รอยื่นภาษี', 'ดำเนินการแล้ว', 'ยื่นภาษีแล้ว', 'ยกเลิก']

const escHtml = (val) =>
  String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

export default function WithholdingTaxPage() {
  const now = new Date()
  const [selectedYear, setSelectedYear] = useState(now.getFullYear())
  const [selectedMonth, setSelectedMonth] = useState(now.getMonth() + 1)
  const [formFilter, setFormFilter] = useState('ALL') // 'ALL' | 'WHT_3' | 'WHT_53'
  const [search, setSearch] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [showAllTotals, setShowAllTotals] = useState(false)
  const [selectedIds, setSelectedIds] = useState([])

  const [records, setRecords] = useState([])
  const [vendors, setVendors] = useState([])
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)

  // Create WT Modal
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  const today = now.toISOString().slice(0, 10)
  const [docNo, setDocNo] = useState(() => generateWtDocNo(today))
  const [docDate, setDocDate] = useState(today)
  const [vendorId, setVendorId] = useState('')
  const [customRecipientName, setCustomRecipientName] = useState('')
  const [customRecipientTaxId, setCustomRecipientTaxId] = useState('')
  const [customRecipientAddr, setCustomRecipientAddr] = useState('')
  const [taxType, setTaxType] = useState('WHT_53')
  const [projectId, setProjectId] = useState('')
  const [refDocNo, setRefDocNo] = useState('')
  const [incomeType, setIncomeType] = useState(WHT_INCOME_TYPES[0].label)
  const [whtRate, setWhtRate] = useState(3)
  const [baseAmount, setBaseAmount] = useState('')
  const [exemptAmount, setExemptAmount] = useState('0')
  const [vatMode, setVatMode] = useState('exclude') // 'exclude' | 'include7'
  const [includeESignature, setIncludeESignature] = useState(true)
  const [notes, setNotes] = useState('')
  const [internalNotes, setInternalNotes] = useState('')

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [taxRes, venList, prjRes] = await Promise.all([
        supabase
          .from('tax_records')
          .select('*, projects(id, project_code, project_name)')
          .in('tax_type', ['WHT_1', 'WHT_2', 'WHT_3', 'WHT_53'])
          .order('document_date', { ascending: false })
          .order('created_at', { ascending: false }),
        fetchUnifiedVendors().catch(() => []),
        supabase.from('projects').select('id, project_code, project_name').order('project_code'),
      ])
      const vendorMap = buildEntityLookupMap(venList || [])
      const enriched = (taxRes.data || []).map((r) => {
        const v = vendorMap.get(r.contact_id) || null
        return {
          ...r,
          resolved_name: r.recipient_name || v?.name || v?.vendor_name || 'ผู้รับเงินทั่วไป',
          resolved_tax_id: r.recipient_tax_id || v?.tax_id || '-',
          resolved_address: r.recipient_address || v?.address || '-',
        }
      })
      setRecords(enriched)
      setVendors(venList || [])
      setProjects(prjRes.data || [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const selectedVendor = vendors.find((v) => v.id === vendorId)

  // Auto-select ภ.ง.ด.3 vs ภ.ง.ด.53 when vendor changes
  useEffect(() => {
    if (selectedVendor) {
      setTaxType(resolveWhtTaxType(selectedVendor.name || selectedVendor.vendor_name, selectedVendor.entity_type))
    } else if (customRecipientName) {
      setTaxType(resolveWhtTaxType(customRecipientName))
    }
  }, [selectedVendor, customRecipientName])

  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      if (Number(r.tax_year) !== Number(selectedYear)) return false
      if (Number(r.tax_month) !== Number(selectedMonth)) return false
      if (formFilter !== 'ALL' && r.tax_type !== formFilter) return false
      if (!search.trim()) return true
      const q = search.toLowerCase().trim()
      return (
        r.document_no?.toLowerCase().includes(q) ||
        r.resolved_name?.toLowerCase().includes(q) ||
        r.resolved_tax_id?.toLowerCase().includes(q) ||
        r.income_type?.toLowerCase().includes(q) ||
        r.vendor_tax_invoice_no?.toLowerCase().includes(q)
      )
    })
  }, [records, selectedYear, selectedMonth, formFilter, search])

  const paginatedRecords = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filteredRecords.slice(start, start + pageSize)
  }, [filteredRecords, currentPage, pageSize])

  const summary = useMemo(() => {
    const active = filteredRecords.filter((r) => r.status !== 'ยกเลิก')
    const totalBase = active.reduce((s, r) => s + Number(r.base_amount || 0), 0)
    const totalWht = active.reduce((s, r) => s + Number(r.wht_amount || 0), 0)
    const pnd3Count = active.filter((r) => r.tax_type === 'WHT_3').length
    const pnd53Count = active.filter((r) => r.tax_type === 'WHT_53').length
    const pendingCount = active.filter((r) => r.status !== 'ยื่นภาษีแล้ว').length
    return { totalBase, totalWht, pnd3Count, pnd53Count, pendingCount }
  }, [filteredRecords])

  // Real-time 6-line summary for Create Form
  const numericBase = Math.max(0, Number(baseAmount) || 0)
  const numericExempt = Math.max(0, Number(exemptAmount) || 0)
  const calcVatAmount = vatMode === 'include7' ? Math.round(numericBase * 0.07 * 100) / 100 : 0
  const grossBillAmount = Math.round((numericExempt + numericBase + calcVatAmount) * 100) / 100
  const computedWht = computeWhtAmount(numericBase, whtRate)
  const netPayable = Math.round(Math.max(0, grossBillAmount - computedWht) * 100) / 100

  const handleStatusChange = async (row, nextStatus) => {
    if (nextStatus === '__RESET__') {
      await supabase.from('tax_records').update({ status: 'รอยื่นภาษี' }).eq('id', row.id)
    } else {
      await supabase.from('tax_records').update({ status: nextStatus }).eq('id', row.id)
    }
    await loadData()
  }

  const handleCreateWt = async (e) => {
    e.preventDefault()
    setFormError('')
    if (numericBase <= 0) {
      setFormError('กรุณาระบุยอดเงินฐานภาษี (ก่อน VAT) มากกว่า 0')
      return
    }
    const recipName = selectedVendor ? (selectedVendor.name || selectedVendor.vendor_name) : customRecipientName.trim()
    if (!recipName) {
      setFormError('กรุณาเลือกผู้ถูกหักภาษี หรือระบุชื่อผู้รับเงิน')
      return
    }

    setSaving(true)
    try {
      const d = new Date(`${docDate}T00:00:00`)
      let payload = {
        tax_type: taxType,
        tax_month: Number.isNaN(d.getTime()) ? selectedMonth : d.getMonth() + 1,
        tax_year: Number.isNaN(d.getTime()) ? selectedYear : d.getFullYear(),
        document_date: docDate,
        document_no: docNo.trim() || generateWtDocNo(docDate),
        vendor_tax_invoice_no: refDocNo.trim() || null,
        contact_id: selectedVendor?.contact_id || selectedVendor?.id || null,
        project_id: projectId || null,
        base_amount: numericBase,
        vat_amount: calcVatAmount,
        wht_rate: Number(whtRate) || 0,
        wht_amount: computedWht,
        status: 'ดำเนินการแล้ว',
        income_type: incomeType,
        income_description: [notes.trim(), internalNotes.trim() ? `[Internal: ${internalNotes.trim()}]` : ''].filter(Boolean).join(' ') || null,
        include_e_signature: includeESignature,
        recipient_name: recipName,
        recipient_tax_id: selectedVendor?.tax_id || customRecipientTaxId.trim() || null,
        recipient_address: selectedVendor?.address || customRecipientAddr.trim() || null,
      }

      for (let attempt = 0; attempt < 8; attempt++) {
        const { error: insErr } = await supabase.from('tax_records').insert(payload)
        if (!insErr) break
        const colMatch =
          insErr?.message?.match(/column "(.*?)" of relation "tax_records" does not exist/i) ||
          insErr?.message?.match(/Could not find the '(.*?)' column of 'tax_records'/i)
        if (colMatch && colMatch[1]) {
          delete payload[colMatch[1]]
          continue
        }
        throw insErr
      }

      setShowCreateModal(false)
      setDocNo(generateWtDocNo(today))
      setBaseAmount('')
      setExemptAmount('0')
      setRefDocNo('')
      setCustomRecipientName('')
      setCustomRecipientTaxId('')
      setCustomRecipientAddr('')
      setNotes('')
      setInternalNotes('')
      await loadData()
    } catch (err) {
      setFormError(err.message || 'บันทึกเอกสาร WT ไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  const handleOnlineFilingExport = async () => {
    const activeRows = filteredRecords.filter((r) => r.status !== 'ยกเลิก')
    if (activeRows.length === 0) {
      alert('ไม่มีรายการภาษีหัก ณ ที่จ่ายในเดือนที่เลือกสำหรับส่งออก')
      return
    }
    const exportRows = activeRows.map((r) => ({
      ...r,
      contacts: {
        company_name: r.resolved_name,
        tax_id: r.resolved_tax_id,
      },
      wht_rate: r.wht_rate || 3,
      wht_amount: r.wht_amount || 0,
    }))
    exportRDPrepWHT(`RDPREP_WHT_${selectedYear}_${String(selectedMonth).padStart(2, '0')}`, exportRows, formFilter)

    const pendingIds = activeRows.filter((r) => r.status !== 'ยื่นภาษีแล้ว').map((r) => r.id)
    if (pendingIds.length > 0 && window.confirm(`ส่งออกไฟล์ RD Prep เรียบร้อยแล้ว\nต้องการเปลี่ยนสถานะทั้ง ${pendingIds.length} รายการเป็น "ยื่นภาษีแล้ว" ด้วยหรือไม่?`)) {
      await supabase.from('tax_records').update({ status: 'ยื่นภาษีแล้ว' }).in('id', pendingIds)
      await loadData()
    }
  }

  const handlePrint50Tawi = (row, withStamp = row.include_e_signature !== false) => {
    const win = window.open('', '_blank', 'width=900,height=1050')
    if (!win) return
    const formObj = PND_FORMS.find((f) => f.id === row.tax_type) || PND_FORMS[1]
    const whtAmt = Number(row.wht_amount || 0)
    const baseAmt = Number(row.base_amount || 0)

    win.document.write(`<!DOCTYPE html>
<html lang="th"><head><meta charset="utf-8"/>
<title>หนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ) - ${escHtml(row.document_no)}</title>
<style>
  body { font-family: 'Sarabun', 'TH SarabunPSK', sans-serif; margin: 24px; color: #111827; font-size: 13px; }
  .box { border: 1.5px solid #1e293b; padding: 14px; margin-bottom: 10px; border-radius: 4px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #1e293b; padding-bottom: 10px; margin-bottom: 12px; }
  h1 { font-size: 18px; margin: 0 0 2px 0; }
  .meta { text-align: right; font-size: 12px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #94a3b8; padding: 7px 8px; font-size: 12px; }
  th { background: #f1f5f9; text-align: center; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .sig-row { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 24px; }
  .stamp { border: 2px solid #1e88e5; color: #1e88e5; border-radius: 50%; width: 105px; height: 105px; display: flex; flex-direction: column; align-items: center; justify-content: center; font-weight: bold; font-size: 10px; text-align: center; transform: rotate(-10deg); }
  @media print { body { margin: 12mm; } }
</style></head>
<body>
  <div class="header">
    <div>
      <h1>หนังสือรับรองการหักภาษี ณ ที่จ่าย (มาตรา 50 ทวิ)</h1>
      <div>แบบยื่นรายการภาษี: <strong>${escHtml(formObj.label)}</strong></div>
    </div>
    <div class="meta">
      <div>เลขที่เอกสาร: <strong>${escHtml(row.document_no)}</strong></div>
      <div>วันที่จ่ายเงิน: ${escHtml(formatThaiDate(row.document_date))}</div>
    </div>
  </div>

  <div class="box">
    <strong>ผู้มีหน้าที่หักภาษี ณ ที่จ่าย (ผู้จ่ายเงิน):</strong> บริษัท อันวา คอร์ปอเรชั่น จำกัด (สำนักงานใหญ่)
  </div>

  <div class="box">
    <div><strong>ผู้ถูกหักภาษี ณ ที่จ่าย (ผู้รับเงิน):</strong> ${escHtml(row.resolved_name)}</div>
    <div><strong>เลขประจำตัวผู้เสียภาษี:</strong> ${escHtml(row.resolved_tax_id)}</div>
    <div><strong>ที่อยู่:</strong> ${escHtml(row.resolved_address)}</div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:45%">ประเภทเงินได้พึงประเมินที่จ่าย</th>
        <th style="width:15%">วัน/เดือน/ปี ที่จ่าย</th>
        <th style="width:15%">จำนวนเงินที่จ่าย (ก่อน VAT)</th>
        <th style="width:10%">อัตราภาษี</th>
        <th style="width:15%">ภาษีที่หักและนำส่งไว้</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>${escHtml(row.income_type || 'ค่าบริการ / ค่าจ้างทำของ')}</td>
        <td style="text-align:center;">${escHtml(formatThaiDate(row.document_date))}</td>
        <td class="num">${baht(baseAmt)}</td>
        <td style="text-align:center;">${Number(row.wht_rate || 3)}%</td>
        <td class="num"><strong>${baht(whtAmt)}</strong></td>
      </tr>
      <tr style="background:#f8fafc; font-weight:bold;">
        <td colspan="2" style="text-align:right;">รวมเงินที่จ่ายและภาษีที่หักนำส่ง (${escHtml(thaiBahtText(whtAmt))})</td>
        <td class="num">${baht(baseAmt)}</td>
        <td></td>
        <td class="num">${baht(whtAmt)}</td>
      </tr>
    </tbody>
  </table>

  <div class="sig-row">
    <div>
      <div>ขอรับรองว่าข้อความและตัวเลขดังกล่าวข้างต้นถูกต้องตรงกับความจริงทุกประการ</div>
      <div style="margin-top:8px; font-size:11px; color:#475569;">เอกสารอ้างอิง: ${escHtml(row.vendor_tax_invoice_no || '-')}</div>
    </div>
    <div style="display:flex; align-items:center; gap:18px;">
      ${withStamp ? `<div class="stamp"><div>ANVA CO., LTD.</div><div style="margin:3px 0; border-top:1px solid #1e88e5; border-bottom:1px solid #1e88e5; padding:2px 4px;">ตราประทับบริษัท</div><div>E-SIGNATURE</div></div>` : ''}
      <div style="text-align:center;">
        <div style="font-family:cursive; font-size:18px; color:#1e40af; height:28px;">${withStamp ? 'Anva Accounting' : ''}</div>
        <div style="border-top:1px solid #1e293b; padding-top:4px; min-width:180px;">ผู้มีอำนาจลงนาม / ผู้จ่ายเงิน</div>
        <div style="font-size:11px; color:#64748b;">วันที่ ${escHtml(formatThaiDate(row.document_date))}</div>
      </div>
    </div>
  </div>
</body></html>`)
    win.document.close()
    win.focus()
    setTimeout(() => win.print(), 250)
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            หัก ณ ที่จ่ายและหนังสือรับรอง 50 ทวิ
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            ออกหนังสือรับรอง 50 ทวิ (ภ.ง.ด.3 / ภ.ง.ด.53) ประทับลายเซ็นอิเล็กทรอนิกส์ และส่งออกไฟล์ยื่นแบบภาษีออนไลน์
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleOnlineFilingExport}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-3.5 py-2 text-xs font-semibold shadow-2xs transition cursor-pointer"
          >
            <Send className="h-4 w-4 text-[#1E88E5]" />
            <span>ยื่นแบบภาษีออนไลน์</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setDocNo(generateWtDocNo(today))
              setShowCreateModal(true)
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#68B92E] hover:bg-[#529622] px-4 py-2 text-xs font-semibold text-white shadow-2xs transition cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>สร้างใหม่</span>
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">ฐานภาษีที่จ่ายรวม (ก่อน VAT)</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-slate-900 dark:text-white">{baht(summary.totalBase)} บาท</div>
        </div>
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">ภาษีหัก ณ ที่จ่ายรวม</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-[#1E88E5] dark:text-sky-400">{baht(summary.totalWht)} บาท</div>
        </div>
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">แยกตามแบบฟอร์ม</div>
          <div className="mt-1.5 text-sm font-bold text-slate-800 dark:text-slate-200">
            ภ.ง.ด.3: <span className="text-amber-600 tabular-nums">{summary.pnd3Count}</span> · ภ.ง.ด.53: <span className="text-[#1E88E5] tabular-nums">{summary.pnd53Count}</span>
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">สถานะรอยื่นกรมสรรพากร</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-amber-600 dark:text-amber-400">{summary.pendingCount} รายการ</div>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedMonth}
            onChange={(e) => { setSelectedMonth(Number(e.target.value)); setCurrentPage(1) }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
          >
            {THAI_MONTHS.map((m, idx) => (
              <option key={m} value={idx + 1}>{m}</option>
            ))}
          </select>
          <select
            value={selectedYear}
            onChange={(e) => { setSelectedYear(Number(e.target.value)); setCurrentPage(1) }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
          >
            {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => (
              <option key={y} value={y}>พ.ศ. {y + 543}</option>
            ))}
          </select>

          <div className="flex items-center gap-1 ml-1">
            {[
              { id: 'ALL', label: 'แสดงทั้งหมด' },
              { id: 'WHT_3', label: 'ภ.ง.ด.3' },
              { id: 'WHT_53', label: 'ภ.ง.ด.53' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => { setFormFilter(f.id); setCurrentPage(1) }}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold border transition cursor-pointer ${
                  formFilter === f.id
                    ? 'bg-purple-700 text-white border-purple-700'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            placeholder="ค้นหาเลข WT, ชื่อผู้ถูกหัก, เลขผู้เสียภาษี..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); setCurrentPage(1) }}
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs"
          />
        </div>
      </div>

      {/* Bulk Print Bar */}
      {selectedIds.length > 0 && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2 flex items-center justify-between text-xs">
          <span className="font-bold text-sky-900">เลือกอยู่ {selectedIds.length} รายการ</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const first = records.find((r) => r.id === selectedIds[0])
                if (first) handlePrint50Tawi(first)
              }}
              className="rounded-lg bg-[#1E88E5] text-white px-3 py-1 font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>พิมพ์ 50 ทวิ</span>
            </button>
            <button type="button" onClick={() => setSelectedIds([])} className="text-slate-500 hover:underline cursor-pointer">
              ล้างการเลือก
            </button>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50/90 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            <tr>
              <th className="py-3 px-3 w-9 text-center">
                <input
                  type="checkbox"
                  checked={paginatedRecords.length > 0 && paginatedRecords.every((r) => selectedIds.includes(r.id))}
                  onChange={() => {
                    const pageIds = paginatedRecords.map((r) => r.id)
                    const all = pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id))
                    setSelectedIds((prev) => (all ? prev.filter((id) => !pageIds.includes(id)) : [...new Set([...prev, ...pageIds])]))
                  }}
                  className="h-3.5 w-3.5 rounded cursor-pointer"
                />
              </th>
              <th className="py-3 px-3 whitespace-nowrap">วันที่</th>
              <th className="py-3 px-3 whitespace-nowrap">เลขที่เอกสาร</th>
              <th className="py-3 px-3 min-w-[200px]">ชื่อผู้ถูกหัก ณ ที่จ่าย</th>
              <th className="py-3 px-3 text-center whitespace-nowrap">แบบฟอร์ม / ภาษี</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">ภาษีหัก</th>
              <th className="py-3 px-3 text-center whitespace-nowrap">สถานะ</th>
              <th className="py-3 px-4 text-right whitespace-nowrap">จัดการ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <tr><td colSpan={8} className="py-8 text-center text-slate-400">กำลังโหลดข้อมูล...</td></tr>
            ) : paginatedRecords.length === 0 ? (
              <tr><td colSpan={8} className="py-8 text-center text-slate-400">ไม่พบรายการหัก ณ ที่จ่ายในรอบเดือนที่เลือก</td></tr>
            ) : (
              paginatedRecords.map((row) => {
                const formShort = PND_FORMS.find((f) => f.id === row.tax_type)?.short || 'ภ.ง.ด.53'
                return (
                  <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                    <td className="py-3 px-3 text-center">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(row.id)}
                        onChange={() =>
                          setSelectedIds((prev) => (prev.includes(row.id) ? prev.filter((x) => x !== row.id) : [...prev, row.id]))
                        }
                        className="h-3.5 w-3.5 rounded cursor-pointer"
                      />
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5 font-mono text-slate-600 dark:text-slate-300">
                        <span className={`h-2 w-2 rounded-full ${row.status === 'ยกเลิก' ? 'bg-slate-400' : 'bg-[#1E88E5]'}`} />
                        <span>{row.document_date}</span>
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap font-mono font-bold text-[#1E88E5]">
                      {row.document_no}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">{row.resolved_name}</div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        Tax ID: {row.resolved_tax_id} · {row.income_type || 'ค่าบริการ'}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center whitespace-nowrap">
                      <div className="font-bold text-slate-800 dark:text-slate-200">{formShort}</div>
                      <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">{row.wht_rate || 3}%</div>
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                      <div className="text-slate-500 dark:text-slate-400">{baht(row.base_amount)}</div>
                      <div className="font-bold text-purple-800 dark:text-purple-400">{baht(row.wht_amount)}</div>
                    </td>
                    <td className="py-3 px-3 text-center whitespace-nowrap">
                      <select
                        value={row.status || 'รอยื่นภาษี'}
                        onChange={(e) => handleStatusChange(row, e.target.value)}
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold border cursor-pointer ${
                          row.status === 'ยื่นภาษีแล้ว'
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                            : row.status === 'ยกเลิก'
                              ? 'bg-rose-100 text-rose-800 border-rose-300'
                              : 'bg-sky-50 text-sky-800 border-sky-200'
                        }`}
                      >
                        {WHT_STATUS_OPTIONS.map((st) => (
                          <option key={st} value={st}>{st}</option>
                        ))}
                        <option value="__RESET__">รีเซ็ต (รอยื่นภาษี)</option>
                      </select>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <RowActionMenu
                        actions={[
                          {
                            label: 'พิมพ์ 50 ทวิ (มีตราประทับ)',
                            icon: Printer,
                            onClick: () => handlePrint50Tawi(row, true),
                          },
                          {
                            label: 'พิมพ์ 50 ทวิ (ไม่ใส่ตรา)',
                            icon: Printer,
                            onClick: () => handlePrint50Tawi(row, false),
                          },
                          {
                            label: 'รีเซ็ต (รอยื่นภาษี)',
                            warning: true,
                            hidden: row.status === 'รอยื่นภาษี',
                            onClick: () => handleStatusChange(row, '__RESET__'),
                          },
                          {
                            label: 'ยกเลิกเอกสาร',
                            danger: true,
                            hidden: row.status === 'ยกเลิก',
                            onClick: () => handleStatusChange(row, 'ยกเลิก'),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>

        {!loading && filteredRecords.length > 0 && (
          <div className="border-t border-slate-200 bg-white px-4 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex-1 min-w-[260px]">
                <Pagination
                  currentPage={currentPage}
                  totalItems={filteredRecords.length}
                  pageSize={pageSize}
                  onPageChange={setCurrentPage}
                  onPageSizeChange={(newSize) => { setPageSize(newSize); setCurrentPage(1) }}
                  pageSizeOptions={[10, 20, 30, 50]}
                />
              </div>
              <button
                type="button"
                onClick={() => setShowAllTotals((v) => !v)}
                className="rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer shrink-0"
              >
                {showAllTotals ? 'ซ่อนยอดรวมทั้งหมด' : 'แสดงยอดรวมทั้งหมด'}
              </button>
            </div>
            {showAllTotals && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-2 flex flex-wrap justify-end gap-6 text-xs">
                <div>ฐานภาษีรวม: <strong className="tabular-nums">{baht(summary.totalBase)} บาท</strong></div>
                <div className="text-purple-800">ภาษีหัก ณ ที่จ่ายรวม: <strong className="tabular-nums">{baht(summary.totalWht)} บาท</strong></div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Create WT Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleCreateWt}
            className="w-full max-w-4xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[93vh] text-xs"
          >
            {/* Modal Header with Real-time Totals */}
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <span className="h-9 w-9 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center">
                  <Percent className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">ออกหนังสือรับรองหัก ณ ที่จ่าย (WT / 50 ทวิ)</h3>
                  <p className="text-[11px] text-slate-500">เลือกแบบฟอร์ม ภ.ง.ด.1/2/3/53 และคำนวณยอดชำระสุทธิแบบ Real-time</p>
                </div>
              </div>

              <div className="flex items-center gap-5">
                <div className="text-right">
                  <div className="text-[10px] text-slate-400">จำนวนเงิน (ไม่รวมภาษี)</div>
                  <div className="text-sm font-bold tabular-nums text-slate-800">{baht(numericBase)} บาท</div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] text-purple-600 font-semibold">ภาษีที่หัก</div>
                  <div className="text-base font-bold tabular-nums text-purple-800">{baht(computedWht)} บาท</div>
                </div>
                <button type="button" onClick={() => setShowCreateModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto p-5 sm:p-6 space-y-5">
              {formError && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-rose-700 font-semibold">
                  {formError}
                </div>
              )}

              {/* Zone A: Header & Payee */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">เลขที่เอกสาร WT</label>
                  <input
                    type="text"
                    value={docNo}
                    onChange={(e) => setDocNo(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">วันที่เอกสาร</label>
                  <input
                    type="date"
                    value={docDate}
                    onChange={(e) => setDocDate(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">เลขที่เอกสารอ้างอิง (EXP / บิล)</label>
                  <input
                    type="text"
                    placeholder="EXP..."
                    value={refDocNo}
                    onChange={(e) => setRefDocNo(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ผู้ถูกหัก ณ ที่จ่าย (คู่ค้า)</label>
                  <SearchableSelect
                    value={vendorId}
                    onChange={(v) => setVendorId(v)}
                    options={[
                      { value: '', label: '-- กรอกชื่อผู้รับเงินเอง --' },
                      ...vendors.map((v) => ({
                        value: v.id,
                        label: v.name || v.vendor_name,
                        badge: v.tax_id || undefined,
                        keywords: `${v.name || v.vendor_name} ${v.tax_id || ''}`,
                      })),
                    ]}
                    size="md"
                  />
                  {selectedVendor && (
                    <div className="mt-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-1.5 text-[11px] text-slate-600 flex flex-wrap gap-x-3">
                      <span>Tax ID: <strong className="font-mono text-slate-800">{selectedVendor.tax_id || '-'}</strong></span>
                      <span>สาขา: <strong>{selectedVendor.branch_code || '00000'}</strong></span>
                      <span className="truncate">ที่อยู่: {selectedVendor.address || '-'}</span>
                    </div>
                  )}
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">โครงการ (ถ้ามี)</label>
                  <SearchableSelect
                    value={projectId}
                    onChange={(v) => setProjectId(v)}
                    options={[
                      { value: '', label: '-- ส่วนกลาง / ไม่ผูกโครงการ --' },
                      ...projects.map((p) => ({
                        value: p.id,
                        label: p.project_name,
                        badge: p.project_code,
                        keywords: `${p.project_code} ${p.project_name}`,
                      })),
                    ]}
                    size="md"
                  />
                </div>
              </div>

              {!vendorId && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl bg-slate-50 p-3 border border-slate-200">
                  <input
                    type="text"
                    placeholder="ชื่อ-สกุล / ชื่อบริษัทผู้รับเงิน *"
                    value={customRecipientName}
                    onChange={(e) => setCustomRecipientName(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                  />
                  <input
                    type="text"
                    placeholder="เลขประจำตัวผู้เสียภาษี 13 หลัก"
                    value={customRecipientTaxId}
                    onChange={(e) => setCustomRecipientTaxId(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono"
                  />
                  <input
                    type="text"
                    placeholder="ที่อยู่ / รหัสไปรษณีย์"
                    value={customRecipientAddr}
                    onChange={(e) => setCustomRecipientAddr(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                  />
                </div>
              )}

              {/* Zone B: Tax Form & Income Table */}
              <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/40">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-800">แบบฟอร์มภาษีและรายการเงินได้</span>
                  <select
                    value={taxType}
                    onChange={(e) => setTaxType(e.target.value)}
                    className="rounded-lg border border-purple-300 bg-white px-3 py-1.5 font-bold text-purple-800"
                  >
                    {PND_FORMS.map((f) => (
                      <option key={f.id} value={f.id}>{f.label}</option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end bg-white p-3 rounded-xl border border-slate-200">
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">ประเภทเงินได้ที่จ่าย</label>
                    <select
                      value={incomeType}
                      onChange={(e) => {
                        const val = e.target.value
                        setIncomeType(val)
                        const found = WHT_INCOME_TYPES.find((t) => t.label === val)
                        if (found) setWhtRate(found.defaultRate)
                      }}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                    >
                      {WHT_INCOME_TYPES.map((t) => (
                        <option key={t.label} value={t.label}>{t.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">อัตราภาษี (%)</label>
                    <select
                      value={whtRate}
                      onChange={(e) => setWhtRate(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-bold"
                    >
                      {[1, 2, 3, 5, 10, 15].map((r) => (
                        <option key={r} value={r}>{r}%</option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">จำนวนเงินฐานภาษี (ก่อน VAT)</label>
                    <CurrencyInput
                      value={baseAmount}
                      onChange={setBaseAmount}
                      placeholder="0.00"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-right font-bold tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">ภาษีมูลค่าเพิ่ม</label>
                    <select
                      value={vatMode}
                      onChange={(e) => setVatMode(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-2 py-2"
                    >
                      <option value="exclude">ไม่รวม VAT</option>
                      <option value="include7">+ VAT 7%</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Zone C: E-Signature, Dual Notes, 6-Line Summary */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 space-y-3">
                  <label className="flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeESignature}
                      onChange={(e) => setIncludeESignature(e.target.checked)}
                      className="h-4 w-4 rounded text-[#1E88E5]"
                    />
                    <FileCheck2 className="h-4 w-4 text-[#1E88E5]" />
                    <span className="font-semibold text-slate-800">ประทับลายเซ็นอิเล็กทรอนิกส์และตรายางบริษัทลงใน PDF 50 ทวิ</span>
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">หมายเหตุ (แสดงบนเอกสาร)</label>
                      <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">โน้ตภายในบริษัท</label>
                      <textarea rows={2} value={internalNotes} onChange={(e) => setInternalNotes(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">จำนวนเงินที่ไม่มี/ยกเว้นภาษี (ถ้ามี)</label>
                    <CurrencyInput value={exemptAmount} onChange={setExemptAmount} className="w-48 rounded-lg border border-slate-300 px-2.5 py-1.5 text-right tabular-nums" />
                  </div>
                </div>

                <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-1.5">
                  <div className="flex justify-between text-slate-600">
                    <span>1. จำนวนเงินที่ไม่มี/ยกเว้นภาษี</span>
                    <span className="tabular-nums">{baht(numericExempt)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>2. จำนวนเงินที่คำนวณภาษี</span>
                    <span className="tabular-nums font-semibold">{baht(numericBase)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>3. ภาษีมูลค่าเพิ่ม 7%</span>
                    <span className="tabular-nums">{baht(calcVatAmount)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-slate-800 border-t border-slate-200 pt-1.5">
                    <span>4. จำนวนเงิน (ยอดรวมบิล)</span>
                    <span className="tabular-nums">{baht(grossBillAmount)}</span>
                  </div>
                  <div className="flex justify-between text-purple-700 font-semibold">
                    <span>5. ภาษีที่หัก ({whtRate}%)</span>
                    <span className="tabular-nums">-{baht(computedWht)}</span>
                  </div>
                  <div className="flex justify-between items-baseline border-t border-slate-300 pt-2 text-sm font-bold text-[#1E88E5]">
                    <span>6. ยอดชำระสุทธิ</span>
                    <span className="text-base tabular-nums">{baht(netPayable)} บาท</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 font-semibold text-slate-600 cursor-pointer"
              >
                ปิดหน้าต่าง
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-[#68B92E] hover:bg-[#529622] px-5 py-2 font-bold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>{saving ? 'กำลังบันทึก...' : 'บันทึกเอกสาร WT'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
