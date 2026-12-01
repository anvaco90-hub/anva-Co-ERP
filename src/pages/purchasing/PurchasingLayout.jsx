import { useEffect, useState } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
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
      { to: '/quotations', pathKey: '/quotations', label: 'ใบเสนอราคา', icon: FileText },
    ],
  },
  {
    groupLabel: 'สโตร์',
    items: [
      { to: '/store', pathKey: '/store', label: 'สโตร์', icon: Boxes },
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

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      {/* Compact Module Navigation Bar (Modern ERP Clean Design) */}
      <div className="sticky top-[58px] z-30 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 px-2.5 py-2 shadow-2xs backdrop-blur-md">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {purchasingNavGroups.map((group, gIdx) => (
            <div key={gIdx} className="flex items-center gap-1 shrink-0">
              {group.items.map((t) => {
                const Icon = t.icon
                const active = isItemActive(t)
                const countBadge = t.badgeKey ? counts[t.badgeKey] : undefined

                return (
                  <Link
                    key={t.to}
                    to={t.to}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer shrink-0 ${
                      active
                        ? 'bg-emerald-600 text-white border-emerald-700 font-semibold shadow-2xs'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:border-emerald-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{t.label}</span>
                    {countBadge !== undefined && countBadge > 0 && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums leading-none ${
                          t.badgeHighlight
                            ? 'bg-rose-500 text-white'
                            : active
                            ? 'bg-white/20 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {countBadge}
                      </span>
                    )}
                  </Link>
                )
              })}
              {gIdx < purchasingNavGroups.length - 1 && (
                <div className="hidden sm:block h-4 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" />
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Main Page Content */}
      <div>
        <Outlet />
      </div>
    </div>
  )
}
