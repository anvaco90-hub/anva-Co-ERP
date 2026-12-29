import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import ModuleTabsBar from '../../components/common/ModuleTabsBar'
import { moduleTabs } from '../../components/common/moduleTabs'
import { useAuth } from '../../context/AuthContext'
import { supabase } from '../../lib/supabase'

const BADGE_KEYS = { '/purchasing?tab=pr': 'pr', '/purchasing?tab=po': 'po', '/purchasing?tab=receipts': 'gr' }

export default function PurchasingLayout() {
  const location = useLocation()
  const { profile } = useAuth()
  const [counts, setCounts] = useState({ pr: 0, po: 0, gr: 0 })

  useEffect(() => {
    const fetchCounts = async () => {
      const [prRes, poRes, grRes] = await Promise.all([
        supabase.from('purchase_requisitions').select('id', { count: 'exact', head: true }),
        supabase.from('purchase_orders').select('id', { count: 'exact', head: true }),
        supabase.from('purchase_orders').select('id', { count: 'exact', head: true }).in('status', ['open', 'partial', 'pending_receipt']),
      ])
      setCounts({
        pr: prRes.count || 0,
        po: poRes.count || 0,
        gr: grRes.count || 0,
      })
    }
    fetchCounts()
    window.addEventListener('store-issues-updated', fetchCounts) // a PO/PR was received, cancelled or deleted on this page
    return () => window.removeEventListener('store-issues-updated', fetchCounts)
  }, [location.pathname, location.search])

  const items = moduleTabs('/purchasing', location, profile?.role).map((t) => ({
    ...t,
    badge: counts[BADGE_KEYS[t.to]],
    badgeHighlight: BADGE_KEYS[t.to] === 'gr',
  }))

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      <ModuleTabsBar attached items={items} />

      {/* Main Page Content */}
      <div>
        <Outlet />
      </div>
    </div>
  )
}
