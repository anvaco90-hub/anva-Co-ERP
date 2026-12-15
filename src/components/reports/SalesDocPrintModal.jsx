import { useCompanyProfile } from '../useCompanyProfile'
import { companyTaxLine, companyAddressLine } from '../../lib/companyProfile'
import { useEffect, useState } from 'react'
import { Check, Printer, RotateCcw, SlidersHorizontal, X } from 'lucide-react'
import { baht } from '../../lib/projects'
import { printElement } from '../../lib/printElement'
import { creditNoteTaxInvoiceRef, printTitle } from '../../lib/salesDocuments'
import { usePaymentAccounts } from '../usePaymentAccounts'
import { accountNameByCode } from '../../lib/paymentAccountOptions'
import { supabase } from '../../lib/supabase'
import { docNo, partyOf } from '../sales/docMeta'
import { fetchDocItems, fetchQuotationSupplementalDetails, isSummaryInstallmentLine } from '../../lib/salesDocumentsApi'
import Modal from '../common/Modal'
import { DEFAULT_PRINT_COLUMNS, visibleItemColumns } from '../../lib/salesDocPrintColumns'

const COLUMN_DEFS = {
  quantity: { label: 'จำนวน', th: 'w-16 p-1.5 text-right', td: 'p-1.5 text-right font-mono', cell: (it) => Number(it.quantity).toLocaleString('th-TH') },
  unit: { label: 'หน่วย', th: 'w-14 p-1.5 text-left', td: 'p-1.5', cell: (it) => it.unit },
  unitPrice: { label: 'ราคา/หน่วย', th: 'w-24 p-1.5 text-right', td: 'p-1.5 text-right font-mono', cell: (it) => baht(it.unit_price) },
  discount: { label: 'ส่วนลด%', th: 'w-14 p-1.5 text-right', td: 'p-1.5 text-right font-mono', cell: (it) => Number(it.discount_percent || 0) || '' },
  lineTotal: { label: 'จำนวนเงิน', th: 'w-24 p-1.5 text-right', td: 'p-1.5 text-right font-mono', cell: (it) => baht(it.total_amount) },
}

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' }) : '-')

function Row({ label, value, bold }) {
  return (
    <div className={`flex justify-between gap-2 ${bold ? 'border-t-2 border-black pt-2 text-sm font-extrabold' : ''}`}>
      <span>{label}</span><span className="font-mono">{value}</span>
    </div>
  )
}

