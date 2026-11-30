import { NavLink, Outlet } from 'react-router-dom'
import {
  BookOpen,
  Users,
  Building2,
  Percent,
  Receipt,
  FileText,
  Sun,
} from 'lucide-react'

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
  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      {/* 1. Header Banner สไตล์มาตรฐาน ANVA & Co. Navy Theme (ค้างด้านบนเมื่อเลื่อนจอ มาตรฐานเดียวกับ Store และ Purchasing) */}
      <div className="sticky top-[58px] z-30 rounded-2xl bg-gradient-to-r from-slate-950 via-slate-900 to-slate-800 text-white shadow-xl border border-slate-700/80 p-3.5 sm:p-4 backdrop-blur-md">
        {/* Top Brand Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-700/80 pb-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500 text-slate-950 font-black shadow-md shadow-amber-500/30 shrink-0">
              <Sun className="h-5 w-5 text-slate-950 fill-slate-950" />
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-white flex items-center gap-2">
                <span>ANVA & CO. — ระบบบัญชี การเงิน และรายงานภาษีวิศวกรรม</span>
              </h1>
              <p className="text-xs text-slate-300 font-medium mt-0.5">
                ระบบบันทึกบัญชีคู่ ตรวจสอบสมุดรายวันทั่วไป (GL) วิเคราะห์ลูกหนี้-เจ้าหนี้ ค่าใช้จ่าย และภาษี บริษัท อันวาแอนด์โค จำกัด
              </p>
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="pt-2.5 flex flex-wrap items-center gap-1.5 sm:gap-3">
          {accountingNavGroups.map((group, gIdx) => (
            <div key={gIdx} className="flex flex-wrap items-center gap-1 sm:gap-1.5">
              {group.items.map((t) => {
                const Icon = t.icon
                return (
                  <NavLink
                    key={t.to}
                    to={t.to}
                    className={({ isActive }) => `
                      inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer border shadow-2xs
                      ${
                        isActive
                          ? 'bg-amber-500 text-slate-950 font-bold shadow-sm border-amber-400 ring-2 ring-amber-500/20'
                          : 'border-slate-700/80 bg-slate-900/60 text-slate-300 hover:bg-slate-800 hover:text-white hover:border-slate-600'
                      }
                    `}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{t.label}</span>
                  </NavLink>
                )
              })}
              {gIdx < accountingNavGroups.length - 1 && (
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
