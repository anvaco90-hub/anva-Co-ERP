import StatusBadge from '../../components/common/StatusBadge'
import { formatIntQty } from '../../lib/store'

/** `loan` = a loanView row. */
export default function LoanStatus({ loan }) {
  if (loan.status === 'cancelled') return <StatusBadge status="cancelled" />
  if (loan.status === 'waiting') return <StatusBadge group="progress" label="รอรับของ" />
  if (loan.status === 'overdue') return <StatusBadge status="overdue" label={`เกินกำหนด ${loan.overdueDays} วัน`} />
  if (loan.status === 'closed') return <StatusBadge group="success" label={loan.lost > 0 ? `ปิดแล้ว (ไม่ได้คืน ${formatIntQty(loan.lost)})` : 'คืนครบ'} />
  return <StatusBadge group="warning" label={loan.returned > 0 ? 'คืนบางส่วน' : 'ค้างคืน'} />
}
