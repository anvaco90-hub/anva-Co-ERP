/**
 * Pure sidebar matching and breadcrumb helpers for Layout navigation.
 */
import { NAV_ITEMS, STORE_TABS } from './roles.js'

function matchesBasePath(basePath, pathname) {
  if (!basePath) return false
  if (basePath === '/') return pathname === '/'
  return pathname === basePath || pathname.startsWith(`${basePath}/`)
}

export function isNavChildActive(subPath, pathname = '/', search = '') {
  if (!subPath) return false

  if (subPath.includes('?')) {
    const [path, queryString] = subPath.split('?')
    const currentParams = new URLSearchParams(search)
    const targetParams = new URLSearchParams(queryString)

    if (path === '/purchasing' && targetParams.has('tab')) {
      const targetTab = targetParams.get('tab')
      if (pathname === '/purchasing') {
        const currentTab = currentParams.get('tab') || 'pipeline'
        return currentTab === targetTab
      }
      if (targetTab === 'pr') return pathname.startsWith('/purchasing/pr')
      if (targetTab === 'po') return pathname.startsWith('/purchasing/po')
      return false
    }

    if (path === '/contacts' && targetParams.get('role') === 'vendor' && pathname.startsWith('/purchasing/vendors')) {
      return true
    }

    if (pathname !== path) return false

    if (targetParams.has('role')) {
      const defaultRole = path === '/contacts' ? 'all' : null
      const currentRole = currentParams.get('role') || defaultRole
      return currentRole === targetParams.get('role')
    }

    for (const [key, val] of targetParams.entries()) {
      if (currentParams.get(key) !== val) return false
    }
    return true
  }

  if (subPath === '/expenses') {
    return pathname === '/expenses' || pathname === '/expenses/'
  }

  return matchesBasePath(subPath, pathname)
}

export function isNavSectionActive(item, pathname = '/', search = '') {
  if (!item) return false
  if (!item.matchChildrenOnly && matchesBasePath(item.path, pathname)) return true
  return (item.children || []).some((child) => isNavChildActive(child.path, pathname, search))
}

/** Sidebar module that owns this page, or undefined. */
export function getNavSection(pathname = '/', search = '') {
  return NAV_ITEMS.find((i) => i.children && isNavSectionActive(i, pathname, search))
}

// Menu page itself (not its detail/new/edit pages): same name as the sidebar and the tab.
function menuPageBreadcrumb(pathname, search) {
  const path = pathname.replace(/(.)\/$/, '$1')
  const store = STORE_TABS.find((t) => t.path === path)
  if (store) return { module: 'สโตร์', feature: store.label, modulePath: '/store' }
  const section = getNavSection(path, search)
  const child = section?.children.find((ch) => ch.path.split('?')[0] === path && isNavChildActive(ch.path, path, search))
  if (!child) return null
  return { module: section.label, feature: child.label, modulePath: section.matchChildrenOnly ? section.children[0].path : section.path }
}

export function getInitialExpandedSections(navItems = [], pathname = '/', search = '') {
  const expanded = {}
  for (const item of navItems || []) {
    if (item?.children && item.children.length > 0) {
      expanded[item.path] = isNavSectionActive(item, pathname, search)
    }
  }
  return expanded
}

const LEGACY_SALES_PATHS = {
  '/accounting/billing': '/sales/billing',
  '/accounting/tax-invoices': '/sales/receipts',
  '/accounting/credit-notes': '/sales/credit-notes',
}

/** Old /accounting BL/INV/CN URL -> new /sales URL (keeps the doc id), else null. */
export function legacySalesDocRedirect(pathname = '') {
  for (const [from, to] of Object.entries(LEGACY_SALES_PATHS)) {
    if (pathname === from || pathname.startsWith(`${from}/`)) return to + pathname.slice(from.length)
  }
  return null
}

const SALES_DOC_CRUMBS = {
  '/sales/billing': ['ใบวางบิล (BL)', 'สร้างใบวางบิล', 'รายละเอียดใบวางบิล'],
  '/sales/receipts': ['ใบกำกับภาษี/ใบเสร็จ (INV)', 'สร้างใบเสร็จ/ใบกำกับภาษี', 'รายละเอียดใบกำกับภาษี/ใบเสร็จ'],
  '/sales/credit-notes': ['ใบลดหนี้ (CN)', 'สร้างใบลดหนี้', 'รายละเอียดใบลดหนี้'],
}

