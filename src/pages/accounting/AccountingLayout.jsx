import { useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import {
  BookOpen,
  Users,
  Building2,
  Percent,
  Receipt,
  FileText,
  Wallet,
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
        to: '/accounting/job-cost-report',
        label: 'ต้นทุนงาน (รายเดือน)',
        icon: FileText,
      },
    ],
  },
  {
    items: [
      {
        to: '/accounting/expenses',
        label: 'ค่าใช้จ่าย & สำรองจ่าย',
        icon: Receipt,
      },
      {
        to: '/accounting/internal-expenses',
        label: 'ค่าใช้จ่ายสำนักงาน (OPEX)',
        icon: Wallet,
      },
      {
        to: '/accounting/withholding-tax',
        label: 'หัก ณ ที่จ่าย (WT)',
        icon: Percent,
      },
      {
        to: '/accounting/payment-prep',
        label: 'เตรียมจ่ายเงิน (PAY)',
        icon: Receipt,
      },
      {
        to: '/accounting/assets',
        label: 'สินทรัพย์ถาวร',
        icon: Building2,
      },
      {
        to: '/accounting/tax-reports',
        label: 'ระบบภาษี',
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
      {
        to: '/accounting/dashboard',
        label: 'Fleet & ประกันผลงาน',
        icon: ShieldCheck,
      },
    ],
  },
]

export default function AccountingLayout() {
  const [dateFilter, setDateFilter] = useState(createDefaultAccountingDateFilter)
  const { profile } = useAuth()

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      {/* Compact Module Navigation Bar (Modern ERP Clean Design) */}
      <div className="sticky top-[58px] z-30 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 px-2.5 py-2 shadow-2xs backdrop-blur-md">
        <div className="flex items-center gap-1 overflow-x-auto">
          {accountingNavGroups.map((group, gIdx) => (
            <div key={gIdx} className="flex items-center gap-1 shrink-0">
              {group.items.filter((t) => !t.roles || t.roles.includes(profile?.role)).map((t) => {
                const Icon = t.icon
                return (
                  <NavLink
                    key={t.to}
                    to={t.to}
                    className={({ isActive }) => `
                      inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap border transition cursor-pointer
                      ${
                        isActive
                          ? 'bg-amber-500 text-slate-950 border-amber-600 font-semibold shadow-2xs'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-amber-400 hover:bg-amber-50/40 dark:hover:bg-slate-800'
                      }
                    `}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{t.label}</span>
                  </NavLink>
                )
              })}
              {gIdx < accountingNavGroups.length - 1 && (
                <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-1 shrink-0" />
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
