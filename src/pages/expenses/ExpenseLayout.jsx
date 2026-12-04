import { useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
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
      {/* Top Sub-Navigation Bar for Expense Module */}
      <div className="sticky top-[58px] z-30 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 px-2.5 py-2 shadow-2xs backdrop-blur-md">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {expenseNavItems.map((item) => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={Boolean(item.end)}
                className={({ isActive }) => `
                  inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer shrink-0
                  ${
                    isActive
                      ? 'bg-[#1E88E5] text-white border-[#1E88E5] font-semibold shadow-2xs'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-[#1E88E5]/60 hover:bg-[#E3F2FD]/50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                  }
                `}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            )
          })}
        </div>
      </div>

      <Outlet context={{ dateFilter, setDateFilter }} />
    </div>
  )
}
