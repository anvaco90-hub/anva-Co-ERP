import { useEffect, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { Outlet, useLocation, Link } from 'react-router-dom'
import ModuleTabsBar from '../../components/common/ModuleTabsBar'
import { moduleTabs } from '../../components/common/moduleTabs'
import { supabase } from '../../lib/supabase'

export default function StoreLayout() {
  const location = useLocation()
  const { profile } = useAuth()
  const [pendingPoCount, setPendingPoCount] = useState(0)
  const [pendingIssueCount, setPendingIssueCount] = useState(0)

  useEffect(() => {
    const fetchPendingCounts = () => {
      Promise.all([
        supabase
          .from('purchase_orders')
          .select('id', { count: 'exact', head: true })
          .in('status', ['open', 'partial', 'pending_receipt']),
        supabase
          .from('stock_issues')
          .select('id', { count: 'exact', head: true })
          .eq('approval_status', 'รออนุมัติ')
          .then((r) => (r.error ? { count: 0 } : r)),
      ]).then(([poRes, issRes]) => {
        setPendingPoCount(poRes.count || 0)
        setPendingIssueCount(issRes.count || 0)
      })
    }

    fetchPendingCounts()
    window.addEventListener('store-issues-updated', fetchPendingCounts)
    return () => window.removeEventListener('store-issues-updated', fetchPendingCounts)
  }, [location.pathname])

  const badges = { '/store/receipts': pendingPoCount, '/store/issues': pendingIssueCount }
  const flatItems = moduleTabs('/store', location, profile?.role).map((t) => ({ ...t, badge: badges[t.to], badgeHighlight: true }))

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      <ModuleTabsBar attached items={flatItems} />

      {/* Main Page Content */ }
                < div >
                <Outlet />
      </div>
          </div>
          )
}
