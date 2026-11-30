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
      { to: '/purchasing?tab=pipeline', tabKey: 'pipeline', label: 'ศูนย์งานจัดซื้อ (PR / PO)', icon: Workflow },
      { to: '/purchasing?tab=pr', tabKey: 'pr', label: 'ใบขอซื้อ (PR)', icon: ClipboardList, badgeKey: 'pr' },
      { to: '/purchasing?tab=po', tabKey: 'po', label: 'ใบสั่งซื้อ (PO)', icon: ShoppingCart, badgeKey: 'po' },
    ],
  },
  {
    groupLabel: 'ตรวจรับ & คู่ค้า',
    items: [
      { to: '/purchasing?tab=receipts', tabKey: 'receipts', label: 'ตรวจรับของเข้า (GR)', icon: Package, badgeKey: 'gr', badgeHighlight: true },
      { to: '/contacts?role=vendor', pathKey: '/contacts', label: 'ผู้ขาย (Vendors)', icon: Building2 },
      { to: '/quotations', pathKey: '/quotations', label: 'ใบเสนอราคา (Quotations)', icon: FileText },
    ],
  },
  {
    groupLabel: 'สโตร์',
    items: [
      { to: '/store', pathKey: '/store', label: 'คลังวัสดุและสโตร์', icon: Boxes },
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
      {/* 1. Header Banner สไตล์มาตรฐาน ANVA & Co. Navy Theme (ค้างด้านบนเมื่อเลื่อนจอ ไม่กลมกลืนกับพื้นหลังขาว) */}
      <div className="sticky top-[58px] z-30 rounded-2xl bg-gradient-to-r from-slate-950 via-slate-900 to-slate-800 text-white shadow-xl border border-slate-700/80 p-3.5 sm:p-4 backdrop-blur-md">
        {/* Top Brand Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-700/80 pb-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white font-black shadow-md shadow-emerald-600/30 shrink-0">
              <Sun className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-white flex items-center gap-2">
                <span>ANVA & CO. — ระบบฝ่ายจัดซื้อและพัสดุวิศวกรรม</span>
              </h1>
              <p className="text-xs text-slate-300 font-medium mt-0.5">
                ระบบบริหารวงจรจัดซื้อ ออกใบสั่งซื้อ ตรวจรับพัสดุเข้าสโตร์ และเชื่อมต่อบัญชีการเงิน บริษัท อันวาแอนด์โค จำกัด
              </p>
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="pt-2.5 flex flex-wrap items-center gap-1.5 sm:gap-3">
          {purchasingNavGroups.map((group, gIdx) => (
            <div key={gIdx} className="flex flex-wrap items-center gap-1 sm:gap-1.5">
              {group.items.map((t) => {
                const Icon = t.icon
                const active = isItemActive(t)
                const countBadge = t.badgeKey ? counts[t.badgeKey] : undefined

                return (
                  <Link
                    key={t.to}
                    to={t.to}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer border shadow-2xs ${
                      active
                        ? 'bg-emerald-600 text-white font-bold shadow-sm border-emerald-500 ring-2 ring-emerald-500/20'
                        : 'border-slate-700/80 bg-slate-900/60 text-slate-300 hover:bg-slate-800 hover:text-white hover:border-slate-600'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{t.label}</span>
                    {countBadge !== undefined && countBadge > 0 && (
                      <span
                        className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold font-mono shadow-xs ${
                          t.badgeHighlight
                            ? 'bg-rose-500 text-white animate-pulse'
                            : active
                            ? 'bg-white/20 text-white'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {countBadge}
                      </span>
                    )}
                  </Link>
                )
              })}
              {gIdx < purchasingNavGroups.length - 1 && (
                <div className="hidden sm:block h-4 w-px bg-slate-700/80 mx-1" />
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
