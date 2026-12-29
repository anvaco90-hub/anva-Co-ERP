import StatusBadge from '../../components/common/StatusBadge'
import { loanStatusText } from '../../lib/stockLoans'

const GROUP = { waiting: 'progress', closed: 'success', open: 'warning' }

/** `loan` = a loanView row. */
export default function LoanStatus({ loan }) {
  const group = GROUP[loan.status]
  return <StatusBadge {...(group ? { group } : { status: loan.status })} label={loanStatusText(loan)} />
}
