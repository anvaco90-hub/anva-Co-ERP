import { useState } from 'react'
import { Outlet } from 'react-router-dom'
import ModuleTabsBar from '../../components/common/ModuleTabsBar'
import {
  LayoutDashboard,
  Receipt,
  Wallet,
  Percent,
  CreditCard,
  Landmark,
  Users,
  GitBranch,
} from 'lucide-react'
import { createDefaultAccountingDateFilter } from '../../lib/accountingDateFilter'

const expenseNavItems = [
  { to: '/expenses', label: 'แดชบอร์ดสรุปผล', icon: LayoutDashboard, end: true },
  { to: '/accounting/expenses', label: 'ค่าใช้จ่าย (EXP)', icon: Receipt },
  { to: '/accounting/internal-expenses', label: 'ค่าใช้จ่ายสำนักงาน (OPEX)', icon: Wallet },
  { to: '/expenses/withholding-tax', label: 'หัก ณ ที่จ่าย (WT)', icon: Percent },
  { to: '/expenses/payment-prep', label: 'เตรียมจ่ายเงิน (PAY)', icon: CreditCard },
  { to: '/expenses/assets', label: 'จัดการสินทรัพย์', icon: Landmark },
]

export default function ExpenseLayout() {
  const [dateFilter, setDateFilter] = useState(createDefaultAccountingDateFilter)

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      <ModuleTabsBar attached accent="sky" items={expenseNavItems} />

      <Outlet context={{ dateFilter, setDateFilter }} />
    </div>
  )
}