export default function SalesDocPrintModal({ docType, doc, chain, onClose }) {
  const company = useCompanyProfile()
  const payAccounts = usePaymentAccounts({ includeInactive: true })
  const [installmentLabel, setInstallmentLabel] = useState('')
  const [items, setItems] = useState([])
  const [cols, setCols] = useState(DEFAULT_PRINT_COLUMNS)
  const visibleCols = visibleItemColumns(cols)
  const [qtSupp, setQtSupp] = useState({ quotationItems: [], quotationInstallments: [], project: null, partyRecord: null })
  const q = chain?.quotation
  const bl = docType === 'BL' ? doc : chain?.billings?.find((b) => b.id === doc.billing_id || b.id === doc.invoice_id)
  const title = printTitle(docType, doc, chain)
  const no = docNo(docType, doc)
  const rawParty = chain ? partyOf(docType, doc, chain) : q || {}
  const pr = qtSupp.partyRecord || {}
  const party = {
    ...rawParty,
    customer_name: rawParty.customer_name || pr.customer_name || '',
    customer_tax_id: rawParty.customer_tax_id || pr.customer_tax_id || '',
    customer_branch: rawParty.customer_branch || pr.customer_branch || '',
    customer_address: rawParty.customer_address || pr.customer_address || '',
  }

  useEffect(() => {
    let alive = true
    Promise.all([
      fetchDocItems(docType, doc),
      fetchQuotationSupplementalDetails({ quotation: q, projectId: doc.project_id || q?.project_id, doc, chain }),
    ])
      .then(([r, supp]) => {
        if (!alive) return
        setItems(r)
        setQtSupp(supp)
      })
      .catch(() => {
        if (!alive) return
        setItems([])
      })
    return () => { alive = false }
  }, [docType, doc, q, chain])

  useEffect(() => {
    if (!q || !bl?.installment_seq) { setInstallmentLabel(q ? 'ชำระเต็มจำนวน' : ''); return }
    supabase.from('quotation_installments').select('label').eq('quotation_id', q.id).eq('seq', bl.installment_seq).maybeSingle()
      .then(({ data }) => setInstallmentLabel(data?.label ? `งวด ${bl.installment_seq} ${data.label}` : `งวด ${bl.installment_seq}`))
  }, [q, bl?.installment_seq])

  const isMultiInstallment = qtSupp.quotationInstallments.length > 1 || q?.payment_plan === 'installments'
  const summaryOnly = isSummaryInstallmentLine(items)
  const showQtItemsPrimary = summaryOnly && qtSupp.quotationItems.length > 0
  const printableItems = showQtItemsPrimary
    ? qtSupp.quotationItems
    : summaryOnly && qtSupp.quotationItems.length === 0 && (doc.notes || doc.reason || doc.is_opening_balance)
      ? items.map((it) => ({
          ...it,
          item_name: doc.is_opening_balance ? `ยอดยกมาลูกหนี้การค้า (${no})` : it.item_name,
          description: it.description || doc.notes || doc.reason || '',
        }))
      : items

  // CN: อ้างอิงใบกำกับภาษีที่ถูกลดหนี้ แทนใบเสนอราคา/ใบวางบิล (ไม่พบ = ใช้อ้างอิงเดิม)
  const cnTaxRef = docType === 'CN' ? creditNoteTaxInvoiceRef(doc, chain) : null
  const CN_MODE_LABEL = { goods: 'คืนสินค้า', qty: 'ลดจำนวน', price: 'ลดราคา', vat: 'แก้ไขภาษีมูลค่าเพิ่ม', services: 'ลดค่าบริการ' }
  const refs = cnTaxRef ? [cnTaxRef, CN_MODE_LABEL[doc.mode] && `ประเภทการลดหนี้: ${CN_MODE_LABEL[doc.mode]}`, doc.reason && `เหตุผล: ${doc.reason}`].filter(Boolean) : [
    q && `ใบเสนอราคา ${q.quotation_no}${installmentLabel ? ` (${installmentLabel})` : ''}`,
    q?.customer_po_no && `ใบสั่งซื้อลูกค้า (Customer PO): ${q.customer_po_no}`,
    qtSupp.project && `โครงการ: [${qtSupp.project.project_code}] ${qtSupp.project.project_name}`,
    docType !== 'BL' && bl && `ใบวางบิล ${bl.invoice_no}`,
    docType === 'CN' && doc.reason && `เหตุผล: ${doc.reason}`,
  ].filter(Boolean)

  return (
    <Modal onClose={onClose} size="lg" className="flex max-h-[96vh] flex-col overflow-hidden bg-slate-100">
        <div className="no-print flex items-center justify-between border-b bg-white px-6 py-3">
          <span className="text-sm font-bold">พิมพ์ {title} {no}</span>
          <div className="flex gap-2">
            <button onClick={() => printElement('printable-report', `${title}-${no}`)} className="inline-flex items-center gap-2 rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-semibold text-white">
              <Printer className="h-4 w-4" /> พิมพ์เอกสาร / บันทึก PDF
            </button>
            <button onClick={onClose} title="ปิดหน้าต่าง" className="rounded-lg border border-slate-300 bg-white p-2"><X className="h-5 w-5" /></button>
          </div>
        </div>
        <div className="no-print border-b border-slate-200 bg-slate-50/80 px-6 py-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <SlidersHorizontal className="h-3.5 w-3.5 text-sky-600" />
                <span>คอลัมน์ที่ต้องการแสดงในตาราง:</span>
              </span>
              <button
                type="button"
                onClick={() => setCols(DEFAULT_PRINT_COLUMNS)}
                className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 font-medium cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                <span>รีเซ็ต</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {Object.entries(COLUMN_DEFS).map(([key, def]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setCols((c) => ({ ...c, [key]: !c[key] }))}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                    cols[key]
                      ? 'border-sky-300 bg-sky-50 text-sky-800 font-semibold shadow-2xs'
                      : 'border-slate-300 bg-white text-slate-500 hover:bg-slate-100'
                  }`}
                >
                  <span
                    className={`flex h-3.5 w-3.5 items-center justify-center rounded-xs text-[10px] ${
                      cols[key] ? 'bg-sky-600 text-white' : 'border border-slate-400'
                    }`}
                  >
                    {cols[key] && <Check className="h-3 w-3" />}
                  </span>
                  <span>{def.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto bg-slate-200/70 p-4 sm:p-8">
          <div id="printable-report" className="mx-auto max-w-[210mm] bg-white p-10 text-xs leading-relaxed text-black shadow-md">
            <div className="flex items-start justify-between border-b-2 border-black pb-4">
              <div>
                <h1 className="text-lg font-bold">{company.name}</h1>
                <p className="text-[11px] text-neutral-600">{companyAddressLine(company)}</p>
                <p className="text-[11px] text-neutral-600">{companyTaxLine(company)}</p>
              </div>
              <div className="text-right">
                {/* ใบกำกับภาษี/ใบเสร็จรับเงิน: กรอบโทนน้ำเงิน ให้แยกจากเอกสารอื่นได้ทันที (print-color-adjust ให้สีติดตอนพิมพ์) */}
                <div
                  className={`inline-block rounded border-2 px-4 py-2 text-center ${title === 'ใบกำกับภาษี/ใบเสร็จรับเงิน' ? 'border-[#1E3A8A] bg-[#EFF6FF] text-[#1E3A8A]' : 'border-black bg-neutral-100'}`}
                  style={{ WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}
                ><h2 className="text-base font-extrabold">{title}</h2></div>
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
                  {visibleCols.map((k) => <th key={k} className={COLUMN_DEFS[k].th}>{COLUMN_DEFS[k].label}</th>)}
                </tr>
              </thead>
              <tbody>
                {printableItems.map((it, i) => (
                  <tr key={i} className="border-b border-neutral-300 align-top">
                    <td className="p-1.5 text-center">{i + 1}</td>
                    <td className="p-1.5">{it.item_code ? `[${it.item_code}] ` : ''}{it.item_name}{it.description && <div className="text-[10px] text-neutral-600">{it.description}</div>}</td>
                    {visibleCols.map((k) => <td key={k} className={COLUMN_DEFS[k].td}>{COLUMN_DEFS[k].cell(it)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>

            {!showQtItemsPrimary && qtSupp.quotationItems.length > 0 && (
              <div className="mb-4 rounded border border-neutral-300 bg-neutral-50 p-2.5 text-[10px]">
                <div className="font-bold mb-1">รายละเอียดสินค้า/บริการตามใบเสนอราคาอ้างอิง ({q?.quotation_no}):</div>
                <div className="space-y-0.5">
                  {qtSupp.quotationItems.map((it, idx) => (
                    <div key={it.id || idx} className="flex justify-between gap-2">
                      <span>{idx + 1}. {it.item_name} ({Number(it.quantity).toLocaleString('th-TH')} {it.unit || 'หน่วย'})</span>
                      <span className="font-mono">{baht(it.total_amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="ml-auto w-1/2 space-y-1.5 rounded border border-neutral-300 p-3">
              {(!doc.quotation_id || (!isMultiInstallment && Number(q?.discount_amount || 0) > 0)) && Number(doc.discount_amount || q?.discount_amount || 0) > 0 && (
                <Row label="ส่วนลดท้ายบิล" value={`- ${baht(doc.discount_amount || q?.discount_amount)}`} />
              )}
              <Row label="มูลค่าก่อน VAT" value={baht(doc.subtotal)} />
              <Row label="ภาษีมูลค่าเพิ่ม" value={baht(doc.vat_amount)} />
              <Row label="ยอดรวมทั้งสิ้น" value={baht(doc.total_amount)} bold={docType !== 'INV'} />
              {docType === 'INV' && (
                <>
                  <Row label="หัก ณ ที่จ่าย" value={baht(doc.wht_amount)} />
                  <Row label="ยอดรับสุทธิ" value={baht(doc.net_received)} bold />
                  <div className="text-[11px] text-neutral-600">รับเงิน {fmtDate(doc.received_date)} เข้าบัญชี {accountNameByCode(payAccounts.all, doc.receive_account_code)}</div>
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
    </Modal>
  )
}
