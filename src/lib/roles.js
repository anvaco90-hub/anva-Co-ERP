import { can } from './permissions.js'

export const ROLE_LABELS = {
  admin: 'ผู้ดูแลระบบ',
  accounting: 'บัญชี',
  purchasing: 'จัดซื้อ',
  store: 'สโตร์',
  management: 'ผู้บริหาร',
}

// Every department views every module except HR and the financial statements; writing is limited by lib/permissions.js.
const ALL_ROLES = Object.keys(ROLE_LABELS)
const HR_ROLES = ['admin', 'management']
const STATEMENT_ROLES = ['admin', 'management', 'accounting'] // same rule in the database: 241

// Pages of สโตร์ in the order goods move: receive, keep, issue/lend/return, look back; setup last.
const STORE_PAGES = [
  { path: '/store/receipts', label: 'รับของเข้า' },
  { path: '/store', label: 'คลังพัสดุ' },
  { path: '/store/actions', label: 'ทำรายการ' },
  { path: '/store/issues', label: 'ศูนย์ประวัติ' },
  { path: '/store/items', label: 'ทะเบียนวัสดุ' },
].map((t) => ({ ...t, roles: ALL_ROLES }))

// Cards on ทำรายการ, not menu entries. `module` = shown only to roles that may write in it (lib/permissions.js).
export const STORE_ACTIONS = [
  { path: '/store/issue/new', label: 'เบิกของ', module: 'stock_issue' },
  { path: '/store/loans', label: 'ยืม-คืน' },
  { path: '/store/adjust', label: 'คืนของ / ตัดชำรุด', module: 'stock_master' },
]
export const storeActionsFor = (role) => STORE_ACTIONS.filter((a) => !a.module || can(role, a.module))

