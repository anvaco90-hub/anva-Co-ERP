import { DEFAULT_PRINT_COLUMNS } from './salesDocPrintColumns.js'

// ตัวเลือกก่อนพิมพ์ของเอกสารทุกชนิด: แบบเอกสาร, คอลัมน์ และส่วนที่แสดง เรียงและเรียกชื่อเหมือนกันทุกหน้าต่าง
const QTY = [['quantity', 'จำนวน'], ['unit', 'หน่วย']]
const SIGNATURES = ['signatures', 'ช่องลงนาม']

const SALES_FULL = { unitPrice: true, discount: true, descriptions: true, quotationItems: true }
const SALES_SHORT = { unitPrice: false, discount: false, descriptions: false, quotationItems: false }
export const SALES_PRINT = {
  groups: [{
    label: 'แบบเอกสาร',
    modes: [
      { label: 'แบบเต็ม', hint: 'มีราคาต่อหน่วย ส่วนลด และรายละเอียดครบ', set: SALES_FULL },
      { label: 'แบบย่อ', hint: 'เหลือชื่อรายการ จำนวน และจำนวนเงิน', set: SALES_SHORT },
    ],
  }],
  columns: [...QTY, ['unitPrice', 'ราคา/หน่วย'], ['discount', 'ส่วนลด %'], ['lineTotal', 'จำนวนเงิน']],
  parts: [['descriptions', 'รายละเอียดรายการ'], ['quotationItems', 'รายการตามใบเสนอราคา'], SIGNATURES],
  defaults: { ...DEFAULT_PRINT_COLUMNS, ...SALES_FULL, signatures: true },
}

const BOQ_CUSTOMER = { unitPrice: false, lineTotal: false, labor: false, costs: false }
const BOQ_INTERNAL = { unitPrice: true, lineTotal: true, labor: false, costs: true }
export const BOQ_PRINT = {
  groups: [
    {
      label: 'แบบเอกสาร',
      modes: [
        { label: 'ส่งลูกค้า', hint: 'ไม่มีราคาทุนและกำไร', set: BOQ_CUSTOMER },
        { label: 'ใช้ภายใน', hint: 'มีราคาทุนและกำไร', set: BOQ_INTERNAL },
      ],
    },
    {
      label: 'รายการ',
      modes: [
        { label: 'หมวดละ 2 รายการ', set: { allItems: false } },
        { label: 'ทุกรายการ', set: { allItems: true } },
      ],
    },
  ],
  columns: [...QTY, ['unitPrice', 'ราคาทุน/หน่วย'], ['lineTotal', 'จำนวนเงิน']],
  parts: [['categories', 'หัวข้อหมวด'], ['descriptions', 'รายละเอียดรายการ'], ['labor', 'ค่าแรง'], ['costs', 'สรุปต้นทุนและกำไร'], SIGNATURES],
  defaults: { quantity: true, unit: true, categories: true, descriptions: true, signatures: true, allItems: false, ...BOQ_INTERNAL },
}

const PRICED = { unitPrice: true, lineTotal: true, totals: true }
const UNPRICED = { unitPrice: false, lineTotal: false, totals: false }
export const PO_PRINT = {
  groups: [{
    label: 'แบบเอกสาร',
    modes: [
      { label: 'ส่งผู้ขาย', hint: 'มีราคาและยอดรวม', set: PRICED },
      { label: 'ใช้ตรวจรับของ', hint: 'ไม่มีราคา สำหรับสโตร์หรือหน้างาน', set: UNPRICED },
    ],
  }],
  columns: [...QTY, ['unitPrice', 'ราคา/หน่วย'], ['lineTotal', 'จำนวนเงิน']],
  parts: [['totals', 'ยอดรวม'], ['conditions', 'เงื่อนไขและหมายเหตุ'], SIGNATURES],
  defaults: { quantity: true, unit: true, conditions: true, signatures: true, ...PRICED },
}

export const PR_PRINT = {
  groups: [{
    label: 'แบบเอกสาร',
    modes: [
      { label: 'ใช้ภายใน', hint: 'มีราคาประมาณการ ลูกค้า และหมายเหตุ', set: { ...PRICED, internalInfo: true } },
      { label: 'ส่งขอราคา', hint: 'ไม่มีราคาประมาณการ โครงการ ลูกค้า และหมายเหตุ', set: { ...UNPRICED, internalInfo: false } },
    ],
  }],
  columns: [...QTY, ['unitPrice', 'ราคา/หน่วย'], ['lineTotal', 'จำนวนเงิน']],
  parts: [['totals', 'ยอดรวม'], ['internalInfo', 'โครงการ ลูกค้า และหมายเหตุ'], SIGNATURES],
  defaults: { quantity: true, unit: true, signatures: true, ...PRICED, internalInfo: true },
}

export const DELIVERY_PRINT = {
  groups: [],
  columns: [],
  parts: [['descriptions', 'รายละเอียดรายการ'], ['notes', 'หมายเหตุ'], SIGNATURES],
  defaults: { descriptions: true, notes: true, signatures: true },
}

/** แบบที่ตรงกับตัวเลือกปัจจุบัน; -1 = ผู้ใช้ปรับเองจนไม่ตรงแบบใด */
export const activePrintMode = (modes, show) =>
  modes.findIndex((m) => Object.entries(m.set).every(([key, value]) => show[key] === value))
