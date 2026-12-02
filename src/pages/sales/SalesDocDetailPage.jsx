import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Ban, FilePlus2, Printer, RefreshCw } from 'lucide-react'
import StatusBadge from '../../components/common/StatusBadge'
import R2Image from '../../components/R2Image'
import CancelDocDialog from '../../components/sales/CancelDocDialog'
import DocItemsEditor from '../../components/sales/DocItemsEditor'
import SalesDocPrintModal from '../../components/reports/SalesDocPrintModal'
import { DOC_META, docNo, docStatus, partyOf, statusGroup } from '../../components/sales/docMeta'
import { COMPANY_BANKS, CASH_SOURCES } from '../../lib/companyAccounts'
import { fetchDocChain, fetchDocItems } from '../../lib/salesDocumentsApi'
import { docTitles, effectiveVatPoint, printTitle } from '../../lib/salesDocuments'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'

const accountName = (code) => [...COMPANY_BANKS, ...CASH_SOURCES].find((a) => a.code === code)?.name || code || '-'
const card = 'rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-2xs'
const btn = 'inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition cursor-pointer'

function ChainChip({ to, label, active }) {
  const cls = `rounded-lg border px-2.5 py-1 text-[11px] font-mono font-bold ${active
    ? 'border-emerald-600 bg-emerald-600 text-white dark:border-amber-400 dark:bg-amber-500 dark:text-slate-950'
    : 'border-slate-300 dark:border-slate-700 text-sky-800 dark:text-sky-400 hover:border-emerald-500'}`
  return active || !to ? <span className={cls} aria-current={active ? 'page' : undefined}>{label}</span> : <Link to={to} className={cls}>{label}</Link>
}

