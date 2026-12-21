import { escHtml } from '../../lib/printElement'
import { rowClick } from '../../lib/rowClick'
import { toast } from '../../lib/toast'
import { useState, useEffect, useCallback, useMemo } from 'react'
import { supabase, fetchAll } from '../../lib/supabase'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import { fetchUnifiedVendors, buildEntityLookupMap } from '../../lib/contactsSync'
import { baht } from '../../lib/projects'
import { exportToCSV, formatThaiDate, thaiBahtText } from '../../lib/accounting'
import Pagination from '../../components/Pagination'
import RowActionMenu from '../../components/common/RowActionMenu'
import PaymentPreparationFormModal from './PaymentPreparationFormModal'
import PaymentPreparationDetailModal from './PaymentPreparationDetailModal'
import PayPreparationModal from './PayPreparationModal'
import Button from '../../components/common/Button'
import VoidPreparationModal from './VoidPreparationModal'
import ApprovePreparationModal from './ApprovePreparationModal'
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
  Search,
  Paperclip,
  FileText,
  AlertTriangle,
  XCircle,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { requireWrite } from '../../lib/permissions'

export default function PaymentPreparationPage() {
  const { profile } = useAuth()
  const [payDocs, setPayDocs] = useState([])
  const [unpaidExpenses, setUnpaidExpenses] = useState([])
  const [vendors, setVendors] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [tableMissing, setTableMissing] = useState(false)
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [search, setSearch] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [showAllTotals, setShowAllTotals] = useState(false)
  const [selectedPayIds, setSelectedPayIds] = useState([])

  // Create Modal state
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [viewingDoc, setViewingDoc] = useState(null)
  const [payingDoc, setPayingDoc] = useState(null)
  const [approvingDoc, setApprovingDoc] = useState(null)
  const [voidingDoc, setVoidingDoc] = useState(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [payRes, expRes, venList] = await Promise.all([
        fetchAll(() => supabase
          .from('payment_preparations')
          .select('*, payment_preparation_items(*)')
          .order('pay_date', { ascending: false })
          .order('created_at', { ascending: false })),
        // only what pay_expense accepts: RPC doc, own AP journal, no PO, still owing
        fetchAll(() => supabase
          .from('expenses_with_payment')
          .select('*')
          .eq('is_legacy', false)
          .is('po_id', null)
          .not('journal_entry_id', 'is', null)
          .gt('remaining_amount', 0)
          .order('due_date', { ascending: true })),
        fetchUnifiedVendors().catch(() => []),
      ])

      if (payRes.error && /relation .* does not exist/i.test(payRes.error.message || '')) {
        setTableMissing(true)
        setPayDocs([])
        setLoadError(loadErrorOf(expRes))
      } else {
        setTableMissing(false)
        setPayDocs(payRes.data || [])
        setLoadError(loadErrorOf(payRes, expRes))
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
          <p className="text-sm text-slate-500 dark:text-slate-400">
            รวมบิลค้างชำระจาก EXP (รายเดียว/หลายเจ้า) จ่ายตรงไม่มี VAT พร้อมระบบอนุมัติหลายคนและส่งออกไฟล์โอนธนาคาร
          </p>
        </div>
        <button
          type="button"
          onClick={() => requireWrite(profile?.role, 'accounting') && setShowCreateModal(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-4 py-2 text-sm font-semibold text-white shadow-2xs transition cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>สร้างใหม่</span>
        </button>
      </div>

      <LoadError error={loadError} onRetry={loadData} loading={loading} />

      {tableMissing && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-4 text-sm text-amber-900 dark:text-amber-200">
          <strong>หมายเหตุฐานข้อมูล:</strong> ยังไม่พบตาราง <code>payment_preparations</code> บน Supabase โปรดรันไฟล์ Migration <code>064_payment_preparations.sql</code> ใน SQL Editor ก่อนบันทึกรายการจริง
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-sm font-semibold text-slate-500 dark:text-slate-400">ใบเตรียมจ่ายทั้งหมด</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-slate-900 dark:text-white">{kpiSummary.totalCount} รายการ</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-sm font-semibold text-slate-500 dark:text-slate-400">รออนุมัติจ่าย</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-amber-600 dark:text-amber-400">{baht(kpiSummary.pendingAmt)} บาท</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-sm font-semibold text-slate-500 dark:text-slate-400">อนุมัติแล้ว (รอโอน)</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-[#1E88E5] dark:text-sky-400">{baht(kpiSummary.approvedAmt)} บาท</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-sm font-semibold text-slate-500 dark:text-slate-400">โอนจ่ายสำเร็จแล้ว</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-[#68B92E] dark:text-emerald-400">{baht(kpiSummary.paidAmt)} บาท</div>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {[{ value: 'ALL', label: 'ทั้งหมด' }, ...PAY_STATUS_OPTIONS].map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setStatusFilter(opt.value)}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold border transition cursor-pointer ${
                statusFilter === opt.value
                  ? 'bg-[var(--primary)] text-white border-[#1E88E5]'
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
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-sm"
          />
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="erp-thead">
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
              <th className="py-3 px-3 whitespace-nowrap">ชำระก่อนวันที่</th>
              <th className="py-3 px-3 whitespace-nowrap">เลขที่เอกสาร</th>
              <th className="py-3 px-3 min-w-[200px]">ผู้จำหน่าย</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">ยอดสุทธิ</th>
              <th className="py-3 px-3 text-center whitespace-nowrap">สถานะ</th>
              <th className="py-3 px-4 text-right whitespace-nowrap">จัดการ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <tr><td colSpan={7} className="erp-empty">กำลังโหลดข้อมูล...</td></tr>
            ) : filteredPayDocs.length === 0 ? (
              <tr><td colSpan={7} className="erp-empty">ยังไม่มีรายการเตรียมจ่าย</td></tr>
            ) : (
              filteredPayDocs.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((doc) => {
                const attachCount = Array.isArray(doc.attachments) ? doc.attachments.length : 0
                return (
                <tr key={doc.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50" {...rowClick(() => setViewingDoc(doc))}>
                  <td className="py-3 px-3 text-center">
                    <input
                      type="checkbox"
                      checked={selectedPayIds.includes(doc.id)}
                      onChange={() => setSelectedPayIds((prev) => (prev.includes(doc.id) ? prev.filter((x) => x !== doc.id) : [...prev, doc.id]))}
                      className="h-3.5 w-3.5 rounded cursor-pointer"
                    />
                  </td>
                  <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">{doc.pay_date}</td>
                  <td className="py-3 px-3 font-mono font-bold text-[#1E88E5] whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5">
                      <span className={`h-2 w-2 rounded-full ${doc.status === 'โอนจ่ายแล้ว' ? 'bg-[#68B92E]' : doc.status === 'อนุมัติแล้ว' ? 'bg-sky-500' : 'bg-slate-400'}`} />
                      <span>{doc.pay_no}</span>
                      {attachCount > 0 && (
                        <Paperclip className="h-3 w-3 text-slate-400" title={`แนบ ${attachCount} ไฟล์`} />
                      )}
                    </span>
                  </td>
                  <td className="py-3 px-3">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-slate-800 dark:text-slate-100">{doc.recipient_name}</span>
                      <span className="rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2 py-0.5 text-xs font-semibold">
                        {doc.mode === 'direct_payment'
                          ? 'จ่ายตรงไม่มี VAT'
                          : doc.batch_scope === 'multi_vendor'
                            ? 'รวมหลายเจ้า'
                            : 'รวมบิลเจ้าเดียว'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                      {doc.request_reason} · อนุมัติ {(doc.approved_by_list || []).length}/{(doc.approvers || []).length || 1} คน
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-bold tabular-nums text-slate-900">{baht(doc.net_amount)}</td>
                  <td className="py-3 px-3 text-center whitespace-nowrap">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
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
                    <RowActionMenu
                      actions={[
                        {
                          label: 'อนุมัติใบเตรียมจ่าย',
                          icon: CheckCircle2,
                          hidden: doc.status !== 'รอดำเนินการ',
                          onClick: () => requireWrite(profile?.role, 'accounting') && setApprovingDoc(doc),
                        },
                        {
                          label: 'ยืนยันโอนจ่ายแล้ว',
                          icon: Send,
                          hidden: doc.status !== 'อนุมัติแล้ว',
                          onClick: () => requireWrite(profile?.role, 'accounting') && setPayingDoc(doc),
                        },
                        {
                          label: 'ดาวน์โหลด Excel โอนเงิน',
                          icon: FileSpreadsheet,
                          onClick: () => handleExportExcel(doc),
                        },
                        {
                          label: 'พิมพ์ใบเตรียมจ่าย (PDF)',
                          icon: Printer,
                          onClick: () => handlePrintPayVoucher(doc),
                        },
                        {
                          label: 'ยกเลิกใบเตรียมจ่าย',
                          icon: XCircle,
                          danger: true,
                          hidden: doc.status === 'ยกเลิก',
                          onClick: () => requireWrite(profile?.role, 'accounting') && setVoidingDoc(doc),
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
                className="rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 text-sm font-semibold text-slate-700 cursor-pointer shrink-0"
              >
                {showAllTotals ? 'ซ่อนยอดรวมทั้งหมด' : 'แสดงยอดรวมทั้งหมด'}
              </button>
            </div>
            {showAllTotals && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-2 flex flex-wrap justify-end gap-6 text-sm">
                <div>จำนวนรายการ: <strong>{filteredPayDocs.length} รายการ</strong></div>
                <div className="text-[#1E88E5]">ยอดจ่ายสุทธิรวมทั้งหมด: <strong className="tabular-nums">{baht(filteredPayDocs.reduce((s, d) => s + Number(d.net_amount || 0), 0))} บาท</strong></div>
              </div>
            )}
          </div>
        )}
      </div>

      {viewingDoc && (
        <PaymentPreparationDetailModal
          doc={viewingDoc}
          onClose={() => setViewingDoc(null)}
          actions={<Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => handlePrintPayVoucher(viewingDoc)}>พิมพ์</Button>}
        />
      )}

      {approvingDoc && (
        <ApprovePreparationModal
          doc={approvingDoc}
          onClose={() => setApprovingDoc(null)}
          onApproved={async () => { setApprovingDoc(null); await loadData() }}
        />
      )}

      {voidingDoc && (
        <VoidPreparationModal
          doc={voidingDoc}
          onClose={() => setVoidingDoc(null)}
          onVoided={async () => { setVoidingDoc(null); await loadData() }}
        />
      )}

      {payingDoc && (
        <PayPreparationModal
          doc={payingDoc}
          onClose={() => setPayingDoc(null)}
          onPaid={async () => { setPayingDoc(null); await loadData() }}
        />
      )}

      <PaymentPreparationFormModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onSuccess={loadData}
        onPrint={handlePrintPayVoucher}
        vendors={vendors}
        unpaidExpenses={unpaidExpenses}
      />
    </div>
  )
}
