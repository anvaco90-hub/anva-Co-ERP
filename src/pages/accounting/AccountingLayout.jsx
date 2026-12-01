import { useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import {
  BookOpen,
  Users,
  Building2,
  Percent,
  Receipt,
  FileText,
} from 'lucide-react'
import { createDefaultAccountingDateFilter } from '../../lib/accountingDateFilter'

const accountingNavGroups = [
  {
    items: [
      {
        to: '/accounting/journals',
        label: 'สมุดรายวัน & ตรวจสอบบัญชี',
        icon: BookOpen,
      },
    ],
  },
  {
    items: [
      {
        to: '/accounting/ar-aging',
        label: 'รายงานลูกหนี้ (AR Aging)',
        icon: Users,
      },
      {
        to: '/accounting/ap-aging',
        label: 'รายงานเจ้าหนี้ (AP Aging)',
        icon: Building2,
      },
    ],
  },
  {
    items: [
      {
        to: '/accounting/expenses',
        label: 'ค่าใช้จ่าย & เงินสำรองจ่าย',
        icon: Receipt,
      },
      {
        to: '/accounting/internal-expenses',
        label: 'ค่าใช้จ่ายภายใน (น้ำ/ไฟ/ซ่อม)',
        icon: Building2,
      },
      {
        to: '/accounting/tax-reports',
        label: 'ระบบภาษีครบวงจร',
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
    ],
  },
]

export default function AccountingLayout() {
  const [dateFilter, setDateFilter] = useState(createDefaultAccountingDateFilter)

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      {/* Compact Module Navigation Bar (Modern ERP Clean Design) */}
      <div className="sticky top-[58px] z-30 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 px-3 py-2 shadow-2xs backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {accountingNavGroups.map((group, gIdx) => (
            <div key={gIdx} className="flex flex-wrap items-center gap-1 sm:gap-1.5">
              {group.items.map((t) => {
                const Icon = t.icon
                return (
                  <NavLink
                    key={t.to}
                    to={t.to}
                    className={({ isActive }) => `
                      inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer
                      ${
                        isActive
                          ? 'bg-amber-500 text-slate-950 font-semibold shadow-2xs'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                      }
                    `}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{t.label}</span>
                  </NavLink>
                )
              })}
              {gIdx < accountingNavGroups.length - 1 && (
                <div className="hidden sm:block h-4 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" />
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Main Page Content */}
      <div>
        <Outlet context={{ dateFilter, setDateFilter }} />
      </div>
    </div>
  )
}
