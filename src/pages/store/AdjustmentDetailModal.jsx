import { SlidersHorizontal } from 'lucide-react'
import DetailModal, { DetailSection, DetailRow } from '../../components/common/DetailModal'
import StatusBadge from '../../components/common/StatusBadge'
import { baht } from '../../lib/projects'
import { formatIntQty } from '../../lib/store'
import { fmtDateTime } from '../../lib/purchasing'

/** Read-only view of one stock adjustment. */
export default function AdjustmentDetailModal({ row, project, unitCost, onClose }) {
  const diff = Number(row.qty_after || 0) - Number(row.qty_before || 0)
  const item = row.inventory_items
  const unit = item?.unit || ''
  return (
    <DetailModal icon={SlidersHorizontal} kind="การปรับยอดสต็อก" no={row.adj_no} status={<StatusBadge group={diff > 0 ? 'success' : 'danger'} label={diff > 0 ? 'เพิ่มยอด' : 'ลดยอด'} />} onClose={onClose}>
      <DetailSection title="ข้อมูลรายการ" columns={2}>
        <DetailRow stacked label="พัสดุ">{item?.item_name || '-'}</DetailRow>
        <DetailRow stacked label="รหัสพัสดุ">{item?.item_code || '-'}</DetailRow>
        <DetailRow stacked label="วันที่ / เวลา">{fmtDateTime(row.created_at)}</DetailRow>
        <DetailRow stacked label="โครงการ">{project ? `${project.project_code} ${project.project_name}` : '-'}</DetailRow>
        <DetailRow stacked label="เหตุผล / รายละเอียด" span="sm:col-span-2"><span className="whitespace-pre-line">{row.reason || '-'}</span></DetailRow>
      </DetailSection>
      <DetailSection title="จำนวนและมูลค่า" className="sm:ml-auto sm:w-full sm:max-w-xs">
        <DetailRow label="ยอดก่อน">{formatIntQty(row.qty_before)} {unit}</DetailRow>
        <DetailRow label="จำนวนปรับ">{diff > 0 ? '+' : '-'}{formatIntQty(Math.abs(diff))} {unit}</DetailRow>
        <DetailRow label="ยอดหลัง">{formatIntQty(row.qty_after)} {unit}</DetailRow>
        <DetailRow label="ราคา/หน่วย">{baht(unitCost)}</DetailRow>
        <DetailRow strong label="มูลค่ารวม">{baht(Math.abs(diff) * unitCost)}</DetailRow>
      </DetailSection>
    </DetailModal>
  )
}
