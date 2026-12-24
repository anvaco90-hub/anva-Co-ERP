import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Ban, Building2, ExternalLink, FilePlus2, FileText, Package, Plus, Printer, RefreshCw, User, X, ZoomIn } from 'lucide-react'
import StatusBadge from '../../components/common/StatusBadge'
import LoadError from '../../components/common/LoadError'
import { formatThaiDate } from '../../lib/accounting'
import R2Image, { useFileUrl } from '../../components/R2Image'
import BackfillBillingItemsModal from '../../components/sales/BackfillBillingItemsModal'
import CancelDocDialog from '../../components/sales/CancelDocDialog'
import DocItemsEditor from '../../components/sales/DocItemsEditor'
import SalesDocPrintModal from '../../components/reports/SalesDocPrintModal'
import { DOC_META, docNo, docStatus, partyOf, statusGroup } from '../../components/sales/docMeta'
import { usePaymentAccounts } from '../../components/usePaymentAccounts'
import { accountNameByCode } from '../../lib/paymentAccountOptions'
import { fetchDocChain, fetchDocItems, fetchQuotationSupplementalDetails, isSummaryInstallmentLine } from '../../lib/salesDocumentsApi'
import { docTitles, effectiveVatPoint, pickDocJournal, printTitle } from '../../lib/salesDocuments'
import { inferQuotationTaxType } from '../../lib/tax'
import { supabase } from '../../lib/supabase'
import { toast } from '../../lib/toast'
import { openFile } from '../../lib/files'
import { isDocumentFile } from '../../lib/fileUsage'
import { useAuth } from '../../context/AuthContext'
import { can } from '../../lib/permissions'
import { baht } from '../../lib/projects'
import { fetchUnifiedCustomers } from '../../lib/contactsSync'
import DocAlertPills, { docAlerts, docCustomer } from '../../components/common/DocAlertPills'
import Modal from '../../components/common/Modal'

const taxTypeLabel = (tt) =>
  tt === 'vat_included' ? 'มี VAT รวม 7% แล้ว' : tt === 'vat_exempt' ? 'ไม่มี VAT' : 'มี VAT แยก +7%'
const saleTypeLabel = (st) => (st === 'product' ? 'ขายสินค้า' : st === 'project' ? 'งานโครงการ' : '-')
const card = 'rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4 shadow-2xs'
const btn = 'inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold transition cursor-pointer'

// a PDF/Excel/Word file opens in a new tab; a picture opens in the viewer
function FileThumb({ fileKey, alt, className }) {
  if (!isDocumentFile(fileKey)) return <R2Image fileKey={fileKey} alt={alt} className={className} />
  return (
    <span className={`${className} flex flex-col items-center justify-center gap-1 bg-slate-50 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300`}>
      <FileText className="h-7 w-7 text-sky-600" />
      <span>เปิดไฟล์</span>
    </span>
  )
}

function ChainChip({ to, label, active }) {
  const cls = `rounded-lg border px-2.5 py-1 text-xs font-mono font-bold ${active
    ? 'border-emerald-600 bg-emerald-600 text-white dark:border-amber-400 dark:bg-amber-500 dark:text-slate-950'
    : 'border-slate-300 dark:border-slate-700 text-sky-800 dark:text-sky-400 hover:border-emerald-500'}`
  return active || !to ? <span className={cls} aria-current={active ? 'page' : undefined}>{label}</span> : <Link to={to} className={cls}>{label}</Link>
}