export function getLocationBreadcrumb(pathname = '/', search = '') {
  const menuPage = menuPageBreadcrumb(pathname, search)
  if (menuPage) return menuPage

  for (const [base, [list, create, detail]] of Object.entries(SALES_DOC_CRUMBS)) {
    if (pathname === base || pathname.startsWith(`${base}/`)) {
      const rest = pathname.slice(base.length)
      const feature = rest === '' || rest === '/' ? list : rest.startsWith('/new') ? create : detail
      return { module: 'งานขายและเสนอราคา', feature, modulePath: '/quotations' }
    }
  }

  const params = new URLSearchParams(search)
  const tab = params.get('tab')

  if (pathname.startsWith('/purchasing/po/new')) {
    return { module: 'จัดซื้อและพัสดุ', feature: 'ออกใบสั่งซื้อ (PO)', modulePath: '/purchasing' }
  }
  if (pathname.startsWith('/purchasing/po/')) {
    return { module: 'จัดซื้อและพัสดุ', feature: 'รายละเอียดใบสั่งซื้อ (PO)', modulePath: '/purchasing' }
  }
  if (pathname.startsWith('/purchasing/pr/new')) {
    return { module: 'จัดซื้อและพัสดุ', feature: 'ออกใบขอซื้อ (PR)', modulePath: '/purchasing' }
  }
  if (pathname.startsWith('/purchasing/pr/')) {
    return { module: 'จัดซื้อและพัสดุ', feature: 'รายละเอียดใบขอซื้อ (PR)', modulePath: '/purchasing' }
  }
  if (pathname.startsWith('/purchasing/quotation')) {
    return { module: 'จัดซื้อและพัสดุ', feature: 'เปรียบเทียบใบเสนอราคาผู้ขาย', modulePath: '/purchasing' }
  }
  if (pathname.startsWith('/purchasing/vendors')) {
    return { module: 'จัดซื้อและพัสดุ', feature: 'ทะเบียนผู้ขาย (Vendors)', modulePath: '/purchasing' }
  }

  if (pathname.startsWith('/projects/new')) {
    return { module: 'โครงการ', feature: 'สร้างโครงการใหม่', modulePath: '/projects' }
  }
  if (pathname.startsWith('/projects/')) {
    return { module: 'โครงการ', feature: 'รายละเอียดโครงการ', modulePath: '/projects' }
  }
  if (pathname.startsWith('/projects')) {
    return { module: 'โครงการ', feature: 'รายการโครงการทั้งหมด', modulePath: '/projects' }
  }

  if (pathname.startsWith('/accounting/expenses/new')) {
    return { module: 'ค่าใช้จ่าย', feature: 'สร้างเอกสารค่าใช้จ่ายใหม่ (EXP)', modulePath: '/accounting/expenses' }
  }
  if (pathname.startsWith('/accounting/expenses/form')) {
    return { module: 'ค่าใช้จ่าย', feature: 'บันทึกค่าใช้จ่าย (EXP)', modulePath: '/accounting/expenses' }
  }
  if (pathname.startsWith('/accounting/expenses/list')) {
    return { module: 'ค่าใช้จ่าย', feature: 'รายการค่าใช้จ่าย (EXP)', modulePath: '/accounting/expenses' }
  }
  if (pathname.startsWith('/accounting/expenses/') && pathname !== '/accounting/expenses/') {
    return { module: 'ค่าใช้จ่าย', feature: 'รายละเอียดเอกสารค่าใช้จ่าย (EXP)', modulePath: '/accounting/expenses' }
  }
  if (pathname.startsWith('/accounting')) {
    return { module: 'บัญชีและภาษี', feature: 'ภาพรวมระบบบัญชี', modulePath: '/accounting' }
  }

  if (pathname.startsWith('/quotations/new')) {
    return { module: 'งานขายและเสนอราคา', feature: 'สร้างใบเสนอราคาใหม่', modulePath: '/quotations' }
  }
  if (pathname.startsWith('/quotations/')) {
    return { module: 'งานขายและเสนอราคา', feature: 'รายละเอียดใบเสนอราคา', modulePath: '/quotations' }
  }
  if (pathname.startsWith('/boq/new')) {
    return { module: 'งานขายและเสนอราคา', feature: 'สร้าง BOQ ใหม่', modulePath: '/quotations' }
  }
  if (pathname.startsWith('/boq/')) {
    return { module: 'งานขายและเสนอราคา', feature: 'รายละเอียด BOQ', modulePath: '/quotations' }
  }

  if (pathname.startsWith('/contacts')) {
    return { module: 'ทะเบียนคู่ค้าและลูกค้า', feature: 'รายชื่อผู้ติดต่อ', modulePath: '/contacts' }
  }

  if (pathname.startsWith('/hr')) {
    const hrTabLabels = {
      employees: 'ข้อมูลพนักงาน',
      attendance: 'ลงเวลา GPS & OT',
      leaves: 'ระบบลา',
      approvals: 'ศูนย์อนุมัติ',
      payroll: 'เงินเดือน (Payroll)',
      assets: 'ทรัพย์สินบริษัท',
      accounts: 'บัญชีผู้ใช้',
    }
    return {
      module: 'บุคลากร',
      feature: hrTabLabels[tab] || hrTabLabels.employees,
      modulePath: '/hr',
    }
  }

  if (pathname === '/') {
    return { module: 'หน้าหลัก', feature: 'แดชบอร์ดภาพรวม', modulePath: '/' }
  }

  return { module: 'ระบบบริหารงานก่อสร้าง', feature: pathname, modulePath: '/' }
}
