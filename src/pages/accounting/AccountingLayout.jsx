import { useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import ModuleTabsBar from '../../components/common/ModuleTabsBar'
import {
  BookOpen,
  Users,
  Building2,
  Percent,
  Receipt,
  FileText,
  ShieldCheck,
  Settings,
  History,
  Lock,
} from 'lucide-react'
import { createDefaultAccountingDateFilter } from '../../lib/accountingDateFilter'
import { NAV_ITEMS } from '../../lib/roles'

// Two sidebar modules share this layout (same /accounting URLs): each shows only its own tabs.
const accountingTabs = [
  { to: '/accounting/journals', label: 'สมุดรายวัน', icon: BookOpen },
  { to: '/accounting/tax-reports', label: 'ระบบภาษี (ภ.พ.30 / WHT)', icon: Percent },
  { to: '/accounting/po-tax-filing', label: 'ยื่นภาษีซื้อจาก PO', icon: Receipt },
  { to: '/accounting/chart-of-accounts', label: 'ผังบัญชี', icon: FileText },
  { to: '/accounting/account-settings', label: 'ตั้งค่าบัญชี', icon: Settings },
  { to: '/accounting/audit-log', label: 'ประวัติการแก้ไข', icon: History },
  { to: '/accounting/period-lock', label: 'ล็อกงวดบัญชี', icon: Lock },
]

const reportTabs = [
  { to: '/accounting/ar-aging', label: 'ลูกหนี้ (AR)', icon: Users },
  { to: '/accounting/ap-aging', label: 'เจ้าหนี้ (AP)', icon: Building2 },
  { to: '/accounting/ap-by-po', label: 'เจ้าหนี้ตาม PO', icon: Building2 },
  { to: '/accounting/job-cost-report', label: 'ต้นทุนงาน (รายเดือน)', icon: FileText },
  { to: '/accounting/job-cost-sheet', label: 'รายงานสรุปโครงการ', icon: FileText },
]

const siteWorkTabs = [
  { to: '/accounting/dashboard', label: 'ศูนย์รวม (Fleet / ประกันผลงาน)', icon: ShieldCheck },
  { to: '/accounting/daily-labor', label: 'ค่าแรงรายวัน', icon: Users },
  { to: '/accounting/fleet-card', label: 'ฟีดการ์ด (ค่าน้ำมัน)', icon: Receipt },
  { to: '/accounting/retention', label: 'ค่าประกันงาน', icon: ShieldCheck },
  { to: '/accounting/site-allocation', label: 'ลงหน้างาน & ปันส่วน', icon: Building2 },
]

const sectionPaths = (key) => NAV_ITEMS.find((i) => i.path === key).children.map((c) => c.path)
const TAB_SETS = [
  [sectionPaths('/finance-reports'), reportTabs],
  [sectionPaths('/site-work'), siteWorkTabs],
]

/** Tabs of the sidebar module that owns this page. */
function accountingTabsFor(pathname = '') {
  const hit = TAB_SETS.find(([paths]) => paths.some((p) => pathname === p || pathname.startsWith(`${p}/`)))
  return hit ? hit[1] : accountingTabs
}

export default function AccountingLayout() {
  const [dateFilter, setDateFilter] = useState(createDefaultAccountingDateFilter)

  const { pathname } = useLocation()
  const visibleItems = accountingTabsFor(pathname)

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      <ModuleTabsBar attached accent="amber" items={visibleItems} />

      {/* Main Page Content */}
      <div>
        <Outlet context={{ dateFilter, setDateFilter }} />
      </div>
    </div>
  )
}
