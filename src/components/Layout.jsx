import { useState, useEffect, useRef, useCallback } from 'react'
import { NavLink, Outlet, useLocation, useNavigate, useNavigationType, Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'
import { supabase } from '../lib/supabase'
import { NAV_ITEMS, ROLE_LABELS } from '../lib/roles'
import NotificationCountBadge from './common/NotificationCountBadge'
import { NAV_ICONS } from './common/moduleTabs'
import { MODULE_THEME, moduleOf } from '../lib/moduleTheme'
import {
  getLocationBreadcrumb,
  isNavChildActive,
  isNavSectionActive,
} from '../lib/navigation'
import {
  ChevronRight,
  BookOpen,
  ShoppingCart,
  ArrowLeft,
  ArrowRight,
  Home,
  FileText,
  FileSpreadsheet,
  ClipboardList,
  BellRing,
  Users,
  LayoutDashboard,
  Briefcase,
  Boxes,
  Calculator,
  UserCheck,
  History,
  LogOut,
  Sun,
  Moon,
  PanelLeftClose,
  Pin,
} from 'lucide-react'

export { getLocationBreadcrumb }

// มาตรฐาน Sidebar ชุดเดียว: ความสูง/สี/สถานะ Active-Hover-Focus ใช้ร่วมกันทุกเมนู ทุกโมดูล
const NAV_FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--sb-accent-line)]'
const NAV_ACTIVE = 'bg-[var(--sb-accent-bg)] text-[var(--sb-accent-text)]'
const NAV_IDLE = 'text-slate-300 hover:bg-white/[0.05] hover:text-[var(--sb-strong)]'
const NAV_TOP = `group flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-sm font-semibold transition-colors duration-150 cursor-pointer ${NAV_FOCUS}`
const NAV_CHILD = `group -ml-px flex h-8 items-center gap-2 rounded-r-lg border-l-2 pl-3 pr-2.5 text-sm transition-colors duration-150 ${NAV_FOCUS}`
const NAV_RAIL = `relative flex h-10 w-10 items-center justify-center rounded-xl transition-colors duration-150 cursor-pointer ${NAV_FOCUS}`
const NAV_RAIL_ACTIVE = `${NAV_ACTIVE} ring-1 ring-inset ring-[color:var(--sb-accent-ring)]`
const NAV_RAIL_IDLE = 'text-[color:var(--sb-accent-icon)] hover:bg-white/[0.06] hover:text-[var(--sb-strong)]'
const navIconCls = (active) =>
  active ? 'text-[var(--sb-accent-icon)]' : 'text-slate-400 group-hover:text-slate-200'

