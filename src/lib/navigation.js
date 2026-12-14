/**
 * Pure sidebar matching and breadcrumb helpers for Layout navigation.
 */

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
  for (const [base, [list, create, detail]] of Object.entries(SALES_DOC_CRUMBS)) {
    if (pathname === base || pathname.startsWith(`${base}/`)) {
      const rest = pathname.slice(base.length)
      const feature = rest === '' || rest === '/' ? list : rest.startsWith('/new') ? create : detail
      return { module: 'งานขายและเสนอราคา', feature, modulePath: '/quotations' }
    }
  }

  const params = new URLSearchParams(search)
  const tab = params.get('tab')
  const role = params.get('role')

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
  if (pathname.startsWith('/purchasing')) {
    if (tab === 'pr') return { module: 'จัดซื้อและพัสดุ', feature: 'ใบขอซื้อ (PR)', modulePath: '/purchasing' }
    if (tab === 'po') return { module: 'จัดซื้อและพัสดุ', feature: 'ใบสั่งซื้อ (PO)', modulePath: '/purchasing' }
    if (tab === 'receipts') return { module: 'จัดซื้อและพัสดุ', feature: 'ตรวจรับของเข้า (GR)', modulePath: '/purchasing' }
    return { module: 'จัดซื้อและพัสดุ', feature: 'ศูนย์งานจัดซื้อ (PR / PO)', modulePath: '/purchasing' }
  }

  if (pathname.startsWith('/store/receipts')) {
    return { module: 'คลังวัสดุและสโตร์', feature: 'รับของเข้า (Goods Receipts - RI)', modulePath: '/store' }
  }
  if (pathname.startsWith('/store/issue/new')) {
    return { module: 'คลังวัสดุและสโตร์', feature: 'เบิกจ่ายวัสดุ (Stock Issue)', modulePath: '/store' }
  }
  if (pathname.startsWith('/store/issues')) {
    return { module: 'คลังวัสดุและสโตร์', feature: 'ประวัติการเบิก-คืนพัสดุ (Issue & Return Logs)', modulePath: '/store' }
  }
  if (pathname.startsWith('/store/adjust')) {
    return { module: 'คลังวัสดุและสโตร์', feature: 'คืนของ & ปรับปรุงสต็อก', modulePath: '/store' }
  }
  if (pathname.startsWith('/store/items')) {
    return { module: 'คลังวัสดุและสโตร์', feature: 'ทะเบียนพัสดุ & หมวดหมู่', modulePath: '/store' }
  }
  if (pathname.startsWith('/store')) {
    return { module: 'คลังวัสดุและสโตร์', feature: 'สต็อกวัสดุวิศวกรรม', modulePath: '/store' }
  }

  if (pathname.startsWith('/projects/new')) {
    return { module: 'บริหารโครงการ', feature: 'สร้างโครงการใหม่', modulePath: '/projects' }
  }
  if (pathname.startsWith('/projects/')) {
    return { module: 'บริหารโครงการ', feature: 'รายละเอียดโครงการ', modulePath: '/projects' }
  }
  if (pathname.startsWith('/projects')) {
    return { module: 'บริหารโครงการ', feature: 'รายการโครงการทั้งหมด', modulePath: '/projects' }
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
  if (pathname.startsWith('/accounting/expenses')) {
    return { module: 'ค่าใช้จ่าย', feature: 'ค่าใช้จ่ายและเงินสำรองจ่าย', modulePath: '/accounting/expenses' }
  }
  if (pathname.startsWith('/accounting/internal-expenses')) {
    return { module: 'ค่าใช้จ่าย', feature: 'ค่าใช้จ่ายสำนักงานและดำเนินงาน (OPEX)', modulePath: '/expenses' }
  }
  if (pathname.startsWith('/accounting/ap-aging')) {
    return { module: 'รายงานการเงิน', feature: 'รายงานเจ้าหนี้ (AP Aging)', modulePath: '/accounting/ar-aging' }
  }
  if (pathname.startsWith('/accounting/ar-aging')) {
    return { module: 'รายงานการเงิน', feature: 'รายงานลูกหนี้ (AR Aging)', modulePath: '/accounting/ar-aging' }
  }
  if (pathname.startsWith('/accounting/gl') || pathname.startsWith('/accounting/journal')) {
    return { module: 'บัญชีและภาษี', feature: 'สมุดรายวันทั่วไป (GL)', modulePath: '/accounting' }
  }
  if (pathname.startsWith('/accounting/job-cost-sheet')) {
    return { module: 'รายงานการเงิน', feature: 'ต้นทุนงาน (รายโครงการ)', modulePath: '/accounting/ar-aging' }
  }
  if (pathname.startsWith('/accounting/site-allocation')) {
    return { module: 'งานหน้างาน', feature: 'ลงหน้างาน & ปันส่วนค่าใช้จ่ายออฟฟิศ', modulePath: '/accounting/dashboard' }
  }
  if (pathname.startsWith('/accounting/ap-by-po')) {
    return { module: 'รายงานการเงิน', feature: 'เจ้าหนี้ตาม PO / ผู้รับเหมา', modulePath: '/accounting/ar-aging' }
  }
  if (pathname.startsWith('/accounting/po-tax-filing')) {
    return { module: 'บัญชีและภาษี', feature: 'ยื่นภาษีซื้อจากใบ PO', modulePath: '/accounting' }
  }
  if (pathname.startsWith('/accounting/retention')) {
    return { module: 'งานหน้างาน', feature: 'ค่าประกันงาน', modulePath: '/accounting/dashboard' }
  }
  if (pathname.startsWith('/accounting/fleet-card')) {
    return { module: 'งานหน้างาน', feature: 'ฟีดการ์ด (ค่าน้ำมัน)', modulePath: '/accounting/dashboard' }
  }
  if (pathname.startsWith('/accounting/daily-labor')) {
    return { module: 'งานหน้างาน', feature: 'ค่าแรงรายวัน / ชั่วคราว', modulePath: '/accounting/dashboard' }
  }
  if (pathname.startsWith('/accounting/job-cost-report')) {
    return { module: 'รายงานการเงิน', feature: 'ต้นทุนงาน (รายเดือน)', modulePath: '/accounting/ar-aging' }
  }
  if (pathname.startsWith('/accounting/withholding-tax')) {
    return { module: 'บัญชีและภาษี', feature: 'หัก ณ ที่จ่าย (WT)', modulePath: '/accounting' }
  }
  if (pathname.startsWith('/accounting/payment-prep')) {
    return { module: 'บัญชีและภาษี', feature: 'เตรียมจ่ายเงิน (PAY)', modulePath: '/accounting' }
  }
  if (pathname.startsWith('/accounting/assets')) {
    return { module: 'บัญชีและภาษี', feature: 'สินทรัพย์ถาวรและค่าเสื่อมราคา', modulePath: '/accounting' }
  }
  if (pathname.startsWith('/accounting/tax-reports')) {
    return { module: 'บัญชีและภาษี', feature: 'ระบบภาษีครบวงจร (ภ.พ.30/WHT)', modulePath: '/accounting' }
  }
  if (pathname.startsWith('/accounting/chart-of-accounts')) {
    return { module: 'บัญชีและภาษี', feature: 'ผังบัญชี (Chart of Accounts)', modulePath: '/accounting' }
  }
  if (pathname.startsWith('/accounting/account-settings')) {
    return { module: 'บัญชีและภาษี', feature: 'ตั้งค่าบัญชี', modulePath: '/accounting' }
  }
  if (pathname.startsWith('/accounting/dashboard')) {
    return { module: 'งานหน้างาน', feature: 'ศูนย์รวมบัญชี (Fleet / ประกันผลงาน)', modulePath: '/accounting/dashboard' }
  }
  if (pathname.startsWith('/accounting/reports')) {
    return { module: 'บัญชีและภาษี', feature: 'งบการเงิน & รายงาน', modulePath: '/accounting' }
  }
  if (pathname.startsWith('/accounting')) {
    return { module: 'บัญชีและภาษี', feature: 'ภาพรวมระบบบัญชี', modulePath: '/accounting' }
  }

  if (pathname.startsWith('/expenses/withholding-tax')) {
    return { module: 'ค่าใช้จ่าย', feature: 'หัก ณ ที่จ่าย (WT)', modulePath: '/expenses' }
  }
  if (pathname.startsWith('/expenses/payment-prep')) {
    return { module: 'ค่าใช้จ่าย', feature: 'เตรียมจ่ายเงิน (PAY)', modulePath: '/expenses' }
  }
  if (pathname.startsWith('/expenses/assets')) {
    return { module: 'ค่าใช้จ่าย', feature: 'จัดการสินทรัพย์และค่าเสื่อมราคา (Assets)', modulePath: '/expenses' }
  }
  if (pathname.startsWith('/expenses')) {
    return { module: 'ค่าใช้จ่าย', feature: 'แดชบอร์ดสรุปผลค่าใช้จ่าย', modulePath: '/expenses' }
  }

  if (pathname.startsWith('/quotations/new')) {
    return { module: 'งานขายและเสนอราคา', feature: 'สร้างใบเสนอราคาใหม่', modulePath: '/quotations' }
  }
  if (pathname.startsWith('/quotations/')) {
    return { module: 'งานขายและเสนอราคา', feature: 'รายละเอียดใบเสนอราคา', modulePath: '/quotations' }
  }
  if (pathname.startsWith('/quotations')) {
    return { module: 'งานขายและเสนอราคา', feature: 'ใบเสนอราคา (QT)', modulePath: '/quotations' }
  }
  if (pathname.startsWith('/boq/new')) {
    return { module: 'ประมาณการโครงการ (BOQ)', feature: 'สร้างใบประมาณราคาใหม่', modulePath: '/boq' }
  }
  if (pathname.startsWith('/boq/')) {
    return { module: 'ประมาณการโครงการ (BOQ)', feature: 'รายละเอียด BOQ', modulePath: '/boq' }
  }
  if (pathname.startsWith('/boq')) {
    return { module: 'งานขายและเสนอราคา', feature: 'ประมาณการโครงการ (BOQ)', modulePath: '/quotations' }
  }

  if (pathname.startsWith('/contacts')) {
    if (role === 'customer') {
      return { module: 'งานขายและเสนอราคา', feature: 'ทะเบียนลูกค้า (Customers)', modulePath: '/quotations' }
    }
    if (role === 'vendor') {
      return { module: 'จัดซื้อและพัสดุ', feature: 'ทะเบียนผู้ขาย (Vendors)', modulePath: '/purchasing' }
    }
    return { module: 'ทะเบียนคู่ค้าและลูกค้า', feature: 'รายชื่อผู้ติดต่อ', modulePath: '/contacts' }
  }

  if (pathname.startsWith('/hr')) {
    const hrTabLabels = {
      employees: 'ข้อมูลพนักงาน',
      attendance: 'ลงเวลา GPS & OT',
      leaves: 'ระบบลา',
      approvals: 'ศูนย์อนุมัติ (ลา & OT)',
      payroll: 'เงินเดือน (Payroll)',
      assets: 'ทรัพย์สินบริษัท',
      accounts: 'บัญชีผู้ใช้',
    }
    return {
      module: 'บุคลากร',
      feature: hrTabLabels[tab] || 'ระบบบริหารบุคลากร',
      modulePath: '/hr',
    }
  }

  if (pathname === '/') {
    return { module: 'หน้าหลัก', feature: 'แดชบอร์ดภาพรวม', modulePath: '/' }
  }

  return { module: 'ระบบบริหารงานก่อสร้าง', feature: pathname, modulePath: '/' }
}
