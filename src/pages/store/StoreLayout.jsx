import { useEffect, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { STORE_TABS } from '../../lib/roles'
import { can } from '../../lib/permissions'
import { Outlet, useLocation, Link } from 'react-router-dom'
import ModuleTabsBar from '../../components/common/ModuleTabsBar'
import { supabase } from '../../lib/supabase'
import {
  Package,
  Layers,
  ArrowDownToLine,
  ArrowUpFromLine,
  History,
  RotateCcw,
  ArrowLeftRight,
} from 'lucide-react'

const STORE_ICONS = {
  '/store': Package,
  '/store/items': Layers,
  '/store/receipts': ArrowDownToLine,
  '/store/issue/new': ArrowUpFromLine,
  '/store/adjust': RotateCcw,
  '/store/loans': ArrowLeftRight,
  '/store/issues': History,
}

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

  const flatItems = STORE_TABS.filter((t) => !t.module || can(profile?.role, t.module)).map((t) => ({
    to: t.path,
    label: t.label,
    icon: STORE_ICONS[t.path],
    end: t.path === '/store',
    badge:
      t.path === '/store/receipts'
        ? pendingPoCount
        : t.path === '/store/issues'
          ? pendingIssueCount
          : undefined,
    badgeHighlight: t.path === '/store/receipts' || t.path === '/store/issues',
  }))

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
