import { useState } from 'react'
import { Outlet } from 'react-router-dom'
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
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { createDefaultAccountingDateFilter } from '../../lib/accountingDateFilter'

const accountingNavGroups = [
  {
    items: [
      {
        to: '/accounting/journals',
        label: 'สมุดรายวัน',
        icon: BookOpen,
      },
      {
        to: '/accounting/dashboard',
        label: 'ศูนย์รวมบัญชี (Fleet / ประกันผลงาน)',
        icon: ShieldCheck,
      },
    ],
  },
  {
    items: [
      {
        to: '/accounting/ar-aging',
        label: 'ลูกหนี้ (AR)',
        icon: Users,
      },
      {
        to: '/accounting/ap-aging',
        label: 'เจ้าหนี้ (AP)',
        icon: Building2,
      },
      {
        to: '/accounting/tax-reports',
        label: 'ระบบภาษี (ภ.พ.30 / WHT)',
        icon: Percent,
      },
    ],
  },
  {
    items: [
      {
        to: '/accounting/chart-of-accounts',
        label: 'ผังบัญชี',
        icon: FileText,
      },
      {
        to: '/accounting/account-settings',
        label: 'ตั้งค่าบัญชี',
        icon: Settings,
        roles: ['admin', 'accounting'],
      },
    ],
  },
]

export default function AccountingLayout() {
  const [dateFilter, setDateFilter] = useState(createDefaultAccountingDateFilter)
  const { profile } = useAuth()

  const visibleItems = accountingNavGroups
    .flatMap((g) => g.items)
    .filter((t) => !t.roles || t.roles.includes(profile?.role))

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
