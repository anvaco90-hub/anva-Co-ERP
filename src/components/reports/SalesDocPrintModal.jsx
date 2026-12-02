import { useEffect, useState } from 'react'
import { Printer, X } from 'lucide-react'
import { baht } from '../../lib/projects'
import { printElement } from '../../lib/printElement'
import { printTitle } from '../../lib/salesDocuments'
import { COMPANY_BANKS, CASH_SOURCES } from '../../lib/companyAccounts'
import { COMPANY_PROFILE } from '../../lib/companyProfile'
import { supabase } from '../../lib/supabase'
import { docNo, partyOf } from '../sales/docMeta'
import { fetchDocItems } from '../../lib/salesDocumentsApi'

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' }) : '-')
const accountName = (code) => [...COMPANY_BANKS, ...CASH_SOURCES].find((a) => a.code === code)?.name || code || '-'

function Row({ label, value, bold }) {
  return (
    <div className={`flex justify-between gap-2 ${bold ? 'border-t-2 border-black pt-2 text-sm font-extrabold' : ''}`}>
      <span>{label}</span><span className="font-mono">{value}</span>
    </div>
  )
}

export default function SalesDocPrintModal({ docType, doc, chain, onClose }) {
  const [installmentLabel, setInstallmentLabel] = useState('')
  const [items, setItems] = useState([])
  const q = chain?.quotation
  const bl = docType === 'BL' ? doc : chain?.billings?.find((b) => b.id === doc.billing_id || b.id === doc.invoice_id)
  const title = printTitle(docType, doc, chain)
  const no = docNo(docType, doc)
  const party = chain ? partyOf(docType, doc, chain) : q || {}

  useEffect(() => {
    let alive = true
    fetchDocItems(docType, doc).then((r) => alive && setItems(r)).catch(() => alive && setItems([]))
    return () => { alive = false }
  }, [docType, doc])

  useEffect(() => {
    if (!q || !bl?.installment_seq) { setInstallmentLabel(q ? 'ชำระเต็มจำนวน' : ''); return }
    supabase.from('quotation_installments').select('label').eq('quotation_id', q.id).eq('seq', bl.installment_seq).maybeSingle()
      .then(({ data }) => setInstallmentLabel(data?.label ? `งวด ${bl.installment_seq} ${data.label}` : `งวด ${bl.installment_seq}`))
  }, [q, bl?.installment_seq])

  const refs = [
    q && `ใบเสนอราคา ${q.quotation_no}${installmentLabel ? ` (${installmentLabel})` : ''}`,
    docType !== 'BL' && bl && `ใบวางบิล ${bl.invoice_no}`,
    docType === 'CN' && doc.reason && `เหตุผล: ${doc.reason}`,
  ].filter(Boolean)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-3">
      <div className="flex max-h-[96vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-slate-100 shadow-2xl">
        <div className="no-print flex items-center justify-between border-b bg-white px-6 py-3">
          <span className="text-sm font-bold">พิมพ์ {title} {no}</span>
          <div className="flex gap-2">
            <button onClick={() => printElement('printable-report', `${title}-${no}`)} className="inline-flex items-center gap-2 rounded-lg bg-sky-700 px-4 py-2 text-sm font-bold text-white">
              <Printer className="h-4 w-4" /> พิมพ์เอกสาร / บันทึก PDF
            </button>
            <button onClick={onClose} title="ปิดหน้าต่าง" className="rounded-lg border border-slate-300 bg-white p-2"><X className="h-5 w-5" /></button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto bg-slate-200/70 p-4 sm:p-8">
          <div id="printable-report" className="mx-auto max-w-[210mm] bg-white p-10 text-xs leading-relaxed text-black shadow-md">
            <div className="flex items-start justify-between border-b-2 border-black pb-4">
              <div>
                <h1 className="text-lg font-bold">{COMPANY_PROFILE.name}</h1>
                <p className="text-[11px] text-neutral-600">{COMPANY_PROFILE.address}</p>
                <p className="text-[11px] text-neutral-600">เลขประจำตัวผู้เสียภาษีอากร: {COMPANY_PROFILE.taxId} | {COMPANY_PROFILE.branch}</p>
              </div>
              <div className="text-right">
                <div className="inline-block rounded border-2 border-black bg-neutral-100 px-4 py-2 text-center"><h2 className="text-base font-extrabold">{title}</h2></div>
                <div className="mt-2 space-y-0.5">
                  <div>เลขที่: <b className="font-mono text-sm">{no}</b></div>
                  <div>วันที่: <b>{fmtDate(doc.issue_date)}</b></div>
                  {docType === 'BL' && <div>ครบกำหนด: <b>{fmtDate(doc.due_date)}</b></div>}
                </div>
              </div>
            </div>

            <div className="my-4 rounded border border-neutral-300 p-3">
              <span className="font-bold underline">ลูกค้า:</span>
              <div className="text-sm font-bold">{party.customer_name || '-'}</div>
              {party.customer_tax_id && <div>เลขประจำตัวผู้เสียภาษี: <span className="font-mono">{party.customer_tax_id}</span> ({party.customer_branch || 'สำนักงานใหญ่'})</div>}
              {party.customer_address && <div className="text-neutral-600">ที่อยู่: {party.customer_address} {party.customer_postal_code || ''}</div>}
            </div>

            {refs.length > 0 && (
              <div className="mb-4 rounded border border-neutral-300 bg-neutral-50 p-3">
                <span className="font-bold">อ้างอิง:</span>
                {refs.map((r) => <div key={r}>{r}</div>)}
              </div>
            )}

            <table className="mb-4 w-full border-collapse text-[11px]">
              <thead>
                <tr className="border-y-2 border-black bg-neutral-100">
                  <th className="w-8 p-1.5 text-center">#</th>
                  <th className="p-1.5 text-left">รายการ</th>
                  <th className="w-16 p-1.5 text-right">จำนวน</th>
                  <th className="w-14 p-1.5 text-left">หน่วย</th>
                  <th className="w-24 p-1.5 text-right">ราคา/หน่วย</th>
                  <th className="w-14 p-1.5 text-right">ส่วนลด%</th>
                  <th className="w-24 p-1.5 text-right">จำนวนเงิน</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it, i) => (
                  <tr key={i} className="border-b border-neutral-300 align-top">
                    <td className="p-1.5 text-center">{i + 1}</td>
                    <td className="p-1.5">{it.item_name}{it.description && <div className="text-[10px] text-neutral-600">{it.description}</div>}</td>
                    <td className="p-1.5 text-right font-mono">{Number(it.quantity).toLocaleString('th-TH')}</td>
                    <td className="p-1.5">{it.unit}</td>
                    <td className="p-1.5 text-right font-mono">{baht(it.unit_price)}</td>
                    <td className="p-1.5 text-right font-mono">{Number(it.discount_percent || 0) || ''}</td>
                    <td className="p-1.5 text-right font-mono">{baht(it.total_amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="ml-auto w-1/2 space-y-1.5 rounded border border-neutral-300 p-3">
              {!doc.quotation_id && Number(doc.discount_amount) > 0 && <Row label="ส่วนลดท้ายบิล" value={`- ${baht(doc.discount_amount)}`} />}
              <Row label="มูลค่าก่อน VAT" value={baht(doc.subtotal)} />
              <Row label="ภาษีมูลค่าเพิ่ม" value={baht(doc.vat_amount)} />
              <Row label="ยอดรวมทั้งสิ้น" value={baht(doc.total_amount)} bold={docType !== 'INV'} />
              {docType === 'INV' && (
                <>
                  <Row label="หัก ณ ที่จ่าย" value={`- ${baht(doc.wht_amount)}`} />
                  <Row label="ยอดรับสุทธิ" value={baht(doc.net_received)} bold />
                  <div className="text-[11px] text-neutral-600">รับเงิน {fmtDate(doc.received_date)} เข้าบัญชี {accountName(doc.receive_account_code)}</div>
                </>
              )}
              {docType === 'CN' && doc.refund_method && <div className="text-[11px] text-neutral-600">วิธีคืนเงิน: {doc.refund_method}</div>}
            </div>

            <div className="mt-12 grid grid-cols-2 gap-8 text-center">
              {['ผู้รับเอกสาร / ลูกค้า', 'ผู้มีอำนาจลงนาม'].map((l) => (
                <div key={l} className="rounded border border-neutral-300 p-4">
                  <div className="h-14" />
                  <div className="border-t border-dotted border-black pt-1 font-semibold">{l}</div>
                  <div className="text-[10px] text-neutral-500">วันที่: ..... / ..... / .........</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
