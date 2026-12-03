import { useState, useEffect, useCallback, useMemo } from 'react'
import { supabase } from '../../lib/supabase'
import { fetchUnifiedVendors, buildEntityLookupMap } from '../../lib/contactsSync'
import { baht } from '../../lib/projects'
import { exportToCSV, formatThaiDate, thaiBahtText } from '../../lib/accounting'
import { uploadFile } from '../../lib/files'
import { EXPENSE_ACCOUNTS } from './ExpenseFormModal'
import SearchableSelect from '../../components/SearchableSelect'
import CurrencyInput from '../../components/CurrencyInput'
import Pagination from '../../components/Pagination'
import {
  PAY_STATUS_OPTIONS,
  generatePayDocNo,
  computePayBatchTotals,
  buildBankTransferCsvRows,
} from '../../lib/paymentPrepUtils'
import {
  CreditCard,
  Plus,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Printer,
  Send,
  Users,
  User,
  Building2,
  Upload,
  X,
  Trash2,
  ShieldCheck,
  Search,
  Paperclip,
  FileText,
  AlertTriangle,
} from 'lucide-react'

const CAPITAL_AND_DEBT_ACCOUNTS = [
  { code: '2110-01', name: 'เจ้าหนี้การค้า / ชำระหนี้ค้างจ่าย' },
  { code: '2160-01', name: 'ค่าใช้จ่ายค้างจ่าย / คืนเงินทดรอง' },
  { code: '2210-01', name: 'เงินกู้ยืมระยะสั้น / ชำระคืนหนี้เงินกู้' },
  { code: '3110-01', name: 'จ่ายคืนเงินทุน / เงินปันผล' },
  ...EXPENSE_ACCOUNTS.map((a) => ({ code: a.code, name: a.name })),
]

const escHtml = (val) =>
  String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

