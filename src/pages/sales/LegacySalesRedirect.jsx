import { Navigate, useLocation } from 'react-router-dom'
import { legacySalesDocRedirect } from '../../lib/navigation'

/** Old /accounting/billing|tax-invoices|credit-notes bookmarks land on the /sales pages. */
export default function LegacySalesRedirect() {
  const { pathname, search } = useLocation()
  return <Navigate to={(legacySalesDocRedirect(pathname) || '/sales/billing') + search} replace />
}
