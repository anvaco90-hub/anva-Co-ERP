import { useState, useEffect, useCallback, useMemo } from 'react'
import { supabase } from '../../lib/supabase'
import { fetchUnifiedVendors, buildEntityLookupMap } from '../../lib/contactsSync'
import { baht } from '../../lib/projects'
import { thaiBahtText, formatThaiDate, exportRDPrepWHT } from '../../lib/accounting'
import SearchableSelect from '../../components/SearchableSelect'
import CurrencyInput from '../../components/CurrencyInput'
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
  const [includeESignature, setIncludeESignature] = useState(true)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [taxRes, venList, prjRes] = await Promise.all([
        supabase
          .from('tax_records')
          .select('*, projects(id, project_code, project_name)')
          .in('tax_type', ['WHT_3', 'WHT_53'])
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

  const summary = useMemo(() => {
    const totalBase = filteredRecords.reduce((s, r) => s + Number(r.base_amount || 0), 0)
    const totalWht = filteredRecords.reduce((s, r) => s + Number(r.wht_amount || 0), 0)
    const pnd3Count = filteredRecords.filter((r) => r.tax_type === 'WHT_3').length
    const pnd53Count = filteredRecords.filter((r) => r.tax_type === 'WHT_53').length
    const pendingCount = filteredRecords.filter((r) => r.status !== 'ยื่นภาษีแล้ว').length
    return { totalBase, totalWht, pnd3Count, pnd53Count, pendingCount }
  }, [filteredRecords])

  const computedWht = computeWhtAmount(baseAmount, whtRate)

  const handleCreateWt = async (e) => {
    e.preventDefault()
    setFormError('')
    const numericBase = Number(baseAmount) || 0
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
        vat_amount: 0,
        wht_rate: Number(whtRate) || 0,
        wht_amount: computedWht,
        status: 'รอยื่นภาษี',
        income_type: incomeType,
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
      setRefDocNo('')
      setCustomRecipientName('')
      setCustomRecipientTaxId('')
      setCustomRecipientAddr('')
      await loadData()
    } catch (err) {
      setFormError(err.message || 'บันทึกเอกสาร WT ไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  const handleOnlineFilingExport = async () => {
    if (filteredRecords.length === 0) {
      alert('ไม่มีรายการภาษีหัก ณ ที่จ่ายในเดือนที่เลือกสำหรับส่งออก')
      return
    }
    const exportRows = filteredRecords.map((r) => ({
      ...r,
      contacts: {
        company_name: r.resolved_name,
        tax_id: r.resolved_tax_id,
      },
      wht_rate: r.wht_rate || 3,
      wht_amount: r.wht_amount || 0,
    }))
    exportRDPrepWHT(`RDPREP_WHT_${selectedYear}_${String(selectedMonth).padStart(2, '0')}`, exportRows, formFilter)

    const pendingIds = filteredRecords.filter((r) => r.status !== 'ยื่นภาษีแล้ว').map((r) => r.id)
    if (pendingIds.length > 0 && window.confirm(`ส่งออกไฟล์ RD Prep เรียบร้อยแล้ว\nต้องการเปลี่ยนสถานะทั้ง ${pendingIds.length} รายการเป็น "ยื่นภาษีแล้ว" ด้วยหรือไม่?`)) {
      await supabase.from('tax_records').update({ status: 'ยื่นภาษีแล้ว' }).in('id', pendingIds)
      await loadData()
    }
  }

  const handlePrint50Tawi = (row, withStamp = row.include_e_signature !== false) => {
    const win = window.open('', '_blank', 'width=900,height=1050')
    if (!win) return
    const formTitle = row.tax_type === 'WHT_3' ? 'ภ.ง.ด.3 (บุคคลธรรมดา)' : 'ภ.ง.ด.53 (นิติบุคคล)'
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
      <div>แบบยื่นรายการภาษี: <strong>${escHtml(formTitle)}</strong></div>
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
          <h2 className="text-xl font-bold text-slate-900">หัก ณ ที่จ่ายและหนังสือรับรอง 50 ทวิ (WT)</h2>
          <p className="text-xs text-slate-500">
            ออกหนังสือรับรอง 50 ทวิ (ภ.ง.ด.3 / ภ.ง.ด.53) ประทับลายเซ็นอิเล็กทรอนิกส์ และส่งออกไฟล์ยื่นแบบภาษีออนไลน์
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleOnlineFilingExport}
            className="inline-flex items-center gap-1.5 rounded-xl border border-purple-300 bg-purple-50 hover:bg-purple-100 text-purple-800 px-3.5 py-2 text-xs font-semibold transition cursor-pointer"
          >
            <Send className="h-4 w-4" />
            <span>ยื่นแบบภาษีออนไลน์ (RD Prep)</span>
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
            <span>สร้างใหม่ (New WT)</span>
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="text-xs font-semibold text-slate-500">ฐานภาษีที่จ่ายรวม (ก่อน VAT)</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-slate-900">{baht(summary.totalBase)} บาท</div>
        </div>
        <div className="rounded-xl border border-purple-200 bg-purple-50/60 p-4 shadow-2xs">
          <div className="text-xs font-semibold text-purple-800">ภาษีหัก ณ ที่จ่ายรวม</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-purple-900">{baht(summary.totalWht)} บาท</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="text-xs font-semibold text-slate-500">แยกตามแบบฟอร์ม</div>
          <div className="mt-1 text-sm font-bold text-slate-800">
            ภ.ง.ด.3: <span className="text-amber-700">{summary.pnd3Count}</span> · ภ.ง.ด.53: <span className="text-purple-700">{summary.pnd53Count}</span>
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="text-xs font-semibold text-slate-500">สถานะรอยื่นกรมสรรพากร</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-amber-600">{summary.pendingCount} รายการ</div>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(Number(e.target.value))}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
          >
            {THAI_MONTHS.map((m, idx) => (
              <option key={m} value={idx + 1}>{m}</option>
            ))}
          </select>
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
          >
            {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => (
              <option key={y} value={y}>พ.ศ. {y + 543}</option>
            ))}
          </select>

          <div className="flex items-center gap-1 ml-1">
            {[
              { id: 'ALL', label: 'ทั้งหมด' },
              { id: 'WHT_3', label: 'ภ.ง.ด.3' },
              { id: 'WHT_53', label: 'ภ.ง.ด.53' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFormFilter(f.id)}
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
            placeholder="ค้นหาเลข WT, ชื่อคู่ค้า, เลขผู้เสียภาษี..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs"
          />
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
            <tr>
              <th className="py-3 px-4">เลขที่ WT</th>
              <th className="py-3 px-3">วันที่จ่าย</th>
              <th className="py-3 px-3">แบบฟอร์ม</th>
              <th className="py-3 px-3 min-w-[180px]">ผู้ถูกหักภาษี (คู่ค้า)</th>
              <th className="py-3 px-3">ประเภทเงินได้</th>
              <th className="py-3 px-3 text-right">ฐานภาษี (ก่อน VAT)</th>
              <th className="py-3 px-3 text-center">อัตรา</th>
              <th className="py-3 px-3 text-right">ภาษีหัก ณ ที่จ่าย</th>
              <th className="py-3 px-3 text-center">สถานะ</th>
              <th className="py-3 px-4 text-right">หนังสือรับรอง 50 ทวิ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={10} className="py-8 text-center text-slate-400">กำลังโหลดข้อมูล...</td>
              </tr>
            ) : filteredRecords.length === 0 ? (
              <tr>
                <td colSpan={10} className="py-8 text-center text-slate-400">ไม่พบรายการหัก ณ ที่จ่ายในรอบเดือนที่เลือก</td>
              </tr>
            ) : (
              filteredRecords.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-mono font-bold text-[#1E88E5] whitespace-nowrap">{row.document_no}</td>
                  <td className="py-3 px-3 font-mono text-slate-600 whitespace-nowrap">{row.document_date}</td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                      row.tax_type === 'WHT_3' ? 'bg-amber-100 text-amber-800' : 'bg-purple-100 text-purple-800'
                    }`}>
                      {row.tax_type === 'WHT_3' ? 'ภ.ง.ด.3' : 'ภ.ง.ด.53'}
                    </span>
                  </td>
                  <td className="py-3 px-3">
                    <div className="font-semibold text-slate-800">{row.resolved_name}</div>
                    <div className="text-[11px] text-slate-400 font-mono">Tax ID: {row.resolved_tax_id}</div>
                  </td>
                  <td className="py-3 px-3 text-slate-600">{row.income_type || 'ค่าบริการ / จ้างทำของ'}</td>
                  <td className="py-3 px-3 text-right tabular-nums text-slate-700">{baht(row.base_amount)}</td>
                  <td className="py-3 px-3 text-center font-mono font-bold text-amber-700">{row.wht_rate || 3}%</td>
                  <td className="py-3 px-3 text-right tabular-nums font-bold text-purple-800">{baht(row.wht_amount)}</td>
                  <td className="py-3 px-3 text-center whitespace-nowrap">
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      row.status === 'ยื่นภาษีแล้ว' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                    }`}>
                      {row.status}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handlePrint50Tawi(row)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#E3F2FD] hover:bg-[#1E88E5] text-[#1E88E5] hover:text-white px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      <span>พิมพ์ 50 ทวิ (PDF)</span>
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Create WT Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <form
            onSubmit={handleCreateWt}
            className="w-full max-w-2xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden text-xs"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="h-9 w-9 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center">
                  <Percent className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">ออกหนังสือรับรองหัก ณ ที่จ่าย (WT / 50 ทวิ)</h3>
                  <p className="text-[11px] text-slate-500">คำนวณภาษีจากฐานเงินก่อน VAT พร้อมเลือกแบบ ภ.ง.ด.3 / ภ.ง.ด.53</p>
                </div>
              </div>
              <button type="button" onClick={() => setShowCreateModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {formError && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-rose-700 font-semibold">
                  {formError}
                </div>
              )}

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
                  <label className="block font-semibold text-slate-700 mb-1">วันที่จ่ายเงิน</label>
                  <input
                    type="date"
                    value={docDate}
                    onChange={(e) => setDocDate(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">เลขที่เอกสารอ้างอิง (EXP)</label>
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
                  <label className="block font-semibold text-slate-700 mb-1">ผู้ถูกหักภาษี (คู่ค้า)</label>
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
                    placeholder="ที่อยู่"
                    value={customRecipientAddr}
                    onChange={(e) => setCustomRecipientAddr(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                  />
                </div>
              )}

              {/* Tax Form Selection */}
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setTaxType('WHT_3')}
                  className={`rounded-xl border p-3 text-left flex items-center gap-2.5 cursor-pointer ${
                    taxType === 'WHT_3' ? 'border-amber-500 bg-amber-50' : 'border-slate-200'
                  }`}
                >
                  <User className="h-4 w-4 text-amber-600 shrink-0" />
                  <div>
                    <div className="font-bold text-slate-800">แบบ ภ.ง.ด.3</div>
                    <div className="text-[11px] text-slate-500">สำหรับบุคคลธรรมดา / ร้านค้า</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setTaxType('WHT_53')}
                  className={`rounded-xl border p-3 text-left flex items-center gap-2.5 cursor-pointer ${
                    taxType === 'WHT_53' ? 'border-purple-500 bg-purple-50' : 'border-slate-200'
                  }`}
                >
                  <Building2 className="h-4 w-4 text-purple-600 shrink-0" />
                  <div>
                    <div className="font-bold text-slate-800">แบบ ภ.ง.ด.53</div>
                    <div className="text-[11px] text-slate-500">สำหรับนิติบุคคล / บริษัท / หจก.</div>
                  </div>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">ประเภทเงินได้</label>
                  <select
                    value={incomeType}
                    onChange={(e) => {
                      const val = e.target.value
                      setIncomeType(val)
                      const found = WHT_INCOME_TYPES.find((t) => t.label === val)
                      if (found) setWhtRate(found.defaultRate)
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                  >
                    {WHT_INCOME_TYPES.map((t) => (
                      <option key={t.label} value={t.label}>{t.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">อัตราภาษี (%)</label>
                  <select
                    value={whtRate}
                    onChange={(e) => setWhtRate(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-bold"
                  >
                    {[1, 2, 3, 5, 10, 15].map((r) => (
                      <option key={r} value={r}>{r}%</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ยอดเงินฐานภาษี (คำนวณจากยอดก่อน VAT)</label>
                  <CurrencyInput
                    value={baseAmount}
                    onChange={setBaseAmount}
                    placeholder="0.00"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-right font-bold tabular-nums"
                  />
                </div>
                <div className="rounded-xl bg-purple-50 border border-purple-200 px-4 py-2.5 flex items-center justify-between">
                  <span className="font-semibold text-purple-800">ภาษีหัก ณ ที่จ่าย:</span>
                  <span className="text-base font-bold tabular-nums text-purple-900">{baht(computedWht)} บาท</span>
                </div>
              </div>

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
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 font-semibold text-slate-600 cursor-pointer"
              >
                ยกเลิก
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
