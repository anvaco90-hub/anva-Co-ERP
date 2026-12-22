export const ROLE_LABELS = {
  admin: 'ผู้ดูแลระบบ',
  accounting: 'บัญชี',
  purchasing: 'จัดซื้อ',
  store: 'สโตร์',
  management: 'ผู้บริหาร',
}

// Every department views every module; writing is limited by lib/permissions.js.
const ALL_ROLES = Object.keys(ROLE_LABELS)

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
      { path: '/contacts?role=customer', label: 'ทะเบียนลูกค้า (Customers)', roles: ALL_ROLES },
    ],
  },
  {
    path: '/purchasing',
    label: 'จัดซื้อและพัสดุ',
    roles: ALL_ROLES,
    children: [
      { path: '/purchasing?tab=pipeline', label: 'ศูนย์งานจัดซื้อ (PR / PO)', roles: ALL_ROLES },
      { path: '/purchasing?tab=pr', label: 'ใบขอซื้อ (PR)', roles: ALL_ROLES },
      { path: '/purchasing?tab=po', label: 'ใบสั่งซื้อ (PO)', roles: ALL_ROLES },
      { path: '/purchasing?tab=receipts', label: 'ตรวจรับของเข้า (GR)', roles: ALL_ROLES },
      { path: '/contacts?role=vendor', label: 'ทะเบียนผู้ขาย (Vendors)', roles: ALL_ROLES },
    ],
  },
  { path: '/store', label: 'สโตร์', roles: ALL_ROLES },
  {
    path: '/expenses',
    label: 'ค่าใช้จ่าย',
    roles: ALL_ROLES,
    children: [
      { path: '/expenses', label: 'แดชบอร์ดสรุปผลค่าใช้จ่าย', roles: ALL_ROLES },
      { path: '/accounting/expenses', label: 'ค่าใช้จ่ายและเงินสำรองจ่าย (Expenses - EXP)', roles: ALL_ROLES },
      { path: '/accounting/internal-expenses', label: 'ค่าใช้จ่ายสำนักงานและดำเนินงาน (OPEX)', roles: ALL_ROLES },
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
      { path: '/accounting/journals', label: 'สมุดรายวัน & ตรวจสอบบัญชี', roles: ALL_ROLES },
      { path: '/accounting/tax-reports', label: 'ระบบภาษีครบวงจร (ภ.พ.30/WHT)', roles: ALL_ROLES },
      { path: '/accounting/po-tax-filing', label: 'ยื่นภาษีซื้อจากใบ PO', roles: ALL_ROLES },
      { path: '/accounting/chart-of-accounts', label: 'ผังบัญชี (Chart of Accounts)', roles: ALL_ROLES },
      { path: '/accounting/account-settings', label: 'ตั้งค่าบัญชี', roles: ALL_ROLES },
      { path: '/accounting/audit-log', label: 'ประวัติการแก้ไข (Audit Log)', roles: ALL_ROLES },
      { path: '/accounting/period-lock', label: 'ล็อกงวดบัญชี', roles: ALL_ROLES },
    ],
  },
  {
    // section key only (not a route): its pages keep their /accounting/... URLs
    path: '/finance-reports',
    label: 'รายงานการเงิน',
    roles: ALL_ROLES,
    matchChildrenOnly: true,
    children: [
      { path: '/accounting/ar-aging', label: 'รายงานลูกหนี้ (AR Aging)', roles: ALL_ROLES },
      { path: '/accounting/ap-aging', label: 'รายงานเจ้าหนี้ (AP Aging)', roles: ALL_ROLES },
      { path: '/accounting/ap-by-po', label: 'เจ้าหนี้ตาม PO / ผู้รับเหมา', roles: ALL_ROLES },
      { path: '/accounting/job-cost-report', label: 'รายงานต้นทุนงาน (รายเดือน)', roles: ALL_ROLES },
      { path: '/accounting/job-cost-sheet', label: 'รายงานสรุปโครงการ', roles: ALL_ROLES },
    ],
  },
  {
    // section key only (not a route): its pages keep their /accounting/... URLs
    path: '/site-work',
    label: 'งานหน้างาน',
    roles: ALL_ROLES,
    matchChildrenOnly: true,
    children: [
      { path: '/accounting/dashboard', label: 'ศูนย์รวมบัญชี (Fleet / ประกันผลงาน)', roles: ALL_ROLES },
      { path: '/accounting/daily-labor', label: 'ค่าแรงรายวัน / ชั่วคราว', roles: ALL_ROLES },
      { path: '/accounting/fleet-card', label: 'ฟีดการ์ด (ค่าน้ำมัน)', roles: ALL_ROLES },
      { path: '/accounting/retention', label: 'ค่าประกันงาน', roles: ALL_ROLES },
      { path: '/accounting/site-allocation', label: 'ลงหน้างาน & ปันส่วนค่าใช้จ่ายออฟฟิศ', roles: ALL_ROLES },
    ],
  },
  { path: '/hr', label: 'บุคลากร', roles: ['admin', 'management'] },
]