import { useEffect, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { STORE_TABS } from '../../lib/roles'
import { can } from '../../lib/permissions'
import { Outlet, useLocation, Link } from 'react-router-dom'
import ModuleTabsBar from '../../components/common/ModuleTabsBar'
import AlertBanner from '../../components/common/AlertBanner'
import { supabase } from '../../lib/supabase'
import { getPoDueStatus } from '../../lib/poDueStatus'
import {
  Package,
  Layers,
  ArrowDownToLine,
  ArrowUpFromLine,
  History,
  RotateCcw,
} from 'lucide-react'

const STORE_ICONS = {
  '/store': Package,
  '/store/items': Layers,
  '/store/receipts': ArrowDownToLine,
  '/store/issue/new': ArrowUpFromLine,
  '/store/adjust': RotateCcw,
  '/store/issues': History,
}

export default function StoreLayout() {
  const location = useLocation()
  const { profile } = useAuth()
  const [pendingPoCount, setPendingPoCount] = useState(0)
  const [nextPo, setNextPo] = useState(null) // the awaited PO due first
  const [pendingIssueCount, setPendingIssueCount] = useState(0)

  useEffect(() => {
    const fetchPendingCounts = () => {
      Promise.all([
        supabase
          .from('purchase_orders')
          .select('id, po_no, status, expected_delivery_date, custom_vendor_name, vendors(vendor_name)', { count: 'exact' })
          .in('status', ['open', 'partial', 'pending_receipt'])
          .order('expected_delivery_date', { ascending: true, nullsFirst: false })
          .limit(1),
        supabase
          .from('stock_issues')
          .select('id', { count: 'exact', head: true })
          .eq('approval_status', 'รออนุมัติ')
          .then((r) => (r.error ? { count: 0 } : r)),
      ]).then(([poRes, issRes]) => {
        setPendingPoCount(poRes.count || 0)
        setNextPo(poRes.data?.[0] || null)
        setPendingIssueCount(issRes.count || 0)
      })
    }

    fetchPendingCounts()
    window.addEventListener('store-issues-updated', fetchPendingCounts)
    return () => window.removeEventListener('store-issues-updated', fetchPendingCounts)
  }, [location.pathname])

  const onReceiving = location.pathname === '/store/receipts' && new URLSearchParams(location.search).get('tab') === 'pending'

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
    badgeHighlight: t.path === '/store/receipts',
  }))

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      <ModuleTabsBar attached accent="amber" items={flatItems} />

      {/* พัสดุที่สั่งแล้วรอรับเข้า (ในแท็บตรวจรับเห็นรายการอยู่แล้ว) */}
      {pendingPoCount > 0 && !onReceiving && (
        <AlertBanner
          tone="sky"
          title={`พัสดุรอรับเข้าสโตร์ ${pendingPoCount} ใบสั่งซื้อ`}
          detail={nextPo && `ถึงกำหนดก่อน ${nextPo.po_no} ${nextPo.custom_vendor_name || nextPo.vendors?.vendor_name || ''} (${getPoDueStatus(nextPo).label})`}
          actionLabel="ไปตรวจรับ"
          to="/store/receipts?tab=pending"
        />
      )}

      {/* Pending Issue Approval Alert Banner */}
      {pendingIssueCount > 0 && (
        <AlertBanner
          tone="amber"
          title={`ใบเบิกรออนุมัติ ${pendingIssueCount} รายการ`}
          detail="อนุมัติเพื่อตัดสต็อกและบันทึกต้นทุนเข้าโครงการ"
          actionLabel="ไปอนุมัติ"
          to="/store/issues?tab=pending"
        />
      )}

      {/* Main Page Content */ }
                < div >
                <Outlet />
      </div>
          </div>
          )
}
