import { Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import ModuleTabsBar from '../../components/common/ModuleTabsBar'
import {
  FileText,
  Receipt,
  FileCheck2,
  FileMinus2,
  Calculator,
  Users,
} from 'lucide-react'

const salesNavItems = [
  {
    to: '/quotations',
    matchPrefix: '/quotations',
    label: 'ใบเสนอราคา (QT)',
    icon: FileText,
    roles: ['admin', 'management', 'accounting', 'purchasing', 'store'],
  },
  {
    to: '/sales/billing',
    matchPrefix: '/sales/billing',
    label: 'ใบวางบิล (BL)',
    icon: Receipt,
    roles: ['admin', 'accounting', 'management'],
  },
  {
    to: '/sales/receipts',
    matchPrefix: '/sales/receipts',
    label: 'ใบกำกับภาษี/ใบเสร็จ (INV)',
    icon: FileCheck2,
    roles: ['admin', 'accounting', 'management'],
  },
  {
    to: '/sales/credit-notes',
    matchPrefix: '/sales/credit-notes',
    label: 'ใบลดหนี้ (CN)',
    icon: FileMinus2,
    roles: ['admin', 'accounting', 'management'],
  },
  {
    to: '/boq',
    matchPrefix: '/boq',
    label: 'ประมาณการโครงการ (BOQ)',
    icon: Calculator,
    roles: ['admin', 'management', 'accounting', 'purchasing', 'store'],
  },
  {
    to: '/contacts?role=customer',
    matchPrefix: '/contacts',
    label: 'ทะเบียนลูกค้า (Customers)',
    icon: Users,
    roles: ['admin', 'management', 'accounting', 'purchasing', 'store'],
  },
]

export default function SalesLayout() {
  const { profile } = useAuth()
  const location = useLocation()
  const role = profile?.role || 'admin'

  const visibleItems = salesNavItems.filter(
    (item) => !item.roles || item.roles.includes(role)
  )

  const isItemActive = (item) => {
    if (item.to.includes('?')) {
      const [p, q] = item.to.split('?')
      return location.pathname === p && location.search.includes(q)
    }
    return (
      location.pathname === item.matchPrefix ||
      location.pathname.startsWith(`${item.matchPrefix}/`)
    )
  }

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      <ModuleTabsBar
        attached
        accent="sky"
        items={visibleItems.map((item) => ({
          ...item,
          isActive: isItemActive(item),
        }))}
      />

      <Outlet />
    </div>
  )
}
