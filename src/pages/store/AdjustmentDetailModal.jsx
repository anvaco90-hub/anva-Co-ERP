import { SlidersHorizontal } from 'lucide-react'
import DetailModal from '../../components/common/DetailModal'
import { DetailSplit } from '../../components/common/DetailSplit'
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
      <DetailSplit
        info={[
          ['พัสดุ', item?.item_name || '-'],
          ['รหัสพัสดุ', item?.item_code || '-'],
          ['วันที่ / เวลา', fmtDateTime(row.created_at)],
          ['โครงการ', project ? `${project.project_code} ${project.project_name}` : '-'],
          ['เหตุผล', <span className="whitespace-pre-line">{row.reason || '-'}</span>],
        ]}
        unit="บาท (จำนวนตามหน่วยนับ)"
        amounts={[
          { label: 'ยอดก่อน', value: `${formatIntQty(row.qty_before)} ${unit}` },
          { label: 'จำนวนปรับ', value: `${diff > 0 ? 'เพิ่ม' : 'ลด'} ${formatIntQty(Math.abs(diff))} ${unit}` },
          { label: 'ยอดหลัง', value: `${formatIntQty(row.qty_after)} ${unit}` },
          { label: 'ราคา/หน่วย', value: baht(unitCost), rule: true },
          { label: 'มูลค่ารวม', value: baht(Math.abs(diff) * unitCost), total: true },
        ]}
      />
    </DetailModal>
  )
}