function ChainGroup({ label, children }) {
  return (
    <div className="flex items-center gap-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 px-1.5 py-1">
      <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500">{label}</span>
      <div className="flex flex-wrap items-center gap-1">{children}</div>
    </div>
  )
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
  const { profile } = useAuth()
  const payAccounts = usePaymentAccounts({ includeInactive: true })
  const canWrite = can(profile?.role, 'sales_docs')
  const { id } = useParams()
  const navigate = useNavigate()
  const meta = DOC_META[docType]
  const [doc, setDoc] = useState(null)
  // ทะเบียนลูกค้า (รวมรายที่ระงับ) ไว้เตือนสีแดง
  const [customers, setCustomers] = useState([])
  useEffect(() => {
    fetchUnifiedCustomers({ includeInactive: true }).then(setCustomers).catch(() => setCustomers([]))
  }, [])
  const [chain, setChain] = useState(null)
  const [items, setItems] = useState([])
  const [qtDetails, setQtDetails] = useState({ quotationItems: [], quotationInstallments: [], project: null, partyRecord: null })
  const [jv, setJv] = useState(null)
  const [error, setError] = useState('')
  const [printOpen, setPrintOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [backfillOpen, setBackfillOpen] = useState(false)
  const [previewFileKey, setPreviewFileKey] = useState(null)
  const showFile = (key) =>
    isDocumentFile(key) ? openFile(key).catch((e) => toast(e.message, 'error')) : setPreviewFileKey(key)
  const { url: previewUrl } = useFileUrl(previewFileKey)

  const load = useCallback(async () => {
    setError('')
    try {
      const { data, error: e } = await supabase.from(meta.table).select('*').eq('id', id).maybeSingle()
      if (e) throw e
      if (!data) throw new Error('ไม่พบเอกสาร')
      const no = docNo(docType, data)
      const jvQuery = data.journal_entry_id
        ? supabase.from('journal_entries').select('entry_no, accounting_status').eq('id', data.journal_entry_id).maybeSingle()
        : supabase
            .from('journal_entries')
            .select('entry_no, accounting_status, reference_type, reference_id, description')
            .or(no ? `reference_id.eq.${data.id},description.ilike.%${no}%` : `reference_id.eq.${data.id}`)
            .order('created_at', { ascending: false })
      const [c, its, j] = await Promise.all([fetchDocChain(docType, id), fetchDocItems(docType, data), jvQuery])
      const supp = await fetchQuotationSupplementalDetails({
        quotation: c.quotation,
        projectId: data.project_id || c.quotation?.project_id,
        doc: data,
        chain: c,
      })
      setDoc(data)
      setChain(c)
      setItems(its)
      setQtDetails(supp)
      setJv(Array.isArray(j.data) ? pickDocJournal(j.data, docType, data.id) : j.data || null)
    } catch (e) {
      setError(e.message)
    }
  }, [docType, id, meta.table])

  useEffect(() => { load() }, [load])

  if (error) {
    return (
      <div className="space-y-3">
        <Link to={meta.base} className="text-sm text-sky-700 hover:underline">← กลับไปหน้ารายการ</Link>
        <LoadError error={error} onRetry={load} />
      </div>
    )
  }
  if (!doc || !chain) {
    return (
      <div className="p-12 text-center text-slate-400">
        <RefreshCw className="mx-auto h-5 w-5 animate-spin mb-2" aria-hidden="true" />
        <p className="text-sm">กำลังโหลดเอกสาร...</p>
      </div>
    )
  }

  const st = docStatus(doc)
  const title = printTitle(docType, doc, chain)
  const rawParty = partyOf(docType, doc, chain)
  const pr = qtDetails.partyRecord || {}
  const party = {
    customer_code: pr.customer_code || '',
    customer_name: rawParty.customer_name || pr.customer_name || '',
    customer_tax_id: rawParty.customer_tax_id || pr.customer_tax_id || '',
    customer_branch: rawParty.customer_branch || pr.customer_branch || '',
    customer_address: rawParty.customer_address || pr.customer_address || '',
    contact_person: rawParty.contact_person || pr.contact_person || '',
    phone: rawParty.phone || pr.phone || '',
    email: rawParty.email || pr.email || '',
  }
  const slips = Array.isArray(doc.slip_keys) ? doc.slip_keys : []
  const cashSale = docType === 'INV' && !doc.billing_id
  const next =
    docType === 'BL' && st === 'รอเก็บเงิน'
      ? { to: `${DOC_META.INV.base}/new?billing_id=${doc.id}`, label: `ออก${docTitles(effectiveVatPoint(doc)).inv}` }
      : docType === 'INV' && st !== 'ยกเลิก'
        ? { to: `${DOC_META.CN.base}/new?tax_receipt_id=${doc.id}`, label: 'ออกใบลดหนี้' }
        : null

  const qt = chain.quotation
  const blDoc = docType === 'BL' ? doc : chain.billings.find((b) => b.id === doc.billing_id || b.id === doc.invoice_id)
  const qtItems = qtDetails.quotationItems || []
  const qtInstallments = qtDetails.quotationInstallments || []
  const currentInstallment = qtInstallments.find((x) => Number(x.seq) === Number(blDoc?.installment_seq))
  const isMultiInstallment = qtInstallments.length > 1 || qt?.payment_plan === 'installments'
  const summaryOnly = isSummaryInstallmentLine(items)
  const showQtItemsPrimary = summaryOnly && qtItems.length > 0
  const enrichedDocItems =
    summaryOnly && qtItems.length === 0 && (doc.notes || doc.reason || doc.is_opening_balance)
      ? items.map((it) => ({
          ...it,
          item_name: doc.is_opening_balance
            ? `ยอดยกมาลูกหนี้การค้า (${docNo(docType, doc)})`
            : doc.notes
              ? doc.notes
              : it.item_name,
          description:
            doc.notes && !doc.is_opening_balance
              ? `ตามเอกสาร ${docNo(docType, doc)}${doc.reason ? ` · ${doc.reason}` : ''}`
              : it.description || doc.notes || doc.reason || '',
        }))
      : items
  const displayTaxType = doc.tax_type || (qt ? inferQuotationTaxType(qt) : 'vat_excluded')
  const displaySaleType = doc.sale_type || qt?.type || ''
  // a cash sale has no BL: its INV, and a credit note on that INV, carry the VAT at the INV
  const cashSaleCn = docType === 'CN' && doc.tax_receipt_id && !doc.invoice_id
  const displayVatPoint = cashSale || cashSaleCn ? 'inv' : effectiveVatPoint(blDoc || doc)
  const fullAddress = [
    party.customer_address,
    qt?.customer_postal_code && !String(party.customer_address || '').includes(qt.customer_postal_code) ? qt.customer_postal_code : '',
  ].filter(Boolean).join(' ')
  const displayDiscount =
    !doc.quotation_id || (!isMultiInstallment && qt && Number(qt.discount_amount) > 0)
      ? Number(doc.discount_amount || qt?.discount_amount || 0)
      : 0

  return (
    <div className="space-y-3 pb-12">
      <DocAlertPills alerts={docAlerts({ status: st, cancelReason: doc.cancel_reason, customer: docCustomer(customers, doc) })} />
      {/* header */}
      <div className={`${card} flex flex-wrap items-start justify-between gap-3`}>
        <div className="flex items-start gap-3">
          <button type="button" onClick={() => navigate(meta.base)} aria-label="กลับไปหน้ารายการ" className="rounded-lg border border-slate-300 dark:border-slate-700 p-2 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">{title}</p>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-mono text-xl font-black text-slate-900 dark:text-white">{docNo(docType, doc)}</h1>
              <StatusBadge group={statusGroup(st)} label={st} />
              {cashSale && <span className="rounded border border-sky-300 px-1.5 py-0.5 text-xs font-bold text-sky-700 dark:border-sky-700 dark:text-sky-300">ขายเงินสด</span>}
            </div>
            {st === 'ยกเลิก' && doc.cancel_reason && <p className="mt-1 text-sm text-rose-600">เหตุผลที่ยกเลิก: {doc.cancel_reason}</p>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setPrintOpen(true)} className={`${btn} border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800`}>
            <Printer className="h-3.5 w-3.5" /> พิมพ์
          </button>
          {canWrite && next && (
            <Link to={next.to} className={`${btn} bg-emerald-600 hover:bg-emerald-700 dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-slate-950`}>
              <FilePlus2 className="h-3.5 w-3.5" /> {next.label}
            </Link>
          )}
          {canWrite && st !== 'ยกเลิก' && (
            <button type="button" onClick={() => setCancelOpen(true)} className={`${btn} border border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/40`}>
              <Ban className="h-3.5 w-3.5" /> ยกเลิก
            </button>
          )}
        </div>
      </div>

      {/* chain */}
      <nav aria-label="สายเอกสาร" className="flex flex-wrap items-center gap-2 text-sm text-slate-400">
        <ChainGroup label="QT">
          {chain.quotation ? (
            <ChainChip to={`/quotations/${chain.quotation.id}`} label={chain.quotation.quotation_no} />
          ) : (
            <span className="rounded border border-slate-300 dark:border-slate-700 px-1.5 py-0.5 text-xs font-bold text-slate-600 dark:text-slate-300">ออกตรง</span>
          )}
        </ChainGroup>
        {chain.billings.length > 0 && (
          <ChainGroup label="BL">
            {chain.billings.map((b) => (
              <ChainChip key={b.id} to={`${DOC_META.BL.base}/${b.id}`} active={docType === 'BL' && b.id === doc.id}
                label={`${b.installment_seq ? `งวด ${b.installment_seq} · ` : ''}${b.invoice_no}`} />
            ))}
          </ChainGroup>
        )}
        {chain.receipts.length > 0 && (
          <ChainGroup label="INV">
            {chain.receipts.map((r) => (
              <ChainChip key={r.id} to={`${DOC_META.INV.base}/${r.id}`} active={docType === 'INV' && r.id === doc.id} label={r.receipt_no} />
            ))}
          </ChainGroup>
        )}
        {chain.creditNotes.length > 0 && (
          <ChainGroup label="CN">
            {chain.creditNotes.map((c) => (
              <ChainChip key={c.id} to={`${DOC_META.CN.base}/${c.id}`} active={docType === 'CN' && c.id === doc.id} label={c.cn_no} />
            ))}
          </ChainGroup>
        )}
      </nav>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* customer & related project / reference */}
        <section className={`${card} lg:col-span-2 space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">ข้อมูลลูกค้าและโครงการที่เกี่ยวข้อง</h2>
            {displaySaleType && (
              <span className="rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-0.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                {saleTypeLabel(displaySaleType)}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-slate-900 dark:text-slate-100">{party.customer_name || '-'}</span>
            {party.customer_code && (
              <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300">
                {party.customer_code}
              </span>
            )}
            {doc.is_opening_balance && (
              <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 border border-purple-200">
                ยอดยกมา (Opening Balance)
              </span>
            )}
          </div>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-slate-500">เลขประจำตัวผู้เสียภาษี</dt>
              <dd className="font-mono font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                {party.customer_tax_id || '-'} {party.customer_tax_id && `(${party.customer_branch || 'สำนักงานใหญ่'})`}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">ผู้ติดต่อ / เบอร์โทร / อีเมล</dt>
              <dd className="text-slate-800 dark:text-slate-200 mt-0.5">
                {[party.contact_person, party.phone, party.email].filter(Boolean).join(' · ') || '-'}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-slate-500">ที่อยู่</dt>
              <dd className="text-slate-800 dark:text-slate-200 mt-0.5">{fullAddress || '-'}</dd>
            </div>
            <div>
              <dt className="text-slate-500">โครงการ (Project / Cost Center)</dt>
              <dd className="mt-0.5">
                {qtDetails.project ? (
                  <Link
                    to={`/projects/${qtDetails.project.id}`}
                    className="inline-flex items-center gap-1 font-semibold text-sky-700 dark:text-sky-400 hover:underline"
                  >
                    <Building2 className="h-3.5 w-3.5 text-sky-500 shrink-0" />
                    <span>[{qtDetails.project.project_code}] {qtDetails.project.project_name}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </Link>
                ) : (
                  <span className="text-slate-600 dark:text-slate-300">งานขายทั่วไป / ไม่ผูกโครงการ</span>
                )}
                {qtDetails.project?.site_address && (
                  <div className="text-xs text-slate-500 mt-0.5">{qtDetails.project.site_address}</div>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">ใบเสนอราคา / เลขที่อ้างอิงลูกค้า</dt>
              <dd className="mt-0.5 space-y-0.5">
                {qt ? (
                  <div>
                    <Link to={`/quotations/${qt.id}`} className="font-mono font-bold text-sky-700 dark:text-sky-400 hover:underline inline-flex items-center gap-1">
                      <span>{qt.quotation_no}</span>
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                    {qt.issue_date && <span className="text-slate-500 ml-1.5">(ลงวันที่ {qt.issue_date})</span>}
                  </div>
                ) : (
                  <span className="text-slate-600 dark:text-slate-300">ออกเอกสารตรง (ไม่อ้างอิง QT)</span>
                )}
                {(qt?.customer_po_no || qt?.ref_no) && (
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    {qt.customer_po_no && <span className="mr-2">PO ลูกค้า: <b className="font-mono">{qt.customer_po_no}</b></span>}
                    {qt.ref_no && <span>อ้างอิง: <b className="font-mono">{qt.ref_no}</b></span>}
                  </div>
                )}
              </dd>
            </div>
          </dl>
        </section>

        {/* doc facts */}
        <section className={card}>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-3">ข้อมูลเอกสาร</h2>
          <dl className="space-y-1.5 text-sm">
            <Row k="วันที่ออก" v={formatThaiDate(doc.issue_date)} />
            {docType === 'BL' && <Row k="ครบกำหนด" v={formatThaiDate(doc.due_date)} />}
            {docType === 'INV' && <Row k="วันที่รับเงิน" v={formatThaiDate(doc.received_date)} />}
            {docType === 'INV' && <Row k="บัญชีรับเงิน" v={accountNameByCode(payAccounts.all, doc.receive_account_code)} />}
            {docType === 'CN' && doc.refund_method && <Row k="วิธีคืนเงิน" v={doc.refund_method} />}
            {blDoc && (qt || blDoc.installment_seq) && (
              <Row
                k="เงื่อนไขงวดวางบิล"
                v={
                  isMultiInstallment
                    ? `งวดที่ ${blDoc.installment_seq || 1} จาก ${qtInstallments.length} งวด${currentInstallment?.label ? ` (${currentInstallment.label})` : ''}`
                    : 'ชำระเต็มจำนวน'
                }
              />
            )}
            <Row k="การคิดภาษี" v={taxTypeLabel(displayTaxType)} />
            {displayVatPoint && (
              <Row
                k="จุดรับรู้ VAT"
                v={displayVatPoint === 'inv' ? 'ตอนออกใบเสร็จ (INV)' : 'ตอนวางบิล (BL)'}
              />
            )}
            {qt?.sales_person && (
              <Row
                k="ผู้เสนอราคา"
                v={
                  <span className="inline-flex items-center gap-1">
                    <User className="h-3 w-3 text-slate-400" />
                    <span>{qt.sales_person}</span>
                  </span>
                }
              />
            )}
            {qt?.warehouse_name && <Row k="คลังสินค้า" v={qt.warehouse_name} />}
            <Row k="สมุดรายวัน" v={jv ? `${jv.entry_no} (${jv.accounting_status})` : '-'} />
          </dl>
        </section>
      </div>

      {/* items */}
      <section className={`${card} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {showQtItemsPrimary
                ? 'รายการสินค้าและบริการ (ตามใบเสนอราคา)'
                : 'รายการในเอกสารวางบิล / ใบแจ้งหนี้'}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {qt && (
              <span className="rounded-md bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 px-2.5 py-0.5 text-xs font-semibold text-sky-800 dark:text-sky-300">
                {isMultiInstallment
                  ? `งวดที่ ${blDoc?.installment_seq || 1}: ${currentInstallment?.label || 'ตามงวดสัญญา'} · ${qt.quotation_no}`
                  : `วางบิลเต็มจำนวน · ${qt.quotation_no}`}
              </span>
            )}
            <span className="text-xs font-mono font-semibold text-slate-700 dark:text-slate-300">
              {(showQtItemsPrimary ? qtItems : enrichedDocItems).length} รายการ
            </span>
            {canWrite && docType === 'BL' && summaryOnly && qtItems.length === 0 && st !== 'ยกเลิก' && (
              <button
                type="button"
                onClick={() => setBackfillOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/60 px-3 py-1 text-xs font-semibold text-sky-800 dark:text-sky-200 hover:bg-sky-100 dark:hover:bg-sky-900/60 transition cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>ระบุรายการสินค้า / ดึงจาก QT</span>
              </button>
            )}
          </div>
        </div>

        <DocItemsEditor readOnly items={showQtItemsPrimary ? qtItems : enrichedDocItems} />

        {summaryOnly && qtItems.length === 0 && (
          <div className="rounded-xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/60 dark:bg-amber-950/20 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-300">
            <span>
              เอกสารนี้ถูกสร้างไว้แบบยอดรวมเดิมโดยไม่ได้บันทึกรายการสินค้าย่อยไว้ในฐานข้อมูล — เอกสารที่สร้างใหม่จากใบเสนอราคาหรือหน้าออกบิลจะแสดงรายการสินค้าครบทุกบรรทัดอัตโนมัติ
            </span>
            {canWrite && docType === 'BL' && st !== 'ยกเลิก' && (
              <button
                type="button"
                onClick={() => setBackfillOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white px-2.5 py-1 text-xs font-semibold transition cursor-pointer shrink-0"
              >
                <Plus className="h-3 w-3" />
                <span>เพิ่มรายการสินค้าลงเอกสารนี้</span>
              </button>
            )}
          </div>
        )}

        {/* When split into installments or billed by summary line alongside QT items, also display the full QT item breakdown */}
        {!showQtItemsPrimary && qtItems.length > 0 && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">
                รายละเอียดสินค้า / บริการทั้งหมดตามใบเสนอราคาอ้างอิง ({qt?.quotation_no})
              </h3>
              <span className="text-xs text-slate-500">
                {qtItems.length} รายการ · มูลค่าใบเสนอราคารวม {baht(qt?.grand_total || 0)} บาท
              </span>
            </div>
            <DocItemsEditor readOnly items={qtItems} />
          </div>
        )}

        {/* Installment schedule overview when QT is split into installments */}
        {isMultiInstallment && qtInstallments.length > 0 && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">
              ตารางงวดชำระเงินตามใบเสนอราคา ({qtInstallments.length} งวด)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-sm">
              {qtInstallments.map((inst) => {
                const matchedBl = chain.billings.find((b) => Number(b.installment_seq) === Number(inst.seq) && b.status !== 'ยกเลิก')
                const isCurrent = blDoc && Number(blDoc.installment_seq) === Number(inst.seq)
                return (
                  <div
                    key={inst.id || inst.seq}
                    className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 ${
                      isCurrent
                        ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                        งวดที่ {inst.seq}{inst.label ? ` · ${inst.label}` : ''}
                      </div>
                      <div className="text-xs text-slate-500">
                        {matchedBl ? (
                          <Link to={`${DOC_META.BL.base}/${matchedBl.id}`} className="font-mono text-sky-700 dark:text-sky-400 hover:underline">
                            {matchedBl.invoice_no} ({matchedBl.status})
                          </Link>
                        ) : (
                          'ยังไม่วางบิล'
                        )}
                      </div>
                    </div>
                    <div className="font-sans tabular-nums font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {inst.amount_type === 'percent' ? `${inst.amount_value}%` : `${baht(inst.amount_value)} บ.`}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <section className={`${card} lg:col-span-2 space-y-3`}>
          {(doc.notes || doc.reason) && (
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-1">{docType === 'CN' ? 'เหตุผล' : 'หมายเหตุเอกสาร'}</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-line">{docType === 'CN' ? doc.reason : doc.notes}</p>
            </div>
          )}
          {qt?.customer_notes && qt.customer_notes !== doc.notes && (
            <div className={doc.notes || doc.reason ? 'pt-2 border-t border-slate-200 dark:border-slate-800' : ''}>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-1">เงื่อนไขและหมายเหตุสำหรับลูกค้า (จากใบเสนอราคา)</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-line">{qt.customer_notes}</p>
            </div>
          )}
          {qt?.internal_notes && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-bold text-amber-800 dark:text-amber-300 mb-1">บันทึกภายใน (จากใบเสนอราคา)</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-line">{qt.internal_notes}</p>
            </div>
          )}
          {!doc.notes && !doc.reason && !qt?.customer_notes && !qt?.internal_notes && docType !== 'INV' && (
            <div className="text-sm text-slate-400">ไม่มีหมายเหตุเพิ่มเติม</div>
          )}
          {docType === 'INV' && (
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-2">สลิปการโอน</h2>
              {slips.length === 0 ? <p className="text-sm text-slate-500">ไม่มีสลิป</p> : (
                <div className="flex flex-wrap gap-3">
                  {slips.map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => showFile(k)}
                      className="group relative rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden hover:border-sky-500 hover:ring-2 hover:ring-sky-500/20 transition cursor-pointer"
                      title="คลิกเพื่อเปิดดู"
                    >
                      <FileThumb fileKey={k} alt="สลิปการโอน" className="h-40 w-32 object-cover" />
                      <span className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/35 transition flex items-center justify-center">
                        <span className="opacity-0 group-hover:opacity-100 transition inline-flex items-center gap-1 rounded-lg bg-white/95 px-2 py-1 text-xs font-bold text-slate-800 shadow">
                          <ZoomIn className="h-3.5 w-3.5 text-sky-600" />
                          <span>เปิดดู</span>
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {(qt?.attachment_url || qt?.signature_url) && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-bold text-slate-700 dark:text-slate-200 mb-2">เอกสารแนบ / หลักฐานจากใบเสนอราคา</h2>
              <div className="flex flex-wrap gap-3">
                {[qt.attachment_url, qt.signature_url].filter(Boolean).map((key, idx) => (
                  <button
                    key={`${key}-${idx}`}
                    type="button"
                    onClick={() => showFile(key)}
                    className="group relative rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden hover:border-sky-500 hover:ring-2 hover:ring-sky-500/20 transition cursor-pointer"
                    title="คลิกเพื่อเปิดดู"
                  >
                    <FileThumb fileKey={key} alt="เอกสารแนบใบเสนอราคา" className="h-28 w-28 object-cover" />
                    <span className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/35 transition flex items-center justify-center">
                      <span className="opacity-0 group-hover:opacity-100 transition inline-flex items-center gap-1 rounded-lg bg-white/95 px-2 py-1 text-xs font-bold text-slate-800 shadow">
                        <ZoomIn className="h-3 w-3 text-sky-600" />
                        <span>เปิดดู</span>
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* totals */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-4 text-sm space-y-2.5 self-start shadow-2xs">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-2 font-bold text-slate-700 dark:text-slate-200">
            <span>สรุปยอดเงิน (Summary)</span>
          </div>
          {displayDiscount > 0 && (
            <div className="flex justify-between text-rose-600 dark:text-rose-400">
              <span>ส่วนลดท้ายบิล:</span>
              <span className="font-sans tabular-nums font-bold">- {baht(displayDiscount)} บาท</span>
            </div>
          )}
          <div className="flex justify-between text-slate-600 dark:text-slate-300">
            <span>มูลค่าสินค้า/บริการก่อน VAT (Subtotal):</span>
            <span className="font-sans tabular-nums font-bold text-slate-800 dark:text-slate-100">{baht(doc.subtotal)} บาท</span>
          </div>
          <div className="flex justify-between text-slate-600 dark:text-slate-300">
            <span>ภาษีมูลค่าเพิ่ม (VAT {displayTaxType === 'vat_exempt' ? 'ยกเว้น 0%' : `${Number(doc.vat_rate ?? 7)}%`}):</span>
            <span className="font-sans tabular-nums font-bold text-emerald-600 dark:text-emerald-400">
              {displayTaxType === 'vat_included' ? '' : '+ '}{baht(doc.vat_amount)} บาท
            </span>
          </div>
          <div className="flex justify-between font-extrabold text-base text-sky-900 dark:text-sky-300 border-t-2 border-sky-400 dark:border-sky-600 pt-3">
            <span>ยอดเงินรวมทั้งสิ้น (Grand Total):</span>
            <span className="font-sans tabular-nums text-lg">{baht(doc.total_amount)} บาท</span>
          </div>
          {docType === 'INV' && Number(doc.wht_amount) > 0 && (
            <div className="flex justify-between text-amber-700 dark:text-amber-400 font-semibold border-t border-slate-200 dark:border-slate-700 pt-2">
              <span>หักภาษี ณ ที่จ่าย ({Number(doc.wht_rate)}%):</span>
              <span className="font-sans tabular-nums font-bold">{baht(Number(doc.wht_amount))} บาท</span>
            </div>
          )}
          {docType === 'INV' && (
            <div className="flex justify-between font-bold text-sm text-emerald-800 dark:text-emerald-300 border-t border-slate-200 dark:border-slate-700 pt-2">
              <span>ยอดรับเงินสุทธิ:</span>
              <span className="font-sans tabular-nums">{baht(doc.net_received)} บาท</span>
            </div>
          )}
          {docType === 'BL' && (
            <div className="flex justify-between font-bold text-slate-700 dark:text-slate-200 border-t border-slate-200 dark:border-slate-700 pt-2">
              <span>ยอดคงค้างชำระ:</span>
              <span className="font-sans tabular-nums">{baht(doc.status === 'ยกเลิก' ? 0 : doc.remaining_amount)} บาท</span>
            </div>
          )}
          {isMultiInstallment && qt && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-700 text-xs text-slate-500 flex justify-between">
              <span>มูลค่าใบเสนอราคารวม:</span>
              <span className="font-sans font-semibold tabular-nums">{baht(qt.grand_total || 0)} บาท</span>
            </div>
          )}
        </section>
      </div>

      {printOpen && <SalesDocPrintModal docType={docType} doc={doc} chain={chain} onClose={() => setPrintOpen(false)} />}
      {cancelOpen && (
        <CancelDocDialog docType={docType} docId={doc.id} docNo={docNo(docType, doc)} onClose={() => setCancelOpen(false)} onDone={() => { setCancelOpen(false); load() }} />
      )}
      {backfillOpen && (
        <BackfillBillingItemsModal
          open={backfillOpen}
          doc={doc}
          docTitleNo={docNo(docType, doc)}
          partyName={party.customer_name}
          onClose={() => setBackfillOpen(false)}
          onSaved={load}
        />
      )}
      {previewFileKey && (
        <Modal onClose={() => setPreviewFileKey(null)} size="lg" dismissOnBackdrop className="relative max-h-[92vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70">
              <span className="text-sm font-bold text-slate-800 dark:text-slate-100">ดูภาพเอกสารขนาดเต็ม</span>
              <div className="flex items-center gap-2">
                {previewUrl && (
                  <a
                    href={previewUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>เปิดแท็บใหม่</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewFileKey(null)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                  aria-label="ปิดหน้าต่าง"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-3 flex items-center justify-center bg-slate-100 dark:bg-slate-950">
              <R2Image fileKey={previewFileKey} alt="ภาพเอกสารขนาดเต็ม" className="max-h-[78vh] w-auto rounded-lg object-contain shadow" />
            </div>
        </Modal>
      )}
    </div>
  )
}
