import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import ModuleTabsBar from '../../components/common/ModuleTabsBar'
import {
  FileText,
  ShoppingCart,
  Package,
  Building2,
  Workflow,
  ClipboardList,
  Sun,
  Boxes,
} from 'lucide-react'
import { supabase } from '../../lib/supabase'

const purchasingNavGroups = [
  {
    groupLabel: 'สายงานจัดซื้อ',
    items: [
      { to: '/purchasing?tab=pipeline', tabKey: 'pipeline', label: 'ศูนย์งานจัดซื้อ', icon: Workflow },
      { to: '/purchasing?tab=pr', tabKey: 'pr', label: 'ใบขอซื้อ (PR)', icon: ClipboardList, badgeKey: 'pr' },
      { to: '/purchasing?tab=po', tabKey: 'po', label: 'ใบสั่งซื้อ (PO)', icon: ShoppingCart, badgeKey: 'po' },
    ],
  },
  {
    groupLabel: 'ตรวจรับ & คู่ค้า',
    items: [
      { to: '/purchasing?tab=receipts', tabKey: 'receipts', label: 'ตรวจรับของ (GR)', icon: Package, badgeKey: 'gr', badgeHighlight: true },
      { to: '/contacts?role=vendor', pathKey: '/contacts', label: 'ผู้ขาย', icon: Building2 },
    ],
  },
]

export default function PurchasingLayout() {
  const location = useLocation()
  const currentTab = new URLSearchParams(location.search).get('tab') || 'pipeline'
  const [counts, setCounts] = useState({ pr: 0, po: 0, gr: 0 })

  useEffect(() => {
    Promise.all([
      supabase.from('purchase_requisitions').select('id', { count: 'exact', head: true }),
      supabase.from('purchase_orders').select('id', { count: 'exact', head: true }),
      supabase.from('purchase_orders').select('id', { count: 'exact', head: true }).in('status', ['open', 'partial', 'pending_receipt']),
    ]).then(([prRes, poRes, grRes]) => {
      setCounts({
        pr: prRes.count || 0,
        po: poRes.count || 0,
        gr: grRes.count || 0,
      })
    })
  }, [location.pathname, location.search])

  const isItemActive = (item) => {
    if (item.tabKey) {
      return location.pathname === '/purchasing' && currentTab === item.tabKey
    }
    if (item.pathKey) {
      return location.pathname.startsWith(item.pathKey)
    }
    return false
  }

  const flatItems = purchasingNavGroups.flatMap((g) => g.items).map((t) => ({
    ...t,
    badge: t.badgeKey ? counts[t.badgeKey] : undefined,
    isActive: isItemActive(t),
  }))

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      <ModuleTabsBar attached accent="emerald" items={flatItems} />

      {/* Main Page Content */}
      <div>
        <Outlet />
      </div>
    </div>
  )
}
