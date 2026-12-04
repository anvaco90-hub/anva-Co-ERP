export const ROLE_LABELS = {
  admin: 'ผู้ดูแลระบบ',
  accounting: 'บัญชี',
  purchasing: 'จัดซื้อ',
  store: 'สโตร์',
  hr: 'ฝ่ายบุคคล',
  management: 'ผู้บริหาร',
}

export const NAV_ITEMS = [
  { path: '/', label: 'แดชบอร์ด', roles: ['admin', 'accounting', 'purchasing', 'store', 'hr', 'management'] },
  { path: '/projects', label: 'โครงการ', roles: ['admin', 'management', 'accounting', 'purchasing', 'store'] },
  {
    path: '/quotations',
    label: 'งานขายและเสนอราคา',
    roles: ['admin', 'management', 'accounting', 'purchasing', 'store'],
    children: [
      { path: '/quotations', label: 'ใบเสนอราคา (QT)', roles: ['admin', 'management', 'accounting', 'purchasing', 'store'] },
      { path: '/sales/billing', label: 'ใบวางบิล (BL)', roles: ['admin', 'accounting', 'management'] },
      { path: '/sales/receipts', label: 'ใบกำกับภาษี/ใบเสร็จ (INV)', roles: ['admin', 'accounting', 'management'] },
      { path: '/sales/credit-notes', label: 'ใบลดหนี้ (CN)', roles: ['admin', 'accounting', 'management'] },
      { path: '/boq', label: 'ประมาณการโครงการ (BOQ)', roles: ['admin', 'management', 'accounting', 'purchasing', 'store'] },
      { path: '/contacts?role=customer', label: 'ทะเบียนลูกค้า (Customers)', roles: ['admin', 'management', 'accounting', 'purchasing', 'store'] },
    ],
  },
  {
    path: '/purchasing',
    label: 'จัดซื้อและพัสดุ',
    roles: ['admin', 'purchasing', 'store', 'management'],
    children: [
      { path: '/purchasing?tab=pipeline', label: 'ศูนย์งานจัดซื้อ (PR / PO)', roles: ['admin', 'purchasing', 'store', 'management'] },
      { path: '/purchasing?tab=pr', label: 'ใบขอซื้อ (PR)', roles: ['admin', 'purchasing', 'store', 'management'] },
      { path: '/purchasing?tab=po', label: 'ใบสั่งซื้อ (PO)', roles: ['admin', 'purchasing', 'store', 'management'] },
      { path: '/purchasing?tab=receipts', label: 'ตรวจรับของเข้า (GR)', roles: ['admin', 'purchasing', 'store', 'management'] },
      { path: '/contacts?role=vendor', label: 'ทะเบียนผู้ขาย (Vendors)', roles: ['admin', 'purchasing', 'store', 'management'] },
    ],
  },
  { path: '/store', label: 'สโตร์', roles: ['admin', 'store', 'management'] },
  {
    path: '/expenses',
    label: 'ค่าใช้จ่าย',
    roles: ['admin', 'accounting', 'management', 'purchasing'],
    children: [
      { path: '/expenses', label: 'แดชบอร์ดสรุปผลค่าใช้จ่าย', roles: ['admin', 'accounting', 'management', 'purchasing'] },
      { path: '/expenses/withholding-tax', label: 'หัก ณ ที่จ่าย (WT)', roles: ['admin', 'accounting', 'management'] },
      { path: '/expenses/payment-prep', label: 'เตรียมจ่ายเงิน (PAY)', roles: ['admin', 'accounting', 'management'] },
      { path: '/expenses/assets', label: 'จัดการสินทรัพย์ (Assets)', roles: ['admin', 'accounting', 'management'] },
      { path: '/expenses/cost-allocation', label: 'เฉลี่ย/แบ่งต้นทุนหลายงาน', roles: ['admin', 'accounting', 'management'] },
    ],
  },
  {
    path: '/accounting',
    label: 'บัญชีและรายงาน',
    roles: ['admin', 'accounting', 'management'],
    children: [
      { path: '/accounting/journals', label: 'สมุดรายวัน & ตรวจสอบบัญชี', roles: ['admin', 'accounting', 'management'] },
      { path: '/accounting/dashboard', label: 'ศูนย์รวมบัญชี (Fleet / ประกันผลงาน)', roles: ['admin', 'accounting', 'management'] },
      { path: '/accounting/ar-aging', label: 'รายงานลูกหนี้ (AR Aging)', roles: ['admin', 'accounting', 'management'] },
      { path: '/accounting/ap-aging', label: 'รายงานเจ้าหนี้ (AP Aging)', roles: ['admin', 'accounting', 'management'] },
      { path: '/accounting/job-cost-report', label: 'รายงานต้นทุนงาน (รายเดือน)', roles: ['admin', 'accounting', 'management'] },
      { path: '/accounting/expenses', label: 'ค่าใช้จ่ายและเงินสำรองจ่าย', roles: ['admin', 'accounting', 'management'] },
      { path: '/accounting/internal-expenses', label: 'ค่าใช้จ่ายสำนักงาน (OPEX)', roles: ['admin', 'accounting', 'management'] },
      { path: '/accounting/tax-reports', label: 'ระบบภาษีครบวงจร (ภ.พ.30/WHT)', roles: ['admin', 'accounting', 'management'] },
      { path: '/accounting/chart-of-accounts', label: 'ผังบัญชี (Chart of Accounts)', roles: ['admin', 'accounting', 'management'] },
      { path: '/accounting/account-settings', label: 'ตั้งค่าบัญชี', roles: ['admin', 'accounting'] },
    ],
  },
  { path: '/hr', label: 'บุคลากร', roles: ['admin', 'hr', 'management'] },
]