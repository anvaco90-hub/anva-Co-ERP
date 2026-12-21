import { Percent } from 'lucide-react'
import DetailModal, { DetailSection, DetailRow } from '../../components/common/DetailModal'
import StatusBadge from '../../components/common/StatusBadge'
import { baht } from '../../lib/projects'
import { formatThaiDate } from '../../lib/accounting'
import { WHT_FORMS } from '../../lib/whtUtils'

const STATUS_GROUP = { รอยื่นภาษี: 'warning', ดำเนินการแล้ว: 'progress', ยื่นภาษีแล้ว: 'success', ยกเลิก: 'danger' }

/** Read-only view of one withholding tax line. */
export default function WhtDetailModal({ row, actions, onClose }) {
  return (
    <DetailModal icon={Percent} kind="ภาษีหัก ณ ที่จ่าย" no={row.document_no} status={<StatusBadge group={STATUS_GROUP[row.status] || 'draft'} label={row.status} />} actions={actions} onClose={onClose}>
      <DetailSection title="ผู้รับเงิน" columns={2}>
        <DetailRow stacked label="ชื่อ">{row.resolved_name}</DetailRow>
        <DetailRow stacked label="เลขประจำตัวผู้เสียภาษี">{row.resolved_tax_id}</DetailRow>
        <DetailRow stacked label="ที่อยู่" span="sm:col-span-2">{row.payee.address || '-'}</DetailRow>
      </DetailSection>
      <DetailSection title="เอกสาร" columns={2}>
        <DetailRow stacked label="วันที่เอกสาร">{formatThaiDate(row.document_date)}</DetailRow>
        <DetailRow stacked label="แบบ">{WHT_FORMS.find((f) => f.id === row.tax_type)?.label || row.tax_type}</DetailRow>
        <DetailRow stacked label="ประเภทเงินได้">{[row.income_type, row.income_description].filter(Boolean).join(' · ') || '-'}</DetailRow>
        <DetailRow stacked label="โครงการ">{row.projects ? `${row.projects.project_code} ${row.projects.project_name}` : '-'}</DetailRow>
        <DetailRow stacked label="งวดภาษี">{row.tax_month}/{Number(row.tax_year) + 543}</DetailRow>
        <DetailRow stacked label="วันที่ยื่น">{row.filed_at ? formatThaiDate(row.filed_at) : 'ยังไม่ยื่น'}</DetailRow>
        {row.edit_note && <DetailRow stacked label="ประวัติแก้ไข" span="sm:col-span-2"><span className="whitespace-pre-line">{row.edit_note}</span></DetailRow>}
      </DetailSection>
      <DetailSection title="ยอดเงิน" className="sm:ml-auto sm:w-full sm:max-w-xs">
        <DetailRow label="ฐานภาษี">{baht(row.base_amount)}</DetailRow>
        <DetailRow label="อัตรา">{Number(row.wht_rate ?? 0)}%</DetailRow>
        <DetailRow strong label="ภาษีที่หัก">{baht(row.wht_amount)}</DetailRow>
      </DetailSection>
    </DetailModal>
  )
}
