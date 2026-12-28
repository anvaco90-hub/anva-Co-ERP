import { toast } from '../../lib/toast'
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRightLeft, Ban, Building2, ExternalLink, FileText, Pencil, Plus, Printer, RefreshCw } from 'lucide-react'
import Button from '../../components/common/Button'
import StatusBadge from '../../components/common/StatusBadge'
import PaymentActionModal from '../../components/PaymentActionModal'
import PayExpenseModal from '../../components/expenses/PayExpenseModal'
import { showCancelBlockers } from '../../lib/cancelBlockers'
import { cancelExpenseDoc, cancelExpensePayment, fetchExpense } from '../../lib/expensesApi'
import ReimburseExpenseModal from '../../components/expenses/ReimburseExpenseModal'
import { deriveExpenseRow, EXPENSE_STATUS_TONE, isReimbursable } from '../../lib/expenseFormUtils'
import { printExpenseVoucher } from '../../lib/expensePrint'
import { openFile } from '../../lib/files'
import { PO_PAYMENT_SELECT, poPaymentModalProps } from '../../lib/purchasing'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { baht } from '../../lib/projects'
import { requireWrite } from '../../lib/permissions'
import Modal from '../../components/common/Modal'
import { useCompanyProfile } from '../../components/useCompanyProfile'

const LIST = '/accounting/expenses'
const card = 'rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 shadow-2xs'
const METHOD_LABEL = { transfer: 'โอนเงิน', cash: 'เงินสด', cheque: 'เช็ค', employee_advance: 'พนักงานสำรองจ่าย' }
const taxTypeLabel = (tt) =>
  tt === 'vat_included' ? 'ราคารวม VAT' : tt === 'vat_exempt' ? 'ไม่มี VAT' : 'ราคาไม่รวม VAT'
const num = (n) => Number(n) || 0
const keysOf = (v) => (Array.isArray(v) ? v.filter(Boolean) : [])
const open = (k) => openFile(k).catch((e) => toast(e.message))

