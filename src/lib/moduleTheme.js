/**
 * สีประจำโมดูล บอกว่า "อยู่ที่ไหน" เท่านั้น (ค่าสีอยู่ที่ [data-module] ใน src/index.css)
 * ปุ่มหลักและตัวเลือกที่เลือกอยู่ = เขียวแบรนด์, สถานะเอกสาร = StatusBadge ห้ามใช้สีโมดูลแทน
 * โมดูลที่ทำงานต่อเนื่องกันใช้สีเดียวกัน
 */
import { NAV_ITEMS } from './roles.js'
import { isNavSectionActive } from './navigation.js'

export const MODULE_THEME = {
  '/': 'home',
  '/projects': 'project',
  '/site-work': 'project',
  '/quotations': 'sales',
  '/contacts': 'sales',
  '/purchasing': 'purchasing',
  '/store': 'store',
  '/expenses': 'expense',
  '/accounting': 'accounting',
  '/finance-reports': 'accounting',
  '/hr': 'hr',
  '/audit-log': 'system',
}

/** Theme name for data-module of the page at this URL. */
export function moduleOf(pathname = '/', search = '') {
  const item = NAV_ITEMS.find((i) => isNavSectionActive(i, pathname, search))
  return MODULE_THEME[item?.path] || (pathname.startsWith('/accounting') ? 'accounting' : 'home')
}
