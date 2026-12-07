import { useEffect, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { can } from '../../lib/permissions'
import { NavLink, Outlet, useLocation, Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import {
  Package,
  Layers,
  ArrowDownToLine,
  ArrowUpFromLine,
  History,
  RotateCcw,
  ShoppingCart,
  BellRing,
  ArrowRight,
} from 'lucide-react'

const storeNavGroups = [
  {
    groupLabel: 'งานสต็อก & ทะเบียน',
    items: [
      { to: '/store', label: 'สต็อกวัสดุ', icon: Package, end: true },
      { to: '/store/items', label: 'ทะเบียน & หมวดหมู่', icon: Layers },
    ],
  },
  {
    groupLabel: 'งานรับ-เบิก-คืน พัสดุ',
    items: [
      { to: '/store/receipts', label: 'รับของเข้า', icon: ArrowDownToLine },
      { to: '/store/issue/new', label: 'เบิกของ', icon: ArrowUpFromLine, module: 'stock_issue' },
      { to: '/store/adjust', label: 'คืนของ', icon: RotateCcw, module: 'stock_master' },
      { to: '/store/issues', label: 'ประวัติเบิก-คืน', icon: History },
    ],
  },
  {
    groupLabel: 'จัดซื้อ',
    items: [
      { to: '/purchasing', label: 'ฝ่ายจัดซื้อ (PO/PR)', icon: ShoppingCart },
    ],
  },
]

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

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
          {/* Compact Module Navigation Bar (Modern ERP Clean Design) */}
          <div className="sticky top-[58px] z-30 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 px-2.5 py-2 shadow-2xs backdrop-blur-md">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              {storeNavGroups.map((group, gIdx) => (
                  <div key={gIdx} className="flex items-center gap-1 shrink-0">
                    {group.items.filter((t) => !t.module || can(profile?.role, t.module)).map((t) => {
                      const Icon = t.icon
                      return (
                        <NavLink
                          key={t.to}
                          to={t.to}
                          end={t.end}
                          className={({ isActive }) => `
                      inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer shrink-0
                      ${isActive
                                ? 'bg-amber-500 text-slate-950 font-semibold border-amber-600 shadow-2xs'
                                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:border-amber-400 hover:text-slate-900 dark:hover:text-white'
                            }
                    `}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0" />
                          <span>{t.label}</span>
                          {t.to === '/store/receipts' && pendingPoCount > 0 && (
                              <span className="rounded-full bg-rose-500 text-white px-1.5 py-0.2 text-[10px] font-bold font-mono">
                                {pendingPoCount}
                              </span>
                    )}
                          {t.to === '/store/issues' && pendingIssueCount > 0 && (
                              <span className="rounded-full bg-amber-500 text-slate-950 px-1.5 py-0.2 text-[10px] font-black font-mono">
                                {pendingIssueCount}
                              </span>
                    )}
                            </NavLink>
                          )
                          })}
                          {gIdx < storeNavGroups.length - 1 && (
                <div className="hidden sm:block h-4 w-px bg-slate-200 dark:bg-slate-700 mx-0.5 shrink-0" />
                          )}
                        </div>
                      ))}
                  </div>
                </div>

      {/* Pending Issue Approval Alert Banner */}
      {pendingIssueCount > 0 && (
        <div className="rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-white shadow-md ring-1 ring-amber-400/50">
          <div className="flex items-center gap-3 font-semibold">
            <span className="relative flex h-8 w-8 items-center justify-center rounded-lg bg-white/20 text-white shrink-0">
              <span className="animate-ping absolute inline-flex h-6 w-6 rounded-lg bg-white/40 opacity-75" />
              <BellRing className="relative h-4 w-4" />
            </span>
            <div className="space-y-0.5">
              <div className="text-sm font-bold tracking-tight">
                แจ้งเตือน: มีรายการขอเบิกสินค้าจากคลัง <span className="inline-flex items-center justify-center rounded-md bg-white px-2 py-0.5 font-mono text-sm font-extrabold text-amber-700 mx-0.5 shadow-2xs">{pendingIssueCount}</span> รายการ รออนุมัติ!
              </div>
              <div className="text-[11px] font-medium text-amber-50">
                กรุณาตรวจสอบรายการและกดอนุมัติเพื่อตัดสต็อกและบันทึกต้นทุนเข้าโครงการ
              </div>
            </div>
          </div>
          <Link
            to="/store/issues?tab=pending"
            className="inline-flex items-center gap-1.5 rounded-lg bg-white hover:bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-700 transition shadow-sm shrink-0"
          >
            <span>ไปตรวจสอบ / อนุมัติเดี๋ยวนี้</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {/* Main Page Content */ }
                < div >
                <Outlet />
      </div>
          </div>
          )
}