export default function Layout() {
  const { profile, signOut } = useAuth()
  const { theme, toggleTheme, isDark } = useTheme()
  const [open, setOpen] = useState(false)
  const [sidebarPinned, setSidebarPinned] = useState(() => {
    try {
      return localStorage.getItem('erp_sidebar_pinned_v2') !== 'false' // open by default
    } catch {
      return true
    }
  })
  const [sidebarHovered, setSidebarHovered] = useState(false)
  const isSidebarExpanded = sidebarPinned || sidebarHovered || open
  const toggleSidebarPin = () => {
    setSidebarPinned((prev) => {
      const next = !prev
      try {
        localStorage.setItem('erp_sidebar_pinned_v2', String(next))
      } catch {}
      return next
    })
  }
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

  const [incomingPoCount, setIncomingPoCount] = useState(0)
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
        setIncomingPoCount(poRes.count || 0)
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

  // เมนูแสดงแค่โมดูลหลัก ฟีเจอร์ย่อยเปิดเมื่อกดเท่านั้น และเปิดทีละโมดูล
  const [openSection, setOpenSection] = useState(null)

  // ย้ายไปโมดูลอื่นแล้ว: พับฟีเจอร์ของโมดูลเดิม
  useEffect(() => {
    setOpenSection((path) => {
      const item = NAV_ITEMS.find((i) => i.path === path)
      return item && isNavSectionActive(item, location.pathname, location.search) ? path : null
    })
  }, [location.pathname, location.search])

  const toggleSection = (path) => setOpenSection((prev) => (prev === path ? null : path))

  const getChildIcon = (subPath) => {
    const Icon = NAV_ICONS[subPath] || BookOpen
    return <Icon className="h-3.5 w-3.5 shrink-0" />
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
      case '/accounting/journals':
        return <Calculator className="h-4 w-4 shrink-0" />
      case '/finance-reports':
      case '/accounting/ar-aging':
        return <FileSpreadsheet className="h-4 w-4 shrink-0" />
      case '/site-work':
      case '/accounting/dashboard':
        return <ClipboardList className="h-4 w-4 shrink-0" />
      case '/audit-log':
        return <History className="h-4 w-4 shrink-0" />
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

  // วัดความสูงจริงของแถบนำทาง (เปลี่ยนได้เมื่อจอแคบ/ตกบรรทัด) ให้แถบแท็บ sticky ต่อพอดี ไม่มีช่องให้เนื้อหาโผล่
  const navObserver = useRef(null)
  const navBarRef = useCallback((el) => {
    navObserver.current?.disconnect()
    const root = document.documentElement
    if (!el) {
      root.style.setProperty('--erp-nav-h', '0px')
      return
    }
    const update = () => root.style.setProperty('--erp-nav-h', `${el.offsetHeight}px`)
    update()
    navObserver.current = new ResizeObserver(update)
    navObserver.current.observe(el)
  }, [])

  const handleSmartForward = () => {
    if (canGoForward) {
      navigate(1)
    }
  }

  return (
    <div className="min-h-screen md:flex bg-[#F8FAFC] dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors duration-200">
      {/* Mobile Top Header */}
      <header className="flex items-center justify-between bg-[var(--sb-bg)] px-4 py-3 text-[var(--sb-strong)] md:hidden shadow-md border-b border-slate-800">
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
            className="rounded-lg bg-white/10 p-2 text-[var(--sb-strong)] hover:bg-white/20 transition cursor-pointer"
            title={isDark ? 'เปลี่ยนเป็นธีมกลางวัน (Light Mode)' : 'เปลี่ยนเป็นธีมกลางคืน (Dark Mode)'}
          >
            {isDark ? <Sun className="h-4 w-4 text-emerald-400" /> : <Moon className="h-4 w-4 text-slate-300" />}
          </button>
          <button
            className="rounded-lg bg-white/10 px-3 py-1.5 text-sm font-semibold text-[var(--sb-strong)] hover:bg-white/20 transition cursor-pointer"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
          >
            {open ? 'ปิด' : 'เมนู'}
          </button>
        </div>
      </header>

      {/* Desktop Spacer so hovering unpinned sidebar overlays cleanly without shifting workspace */}
      <div
        className={`hidden md:block shrink-0 transition-all duration-200 ${
          sidebarPinned ? 'w-64' : 'w-[72px]'
        }`}
      />

      {/* Luxury Enterprise Sidebar (Mini-rail + Hover-to-expand + Pin toggle) */}
      <aside
        onMouseEnter={() => setSidebarHovered(true)}
        onMouseLeave={() => setSidebarHovered(false)}
        className={`${open ? 'flex flex-col' : 'hidden'} w-full bg-[var(--sb-bg)] ${
          isSidebarExpanded ? 'p-4' : 'p-2.5 items-center'
        } text-[var(--sb-strong)] md:flex md:flex-col md:fixed md:left-0 md:top-0 md:h-screen md:overflow-hidden shadow-2xl z-50 border-r border-slate-800/80 transition-all duration-200 ${
          isSidebarExpanded ? 'md:w-64' : 'md:w-[72px]'
        }`}
      >
        {/* Brand Header */}
        <div className={`mb-5 hidden pb-4 border-b border-slate-800/80 md:flex items-center ${isSidebarExpanded ? 'justify-between w-full' : 'justify-center'}`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 via-emerald-500 to-teal-700 text-white font-black text-xl shadow-lg shadow-emerald-500/25 border border-emerald-300/30">
              A
            </div>
            {isSidebarExpanded && (
              <div className="min-w-0">
                <div className="text-base font-black tracking-tight text-[var(--sb-strong)] flex items-center gap-1.5">
                  <span>anva-Co</span>
                  <span className="text-[11px] font-black text-emerald-300">
                    PRO
                  </span>
                </div>
                <div className="text-xs text-slate-400 uppercase tracking-widest font-mono truncate">
                  Construction &amp; ERP
                </div>
              </div>
            )}
          </div>
          {isSidebarExpanded && (
            <button
              type="button"
              onClick={toggleSidebarPin}
              title={sidebarPinned ? 'พับเมนูอัตโนมัติ (เปิดเมื่อวางเมาส์)' : 'ปักหมุดเปิดเมนูค้างไว้'}
              className={`rounded-lg p-1.5 transition cursor-pointer shrink-0 ${
                sidebarPinned
                  ? 'bg-[var(--sb-accent-bg)] text-[var(--sb-accent-text)] hover:bg-white/[0.08]'
                  : 'text-slate-400 hover:bg-white/10 hover:text-[var(--sb-strong)]'
              }`}
            >
              {sidebarPinned ? <PanelLeftClose className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
            </button>
          )}
        </div>

        {/* Navigation Section */}
        {isSidebarExpanded && (
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500 px-3 mb-2">
            เมนูระบบ (Navigation)
          </div>
        )}

        <nav aria-label="เมนูหลัก" className={`space-y-1 flex-1 md:min-h-0 md:overflow-y-auto py-0.5 [scrollbar-width:thin] ${isSidebarExpanded ? 'w-full' : 'w-full flex flex-col items-center'}`}>
          {items.map((i) => {
            const icon = getSectionIcon(i.path)

            if (i.children && i.children.length > 0) {
              const isSectionActive = isNavSectionActive(i, location.pathname, location.search)
              const isExpanded = openSection === i.path

              if (!isSidebarExpanded) {
                return (
                  <button
                    key={i.path}
                    data-module={MODULE_THEME[i.path]}
                    type="button"
                    onClick={() => {
                      setSidebarHovered(true)
                      setOpenSection(i.path)
                    }}
                    title={i.label}
                    aria-label={i.label}
                    className={`${NAV_RAIL} ${isSectionActive ? NAV_RAIL_ACTIVE : NAV_RAIL_IDLE}`}
                  >
                    {icon}
                    {i.path === '/hr' && pendingHrLeaveCount > 0 && (
                      <NotificationCountBadge
                        count={pendingHrLeaveCount}
                        className="absolute -top-1 -right-1 !min-w-[18px] !h-[18px] !px-1 !text-[9px]"
                      />
                    )}
                  </button>
                )
              }

              return (
                <div key={i.path} data-module={MODULE_THEME[i.path]} className="space-y-0.5">
                  {/* หัวหมวด: พับอยู่ = พื้น Active บอกว่าอยู่โมดูลนี้, กางอยู่ = ไฮไลต์เฉพาะหน้าที่อยู่จริงในเมนูย่อย */}
                  <button
                    type="button"
                    onClick={() => toggleSection(i.path)}
                    aria-expanded={isExpanded}
                    title={i.label}
                    className={`${NAV_TOP} ${!isSectionActive ? NAV_IDLE : isExpanded ? 'text-[var(--sb-strong)] hover:bg-white/[0.05]' : NAV_ACTIVE}`}
                  >
                    <span className="text-[color:var(--sb-accent-icon)]">{icon}</span>
                    <span className="truncate flex-1 text-left">{i.label}</span>
                    {i.path === '/hr' && !isExpanded && pendingHrLeaveCount > 0 && <NotificationCountBadge count={pendingHrLeaveCount} />}
                    <ChevronRight
                      aria-hidden="true"
                      className={`h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform duration-150 ${
                        isExpanded ? 'rotate-90' : ''
                      }`}
                    />
                  </button>

                  {isExpanded && (
                    <div className="ml-5 space-y-0.5 border-l border-slate-700/70 py-0.5">
                      {i.children.map((sub) => {
                        const active = isNavChildActive(sub.path, location.pathname, location.search)
                        return (
                          <Link
                            key={sub.path}
                            to={sub.path}
                            onClick={() => setOpen(false)}
                            title={sub.label}
                            aria-current={active ? 'page' : undefined}
                            className={`${NAV_CHILD} ${
                              active
                                ? `${NAV_ACTIVE} border-[var(--sb-accent-line)] font-semibold`
                                : 'border-transparent font-medium text-slate-400 hover:bg-white/[0.05] hover:text-slate-100'
                            }`}
                          >
                            <span className={navIconCls(active)}>{getChildIcon(sub.path)}</span>
                            <span className="truncate flex-1">{sub.label}</span>
                            {sub.path === '/hr?tab=leaves' && pendingHrLeaveCount > 0 && <NotificationCountBadge count={pendingHrLeaveCount} />}
                          </Link>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            }

            if (!isSidebarExpanded) {
              const badgeCount =
                i.path === '/store' ? pendingStoreCount : 0
              return (
                <NavLink
                  key={i.path}
                  data-module={MODULE_THEME[i.path]}
                  to={i.path}
                  end={i.path === '/'}
                  title={i.label}
                  aria-label={i.label}
                  className={({ isActive }) => `${NAV_RAIL} ${isActive ? NAV_RAIL_ACTIVE : NAV_RAIL_IDLE}`}
                >
                  {icon}
                  {badgeCount > 0 && (
                    <NotificationCountBadge
                      count={badgeCount}
                      className="absolute -top-1 -right-1 !min-w-[18px] !h-[18px] !px-1 !text-[9px]"
                    />
                  )}
                </NavLink>
              )
            }

            return (
              <NavLink
                  key={i.path}
                  data-module={MODULE_THEME[i.path]}
                to={i.path}
                end={i.path === '/'}
                onClick={() => setOpen(false)}
                title={i.label}
                className={({ isActive }) => `${NAV_TOP} ${isActive ? NAV_ACTIVE : NAV_IDLE}`}
              >
                {({ isActive }) => (
                  <>
                    <span className="text-[color:var(--sb-accent-icon)]">{icon}</span>
                    <span className="truncate flex-1">{i.label}</span>
                    {i.path === '/store' && pendingStoreCount > 0 && (
                      <NotificationCountBadge count={pendingStoreCount} className="ml-auto" />
                    )}
                  </>
                )}
              </NavLink>
            )
          })}
        </nav>

        {/* User Profile Card & Single Theme Switcher at Bottom */}
        {isSidebarExpanded ? (
          <div className="mt-auto pt-4 border-t border-slate-800/80 space-y-2 w-full">
            <button
              type="button"
              onClick={toggleTheme}
              className="w-full flex items-center justify-between rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] px-3 py-2 text-sm font-medium text-slate-300 transition-colors cursor-pointer"
              title="เปลี่ยนธีมหน้าจอ (กลางวัน / กลางคืน)"
            >
              <span className="flex items-center gap-2">
                {isDark ? (
                  <Sun className="h-4 w-4 text-amber-400" />
                ) : (
                  <Moon className="h-4 w-4 text-sky-400" />
                )}
                <span>{isDark ? 'โหมดกลางคืน (Dark)' : 'โหมดกลางวัน (Light)'}</span>
              </span>
              <span className="text-xs font-semibold text-slate-400">
                {isDark ? 'สว่าง' : 'มืด'}
              </span>
            </button>

            <div className="rounded-xl bg-white/[0.04] border border-white/[0.07] p-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-700 text-white font-bold text-sm uppercase">
                  {profile.full_name?.charAt(0) || 'U'}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-sm text-[var(--sb-strong)] truncate">{profile.full_name}</div>
                  <div className="text-xs text-[var(--sb-accent-icon)] font-medium truncate">{ROLE_LABELS[profile.role]}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={signOut}
                className="mt-2.5 w-full flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors cursor-pointer"
              >
                <LogOut className="h-3 w-3" />
                <span>ออกจากระบบ</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-auto pt-3 border-t border-slate-800/80 flex flex-col items-center gap-2 w-full">
            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? 'โหมดกลางวัน' : 'โหมดกลางคืน'}
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 cursor-pointer"
            >
              {isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-sky-400" />}
            </button>
            <div
              title={`${profile.full_name} (${ROLE_LABELS[profile.role]})`}
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-700 text-white font-bold text-sm uppercase"
            >
              {profile.full_name?.charAt(0) || 'U'}
            </div>
          </div>
        )}
      </aside>

      {/* Main Workspace Area */}
      <main data-module={moduleOf(location.pathname, location.search)} className="min-w-0 flex-1 p-4 md:p-6 lg:p-8 space-y-4">
        {/* Global Clean Navigation Bar (Modern ERP Design: ปุ่มกลับไป-กลับมา + Breadcrumb เรียบง่าย ไม่รกตา) */}
        {(location.pathname !== '/' || canGoBack || canGoForward || pendingIssueApprovalCount > 0 || pendingHrLeaveCount > 0 || incomingPoCount > 0) && (() => {
          const locInfo = getLocationBreadcrumb(location.pathname, location.search)
          const searchParams = new URLSearchParams(location.search)
          const fromQtId = searchParams.get('from_qt') || location.state?.fromQuotationId
          const fromQtNo = searchParams.get('from_qt_no') || location.state?.fromQuotationNo
          const isBackDisabled = !canGoBack && !fromQtId && location.pathname === '/'

          return (
            <div ref={navBarRef} className="sticky top-0 z-40 -mx-4 md:-mx-6 lg:-mx-8 -mt-4 md:-mt-6 lg:-mt-8 px-4 md:px-6 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 shadow-xs backdrop-blur-md">
              {/* เส้นสีโมดูลบาง ๆ ไล่จาง บอกว่าอยู่โมดูลไหน */}
              <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[var(--mod)] via-[var(--mod-line)] to-transparent" />
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                {/* ปุ่มย้อนกลับ / ถัดไป แบบมีกรอบและระยะห่างชัดเจน */}
                {/* กลุ่มปุ่ม ย้อนกลับ | ถัดไป | หน้าหลัก รวมเป็นแถบเดียว (Segmented) ลดกรอบซ้อน */}
                <div className="inline-flex items-stretch shrink-0 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-2xs divide-x divide-slate-200 dark:divide-slate-700">
                  <button
                    type="button"
                    onClick={handleSmartBack}
                    disabled={isBackDisabled}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-sky-50 hover:text-sky-600 dark:hover:bg-slate-700 focus-visible:outline-none focus-visible:bg-sky-50 focus-visible:text-sky-600 disabled:text-slate-300 dark:disabled:text-slate-600 disabled:bg-transparent disabled:cursor-not-allowed transition cursor-pointer"
                    title="ย้อนกลับไปหน้าก่อนหน้า"
                    aria-label="ย้อนกลับ"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">ย้อนกลับ</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSmartForward}
                    disabled={!canGoForward}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-sky-50 hover:text-sky-600 dark:hover:bg-slate-700 focus-visible:outline-none focus-visible:bg-sky-50 focus-visible:text-sky-600 disabled:text-slate-300 dark:disabled:text-slate-600 disabled:bg-transparent disabled:cursor-not-allowed transition cursor-pointer"
                    title="ไปข้างหน้า"
                    aria-label="ถัดไป"
                  >
                    <span className="hidden sm:inline">ถัดไป</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  {/* ปุ่มหน้าหลัก (แสดงเฉพาะเมื่อไม่ได้อยู่หน้า /) */}
                  {location.pathname !== '/' && (
                    <button
                      type="button"
                      onClick={() => navigate('/')}
                      className="inline-flex items-center px-2.5 py-1.5 text-slate-600 dark:text-slate-300 hover:bg-sky-50 hover:text-sky-600 dark:hover:bg-slate-700 focus-visible:outline-none focus-visible:bg-sky-50 focus-visible:text-sky-600 transition cursor-pointer"
                      title="หน้าหลักแดชบอร์ด"
                      aria-label="หน้าหลักแดชบอร์ด"
                    >
                      <Home className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="hidden sm:block h-5 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" />

                {/* เส้นทางตำแหน่งปัจจุบัน (Breadcrumb: โมดูล > หน้าปัจจุบัน เน้นเฉพาะหน้าที่อยู่) */}
                {location.pathname !== '/' ? (
                  <nav aria-label="ตำแหน่งปัจจุบัน" className="flex items-center gap-1 text-sm min-w-0">
                    {fromQtId && (
                      <>
                        <Link
                          to={`/quotations/${fromQtId}`}
                          className="inline-flex items-center gap-1 rounded-lg bg-amber-50 border border-amber-300 px-2 py-1 font-semibold text-amber-800 hover:bg-amber-100 truncate shrink-0"
                          title="กลับไปใบเสนอราคาต้นทาง"
                        >
                          <FileText className="h-3.5 w-3.5 shrink-0" />
                          <span>{fromQtNo || 'ใบเสนอราคา'}</span>
                        </Link>
                        <ChevronRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      </>
                    )}
                    <Link
                      to={locInfo.modulePath || '/'}
                      className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-semibold text-slate-500 dark:text-slate-400 hover:bg-[var(--mod-soft)] hover:text-[color:var(--mod)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--mod)] transition shrink-0 [&_svg]:text-[color:var(--mod)]"
                      title={`กลับไปหน้าโมดูล: ${locInfo.module}`}
                    >
                      {getSectionIcon(locInfo.modulePath || '/')}
                      <span>{locInfo.module}</span>
                    </Link>
                    <ChevronRight className="h-3.5 w-3.5 text-slate-300 dark:text-slate-600 shrink-0" aria-hidden="true" />
                    <span
                      aria-current="page"
                      className="inline-flex items-center font-bold text-slate-900 dark:text-slate-100 truncate"
                    >
                      {locInfo.feature}
                    </span>
                  </nav>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[color:var(--mod)]">
                    <LayoutDashboard className="h-3.5 w-3.5" />
                    <span>หน้าหลักแดชบอร์ด</span>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {pendingHrLeaveCount > 0 && (
                  <Link
                    to="/hr?tab=approvals"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 px-2.5 py-1 text-sm font-semibold text-rose-800 dark:text-rose-200 shadow-2xs transition"
                    title="มีพนักงานยื่นคำขอลา รออนุมัติ คลิกเพื่อไปตรวจสอบ"
                  >
                    <BellRing className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                    <span>รออนุมัติใบลา</span>
                    <NotificationCountBadge count={pendingHrLeaveCount} />
                  </Link>
                )}
                {incomingPoCount > 0 && (
                  <Link
                    to="/store/receipts?tab=pending"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 px-2.5 py-1 text-sm font-semibold text-sky-800 dark:text-sky-200 shadow-2xs transition"
                    title="มีใบสั่งซื้อรอรับของ คลิกเพื่อไปตรวจรับ"
                  >
                    <BellRing className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                    <span>รอรับของ</span>
                    <NotificationCountBadge count={incomingPoCount} />
                  </Link>
                )}
                {pendingIssueApprovalCount > 0 && (
                  <Link
                    to="/store/issues?tab=pending"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 px-2.5 py-1 text-sm font-semibold text-rose-800 dark:text-rose-200 shadow-2xs transition"
                    title="มีใบเบิกสินค้าจากคลังรออนุมัติ คลิกเพื่อไปตรวจสอบ"
                  >
                    <BellRing className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                    <span>รออนุมัติเบิกสโตร์</span>
                    <NotificationCountBadge count={pendingIssueApprovalCount} />
                  </Link>
                )}
                {fromQtId && (
                  <Link
                    to={`/quotations/${fromQtId}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300 transition"
                    title="กลับไปยังใบเสนอราคางานขายต้นทาง"
                  >
                    <ArrowLeft className="h-3 w-3" />
                    <span>กลับ {fromQtNo || 'ใบเสนอราคา'}</span>
                  </Link>
                )}
                <span className="text-xs font-medium text-slate-400 dark:text-slate-500 hidden sm:inline">
                  ANVA &amp; CO. ERP
                </span>
              </div>
            </div>
          )
        })()}

        {/* key ตามโมดูล (ส่วนแรกของ path): fade เมื่อข้ามโมดูลเท่านั้น ภายในโมดูลไม่ remount state ของหน้า */}
        <div key={location.pathname.split('/')[1] || 'home'} className="erp-page-enter">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
