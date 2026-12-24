import { CreditCard, Paperclip } from 'lucide-react'
import DetailModal from '../../components/common/DetailModal'
import { DetailSplit } from '../../components/common/DetailSplit'
import StatusBadge from '../../components/common/StatusBadge'
import { FileLink } from '../../components/R2Image'
import { baht } from '../../lib/projects'
import { formatThaiDate } from '../../lib/accounting'

const STATUS_GROUP = { รอดำเนินการ: 'warning', อนุมัติแล้ว: 'progress', โอนจ่ายแล้ว: 'success', ยกเลิก: 'danger' }
const MODE = (doc) =>
  doc.mode === 'direct_payment' ? 'จ่ายตรงไม่มี VAT' : doc.batch_scope === 'multi_vendor' ? 'รวมหลายเจ้า' : 'รวมบิลเจ้าเดียว'

/** Read-only view of one payment preparation. */
export default function PaymentPreparationDetailModal({ doc, actions, onClose }) {
  const items = [...(doc.payment_preparation_items || [])].sort((a, b) => (a.seq || 0) - (b.seq || 0))
  const files = Array.isArray(doc.attachments) ? doc.attachments : []
  const approved = doc.approved_by_list || []
  return (
    <DetailModal icon={CreditCard} kind="ใบเตรียมจ่าย" no={doc.pay_no} status={<StatusBadge group={STATUS_GROUP[doc.status] || 'draft'} label={doc.status} />} actions={actions} onClose={onClose}>
      <DetailSplit
        info={[
          ['ผู้รับเงิน', doc.recipient_name || '-'],
          ['บัญชีรับเงิน', [doc.bank_name, doc.bank_account_no, doc.bank_account_name].filter(Boolean).join(' · ') || '-'],
          ['วันที่จ่าย', formatThaiDate(doc.pay_date)],
          ['รูปแบบ', MODE(doc)],
          ['ผู้จัดเตรียม', doc.prepared_by || '-'],
          ['ผู้ขออนุมัติ', doc.requested_by || '-'],
          ['อนุมัติแล้ว', `${approved.join(', ') || 'ยังไม่มี'} (${approved.length}/${(doc.approvers || []).length || 1} คน)`],
          ['สาเหตุที่ขอ', doc.request_reason || '-'],
          doc.notes && ['หมายเหตุ', doc.notes],
        ]}
        amounts={[
          { label: 'ยอดตั้งเบิก', value: baht(doc.total_gross) },
          { label: 'หัก ณ ที่จ่าย', value: baht(doc.total_wht) },
          { label: 'ยอดโอนสุทธิ', value: baht(doc.net_amount), total: true },
        ]}
      />
      <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
        <table className="w-full text-left text-sm">
          <thead className="erp-thead text-xs">
            <tr>
              <th className="px-3 py-1.5">รายการ</th>
              <th className="px-3 py-1.5">ผู้รับเงิน</th>
              <th className="px-3 py-1.5 text-right">ยอดตั้งเบิก</th>
              <th className="px-3 py-1.5 text-right">หัก ณ ที่จ่าย</th>
              <th className="px-3 py-1.5 text-right">โอนสุทธิ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {items.length === 0 && <tr><td colSpan={5} className="erp-empty">ไม่มีรายการ</td></tr>}
            {items.map((it) => (
              <tr key={it.id}>
                <td className="px-3 py-1.5">{it.description}</td>
                <td className="px-3 py-1.5">{it.vendor_name || '-'}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{baht(it.gross_amount)}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{baht(it.wht_amount)}</td>
                <td className="px-3 py-1.5 text-right font-semibold tabular-nums">{baht(it.net_amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {files.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {files.map((f, i) => (
            <FileLink key={`${f.url}-${i}`} fileKey={f.url} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-sky-700 hover:underline dark:border-slate-700 dark:text-sky-400">
              <Paperclip className="h-3.5 w-3.5" /> {f.name || `ไฟล์ ${i + 1}`}
            </FileLink>
          ))}
        </div>
      )}
    </DetailModal>
  )
}