// Page names live here only: sidebar, module tabs and breadcrumb all read these labels.
export const NAV_ITEMS = [
  { path: '/', label: 'แดชบอร์ด', roles: ALL_ROLES },
  { path: '/projects', label: 'โครงการ', roles: ALL_ROLES },
  {
    path: '/quotations',
    label: 'งานขายและเสนอราคา',
    roles: ALL_ROLES,
    children: [
      { path: '/quotations', label: 'ใบเสนอราคา (QT)', roles: ALL_ROLES },
      { path: '/sales/billing', label: 'ใบวางบิล (BL)', roles: ALL_ROLES },
      { path: '/sales/receipts', label: 'ใบกำกับภาษี/ใบเสร็จ (INV)', roles: ALL_ROLES },
      { path: '/sales/credit-notes', label: 'ใบลดหนี้ (CN)', roles: ALL_ROLES },
      { path: '/boq', label: 'BOQ', roles: ALL_ROLES },
    ],
  },
  {
    path: '/purchasing',
    label: 'จัดซื้อและพัสดุ',
    roles: ALL_ROLES,
    children: [
      { path: '/purchasing?tab=pipeline', label: 'ศูนย์งานจัดซื้อ', roles: ALL_ROLES },
      { path: '/purchasing?tab=pr', label: 'ใบขอซื้อ (PR)', roles: ALL_ROLES },
      { path: '/purchasing?tab=po', label: 'ใบสั่งซื้อ (PO)', roles: ALL_ROLES },
      { path: '/purchasing?tab=receipts', label: 'ตรวจรับของ (GR)', roles: ALL_ROLES },
    ],
  },
  { path: '/contacts', label: 'ทะเบียนลูกค้าและผู้ขาย', roles: ALL_ROLES },
  { path: '/store', label: 'สโตร์', roles: ALL_ROLES, children: STORE_PAGES },
  {
    path: '/expenses',
    label: 'ค่าใช้จ่าย',
    roles: ALL_ROLES,
    children: [
      { path: '/expenses', label: 'แดชบอร์ดค่าใช้จ่าย', roles: ALL_ROLES },
      { path: '/accounting/expenses', label: 'ค่าใช้จ่าย (EXP)', roles: ALL_ROLES },
      { path: '/accounting/internal-expenses', label: 'ค่าใช้จ่ายสำนักงาน (OPEX)', roles: ALL_ROLES },
      { path: '/expenses/withholding-tax', label: 'หัก ณ ที่จ่าย (WT)', roles: ALL_ROLES },
      { path: '/expenses/payment-prep', label: 'เตรียมจ่ายเงิน (PAY)', roles: ALL_ROLES },
      { path: '/expenses/assets', label: 'จัดการสินทรัพย์ (Assets)', roles: ALL_ROLES },
    ],
  },
  {
    path: '/accounting',
    label: 'บัญชีและภาษี',
    roles: ALL_ROLES,
    // both accounting sections share the /accounting URL prefix: highlight only the one whose child is open
    matchChildrenOnly: true,
    children: [
      { path: '/accounting/journals', label: 'สมุดรายวัน', roles: ALL_ROLES },
      { path: '/accounting/tax-reports', label: 'ระบบภาษี (ภ.พ.30 / WHT)', roles: ALL_ROLES },
      { path: '/accounting/po-tax-filing', label: 'ยื่นภาษีซื้อ', roles: ALL_ROLES },
      { path: '/accounting/chart-of-accounts', label: 'ผังบัญชี', roles: ALL_ROLES },
      { path: '/accounting/account-settings', label: 'ตั้งค่าบัญชี', roles: ALL_ROLES },
      { path: '/accounting/period-lock', label: 'ล็อกงวด & ปิดบัญชี', roles: ALL_ROLES },
    ],
  },
  {
    // section key only (not a route): its pages keep their /accounting/... URLs
    path: '/finance-reports',
    label: 'รายงานการเงิน',
    roles: ALL_ROLES,
    matchChildrenOnly: true,
    children: [
      { path: '/accounting/ar-aging', label: 'รายงานลูกหนี้ (AR)', roles: ALL_ROLES },
      { path: '/accounting/ap-aging', label: 'รายงานเจ้าหนี้ (AP)', roles: ALL_ROLES },
      { path: '/accounting/ap-by-po', label: 'เจ้าหนี้ตาม PO', roles: ALL_ROLES },
      { path: '/accounting/job-cost-report', label: 'ต้นทุนงานรายเดือน', roles: ALL_ROLES },
      { path: '/accounting/job-cost-sheet', label: 'รายงานสรุปโครงการ', roles: ALL_ROLES },
      { path: '/accounting/trial-balance', label: 'งบทดลอง', roles: STATEMENT_ROLES },
      { path: '/accounting/income-statement', label: 'งบกำไรขาดทุน', roles: STATEMENT_ROLES },
      { path: '/accounting/balance-sheet', label: 'งบดุล', roles: STATEMENT_ROLES },
    ],
  },
  {
    // section key only (not a route): its pages keep their /accounting/... URLs
    path: '/site-work',
    label: 'งานหน้างาน',
    roles: ALL_ROLES,
    matchChildrenOnly: true,
    children: [
      { path: '/accounting/dashboard', label: 'ศูนย์รวมงานหน้างาน', roles: ALL_ROLES },
      { path: '/accounting/daily-labor', label: 'ค่าแรงรายวัน', roles: ALL_ROLES },
      { path: '/accounting/fleet-card', label: 'ฟีดการ์ด (ค่าน้ำมัน)', roles: ALL_ROLES },
      { path: '/accounting/retention', label: 'ค่าประกันงาน', roles: ALL_ROLES },
      { path: '/accounting/site-allocation', label: 'ลงหน้างาน & ปันส่วน', roles: ALL_ROLES },
    ],
  },
  { path: '/audit-log', label: 'ประวัติการแก้ไข', roles: ALL_ROLES },
  {
    path: '/hr',
    label: 'บุคลากร',
    roles: HR_ROLES,
    children: [
      { path: '/hr?tab=employees', label: 'ข้อมูลพนักงาน', roles: HR_ROLES },
      { path: '/hr?tab=attendance', label: 'ลงเวลา GPS & OT', roles: HR_ROLES },
      { path: '/hr?tab=leaves', label: 'ระบบลา', roles: HR_ROLES },
      { path: '/hr?tab=approvals', label: 'ศูนย์อนุมัติ', roles: HR_ROLES },
      { path: '/hr?tab=payroll', label: 'เงินเดือน (Payroll)', roles: HR_ROLES },
      { path: '/hr?tab=bonus', label: 'โบนัส', roles: HR_ROLES },
      { path: '/hr?tab=assets', label: 'ทรัพย์สินบริษัท', roles: HR_ROLES },
      { path: '/hr?tab=accounts', label: 'บัญชีผู้ใช้', roles: HR_ROLES },
    ],
  },
]

/** Menu of one role: sections and pages it may open. */
export const navItemsFor = (role) => NAV_ITEMS
  .filter((i) => i.roles.includes(role))
  .map((i) => (i.children ? { ...i, children: i.children.filter((c) => c.roles.includes(role) && (!c.module || can(role, c.module))) } : i))
