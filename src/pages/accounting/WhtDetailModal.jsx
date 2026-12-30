import { Percent } from 'lucide-react'
import DetailModal from '../../components/common/DetailModal'
import { DetailSplit } from '../../components/common/DetailSplit'
import StatusBadge from '../../components/common/StatusBadge'
import { baht } from '../../lib/projects'
import { formatThaiDate } from '../../lib/accounting'
import { WHT_FORMS } from '../../lib/whtUtils'

const STATUS_GROUP = { รอยื่นภาษี: 'warning', ดำเนินการแล้ว: 'progress', ยื่นภาษีแล้ว: 'success', ยกเลิก: 'danger' }

/** Read-only view of one withholding tax line. */
export default function WhtDetailModal({ row, actions, onClose }) {
  return (
    <DetailModal icon={Percent} kind="ภาษีหัก ณ ที่จ่าย" no={row.document_no} status={<StatusBadge group={STATUS_GROUP[row.status] || 'draft'} label={row.status} />} actions={actions} onClose={onClose}>
      <DetailSplit
        info={[
          row.source_doc_no && ['เอกสารต้นทาง', <span className="font-mono">{row.source_doc_no}</span>],
          row.vendor_tax_invoice_no && ['เลขที่อ้างอิง', <span className="font-mono">{row.vendor_tax_invoice_no}</span>],
          ['ผู้รับเงิน', row.resolved_name],
          ['เลขผู้เสียภาษี', row.resolved_tax_id],
          ['ที่อยู่', row.payee.address || '-'],
          ['วันที่เอกสาร', formatThaiDate(row.document_date)],
          ['แบบ', WHT_FORMS.find((f) => f.id === row.tax_type)?.label || row.tax_type],
          ['ประเภทเงินได้', [row.income_type, row.income_description].filter(Boolean).join(' · ') || '-'],
          ['โครงการ', row.projects ? `${row.projects.project_code} ${row.projects.project_name}` : '-'],
          ['งวดภาษี', `${row.tax_month}/${Number(row.tax_year) + 543}`],
          ['วันที่ยื่น', row.filed_at ? formatThaiDate(row.filed_at) : 'ยังไม่ยื่น'],
          row.edit_note && ['ประวัติแก้ไข', <span className="whitespace-pre-line">{row.edit_note}</span>],
        ]}
        amounts={[
          { label: 'ฐานภาษี', value: baht(row.base_amount) },
          { label: 'อัตรา', value: `${Number(row.wht_rate ?? 0)}%` },
          { label: 'ภาษีที่หัก', value: baht(row.wht_amount), total: true },
        ]}
      />
    </DetailModal>
  )
}
