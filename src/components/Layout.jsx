import { useState, useEffect } from 'react'
import { NavLink, Outlet, useLocation, useNavigate, useNavigationType, Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'
import { supabase } from '../lib/supabase'
import { NAV_ITEMS, ROLE_LABELS } from '../lib/roles'
import {
  getInitialExpandedSections,
  getLocationBreadcrumb,
  isNavChildActive,
  isNavSectionActive,
} from '../lib/navigation'
import {
  ChevronDown,
  ChevronRight,
  BookOpen,
  ShoppingCart,
  ArrowLeft,
  ArrowRight,
  Home,
  FileText,
  FileSpreadsheet,
  ClipboardList,
  Workflow,
  Package,
  BellRing,
  Users,
  LayoutDashboard,
  Briefcase,
  Boxes,
  Calculator,
  UserCheck,
  Building2,
  Percent,
  CreditCard,
  Landmark,
  GitBranch,
  LogOut,
  Sun,
  Moon,
} from 'lucide-react'

export { getLocationBreadcrumb }

// เมนูแบบย่อ (จอ md ขึ้นไป): ซ่อนข้อความจนกว่าจะ hover หรือโฟกัสด้วยคีย์บอร์ด โดยไม่ขยับตำแหน่งไอคอน
const RAIL_TEXT =
  'whitespace-nowrap md:opacity-0 md:group-hover:opacity-100 md:group-has-[:focus-visible]:opacity-100'

export default function Layout() {
  const { profile, signOut } = useAuth()
  const { theme, toggleTheme, isDark } = useTheme()
  const [open, setOpen] = useState(false)
  const [pendingStoreCount, setPendingStoreCount] = useState(0)
  const location = useLocation()
  const navigate = useNavigate()
  const navigationType = useNavigationType()
  const items = NAV_ITEMS.filter((i) => i.roles.includes(profile.role))

  // ติดตามลำดับ History เพื่อให้ปุ่ม "ย้อนกลับ / ถัดไป" (กลับไป-กลับมา) ทำงานแม่นยำทั้งระบบ
  const currentHistIdx = window.history.state?.idx ?? 0
  const [maxHistIdx, setMaxHistIdx] = useState(currentHistIdx)

  useEffect(() => {
    const idx = window.history.state?.idx ?? 0
    if (navigationType === 'PUSH') {
      setMaxHistIdx(idx)
    } else {
      setMaxHistIdx((prev) => Math.max(prev, idx))
    }
  }, [location.key, navigationType])

  const canGoBack = currentHistIdx > 0
  const canGoForward = currentHistIdx < maxHistIdx

  const [pendingIssueApprovalCount, setPendingIssueApprovalCount] = useState(0)
  const [pendingHrLeaveCount, setPendingHrLeaveCount] = useState(0)

  // ดึงจำนวนใบสั่งซื้อที่รอตรวจรับ + ใบเบิกที่รออนุมัติ + ใบลา HR เพื่อแสดง Badge แจ้งเตือน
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
        supabase
          .from('leave_requests')
          .select('id', { count: 'exact', head: true })
          .in('status', ['pending', 'manager_approved'])
          .then((r) => (r.error ? { count: 0 } : r)),
      ]).then(([poRes, issRes, levRes]) => {
        const issCount = issRes.count || 0
        setPendingIssueApprovalCount(issCount)
        setPendingStoreCount((poRes.count || 0) + issCount)
        setPendingHrLeaveCount(levRes.count || 0)
      })
    }

    fetchPendingCounts()
    window.addEventListener('store-issues-updated', fetchPendingCounts)
    window.addEventListener('hr-leaves-updated', fetchPendingCounts)
    return () => {
      window.removeEventListener('store-issues-updated', fetchPendingCounts)
      window.removeEventListener('hr-leaves-updated', fetchPendingCounts)
    }
  }, [location.pathname])

  const [expandedSections, setExpandedSections] = useState(() =>
    getInitialExpandedSections(NAV_ITEMS, location.pathname, location.search)
  )

  useEffect(() => {
    setExpandedSections((prev) => {
      const next = { ...prev }
      for (const item of NAV_ITEMS) {
        if (item.children?.length && isNavSectionActive(item, location.pathname, location.search)) {
          next[item.path] = true
        }
      }
      return next
    })
  }, [location.pathname, location.search])

  const toggleSection = (path) => {
    setExpandedSections((prev) => ({
      ...prev,
      [path]: !prev[path],
    }))
  }

  const getChildIcon = (subPath) => {
    if (subPath === '/quotations') return <FileText className="h-3.5 w-3.5 shrink-0" />
    if (subPath === '/boq') return <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
    if (subPath.includes('role=customer')) return <Users className="h-3.5 w-3.5 shrink-0" />
    if (subPath.includes('role=vendor')) return <Building2 className="h-3.5 w-3.5 shrink-0" />
    if (subPath.includes('tab=pipeline')) return <Workflow className="h-3.5 w-3.5 shrink-0" />
    if (subPath.includes('tab=pr')) return <ClipboardList className="h-3.5 w-3.5 shrink-0" />
    if (subPath.includes('tab=po')) return <ShoppingCart className="h-3.5 w-3.5 shrink-0" />
    if (subPath.includes('tab=receipts')) return <Package className="h-3.5 w-3.5 shrink-0" />
    if (subPath === '/expenses') return <LayoutDashboard className="h-3.5 w-3.5 shrink-0" />
    if (subPath === '/expenses/withholding-tax') return <Percent className="h-3.5 w-3.5 shrink-0" />
    if (subPath === '/expenses/payment-prep') return <CreditCard className="h-3.5 w-3.5 shrink-0" />
    if (subPath === '/expenses/assets') return <Landmark className="h-3.5 w-3.5 shrink-0" />
    if (subPath.startsWith('/accounting')) return <Calculator className="h-3.5 w-3.5 shrink-0" />
    return <BookOpen className="h-3.5 w-3.5 shrink-0" />
  }

  const getSectionIcon = (path) => {
    switch (path) {
      case '/':
        return <LayoutDashboard className="h-4 w-4 shrink-0" />
      case '/projects':
        return <Briefcase className="h-4 w-4 shrink-0" />
      case '/quotations':
        return <FileText className="h-4 w-4 shrink-0" />
      case '/purchasing':
        return <ShoppingCart className="h-4 w-4 shrink-0" />
      case '/contacts':
        return <Users className="h-4 w-4 shrink-0" />
      case '/store':
        return <Boxes className="h-4 w-4 shrink-0" />
      case '/accounting':
        return <Calculator className="h-4 w-4 shrink-0" />
      case '/hr':
        return <UserCheck className="h-4 w-4 shrink-0" />
      default:
        return <BookOpen className="h-4 w-4 shrink-0" />
    }
  }

  const handleSmartBack = () => {
    if (canGoBack) {
      navigate(-1)
      return
    }
    const searchParams = new URLSearchParams(location.search)
    const fromQt = searchParams.get('from_qt')
    if (fromQt) {
      navigate(`/quotations/${fromQt}`)
      return
    }
    if (location.state?.fromQuotationId) {
      navigate(`/quotations/${location.state.fromQuotationId}`)
      return
    }
    const locInfo = getLocationBreadcrumb(location.pathname, location.search)
    navigate(locInfo.modulePath || '/')
  }

  const handleSmartForward = () => {
    if (canGoForward) {
      navigate(1)
    }
  }

  return (
    <div className="min-h-screen md:flex bg-[#F8FAFC] dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 transition-colors duration-200">
      {/* Mobile Top Header */}
      <header className="flex items-center justify-between bg-[#0B111E] px-4 py-3 text-white md:hidden shadow-md border-b border-slate-800">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-400 via-emerald-500 to-teal-700 text-white font-black text-sm shadow-md">
            A
          </div>
          <span className="font-bold tracking-wide text-sm">anva-Co ERP</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleTheme}
            className="rounded-lg bg-white/10 p-2 text-white hover:bg-white/20 transition cursor-pointer"
            title={isDark ? 'เปลี่ยนเป็นธีมกลางวัน (Light Mode)' : 'เปลี่ยนเป็นธีมกลางคืน (Dark Mode)'}
          >
            {isDark ? <Sun className="h-4 w-4 text-emerald-400" /> : <Moon className="h-4 w-4 text-slate-300" />}
          </button>
          <button
            className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20 transition cursor-pointer"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
          >
            {open ? 'ปิด' : 'เมนู'}
          </button>
        </div>
      </header>

      {/* Luxury Enterprise Sidebar */}
      {/* กล่องนี้จองที่ 72px ให้เนื้อหา ส่วน aside กางทับเนื้อหาได้ (z สูงกว่าแถบ breadcrumb แต่ต่ำกว่า modal) */}
      <div className="md:w-[72px] md:shrink-0 md:sticky md:top-0 md:h-screen md:z-[45] print:hidden">
      <aside
        className={`${open ? 'block' : 'hidden'} group w-full bg-[#0B111E] p-4 text-white md:flex md:flex-col md:w-[72px] md:hover:w-64 md:has-[:focus-visible]:w-64 md:transition-[width] md:duration-200 motion-reduce:transition-none md:h-screen md:overflow-y-auto md:overflow-x-hidden md:[scrollbar-width:none] md:hover:[scrollbar-width:auto] md:has-[:focus-visible]:[scrollbar-width:auto] shadow-xl border-r border-slate-800/80`}
      >
        {/* Brand Header */}
        <div className="mb-6 hidden pb-4 border-b border-slate-800/80 md:block">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 via-emerald-500 to-teal-700 text-white font-black text-xl shadow-lg shadow-emerald-500/25 border border-emerald-300/30">
              A
            </div>
            <div className={RAIL_TEXT}>
              <div className="text-base font-black tracking-tight text-white flex items-center gap-1.5">
                <span>anva-Co</span>
                <span className="text-[9px] font-black bg-gradient-to-r from-emerald-400/20 to-emerald-500/30 text-emerald-300 border border-emerald-400/30 px-1.5 py-0.2 rounded tracking-widest">
                  PRO
                </span>
              </div>
              <div className="text-[10px] text-slate-400 uppercase tracking-widest font-mono">
                Construction & ERP
              </div>
            </div>
          </div>
        </div>

        {/* Navigation Section */}
        <div className={`text-[10px] font-bold uppercase tracking-wider text-slate-500 px-3 mb-2 shrink-0 overflow-hidden ${RAIL_TEXT}`}>
          เมนูระบบ (Navigation)
        </div>

        <nav className="space-y-1 flex-1">
          {items.map((i) => {
            const icon = getSectionIcon(i.path)

            if (i.children && i.children.length > 0) {
              const isSectionActive = isNavSectionActive(i, location.pathname, location.search)
              const isExpanded = expandedSections[i.path] ?? isSectionActive

              return (
                <div key={i.path} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => toggleSection(i.path)}
                    aria-expanded={isExpanded}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold transition-colors duration-150 cursor-pointer ${
                      isSectionActive
                        ? 'bg-white/[0.07] text-white'
                        : 'text-slate-300 hover:bg-white/[0.04] hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className={isSectionActive ? 'text-emerald-400' : 'text-slate-400'}>
                        {icon}
                      </span>
                      <span className={`truncate ${RAIL_TEXT}`}>{i.label}</span>
                    </span>
                    {isExpanded ? (
                      <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-slate-400 ${RAIL_TEXT}`} />
                    ) : (
                      <ChevronRight className={`h-3.5 w-3.5 shrink-0 text-slate-400 ${RAIL_TEXT}`} />
                    )}
                  </button>

                  {isExpanded && (
                    <div className="ml-3.5 pl-2 py-0.5 space-y-0.5 border-l border-slate-800 md:ml-0 md:pl-0 md:border-l-0 md:group-hover:ml-3.5 md:group-hover:pl-2 md:group-hover:border-l md:group-has-[:focus-visible]:ml-3.5 md:group-has-[:focus-visible]:pl-2 md:group-has-[:focus-visible]:border-l">
                      {i.children.map((sub) => {
                        const active = isNavChildActive(sub.path, location.pathname, location.search)
                        return (
                          <NavLink
                            key={sub.path}
                            to={sub.path}
                            onClick={() => setOpen(false)}
                            className={`flex items-center gap-2 rounded-r-lg px-2.5 py-1.5 md:px-3 md:group-hover:px-2.5 md:group-has-[:focus-visible]:px-2.5 text-xs transition-colors duration-150 border-l-2 ${
                              active
                                ? 'bg-emerald-500/15 text-emerald-300 font-semibold border-emerald-400'
                                : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04] border-transparent font-medium'
                            }`}
                          >
                            <span className={active ? 'text-emerald-400' : 'text-slate-500'}>
                              {getChildIcon(sub.path)}
                            </span>
                            <span className={`truncate ${RAIL_TEXT}`}>{sub.label}</span>
                          </NavLink>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            }

            return (
              <NavLink
                key={i.path}
                to={i.path}
                end={i.path === '/'}
                onClick={() => setOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 rounded-r-xl px-3 py-2 text-xs font-semibold transition-colors duration-150 border-l-2 ${
                    isActive
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400'
                      : 'text-slate-300 hover:bg-white/[0.04] hover:text-white border-transparent'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span className={`relative ${isActive ? 'text-emerald-400' : 'text-slate-400'}`}>
                      {icon}
                      {i.path === '/store' && pendingStoreCount > 0 && (
                        <span className="absolute -right-1 -top-1 hidden h-2 w-2 rounded-full bg-rose-500 md:block md:group-hover:hidden md:group-has-[:focus-visible]:hidden" />
                      )}
                    </span>
                    <span className={`truncate ${RAIL_TEXT}`}>{i.label}</span>
                    {i.path === '/store' && pendingStoreCount > 0 && (
                      <span className={`ml-auto rounded-full bg-rose-500 text-white px-2 py-0.5 text-[10px] font-black tabular-nums shadow-sm ${RAIL_TEXT}`}>
                        {pendingStoreCount}
                      </span>
                    )}
                    {i.path === '/hr' && pendingHrLeaveCount > 0 && (
                      <span className="ml-auto rounded-full bg-purple-500 text-white px-2 py-0.5 text-[10px] font-black tabular-nums shadow-sm">
                        {pendingHrLeaveCount}
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            )
          })}
        </nav>

        {/* User Profile Card & Single Theme Switcher at Bottom */}
        <div className="mt-auto pt-4 border-t border-slate-800/80 space-y-2">
          <button
            type="button"
            onClick={toggleTheme}
            className="w-full flex items-center justify-between rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] px-3 py-2 text-xs font-medium text-slate-300 transition-colors cursor-pointer whitespace-nowrap"
            title="เปลี่ยนธีมหน้าจอ (กลางวัน / กลางคืน)"
          >
            <span className="flex items-center gap-2">
              {isDark ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-sky-400" />
              )}
              <span className={RAIL_TEXT}>{isDark ? 'โหมดกลางคืน (Dark)' : 'โหมดกลางวัน (Light)'}</span>
            </span>
            <span className={`text-[10px] font-semibold text-slate-400 ${RAIL_TEXT}`}>
              {isDark ? 'สว่าง' : 'มืด'}
            </span>
          </button>

          <div className="rounded-xl bg-white/[0.04] border border-white/[0.07] p-3 md:px-[3px] md:group-hover:px-3 md:group-has-[:focus-visible]:px-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-700 text-white font-bold text-xs uppercase">
                {profile.full_name?.charAt(0) || 'U'}
              </div>
              <div className={`min-w-0 flex-1 ${RAIL_TEXT}`}>
                <div className="font-semibold text-xs text-white truncate">{profile.full_name}</div>
                <div className="text-[10px] text-emerald-400/90 font-medium truncate">{ROLE_LABELS[profile.role]}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={signOut}
              className="mt-2.5 w-full flex items-center justify-center md:justify-start md:px-2.5 gap-1.5 rounded-lg py-1.5 text-[11px] font-semibold text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors cursor-pointer"
            >
              <LogOut className="h-3 w-3 shrink-0" />
              <span className={RAIL_TEXT}>ออกจากระบบ</span>
            </button>
          </div>
        </div>
      </aside>
      </div>

      {/* Main Workspace Area */}
      <main className="min-w-0 flex-1 p-4 md:p-6 lg:p-8 space-y-4">
        {/* Global Clean Navigation Bar (Modern ERP Design: ปุ่มกลับไป-กลับมา + Breadcrumb เรียบง่าย ไม่รกตา) */}
        {(location.pathname !== '/' || canGoBack || canGoForward || pendingIssueApprovalCount > 0 || pendingHrLeaveCount > 0) && (() => {
          const locInfo = getLocationBreadcrumb(location.pathname, location.search)
          const searchParams = new URLSearchParams(location.search)
          const fromQtId = searchParams.get('from_qt') || location.state?.fromQuotationId
          const fromQtNo = searchParams.get('from_qt_no') || location.state?.fromQuotationNo
          const isBackDisabled = !canGoBack && !fromQtId && location.pathname === '/'

          return (
            <div className="sticky top-2 z-40 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 px-3.5 py-2 shadow-xs backdrop-blur-md">
              <div className="flex items-center gap-2.5 min-w-0">
                {/* กลุ่มปุ่มกลับไป-กลับมา (Segmented Back / Forward) */}
                <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800 overflow-hidden divide-x divide-slate-200 dark:divide-slate-700 shrink-0">
                  <button
                    type="button"
                    onClick={handleSmartBack}
                    disabled={isBackDisabled}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700/70 disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
                    title="ย้อนกลับไปหน้าก่อนหน้า"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">ย้อนกลับ</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSmartForward}
                    disabled={!canGoForward}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700/70 disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
                    title="ไปข้างหน้า"
                  >
                    <span className="hidden sm:inline">ถัดไป</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* ปุ่มหน้าหลัก (แสดงเฉพาะเมื่อไม่ได้อยู่หน้า /) */}
                {location.pathname !== '/' && (
                  <button
                    type="button"
                    onClick={() => navigate('/')}
                    className="inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 p-1.5 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition cursor-pointer shrink-0"
                    title="หน้าหลักแดชบอร์ด"
                  >
                    <Home className="h-3.5 w-3.5" />
                  </button>
                )}

                {/* เส้นทางตำแหน่งปัจจุบัน (Clean Breadcrumb) */}
                {location.pathname !== '/' ? (
                  <div className="flex items-center gap-1.5 text-xs min-w-0 truncate">
                    {fromQtId && (
                      <>
                        <Link
                          to={`/quotations/${fromQtId}`}
                          className="font-semibold text-amber-700 dark:text-amber-400 hover:underline truncate shrink-0"
                          title="กลับไปใบเสนอราคาต้นทาง"
                        >
                          {fromQtNo || 'ใบเสนอราคา'}
                        </Link>
                        <ChevronRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      </>
                    )}
                    <Link
                      to={locInfo.modulePath || '/'}
                      className="inline-flex items-center rounded-md bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 px-2 py-0.5 font-semibold text-[#1E88E5] dark:text-sky-300 hover:bg-sky-100 transition shrink-0"
                      title={`โมดูล: ${locInfo.module}`}
                    >
                      {locInfo.module}
                    </Link>
                    <ChevronRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {locInfo.feature}
                    </span>
                  </div>
                ) : (
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    หน้าหลักแดชบอร์ด
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {pendingHrLeaveCount > 0 && (
                  <Link
                    to="/hr?tab=approvals"
                    className="inline-flex items-center gap-1.5 rounded-full bg-purple-600 hover:bg-purple-700 px-3 py-1 text-xs font-bold text-white shadow-sm ring-2 ring-purple-400/50 transition"
                    title="มีพนักงานยื่นคำขอลา รออนุมัติ คลิกเพื่อไปตรวจสอบ"
                  >
                    <span className="relative flex h-2 w-2 shrink-0">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-white" />
                    </span>
                    <BellRing className="h-3.5 w-3.5 shrink-0" />
                    <span>รออนุมัติใบลา {pendingHrLeaveCount} รายการ</span>
                  </Link>
                )}
                {pendingIssueApprovalCount > 0 && (
                  <Link
                    to="/store/issues?tab=pending"
                    className="inline-flex items-center gap-1.5 rounded-full bg-amber-500 hover:bg-amber-600 px-3 py-1 text-xs font-bold text-slate-950 shadow-sm ring-2 ring-amber-400/50 transition"
                    title="มีใบเบิกสินค้าจากคลังรออนุมัติ คลิกเพื่อไปตรวจสอบ"
                  >
                    <span className="relative flex h-2 w-2 shrink-0">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-slate-950 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-slate-950" />
                    </span>
                    <BellRing className="h-3.5 w-3.5 shrink-0" />
                    <span>รออนุมัติเบิกสโตร์ {pendingIssueApprovalCount} รายการ</span>
                  </Link>
                )}
                {fromQtId && (
                  <Link
                    to={`/quotations/${fromQtId}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300 transition"
                    title="กลับไปยังใบเสนอราคางานขายต้นทาง"
                  >
                    <ArrowLeft className="h-3 w-3" />
                    <span>กลับ {fromQtNo || 'ใบเสนอราคา'}</span>
                  </Link>
                )}
                <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500 hidden sm:inline">
                  ANVA &amp; CO. ERP
                </span>
              </div>
            </div>
          )
        })()}

        <Outlet />
      </main>
    </div>
  )
}