export default function PaymentPreparationPage() {
  const today = new Date().toISOString().slice(0, 10)
  const [payDocs, setPayDocs] = useState([])
  const [unpaidExpenses, setUnpaidExpenses] = useState([])
  const [vendors, setVendors] = useState([])
  const [loading, setLoading] = useState(true)
  const [tableMissing, setTableMissing] = useState(false)
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [search, setSearch] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [showAllTotals, setShowAllTotals] = useState(false)
  const [selectedPayIds, setSelectedPayIds] = useState([])

  // Create Modal states
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  const [payNo, setPayNo] = useState(() => generatePayDocNo(today))
  const [payDate, setPayDate] = useState(today)
  const [dueDate, setDueDate] = useState(today)
  const [mode, setMode] = useState('bill_batch') // 'bill_batch' | 'direct_payment'
  const [batchScope, setBatchScope] = useState('single_vendor') // 'single_vendor' | 'multi_vendor'
  const [vendorId, setVendorId] = useState('')
  const [selectedExpIds, setSelectedExpIds] = useState([])

  // Direct payment lines (Mode 2: ไม่มี VAT)
  const [directLines, setDirectLines] = useState([
    { id: 'd-1', description: '', account_code: '2110-01', vendor_name: '', gross_amount: '', wht_amount: 0 },
  ])

  // Approval Workflow & Bank Info
  const [preparedBy, setPreparedBy] = useState('ฝ่ายบัญชี / การเงิน')
  const [requestedBy, setRequestedBy] = useState('')
  const [approversText, setApproversText] = useState('ผู้จัดการฝ่ายบัญชี, กรรมการผู้จัดการ')
  const [requestReason, setRequestReason] = useState('')
  const [recipientName, setRecipientName] = useState('')
  const [bankName, setBankName] = useState('KBANK')
  const [bankAccountNo, setBankAccountNo] = useState('')
  const [bankAccountName, setBankAccountName] = useState('')
  const [attachments, setAttachments] = useState([])
  const [uploading, setUploading] = useState(false)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [payRes, expRes, venList] = await Promise.all([
        supabase
          .from('payment_preparations')
          .select('*, payment_preparation_items(*)')
          .order('pay_date', { ascending: false })
          .order('created_at', { ascending: false }),
        supabase
          .from('expenses')
          .select('*, projects(project_code, project_name)')
          .in('status', ['รอชำระเงิน', 'รอดำเนินการ', 'รอคืนเงินสำรองจ่าย'])
          .order('due_date', { ascending: true }),
        fetchUnifiedVendors().catch(() => []),
      ])

      if (payRes.error && /relation .* does not exist/i.test(payRes.error.message || '')) {
        setTableMissing(true)
        setPayDocs([])
      } else {
        setTableMissing(false)
        setPayDocs(payRes.data || [])
      }

      const vMap = buildEntityLookupMap(venList || [])
      const enrichedExp = (expRes.data || []).map((e) => {
        const v = vMap.get(e.vendor_id) || vMap.get(e.contact_id) || null
        return {
          ...e,
          resolved_vendor: v?.name || v?.vendor_name || e.advance_payer_name || 'ผู้ขายทั่วไป',
          resolved_bank_name: v?.bank_name || '',
          resolved_bank_account: v?.bank_account_no || '',
        }
      })
      setUnpaidExpenses(enrichedExp)
      setVendors(venList || [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const selectedVendor = vendors.find((v) => v.id === vendorId)

  // Auto-fill bank details when single vendor selected
  useEffect(() => {
    if (selectedVendor) {
      setRecipientName(selectedVendor.name || selectedVendor.vendor_name || '')
      if (selectedVendor.bank_name) setBankName(selectedVendor.bank_name)
      if (selectedVendor.bank_account_no) setBankAccountNo(selectedVendor.bank_account_no)
      setBankAccountName(selectedVendor.name || selectedVendor.vendor_name || '')
    }
  }, [selectedVendor])

  const candidateBills = useMemo(() => {
    if (mode !== 'bill_batch') return []
    if (batchScope === 'single_vendor' && vendorId) {
      return unpaidExpenses.filter((e) => e.vendor_id === vendorId || e.contact_id === vendorId)
    }
    return unpaidExpenses
  }, [mode, batchScope, vendorId, unpaidExpenses])

  const activeDraftItems = useMemo(() => {
    if (mode === 'bill_batch') {
      return candidateBills
        .filter((e) => selectedExpIds.includes(e.id))
        .map((e, idx) => {
          const gross = Number(e.total_amount || 0)
          const wht = Number(e.wht_amount || 0)
          return {
            seq: idx + 1,
            expense_id: e.id,
            description: `${e.expense_no}: ${e.description}`,
            account_code: e.account_code || '2110-01',
            vendor_name: e.resolved_vendor,
            bank_name: e.resolved_bank_name || bankName,
            bank_account_no: e.resolved_bank_account || bankAccountNo,
            gross_amount: gross,
            wht_rate: Number(e.wht_rate || 0),
            wht_amount: wht,
            net_amount: Math.max(0, gross - wht),
          }
        })
    }
    return directLines
      .filter((l) => String(l.description || '').trim() || Number(l.gross_amount || 0) > 0)
      .map((l, idx) => {
        const gross = Math.max(0, Number(l.gross_amount) || 0)
        const wht = Math.max(0, Number(l.wht_amount) || 0)
        return {
          seq: idx + 1,
          expense_id: null,
          description: l.description.trim() || 'ชำระหนี้/จ่ายเงินทุน',
          account_code: l.account_code || '2110-01',
          vendor_name: l.vendor_name || recipientName || 'ผู้รับเงิน',
          bank_name: bankName,
          bank_account_no: bankAccountNo,
          gross_amount: gross,
          wht_rate: 0,
          wht_amount: wht,
          net_amount: Math.max(0, gross - wht),
        }
      })
  }, [mode, candidateBills, selectedExpIds, directLines, recipientName, bankName, bankAccountNo])

  const draftTotals = useMemo(() => computePayBatchTotals(activeDraftItems), [activeDraftItems])

  const filteredPayDocs = useMemo(() => {
    return payDocs.filter((doc) => {
      if (statusFilter !== 'ALL' && doc.status !== statusFilter) return false
      if (!search.trim()) return true
      const q = search.toLowerCase().trim()
      return (
        doc.pay_no?.toLowerCase().includes(q) ||
        doc.recipient_name?.toLowerCase().includes(q) ||
        doc.request_reason?.toLowerCase().includes(q) ||
        doc.requested_by?.toLowerCase().includes(q)
      )
    })
  }, [payDocs, statusFilter, search])

  const kpiSummary = useMemo(() => {
    const active = payDocs.filter((d) => d.status !== 'ยกเลิก')
    const pendingAmt = active.filter((d) => d.status === 'รอดำเนินการ').reduce((s, d) => s + Number(d.net_amount || 0), 0)
    const approvedAmt = active.filter((d) => d.status === 'อนุมัติแล้ว').reduce((s, d) => s + Number(d.net_amount || 0), 0)
    const paidAmt = active.filter((d) => d.status === 'โอนจ่ายแล้ว').reduce((s, d) => s + Number(d.net_amount || 0), 0)
    return { totalCount: active.length, pendingAmt, approvedAmt, paidAmt }
  }, [payDocs])

  const handleUploadAttachments = async (files) => {
    const arr = Array.from(files || [])
    if (arr.length === 0) return
    setUploading(true)
    try {
      const list = []
      for (const f of arr) {
        try {
          const res = await uploadFile(f, 'delivery-notes')
          list.push({ name: f.name, url: res?.r2Key || res?.url || f.name })
        } catch {
          list.push({ name: f.name, url: f.name })
        }
      }
      setAttachments((prev) => [...prev, ...list])
    } finally {
      setUploading(false)
    }
  }

  const handleSavePay = async (e) => {
    e.preventDefault()
    setFormError('')
    if (activeDraftItems.length === 0 || draftTotals.netAmount <= 0) {
      setFormError(
        mode === 'bill_batch'
          ? 'กรุณาเลือกบิลค้างชำระอย่างน้อย 1 รายการ'
          : 'กรุณากรอกรายการและยอดเงินที่ต้องการจ่ายอย่างน้อย 1 รายการ'
      )
      return
    }
    if (!requestReason.trim()) {
      setFormError('กรุณาระบุสาเหตุที่ขออนุมัติจ่ายเพื่อเป็นหลักฐานควบคุมภายใน')
      return
    }

    setSaving(true)
    try {
      const approvers = approversText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)

      const { data: docRow, error: insErr } = await supabase
        .from('payment_preparations')
        .insert({
          pay_no: payNo.trim() || generatePayDocNo(payDate),
          pay_date: payDate,
          mode,
          batch_scope: mode === 'bill_batch' ? batchScope : 'single_vendor',
          vendor_id: vendorId || null,
          recipient_name:
            mode === 'bill_batch' && batchScope === 'multi_vendor'
              ? `รวมจ่ายหลายผู้จำหน่าย (${activeDraftItems.length} รายการ)`
              : recipientName.trim() || selectedVendor?.name || 'ผู้รับเงิน',
          bank_name: bankName,
          bank_account_no: bankAccountNo.trim() || null,
          bank_account_name: bankAccountName.trim() || null,
          request_reason: requestReason.trim(),
          prepared_by: preparedBy.trim() || 'ฝ่ายบัญชี / การเงิน',
          requested_by: requestedBy.trim() || 'ผู้ขออนุมัติ',
          approvers,
          total_gross: draftTotals.totalGross,
          total_wht: draftTotals.totalWht,
          net_amount: draftTotals.netAmount,
          status: 'รอดำเนินการ',
          attachments,
        })
        .select()
        .single()

      if (insErr) throw insErr

      if (docRow?.id) {
        await supabase.from('payment_preparation_items').insert(
          activeDraftItems.map((it) => ({
            payment_preparation_id: docRow.id,
            ...it,
          }))
        )
      }

      setShowCreateModal(false)
      setPayNo(generatePayDocNo(today))
      setSelectedExpIds([])
      setRequestReason('')
      setAttachments([])
      await loadData()
    } catch (err) {
      setFormError(err.message || 'บันทึกใบเตรียมจ่ายไม่สำเร็จ (โปรดตรวจสอบว่าได้รัน Migration 059 แล้ว)')
    } finally {
      setSaving(false)
    }
  }

  const handleApprovePay = async (doc) => {
    const approverName = window.prompt('ระบุชื่อผู้อนุมัติ:', (doc.approvers || [])[0] || 'ผู้อนุมัติ')
    if (!approverName) return
    const nextApproved = [...new Set([...(doc.approved_by_list || []), approverName.trim()])]
    await supabase
      .from('payment_preparations')
      .update({ status: 'อนุมัติแล้ว', approved_by_list: nextApproved, updated_at: new Date().toISOString() })
      .eq('id', doc.id)
    await loadData()
  }

  const handleMarkPaid = async (doc) => {
    if (!window.confirm(`ยืนยันการโอนจ่ายเงินใบเตรียมจ่าย ${doc.pay_no} ยอดสุทธิ ${baht(doc.net_amount)} บาท?`)) return
    await supabase
      .from('payment_preparations')
      .update({ status: 'โอนจ่ายแล้ว', updated_at: new Date().toISOString() })
      .eq('id', doc.id)

    // Settle linked EXP bills
    const linkedExpIds = (doc.payment_preparation_items || []).map((it) => it.expense_id).filter(Boolean)
    if (linkedExpIds.length > 0) {
      await supabase
        .from('expenses')
        .update({ status: 'จ่ายเงินแล้ว', accounting_status: 'อนุมัติแล้ว', updated_at: new Date().toISOString() })
        .in('id', linkedExpIds)
    }

    await supabase.from('payment_transactions').insert({
      transaction_no: `PV-${doc.pay_no}`,
      document_type: 'PAY',
      document_id: doc.id,
      document_no: doc.pay_no,
      payment_stage: 'full',
      payment_channel: doc.bank_name || 'โอนเงิน',
      amount_paid: Number(doc.net_amount || 0),
      payment_date: today,
      notes: `จ่ายเงินตามใบเตรียมจ่าย ${doc.pay_no}: ${doc.request_reason || ''}`,
    })

    await loadData()
  }

  const handleExportExcel = (doc) => {
    const rows = buildBankTransferCsvRows(doc, doc.payment_preparation_items || [])
    exportToCSV(`${doc.pay_no}_BankTransfer`, rows)
  }

  const handlePrintPayVoucher = (doc) => {
    const win = window.open('', '_blank', 'width=900,height=1000')
    if (!win) return
    const items = doc.payment_preparation_items || []
    win.document.write(`<!DOCTYPE html>
<html lang="th"><head><meta charset="utf-8"/>
<title>ใบเตรียมจ่าย / ใบสำคัญจ่าย ${escHtml(doc.pay_no)}</title>
<style>
  body { font-family: 'Sarabun', sans-serif; margin: 24px; color: #111827; font-size: 13px; }
  h1 { font-size: 19px; margin: 0; }
  .head { display:flex; justify-content:space-between; border-bottom:2px solid #0f172a; padding-bottom:10px; margin-bottom:14px; }
  table { width:100%; border-collapse:collapse; margin-top:12px; }
  th, td { border:1px solid #cbd5e1; padding:7px 8px; font-size:12px; }
  th { background:#f1f5f9; }
  .num { text-align:right; font-variant-numeric:tabular-nums; }
  .sigs { display:grid; grid-template-columns:repeat(3,1fr); gap:16px; margin-top:32px; text-align:center; }
  .sig { border-top:1px solid #475569; padding-top:6px; margin-top:36px; font-size:12px; }
</style></head>
<body>
  <div class="head">
    <div>
      <h1>ใบเตรียมจ่าย / ใบสำคัญจ่าย (Payment Preparation)</h1>
      <div>โหมด: ${doc.mode === 'direct_payment' ? 'จ่ายตรงไม่มี VAT (ชำระหนี้/เงินทุน)' : doc.batch_scope === 'multi_vendor' ? 'รวมจ่ายหลายผู้จำหน่าย' : 'รวมบิลผู้จำหน่ายรายเดียว'}</div>
    </div>
    <div style="text-align:right;">
      <div>เลขที่: <strong>${escHtml(doc.pay_no)}</strong></div>
      <div>วันที่: ${escHtml(formatThaiDate(doc.pay_date))}</div>
    </div>
  </div>
  <div><strong>ผู้รับเงิน:</strong> ${escHtml(doc.recipient_name || '-')} | <strong>ธนาคาร:</strong> ${escHtml(doc.bank_name || '-')} ${escHtml(doc.bank_account_no || '')}</div>
  <div style="margin-top:4px;"><strong>สาเหตุที่ขออนุมัติ:</strong> ${escHtml(doc.request_reason || '-')}</div>

  <table>
    <thead>
      <tr><th>#</th><th>รายการ</th><th>รหัสบัญชี</th><th>ผู้รับเงิน</th><th class="num">ยอดตั้งเบิก</th><th class="num">หัก ณ ที่จ่าย</th><th class="num">ยอดโอนสุทธิ</th></tr>
    </thead>
    <tbody>
      ${items.map((it, i) => `
        <tr>
          <td style="text-align:center;">${i + 1}</td>
          <td>${escHtml(it.description)}</td>
          <td style="text-align:center;">${escHtml(it.account_code || '-')}</td>
          <td>${escHtml(it.vendor_name || '-')}</td>
          <td class="num">${baht(it.gross_amount)}</td>
          <td class="num">${baht(it.wht_amount)}</td>
          <td class="num"><strong>${baht(it.net_amount)}</strong></td>
        </tr>
      `).join('')}
      <tr style="background:#f8fafc; font-weight:bold;">
        <td colspan="4" style="text-align:right;">รวมทั้งสิ้น (${escHtml(thaiBahtText(doc.net_amount))})</td>
        <td class="num">${baht(doc.total_gross)}</td>
        <td class="num">${baht(doc.total_wht)}</td>
        <td class="num">${baht(doc.net_amount)}</td>
      </tr>
    </tbody>
  </table>

  <div class="sigs">
    <div><div class="sig">ผู้จัดเตรียม: ${escHtml(doc.prepared_by || '-')}</div></div>
    <div><div class="sig">ผู้ขออนุมัติ: ${escHtml(doc.requested_by || '-')}</div></div>
    <div><div class="sig">ผู้อนุมัติ: ${escHtml((doc.approved_by_list && doc.approved_by_list.length ? doc.approved_by_list : doc.approvers || []).join(', ') || '-')}</div></div>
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
            เตรียมจ่ายเงินและขออนุมัติจ่าย
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            รวมบิลค้างชำระจาก EXP (รายเดียว/หลายเจ้า) จ่ายตรงไม่มี VAT พร้อมระบบอนุมัติหลายคนและส่งออกไฟล์โอนธนาคาร
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setPayNo(generatePayDocNo(today))
            setShowCreateModal(true)
          }}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#68B92E] hover:bg-[#529622] px-4 py-2 text-xs font-semibold text-white shadow-2xs transition cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>สร้างใบเตรียมจ่าย</span>
        </button>
      </div>

      {tableMissing && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-4 text-xs text-amber-900 dark:text-amber-200">
          <strong>หมายเหตุฐานข้อมูล:</strong> ยังไม่พบตาราง <code>payment_preparations</code> บน Supabase โปรดรันไฟล์ Migration <code>059_payment_preparations.sql</code> ใน SQL Editor ก่อนบันทึกรายการจริง
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">ใบเตรียมจ่ายทั้งหมด</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-slate-900 dark:text-white">{kpiSummary.totalCount} รายการ</div>
        </div>
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">รออนุมัติจ่าย</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-amber-600 dark:text-amber-400">{baht(kpiSummary.pendingAmt)} บาท</div>
        </div>
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">อนุมัติแล้ว (รอโอน)</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-[#1E88E5] dark:text-sky-400">{baht(kpiSummary.approvedAmt)} บาท</div>
        </div>
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">โอนจ่ายสำเร็จแล้ว</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-[#68B92E] dark:text-emerald-400">{baht(kpiSummary.paidAmt)} บาท</div>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {[{ value: 'ALL', label: 'ทั้งหมด' }, ...PAY_STATUS_OPTIONS].map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setStatusFilter(opt.value)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold border transition cursor-pointer ${
                statusFilter === opt.value
                  ? 'bg-[#1E88E5] text-white border-[#1E88E5]'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            placeholder="ค้นหาเลข PAY, ผู้รับเงิน, สาเหตุ..."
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
              <th className="py-3 px-3 w-9 text-center">
                <input
                  type="checkbox"
                  checked={filteredPayDocs.length > 0 && filteredPayDocs.slice((currentPage - 1) * pageSize, currentPage * pageSize).every((r) => selectedPayIds.includes(r.id))}
                  onChange={() => {
                    const pageIds = filteredPayDocs.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((r) => r.id)
                    const all = pageIds.length > 0 && pageIds.every((id) => selectedPayIds.includes(id))
                    setSelectedPayIds((prev) => (all ? prev.filter((id) => !pageIds.includes(id)) : [...new Set([...prev, ...pageIds])]))
                  }}
                  className="h-3.5 w-3.5 rounded cursor-pointer"
                />
              </th>
              <th className="py-3 px-2 text-center">ไฟล์</th>
              <th className="py-3 px-3">ชำระก่อนวันที่</th>
              <th className="py-3 px-3">เลขที่ PAY</th>
              <th className="py-3 px-3">ประเภท</th>
              <th className="py-3 px-3 min-w-[180px]">ผู้จำหน่าย / สาเหตุที่ขอ</th>
              <th className="py-3 px-3">สายอนุมัติ</th>
              <th className="py-3 px-3 text-right">ยอดจ่ายสุทธิ</th>
              <th className="py-3 px-3 text-center">สถานะ</th>
              <th className="py-3 px-4 text-right">การจัดการ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan={10} className="py-8 text-center text-slate-400">กำลังโหลดข้อมูล...</td></tr>
            ) : filteredPayDocs.length === 0 ? (
              <tr><td colSpan={10} className="py-8 text-center text-slate-400">ยังไม่มีรายการเตรียมจ่าย</td></tr>
            ) : (
              filteredPayDocs.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((doc) => {
                const attachCount = Array.isArray(doc.attachments) ? doc.attachments.length : 0
                return (
                <tr key={doc.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-3 text-center">
                    <input
                      type="checkbox"
                      checked={selectedPayIds.includes(doc.id)}
                      onChange={() => setSelectedPayIds((prev) => (prev.includes(doc.id) ? prev.filter((x) => x !== doc.id) : [...prev, doc.id]))}
                      className="h-3.5 w-3.5 rounded cursor-pointer"
                    />
                  </td>
                  <td className="py-3 px-2 text-center">
                    {attachCount > 0 ? (
                      <span className="inline-flex items-center gap-0.5 rounded bg-sky-50 border border-sky-200 px-1.5 py-0.5 text-[10px] font-bold text-sky-700">
                        <Paperclip className="h-3 w-3" /> {attachCount}
                      </span>
                    ) : (
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-slate-100 text-slate-300">
                        <FileText className="h-3 w-3" />
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-3 font-mono text-slate-600 whitespace-nowrap">{doc.pay_date}</td>
                  <td className="py-3 px-3 font-mono font-bold text-[#1E88E5] whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5">
                      <span className={`h-2 w-2 rounded-full ${doc.status === 'โอนจ่ายแล้ว' ? 'bg-[#68B92E]' : doc.status === 'อนุมัติแล้ว' ? 'bg-sky-500' : 'bg-slate-400'}`} />
                      <span>{doc.pay_no}</span>
                    </span>
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    <span className="rounded-full bg-slate-100 text-slate-700 px-2.5 py-0.5 text-[11px] font-semibold">
                      {doc.mode === 'direct_payment'
                        ? 'จ่ายตรงไม่มี VAT'
                        : doc.batch_scope === 'multi_vendor'
                          ? 'รวมหลายเจ้า'
                          : 'รวมบิลเจ้าเดียว'}
                    </span>
                  </td>
                  <td className="py-3 px-3">
                    <div className="font-semibold text-slate-800">{doc.recipient_name}</div>
                    <div className="text-[11px] text-slate-500 line-clamp-1">{doc.request_reason}</div>
                  </td>
                  <td className="py-3 px-3 text-[11px] text-slate-600">
                    <div>ผู้ขอ: {doc.requested_by || '-'}</div>
                    <div>อนุมัติ: {(doc.approved_by_list || []).length}/{(doc.approvers || []).length || 1} คน</div>
                  </td>
                  <td className="py-3 px-3 text-right font-bold tabular-nums text-slate-900">{baht(doc.net_amount)}</td>
                  <td className="py-3 px-3 text-center whitespace-nowrap">
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                      doc.status === 'โอนจ่ายแล้ว'
                        ? 'bg-emerald-100 text-emerald-800'
                        : doc.status === 'อนุมัติแล้ว'
                          ? 'bg-sky-100 text-sky-800'
                          : doc.status === 'ยกเลิก'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-800'
                    }`}>
                      {doc.status}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      {doc.status === 'รอดำเนินการ' && (
                        <button
                          type="button"
                          onClick={() => handleApprovePay(doc)}
                          className="rounded-lg bg-sky-600 hover:bg-sky-700 text-white px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                        >
                          อนุมัติ
                        </button>
                      )}
                      {doc.status === 'อนุมัติแล้ว' && (
                        <button
                          type="button"
                          onClick={() => handleMarkPaid(doc)}
                          className="rounded-lg bg-[#68B92E] hover:bg-[#529622] text-white px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                        >
                          โอนจ่ายแล้ว
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleExportExcel(doc)}
                        className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 px-2 py-1 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        title="ดาวน์โหลดไฟล์โอนเงิน Excel/CSV"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                        <span>Excel</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePrintPayVoucher(doc)}
                        className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 p-1.5 cursor-pointer"
                        title="พิมพ์ใบเตรียมจ่าย"
                      >
                        <Printer className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
                )
              })
            )}
          </tbody>
        </table>

        {!loading && filteredPayDocs.length > 0 && (
          <div className="border-t border-slate-200 bg-white px-4 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex-1 min-w-[260px]">
                <Pagination
                  currentPage={currentPage}
                  totalItems={filteredPayDocs.length}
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
                <div>จำนวนรายการ: <strong>{filteredPayDocs.length} รายการ</strong></div>
                <div className="text-[#1E88E5]">ยอดจ่ายสุทธิรวมทั้งหมด: <strong className="tabular-nums">{baht(filteredPayDocs.reduce((s, d) => s + Number(d.net_amount || 0), 0))} บาท</strong></div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Create PAY Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleSavePay}
            className="w-full max-w-5xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[93vh] text-xs"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <span className="h-9 w-9 rounded-xl bg-[#E3F2FD] text-[#1E88E5] flex items-center justify-center">
                  <CreditCard className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">สร้างใบเตรียมจ่ายเงิน / ใบสำคัญจ่าย (PAY)</h3>
                  <p className="text-[11px] text-slate-500">เลือกโหมดรวมบิลจาก EXP หรือจ่ายตรงไม่มี VAT พร้อมระบุสายอนุมัติ</p>
                </div>
              </div>
              <button type="button" onClick={() => setShowCreateModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="overflow-y-auto p-5 sm:p-6 space-y-5">
              {formError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-rose-700 font-semibold">
                  {formError}
                </div>
              )}

              {/* Mode Selection */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setMode('bill_batch')}
                  className={`rounded-xl border p-3.5 text-left flex items-start gap-3 cursor-pointer ${
                    mode === 'bill_batch' ? 'border-[#1E88E5] bg-[#E3F2FD]/50' : 'border-slate-200'
                  }`}
                >
                  <Building2 className="h-5 w-5 text-[#1E88E5] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-slate-900">1. ใบเตรียมจ่าย / รวมบิลจาก EXP</div>
                    <div className="text-[11px] text-slate-500">ดึงบิลค้างชำระของเจ้าเดียว หรือรวมหลายเจ้าเพื่อทำไฟล์โอนธนาคาร</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setMode('direct_payment')}
                  className={`rounded-xl border p-3.5 text-left flex items-start gap-3 cursor-pointer ${
                    mode === 'direct_payment' ? 'border-[#1E88E5] bg-[#E3F2FD]/50' : 'border-slate-200'
                  }`}
                >
                  <ShieldCheck className="h-5 w-5 text-[#68B92E] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-slate-900">2. รายการชำระหนี้ / จ่ายเงินทุน (ไม่มี VAT)</div>
                    <div className="text-[11px] text-slate-500">กรอกรายการและเลือกผังบัญชีเอง ใช้จ่ายคืนเงินทุนหรือชำระหนี้</div>
                  </div>
                </button>
              </div>

              {/* Header Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">เลขที่เอกสาร PAY</label>
                  <input
                    type="text"
                    value={payNo}
                    onChange={(e) => setPayNo(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">วันที่เตรียมจ่าย</label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ชำระภายในวันที่ (Due Date)</label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                {mode === 'bill_batch' && (
                  <div className="sm:col-span-2 flex items-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setBatchScope('single_vendor')
                        setSelectedExpIds([])
                      }}
                      className={`flex-1 rounded-lg border py-2 px-3 font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                        batchScope === 'single_vendor' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      <User className="h-3.5 w-3.5" />
                      <span>ผู้จำหน่ายรายเดียว</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBatchScope('multi_vendor')
                        setVendorId('')
                        setSelectedExpIds([])
                      }}
                      className={`flex-1 rounded-lg border py-2 px-3 font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                        batchScope === 'multi_vendor' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      <Users className="h-3.5 w-3.5" />
                      <span>หลายผู้จำหน่าย (Batch)</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Mode 1: Select Unpaid EXP Bills */}
              {mode === 'bill_batch' ? (
                <div className="space-y-3 rounded-xl border border-slate-200 p-4 bg-slate-50/50">
                  {batchScope === 'single_vendor' && (
                    <div className="max-w-md">
                      <label className="block font-semibold text-slate-700 mb-1">เลือกผู้จำหน่าย (กรองบิลค้างชำระ)</label>
                      <SearchableSelect
                        value={vendorId}
                        onChange={(v) => {
                          setVendorId(v)
                          setSelectedExpIds([])
                        }}
                        options={[
                          { value: '', label: '-- แสดงบิลค้างชำระทั้งหมด --' },
                          ...vendors.map((v) => ({
                            value: v.id,
                            label: v.name || v.vendor_name,
                            keywords: `${v.name || v.vendor_name}`,
                          })),
                        ]}
                        size="sm"
                      />
                    </div>
                  )}

                  <div className="max-h-52 overflow-y-auto rounded-lg border border-slate-200 bg-white">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600 sticky top-0">
                        <tr>
                          <th className="py-2 px-3 w-8">เลือก</th>
                          <th className="py-2 px-3">เลขที่ EXP</th>
                          <th className="py-2 px-3">ผู้จำหน่าย / รายการ</th>
                          <th className="py-2 px-3">ครบกำหนด</th>
                          <th className="py-2 px-3 text-right">ยอดจ่ายสุทธิ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {candidateBills.length === 0 ? (
                          <tr><td colSpan={5} className="py-6 text-center text-slate-400">ไม่มีบิลค้างชำระในเงื่อนไขนี้</td></tr>
                        ) : (
                          candidateBills.map((b) => {
                            const checked = selectedExpIds.includes(b.id)
                            const net = Math.max(0, Number(b.total_amount || 0) - Number(b.wht_amount || 0))
                            return (
                              <tr key={b.id} className={checked ? 'bg-sky-50/70' : 'hover:bg-slate-50'}>
                                <td className="py-2 px-3">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      setSelectedExpIds((prev) =>
                                        prev.includes(b.id) ? prev.filter((x) => x !== b.id) : [...prev, b.id]
                                      )
                                    }
                                    className="h-3.5 w-3.5 rounded cursor-pointer"
                                  />
                                </td>
                                <td className="py-2 px-3 font-mono font-bold text-[#1E88E5]">{b.expense_no}</td>
                                <td className="py-2 px-3">
                                  <div className="font-semibold text-slate-800">{b.resolved_vendor}</div>
                                  <div className="text-[11px] text-slate-500">{b.description}</div>
                                </td>
                                <td className="py-2 px-3 font-mono text-slate-600">{b.due_date || b.expense_date}</td>
                                <td className="py-2 px-3 text-right font-bold tabular-nums">{baht(net)}</td>
                              </tr>
                            )
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                /* Mode 2: Direct Payment Lines */
                <div className="space-y-2.5 rounded-xl border border-slate-200 p-4 bg-slate-50/50">
                  <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-900 flex items-center gap-2 font-medium">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                    <span>ถ้าต้องการเปิดเอกสารที่มีภาษีมูลค่าเพิ่ม 7% กรุณาสร้างเอกสารค่าใช้จ่าย (EXP)</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-800">รายการจ่ายตรง (ไม่มี VAT 7%)</span>
                    <button
                      type="button"
                      onClick={() =>
                        setDirectLines((p) => [
                          ...p,
                          { id: `d-${Date.now()}`, description: '', account_code: '2110-01', vendor_name: '', gross_amount: '', wht_amount: 0 },
                        ])
                      }
                      className="rounded-lg bg-[#E3F2FD] text-[#1E88E5] px-2.5 py-1 font-semibold cursor-pointer"
                    >
                      + เพิ่มรายการ
                    </button>
                  </div>
                  {directLines.map((line, idx) => (
                    <div key={line.id} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white p-2 rounded-lg border border-slate-200">
                      <input
                        type="text"
                        placeholder="รายละเอียดการจ่าย..."
                        value={line.description}
                        onChange={(e) =>
                          setDirectLines((p) => p.map((x, i) => (i === idx ? { ...x, description: e.target.value } : x)))
                        }
                        className="sm:col-span-4 rounded border border-slate-200 px-2.5 py-1.5"
                      />
                      <select
                        value={line.account_code}
                        onChange={(e) =>
                          setDirectLines((p) => p.map((x, i) => (i === idx ? { ...x, account_code: e.target.value } : x)))
                        }
                        className="sm:col-span-3 rounded border border-slate-200 px-2 py-1.5"
                      >
                        {CAPITAL_AND_DEBT_ACCOUNTS.map((a) => (
                          <option key={a.code} value={a.code}>{a.code} - {a.name}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        placeholder="ผู้รับเงิน"
                        value={line.vendor_name}
                        onChange={(e) =>
                          setDirectLines((p) => p.map((x, i) => (i === idx ? { ...x, vendor_name: e.target.value } : x)))
                        }
                        className="sm:col-span-2 rounded border border-slate-200 px-2 py-1.5"
                      />
                      <div className="sm:col-span-2">
                        <CurrencyInput
                          value={line.gross_amount}
                          onChange={(val) =>
                            setDirectLines((p) => p.map((x, i) => (i === idx ? { ...x, gross_amount: val } : x)))
                          }
                          placeholder="ยอดเงิน"
                          className="w-full rounded border border-slate-200 px-2 py-1.5 text-right font-bold tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-1 text-right">
                        {directLines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setDirectLines((p) => p.filter((_, i) => i !== idx))}
                            className="text-rose-500 p-1 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Approval Workflow & Bank Info */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="font-bold text-slate-800">ระบบควบคุมภายใน (Approval Workflow)</div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">ผู้จัดเตรียม</label>
                      <input type="text" value={preparedBy} onChange={(e) => setPreparedBy(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">ผู้ขออนุมัติ</label>
                      <input type="text" placeholder="ระบุชื่อผู้ขอ" value={requestedBy} onChange={(e) => setRequestedBy(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">ผู้อนุมัติ (คั่นด้วย , รองรับหลายคน)</label>
                    <input type="text" value={approversText} onChange={(e) => setApproversText(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">สาเหตุที่ขออนุมัติจ่าย *</label>
                    <textarea rows={2} placeholder="ระบุเหตุผล/รายละเอียดการเบิกจ่าย..." value={requestReason} onChange={(e) => setRequestReason(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="font-bold text-slate-800">บัญชีธนาคารผู้รับเงิน & ไฟล์แนบ</div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">ธนาคารผู้รับเงิน</label>
                      <input type="text" value={bankName} onChange={(e) => setBankName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">เลขที่บัญชี</label>
                      <input type="text" placeholder="xxx-x-xxxxx-x" value={bankAccountNo} onChange={(e) => setBankAccountNo(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono" />
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">ชื่อบัญชีผู้รับเงิน</label>
                    <input type="text" value={bankAccountName} onChange={(e) => setBankAccountName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 font-semibold text-slate-700 cursor-pointer">
                      <Upload className="h-3.5 w-3.5 text-[#1E88E5]" />
                      <span>{uploading ? 'กำลังอัปโหลด...' : `แนบเอกสาร (${attachments.length})`}</span>
                      <input type="file" multiple onChange={(e) => handleUploadAttachments(e.target.files)} className="hidden" />
                    </label>
                    <div className="text-right">
                      <div className="text-[11px] text-slate-500">ยอดโอนสุทธิรวม</div>
                      <div className="text-lg font-bold tabular-nums text-[#1E88E5]">{baht(draftTotals.netAmount)} บาท</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2 shrink-0">
              <button type="button" onClick={() => setShowCreateModal(false)} className="rounded-xl border border-slate-200 bg-white px-4 py-2 font-semibold text-slate-600 cursor-pointer">
                ยกเลิก
              </button>
              <button type="submit" disabled={saving || uploading} className="rounded-xl bg-[#68B92E] hover:bg-[#529622] px-5 py-2 font-bold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
                <CheckCircle2 className="h-4 w-4" />
                <span>{saving ? 'กำลังบันทึก...' : 'บันทึกใบเตรียมจ่าย (PAY)'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
