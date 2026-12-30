import { useEffect, useState } from 'react'
import { fetchPaymentAccounts } from '../lib/accountRoles'
import { groupPaymentAccounts } from '../lib/paymentAccountOptions'

/** Bank/cash accounts from account settings. loading stays true until the first fetch settles. */
export function usePaymentAccounts({ includeInactive = false } = {}) {
  const [state, setState] = useState({ ...groupPaymentAccounts([]), loading: true, error: null })
  useEffect(() => {
    let alive = true
    fetchPaymentAccounts({ activeOnly: !includeInactive })
      .then((rows) => alive && setState({ ...groupPaymentAccounts(rows), loading: false, error: null }))
      .catch((err) => alive && setState({ ...groupPaymentAccounts([]), loading: false, error: err }))
    return () => {
      alive = false
    }
  }, [includeInactive])
  return state
}
