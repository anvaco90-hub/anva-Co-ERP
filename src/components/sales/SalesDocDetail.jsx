import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import Button from '../common/Button'
import StatusBadge from '../common/StatusBadge'
import R2Image from '../R2Image'
import SalesDocPrintModal from '../reports/SalesDocPrintModal'
import CancelDocDialog from './CancelDocDialog'
import CreateTaxReceiptModal from './CreateTaxReceiptModal'
import CreditNoteModal from '../accounting/CreditNoteModal'
import { DOC_META, docDate, docNo, docStatus, statusGroup } from './docMeta'
import { fetchDocChain } from '../../lib/salesDocumentsApi'
import { docTitles, effectiveVatPoint } from '../../lib/salesDocuments'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'

function ChainLink({ to, label, active }) {
  const cls = `rounded-lg border px-2.5 py-1 text-xs ${active ? 'border-amber-600 bg-amber-500 font-semibold text-slate-950' : 'border-slate-300 hover:border-amber-400 dark:border-slate-700'}`
  return to ? <Link to={to} className={cls}>{label}</Link> : <span className={cls}>{label}</span>
}

export default function SalesDocDetail({ docType, id: idProp }) {
  const params = useParams()
  const id = idProp ?? params.id
  const meta = DOC_META[docType]
  const [doc, setDoc] = useState(null)
  const [chain, setChain] = useState(null)
  const [error, setError] = useState('')
  const [invOpen, setInvOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [cnOpen, setCnOpen] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)

  const load = useCallback(async () => {
    setError('')
    try {
      const { data, error: e } = await supabase.from(meta.table).select('*').eq('id', id).maybeSingle()
      if (e) throw e
      if (!data) throw new Error('ไม่พบเอกสาร')
      setDoc(data)
      setChain(await fetchDocChain(docType, id))
    } catch (e) {
      setError(e.message)
    }
  }, [docType, id, meta.table])

  useEffect(() => { load() }, [load])

  if (error) return <p className="text-sm text-rose-600">{error}</p>
  if (!doc || !chain) return <p className="text-sm text-slate-500">กำลังโหลด...</p>

  const st = docStatus(doc)
  const slips = Array.isArray(doc.slip_keys) ? doc.slip_keys : []
  const fields = [
    ['วันที่ออก', docDate(doc)],
    docType === 'BL' && ['ครบกำหนด', doc.due_date],
    docType === 'INV' && ['วันที่รับเงิน', doc.received_date],
    docType === 'INV' && ['บัญชีรับเงิน', doc.receive_account_code],
    ['ยอดก่อน VAT', baht(doc.subtotal)],
    ['VAT', baht(doc.vat_amount)],
    ['ยอดรวม', baht(doc.total_amount)],
    docType === 'INV' && ['หัก ณ ที่จ่าย', baht(doc.wht_amount)],
    docType === 'INV' && ['ยอดรับสุทธิ', baht(doc.net_received)],
  ].filter(Boolean)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-bold">{meta.title} {docNo(docType, doc)}</h1>
          <StatusBadge group={statusGroup(st)} label={st} />
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setPrintOpen(true)}>พิมพ์</Button>
          {docType === 'BL' && st === 'รอเก็บเงิน' && (
            <Button onClick={() => setInvOpen(true)}>สร้าง{docTitles(effectiveVatPoint(doc)).inv}</Button>
          )}
          {docType === 'INV' && st !== 'ยกเลิก' && <Button onClick={() => setCnOpen(true)}>สร้างใบลดหนี้</Button>}
          {docType !== 'INV' && st !== 'ยกเลิก' && (
            <Button variant="danger" onClick={() => setCancelOpen(true)}>ยกเลิก</Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
        {chain.quotation && <ChainLink to={`/quotations/${chain.quotation.id}`} label={`QT ${chain.quotation.quotation_no}`} />}
        {chain.billings.map((b) => (
          <ChainLink key={b.id} to={`/accounting/billing/${b.id}`} label={`BL${b.installment_seq ? ` งวด ${b.installment_seq}` : ''} ${b.invoice_no}`} active={docType === 'BL' && b.id === doc.id} />
        ))}
        {chain.receipts.map((r) => (
          <ChainLink key={r.id} to={`/accounting/tax-invoices/${r.id}`} label={`INV ${r.receipt_no}`} active={docType === 'INV' && r.id === doc.id} />
        ))}
        {chain.creditNotes.map((c) => (
          <ChainLink key={c.id} to={`/accounting/credit-notes/${c.id}`} label={`CN ${c.cn_no}`} active={docType === 'CN' && c.id === doc.id} />
        ))}
      </div>

      <dl className="grid grid-cols-2 gap-3 rounded-card border border-[var(--border)] bg-[var(--surface)] p-4 text-sm sm:grid-cols-3">
        {fields.map(([k, v]) => (
          <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="font-medium tabular-nums">{v ?? '-'}</dd></div>
        ))}
      </dl>

      {docType === 'INV' && (
        <div>
          <h2 className="mb-2 text-sm font-semibold">สลิปการโอน</h2>
          {slips.length === 0 ? <p className="text-sm text-slate-500">ไม่มีสลิป</p> : (
            <div className="flex flex-wrap gap-3">
              {slips.map((k) => <R2Image key={k} fileKey={k} alt="สลิป" className="h-40 w-32 rounded-lg border object-cover" />)}
            </div>
          )}
        </div>
      )}

      {printOpen && <SalesDocPrintModal docType={docType} doc={doc} chain={chain} onClose={() => setPrintOpen(false)} />}
      {invOpen && <CreateTaxReceiptModal billing={doc} onClose={() => setInvOpen(false)} onCreated={() => { setInvOpen(false); load() }} />}
      {cnOpen && <CreditNoteModal isOpen taxReceipt={doc} onClose={() => setCnOpen(false)} onSuccess={() => { setCnOpen(false); load() }} />}
      {cancelOpen && <CancelDocDialog docType={docType} docId={doc.id} onClose={() => setCancelOpen(false)} onDone={() => { setCancelOpen(false); load() }} />}
    </div>
  )
}