function Row({ k, v, strong }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? 'border-t border-slate-200 dark:border-slate-700 pt-2 text-sm font-black text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-300'}`}>
      <span>{k}</span>
      <span className="tabular-nums">{v}</span>
    </div>
  )
}

export default function SalesDocDetailPage({ docType }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const meta = DOC_META[docType]
  const [doc, setDoc] = useState(null)
  const [chain, setChain] = useState(null)
  const [items, setItems] = useState([])
  const [jv, setJv] = useState(null)
  const [error, setError] = useState('')
  const [printOpen, setPrintOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)

  const load = useCallback(async () => {
    setError('')
    try {
      const { data, error: e } = await supabase.from(meta.table).select('*').eq('id', id).maybeSingle()
      if (e) throw e
      if (!data) throw new Error('ไม่พบเอกสาร')
      const jvQuery = data.journal_entry_id
        ? supabase.from('journal_entries').select('entry_no, accounting_status').eq('id', data.journal_entry_id).maybeSingle()
        : docType === 'BL'
          ? supabase.from('journal_entries').select('entry_no, accounting_status').eq('reference_type', 'INV').eq('reference_id', data.id).order('created_at').limit(1).maybeSingle()
          : Promise.resolve({ data: null })
      const [c, its, j] = await Promise.all([fetchDocChain(docType, id), fetchDocItems(docType, data), jvQuery])
      setDoc(data)
      setChain(c)
      setItems(its)
      setJv(j.data || null)
    } catch (e) {
      setError(e.message)
    }
  }, [docType, id, meta.table])

  useEffect(() => { load() }, [load])

  if (error) {
    return (
      <div className="space-y-3">
        <Link to={meta.base} className="text-xs text-sky-700 hover:underline">← กลับไปหน้ารายการ</Link>
        <p role="alert" className="text-sm text-rose-600">{error}</p>
      </div>
    )
  }
  if (!doc || !chain) {
    return (
      <div className="p-12 text-center text-slate-400">
        <RefreshCw className="mx-auto h-5 w-5 animate-spin mb-2" aria-hidden="true" />
        <p className="text-xs">กำลังโหลดเอกสาร...</p>
      </div>
    )
  }

  const st = docStatus(doc)
  const title = printTitle(docType, doc, chain)
  const party = partyOf(docType, doc, chain)
  const slips = Array.isArray(doc.slip_keys) ? doc.slip_keys : []
  const cashSale = docType === 'INV' && !doc.billing_id
  const next =
    docType === 'BL' && st === 'รอเก็บเงิน'
      ? { to: `${DOC_META.INV.base}/new?billing_id=${doc.id}`, label: `ออก${docTitles(effectiveVatPoint(doc)).inv}` }
      : docType === 'INV' && st !== 'ยกเลิก'
        ? { to: `${DOC_META.CN.base}/new?tax_receipt_id=${doc.id}`, label: 'ออกใบลดหนี้' }
        : null

  return (
    <div className="space-y-4 pb-12">
      {/* header */}
      <div className={`${card} flex flex-wrap items-start justify-between gap-3`}>
        <div className="flex items-start gap-3">
          <button type="button" onClick={() => navigate(meta.base)} aria-label="กลับไปหน้ารายการ" className="rounded-xl border border-slate-300 dark:border-slate-700 p-2 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{title}</p>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-mono text-xl font-black text-slate-900 dark:text-white">{docNo(docType, doc)}</h1>
              <StatusBadge group={statusGroup(st)} label={st} />
              {cashSale && <span className="rounded border border-sky-300 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:border-sky-700 dark:text-sky-300">ขายเงินสด</span>}
            </div>
            {st === 'ยกเลิก' && doc.cancel_reason && <p className="mt-1 text-xs text-rose-600">เหตุผลที่ยกเลิก: {doc.cancel_reason}</p>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setPrintOpen(true)} className={`${btn} border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800`}>
            <Printer className="h-3.5 w-3.5" /> พิมพ์
          </button>
          {next && (
            <Link to={next.to} className={`${btn} bg-emerald-600 hover:bg-emerald-700 dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-slate-950`}>
              <FilePlus2 className="h-3.5 w-3.5" /> {next.label}
            </Link>
          )}
          {docType !== 'INV' && st !== 'ยกเลิก' && (
            <button type="button" onClick={() => setCancelOpen(true)} className={`${btn} border border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/40`}>
              <Ban className="h-3.5 w-3.5" /> ยกเลิก
            </button>
          )}
        </div>
      </div>

      {/* chain */}
      <nav aria-label="สายเอกสาร" className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
        {chain.quotation ? (
          <ChainChip to={`/quotations/${chain.quotation.id}`} label={`QT ${chain.quotation.quotation_no}`} />
        ) : (
          <span className="rounded border border-slate-300 dark:border-slate-700 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-300">ออกตรง</span>
        )}
        {chain.billings.map((b) => (
          <ChainChip key={b.id} to={`${DOC_META.BL.base}/${b.id}`} active={docType === 'BL' && b.id === doc.id}
            label={`BL${b.installment_seq ? ` งวด ${b.installment_seq}` : ''} ${b.invoice_no}`} />
        ))}
        {chain.receipts.map((r) => (
          <ChainChip key={r.id} to={`${DOC_META.INV.base}/${r.id}`} active={docType === 'INV' && r.id === doc.id} label={`INV ${r.receipt_no}`} />
        ))}
        {chain.creditNotes.map((c) => (
          <ChainChip key={c.id} to={`${DOC_META.CN.base}/${c.id}`} active={docType === 'CN' && c.id === doc.id} label={`CN ${c.cn_no}`} />
        ))}
      </nav>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* customer */}
        <section className={`${card} lg:col-span-2`}>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-3">ลูกค้า</h2>
          <div className="text-sm font-bold text-slate-900 dark:text-slate-100">{party.customer_name || '-'}</div>
          <dl className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div><dt className="text-slate-500">เลขประจำตัวผู้เสียภาษี</dt><dd className="font-mono">{party.customer_tax_id || '-'} {party.customer_tax_id && `(${party.customer_branch || 'สำนักงานใหญ่'})`}</dd></div>
            <div><dt className="text-slate-500">ที่อยู่</dt><dd>{party.customer_address || '-'}</dd></div>
          </dl>
        </section>

        {/* doc facts */}
        <section className={card}>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-3">ข้อมูลเอกสาร</h2>
          <dl className="space-y-1.5 text-xs">
            <Row k="วันที่ออก" v={doc.issue_date || '-'} />
            {docType === 'BL' && <Row k="ครบกำหนด" v={doc.due_date || '-'} />}
            {docType === 'INV' && <Row k="วันที่รับเงิน" v={doc.received_date || '-'} />}
            {docType === 'INV' && <Row k="บัญชีรับเงิน" v={accountName(doc.receive_account_code)} />}
            {docType === 'CN' && doc.refund_method && <Row k="วิธีคืนเงิน" v={doc.refund_method} />}
            <Row k="สมุดรายวัน" v={jv ? `${jv.entry_no} (${jv.accounting_status})` : '-'} />
          </dl>
        </section>
      </div>

      {/* items */}
      <section className={card}>
        <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-3">รายการ</h2>
        <DocItemsEditor readOnly items={items} />
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <section className={`${card} lg:col-span-2 space-y-3`}>
          {(doc.notes || doc.reason) && (
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-1">{docType === 'CN' ? 'เหตุผล' : 'หมายเหตุ'}</h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line">{docType === 'CN' ? doc.reason : doc.notes}</p>
            </div>
          )}
          {docType === 'INV' && (
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-2">สลิปการโอน</h2>
              {slips.length === 0 ? <p className="text-xs text-slate-500">ไม่มีสลิป</p> : (
                <div className="flex flex-wrap gap-3">
                  {slips.map((k) => <R2Image key={k} fileKey={k} alt="สลิปการโอน" className="h-40 w-32 rounded-lg border border-slate-200 object-cover" />)}
                </div>
              )}
            </div>
          )}
        </section>

        {/* totals */}
        <section className={`${card} space-y-1.5 text-xs self-start`}>
          {!doc.quotation_id && Number(doc.discount_amount) > 0 && <Row k="ส่วนลดท้ายบิล" v={baht(-Number(doc.discount_amount))} />}
          <Row k="ยอดก่อน VAT" v={baht(doc.subtotal)} />
          <Row k={`VAT ${Number(doc.vat_rate ?? 7)}%`} v={baht(doc.vat_amount)} />
          <Row k="ยอดรวม" v={baht(doc.total_amount)} strong />
          {docType === 'INV' && Number(doc.wht_amount) > 0 && <Row k={`หัก ณ ที่จ่าย ${Number(doc.wht_rate)}%`} v={baht(-Number(doc.wht_amount))} />}
          {docType === 'INV' && <Row k="ยอดรับสุทธิ" v={baht(doc.net_received)} />}
          {docType === 'BL' && <Row k="คงค้าง" v={baht(doc.remaining_amount)} />}
        </section>
      </div>

      {printOpen && <SalesDocPrintModal docType={docType} doc={doc} chain={chain} onClose={() => setPrintOpen(false)} />}
      {cancelOpen && (
        <CancelDocDialog docType={docType} docId={doc.id} onClose={() => setCancelOpen(false)} onDone={() => { setCancelOpen(false); load() }} />
      )}
    </div>
  )
}