function Row({ k, v, strong }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${strong ? 'border-t border-slate-200 dark:border-slate-700 pt-1.5 mt-1 text-sm font-black text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-300'}`}>
      <span className={strong ? '' : 'text-slate-500 dark:text-slate-400'}>{k}</span>
      <span className="tabular-nums text-right">{v}</span>
    </div>
  )
}

function FileList({ title, keys }) {
  if (keys.length === 0) return null
  return (
    <div>
      <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">{title}</h3>
      <div className="flex flex-wrap gap-1.5">
        {keys.map((k, i) => (
          <button key={k} type="button" onClick={() => open(k)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-2 py-0.5 text-xs text-sky-700 dark:text-sky-400 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
            <FileText className="h-3 w-3" /> ไฟล์ {i + 1}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Reason prompt shared by "cancel EXP" and "cancel one payment" (CancelDocDialog is wired to sales docs only). */
/**
 * `target` ({ type, id, docNo, status }): the document being cancelled, to list what blocks it when the cancel is refused.
 * `onCancelled`: it was then cancelled together with its blockers.
 */
export function ReasonDialog({ title, target, onClose, onConfirm, onCancelled }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const confirm = async () => {
    setBusy(true)
    setError('')
    try {
      await onConfirm(reason.trim())
    } catch (e) {
      setError(e.message)
      setBusy(false)
      if (target && await showCancelBlockers({ ...target, error: e, reason: reason.trim() }) === 'cancelled') onCancelled()
    }
  }
  return (
    <Modal size="sm" label={title} onClose={busy ? undefined : onClose} className="space-y-3 p-5">
        <h3 className="text-base font-bold">{title}</h3>
        <label className="block text-sm font-medium text-slate-600 dark:text-slate-300">
          เหตุผลการยกเลิก
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2}
            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800" />
        </label>
        {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>ปิด</Button>
          <Button variant="danger" disabled={!reason.trim() || busy} loading={busy} onClick={confirm}>ยืนยันยกเลิก</Button>
        </div>
    </Modal>
  )
}

export default function ExpenseDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { profile } = useAuth()
  const company = useCompanyProfile()
  const isPurchasing = profile?.role === 'purchasing'
  const backTo = isPurchasing ? '/purchasing' : LIST // purchasing has no access to the accounting list
  const [data, setData] = useState(null) // { expense, items, payments, view, party, project }
  const [error, setError] = useState('')
  const [payOpen, setPayOpen] = useState(false)
  const [reimburseOpen, setReimburseOpen] = useState(false)
  const [po, setPo] = useState(null) // PO row loaded for PaymentActionModal
  const [cancelDocOpen, setCancelDocOpen] = useState(false)
  const [cancelPayment, setCancelPayment] = useState(null)

  const load = useCallback(async () => {
    setError('')
    try {
      const res = await fetchExpense(id)
      const e = res.expense
      const one = (q) => q.maybeSingle().then(({ data: d, error: err }) => { if (err) throw err; return d })
      const [view, vendor, contact, project] = await Promise.all([
        one(supabase.from('expenses_with_payment').select('paid_amount, remaining_amount, pay_status').eq('id', id)),
        e.vendor_id ? one(supabase.from('vendors').select('vendor_name, tax_id').eq('id', e.vendor_id)) : null,
        e.contact_id ? one(supabase.from('contacts').select('company_name, tax_id').eq('id', e.contact_id)) : null,
        e.project_id ? one(supabase.from('projects').select('id, project_code, project_name').eq('id', e.project_id)) : null,
      ])
      const party = contact ? { name: contact.company_name, tax_id: contact.tax_id } : vendor ? { name: vendor.vendor_name, tax_id: vendor.tax_id } : null
      setData({ ...res, view, party, project })
    } catch (err) {
      setError(err.message)
    }
  }, [id])

  useEffect(() => { load() }, [load])

  const openPoPayment = async () => {
    setError('')
    const { data: row, error: err } = await supabase
      .from('purchase_orders')
      .select(PO_PAYMENT_SELECT)
      .eq('id', data.expense.po_id)
      .maybeSingle()
    if (err || !row) setError(err?.message || 'ไม่พบใบสั่งซื้อ (PO)')
    else setPo(row)
  }

  if (error && !data) {
    return (
      <div className="space-y-3">
        <Link to={backTo} className="text-sm text-sky-700 hover:underline">← กลับไปหน้ารายการ</Link>
        <p role="alert" className="text-sm text-rose-600">{error}</p>
      </div>
    )
  }
  if (!data) {
    return (
      <div className="p-12 text-center text-slate-400">
        <RefreshCw className="mx-auto h-5 w-5 animate-spin mb-2" aria-hidden="true" />
        <p className="text-sm">กำลังโหลดเอกสาร...</p>
      </div>
    )
  }

  const { expense: e, items, payments, reimbursements, view, party, project } = data
  const cancelled = e.status === 'ยกเลิก'
  // same guards as update_expense / cancel_expense / pay_expense: legacy rows and non-PO rows without an AP JV are view-only
  const readOnly = e.is_legacy || cancelled || (!e.po_id && !e.journal_entry_id)
  const paidSoFar = num(view?.paid_amount)
  const whtPaidSoFar = payments.reduce((s, p) => s + num(p.wht_amount), 0)
  const remaining = num(view?.remaining_amount)
  const payStatus = view?.pay_status || (cancelled ? 'ยกเลิก' : 'รอชำระเงิน')
  const status = deriveExpenseRow(e, { payStatus }).status // same word as the list pages
  const hasPayments = payments.length > 0
  // set_expense_status reverses the payments and the document in one transaction; a PO's payments stay with the PO
  const cancelWithPayments = hasPayments && !e.po_id
  const attachments = keysOf(e.attachment_keys)
  const evidence = keysOf(e.evidence_keys)

  return (
    <div className="space-y-3 pb-8">
      <div className={`${card} flex flex-wrap items-center justify-between gap-2.5 py-2.5`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <button type="button" onClick={() => navigate(backTo)} aria-label="กลับไปหน้ารายการ" className="shrink-0 rounded-lg border border-slate-300 dark:border-slate-700 p-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 leading-tight">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {e.expense_kind === 'internal' ? 'ค่าใช้จ่ายสำนักงาน' : 'บันทึกค่าใช้จ่าย'}
              </span>
              <span className="text-slate-300 dark:text-slate-700">•</span>
              <h1 className="font-mono text-xl font-black text-slate-900 dark:text-white leading-tight">{e.expense_no}</h1>
              <StatusBadge status={EXPENSE_STATUS_TONE[status] || 'warning'} label={status} />
              {e.is_legacy && <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">รูปแบบเดิม (อ่านอย่างเดียว)</span>}
            </div>
            {cancelled && e.cancel_reason && <p className="mt-0.5 text-xs text-rose-600">เหตุผลที่ยกเลิก: {e.cancel_reason}</p>}
            {!e.is_legacy && !cancelled && readOnly && (
              <p className="mt-0.5 text-xs text-amber-700">เอกสารนี้ยังไม่ได้ตั้งเจ้าหนี้ (บันทึกจากหน้าจอเดิม) แก้ไข/จ่าย/ยกเลิกผ่านหน้านี้ไม่ได้</p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
            <Button variant="secondary" size="sm" icon={<Printer className="h-3.5 w-3.5" />}
              onClick={() => printExpenseVoucher({ company, expense: { ...e, projects: project }, payStatus, payee: e.advance_payer_name || party?.name })}>
              พิมพ์
            </Button>
            {!readOnly && !hasPayments && !isPurchasing && (
              <Button variant="secondary" size="sm" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => navigate(`${LIST}/${e.id}?edit=1`)}>
                แก้ไข
              </Button>
            )}
            {!readOnly && !(isPurchasing && !e.po_id) && (
              <Button variant="danger" size="sm" icon={<Ban className="h-3.5 w-3.5" />} onClick={() => requireWrite(profile?.role, 'expenses') && setCancelDocOpen(true)}>
                ยกเลิกเอกสาร
              </Button>
            )}
        </div>
      </div>

      {error && <p role="alert" className="text-xs text-rose-600">{error}</p>}
      {isPurchasing && e.po_id && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          ฝ่ายจัดซื้อไม่มีสิทธิ์ดูข้อมูลการชำระเงิน ยอดชำระแล้ว/คงเหลือในหน้านี้จึงอาจไม่ถูกต้อง ดูสถานะการจ่ายได้ที่หน้า PO หรือสอบถามฝ่ายบัญชี
        </p>
      )}

      <section className={`${card} grid grid-cols-1 lg:grid-cols-12 gap-y-3 lg:gap-y-0 lg:divide-x lg:divide-slate-100 dark:lg:divide-slate-800`}>
        <div className="lg:col-span-8 lg:pr-5">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-2">ผู้จำหน่ายและโครงการ</h2>
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2 text-sm">
            <div className="col-span-2 sm:col-span-2">
              <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">ผู้จำหน่าย</dt>
              <dd className="font-semibold text-slate-800 dark:text-slate-200 leading-snug">{party?.name || '-'}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">เลขประจำตัวผู้เสียภาษี</dt>
              <dd className="font-mono text-xs text-slate-800 dark:text-slate-200 leading-snug">{party?.tax_id || '-'}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">เลขที่อ้างอิง</dt>
              <dd className="font-mono text-xs text-slate-800 dark:text-slate-200 leading-snug">
                {e.po_id ? (
                  <Link to={`/purchasing/po/${e.po_id}`} className="text-sky-700 dark:text-sky-400 hover:underline">{e.reference_no || 'PO'}</Link>
                ) : (
                  e.reference_no || '-'
                )}
              </dd>
            </div>
            <div className="col-span-2">
              <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">โครงการ</dt>
              <dd className="leading-snug">
                {project ? (
                  <Link to={`/projects/${project.id}`} className="inline-flex items-center gap-1 font-semibold text-sky-700 dark:text-sky-400 hover:underline">
                    <Building2 className="h-3.5 w-3.5 shrink-0" /> [{project.project_code}] {project.project_name} <ExternalLink className="h-3 w-3 shrink-0" />
                  </Link>
                ) : (
                  <span className="text-slate-600 dark:text-slate-300">HQ / ไม่ผูกโครงการ</span>
                )}
              </dd>
            </div>
            {e.description && (
              <div className="col-span-2">
                <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">รายละเอียด</dt>
                <dd className="text-slate-800 dark:text-slate-200 leading-snug whitespace-pre-line">{e.description}</dd>
              </div>
            )}
          </dl>
        </div>

        <div className="lg:col-span-4 lg:pl-5 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100 dark:border-slate-800">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-2">ข้อมูลเอกสาร</h2>
          <dl className="space-y-1 text-xs">
            <Row k="วันที่" v={e.expense_date || '-'} />
            <Row k="ครบกำหนด" v={e.due_date || '-'} />
            <Row k="ประเภทราคา" v={taxTypeLabel(e.tax_type)} />
            {e.vendor_tax_invoice_no && <Row k="ใบกำกับภาษี" v={`${e.vendor_tax_invoice_no}${e.tax_invoice_date ? ` (${e.tax_invoice_date})` : ''}`} />}
            {num(e.wht_rate) > 0 && <Row k="หัก ณ ที่จ่าย" v={`${num(e.wht_rate)}%${e.wht_form ? ` · ${e.wht_form === 'WHT_53' ? 'ภ.ง.ด.53' : 'ภ.ง.ด.3'}` : ''}`} />}
            <Row k="หมวดหมู่" v={e.expense_category || '-'} />
          </dl>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
        <div className="px-4 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">รายการ ({items.length})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="erp-thead text-xs">
              <tr>
                <th className="py-1.5 pl-4 pr-2 text-left w-10">#</th>
                <th className="py-1.5 px-2 text-left">รายการ</th>
                <th className="py-1.5 px-2 text-left">หมวดบัญชี</th>
                <th className="py-1.5 px-2 text-right">จำนวน</th>
                <th className="py-1.5 px-2 text-right">ราคา/หน่วย</th>
                <th className="py-1.5 px-2 text-right">ส่วนลด %</th>
                <th className="py-1.5 pl-2 pr-4 text-right">รวม</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={it.id} className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-1.5 pl-4 pr-2 text-slate-500 tabular-nums">{it.line_no ?? i + 1}</td>
                  <td className="py-1.5 px-2 text-slate-800 dark:text-slate-100">{it.item_name}</td>
                  <td className="py-1.5 px-2 font-mono text-xs text-slate-600 dark:text-slate-300">{it.account_code || '-'}</td>
                  <td className="py-1.5 px-2 text-right tabular-nums whitespace-nowrap">{num(it.quantity)} {it.unit || ''}</td>
                  <td className="py-1.5 px-2 text-right tabular-nums">{baht(it.unit_price)}</td>
                  <td className="py-1.5 px-2 text-right tabular-nums">{num(it.discount_percent)}</td>
                  <td className="py-1.5 pl-2 pr-4 text-right tabular-nums font-semibold text-slate-900 dark:text-white">{baht(it.line_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        <section className={`lg:col-span-7 xl:col-span-8 rounded-xl border ${!e.internal_note && attachments.length === 0 && evidence.length === 0 ? 'border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 px-4 py-2.5' : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 shadow-2xs space-y-2.5'}`}>
          {e.internal_note && (
            <div>
              <h3 className="text-xs font-bold text-amber-800 dark:text-amber-300 mb-0.5">โน้ตภายใน</h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line">{e.internal_note}</p>
            </div>
          )}
          <FileList title="ไฟล์แนบ" keys={attachments} />
          <FileList title="หลักฐานการเงิน" keys={evidence} />
          {!e.internal_note && attachments.length === 0 && evidence.length === 0 && (
            <p className="text-xs text-slate-400">ไม่มีหมายเหตุหรือไฟล์แนบ</p>
          )}
        </section>

        <section className="lg:col-span-5 xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-800/60 px-4 py-3 text-xs space-y-1 shadow-2xs">
          {num(e.discount_amount) > 0 && <Row k="ส่วนลด" v={`- ${baht(e.discount_amount)}`} />}
          <Row k="ยอดก่อน VAT" v={baht(e.subtotal)} />
          <Row k={`VAT${e.tax_type === 'vat_exempt' ? '' : ` ${num(e.vat_rate ?? 7)}%`}`} v={baht(e.vat_amount)} />
          <Row k="ยอดรวมทั้งสิ้น" v={baht(e.total_amount)} strong />
          {num(e.wht_amount) > 0 && <Row k="หัก ณ ที่จ่าย" v={`${baht(e.wht_amount)}`} />}
          <Row k="ชำระแล้ว (รวม WHT)" v={baht(paidSoFar)} />
          <Row k="คงเหลือ" v={baht(remaining)} strong />
        </section>
      </div>

      <section className={`${card} space-y-2`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">บันทึกการชำระเงิน ({payments.length + reimbursements.length})</h2>
            {e.po_id && <span className="text-[11px] text-slate-500">· ผูกกับ PO (จ่ายและยกเลิกรายการจ่ายได้ที่หน้า PO)</span>}
          </div>
          <div className="flex flex-wrap gap-1.5">
          {!readOnly && !isPurchasing && isReimbursable(e) && (
            <Button size="sm" icon={<ArrowRightLeft className="h-3.5 w-3.5" />} onClick={() => requireWrite(profile?.role, 'accounting') && setReimburseOpen(true)}>
              คืนเงินสำรองจ่าย
            </Button>
          )}
          {!readOnly && remaining > 0.005 && (
            <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => requireWrite(profile?.role, 'accounting') && (e.po_id ? openPoPayment() : setPayOpen(true))}>
              เพิ่มการชำระเงิน
            </Button>
          )}
          </div>
        </div>
        {payments.length === 0 ? (
          <p className="text-xs text-slate-400">ยังไม่มีการชำระเงิน</p>
        ) : (
          <div className="overflow-x-auto -mx-4">
            <table className="w-full text-sm">
              <thead className="erp-thead text-xs">
                <tr>
                  <th className="py-1.5 pl-4 pr-2 text-left">เลข PV</th>
                  <th className="py-1.5 px-2 text-left">วันที่</th>
                  <th className="py-1.5 px-2 text-left">วิธี</th>
                  <th className="py-1.5 px-2 text-right">ยอดตัดหนี้</th>
                  <th className="py-1.5 px-2 text-right">WHT</th>
                  <th className="py-1.5 px-2 text-right">จ่ายสุทธิ</th>
                  <th className="py-1.5 px-2 text-left">สลิป</th>
                  <th className="py-1.5 pl-2 pr-4" />
                </tr>
              </thead>
              <tbody>
                {[...payments, ...reimbursements].map((p) => {
                  const repaid = p.payment_stage === 'advance_reimburse' // settles nothing on the bill
                  const slips = [...keysOf(p.slip_keys), p.attachment_url].filter(Boolean)
                  const canCancel = !readOnly && !e.po_id && p.document_type === 'EXP'
                  return (
                    <tr key={p.id} className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-1.5 pl-4 pr-2 font-mono text-xs">{p.transaction_no || '-'}</td>
                      <td className="py-1.5 px-2 whitespace-nowrap">{p.payment_date || '-'}</td>
                      <td className="py-1.5 px-2">{repaid ? `คืนเงินพนักงาน${e.advance_payer_name ? `: ${e.advance_payer_name}` : ''}` : p.payment_channel || METHOD_LABEL[p.payment_method] || p.payment_method || '-'}</td>
                      <td className="py-1.5 px-2 text-right tabular-nums">{repaid ? '-' : baht(num(p.amount_paid) + num(p.wht_amount))}</td>
                      <td className="py-1.5 px-2 text-right tabular-nums">{repaid ? '-' : baht(p.wht_amount)}</td>
                      <td className="py-1.5 px-2 text-right tabular-nums font-semibold">{baht(p.amount_paid)}</td>
                      <td className="py-1.5 px-2">
                        {slips.length === 0 ? '-' : slips.map((k, i) => (
                          <button key={k} type="button" onClick={() => open(k)} className="mr-1.5 text-xs text-sky-700 dark:text-sky-400 hover:underline cursor-pointer">
                            ไฟล์ {i + 1}
                          </button>
                        ))}
                      </td>
                      <td className="py-1.5 pl-2 pr-4 text-right tabular-nums">
                        {canCancel && (
                          <Button variant="danger" size="sm" onClick={() => requireWrite(profile?.role, 'accounting') && setCancelPayment(p)}>ยกเลิกการชำระเงิน</Button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {payOpen && (
        <PayExpenseModal
          expense={e}
          party={party?.name}
          paidSoFar={paidSoFar}
          whtPaidSoFar={whtPaidSoFar}
          onClose={() => setPayOpen(false)}
          onPaid={() => { setPayOpen(false); load() }}
        />
      )}
      {reimburseOpen && (
        <ReimburseExpenseModal
          expense={e}
          onClose={() => setReimburseOpen(false)}
          onPaid={() => { toast(`คืนเงินสำรองจ่าย ${e.expense_no} แล้ว`, 'success'); setReimburseOpen(false); load() }}
        />
      )}
      {po && (
        <PaymentActionModal
          isOpen={true}
          {...poPaymentModalProps(po)}
          onClose={() => { setPo(null); load() }}
        />
      )}
      {cancelDocOpen && (
        <ReasonDialog
          title={cancelWithPayments
            ? `ยกเลิกเอกสาร ${e.expense_no} พร้อมยกเลิกการชำระเงิน ${payments.length} รายการ (ชำระแล้ว ${baht(paidSoFar)} บาท) และกลับรายการบัญชีทั้งหมด`
            : `ยกเลิกเอกสาร ${e.expense_no}`}
          target={{ type: 'EXP', id, docNo: e.expense_no }}
          onClose={() => setCancelDocOpen(false)}
          onCancelled={() => { setCancelDocOpen(false); load() }}
          onConfirm={async (reason) => { 
            await cancelExpenseDoc(e, hasPayments ? paidSoFar : 0, reason)
            setCancelDocOpen(false)
            load()
          }}
        />
      )}
      {cancelPayment && (
        <ReasonDialog
          title={`ยกเลิกการชำระเงิน ${cancelPayment.transaction_no || ''}`}
          target={{ type: 'PAYMENT', id: cancelPayment.id, docNo: cancelPayment.transaction_no }}
          onClose={() => setCancelPayment(null)}
          onCancelled={() => { setCancelPayment(null); load() }}
          onConfirm={async (reason) => { await cancelExpensePayment(cancelPayment.id, reason); setCancelPayment(null); load() }}
        />
      )}
    </div>
  )
}
