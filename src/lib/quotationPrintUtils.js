import { QUOTATION_TYPES, calculateTaxBreakdown, inferQuotationTaxType, round2 } from './tax.js'
import { isServiceOrLaborItem } from './quotationStockCheck.js'
import { categoryName, customerHeading, customerHeadingRank, showsCustomerDetail } from './boqPresets.js'
import { baht } from './projects.js'

/**
 * Determine quotation type ('project' | 'product') safely with QT-S prefix fallback for legacy rows.
 * @param {object|null} quotation
 */
export function resolveQuotationType(quotation) {
  if (quotation?.type === QUOTATION_TYPES.PRODUCT) return QUOTATION_TYPES.PRODUCT
  if (quotation?.type === QUOTATION_TYPES.PROJECT) return QUOTATION_TYPES.PROJECT
  const qtNo = String(quotation?.quotation_no || '').trim().toUpperCase()
  if (qtNo.startsWith('QT-S') || qtNo.startsWith('QTS-')) return QUOTATION_TYPES.PRODUCT
  return QUOTATION_TYPES.PROJECT
}

/**
 * Determine which pricing columns/discounts are shown on Customer PDF by quotation type.
 * @param {object|null} quotation
 */
export function getCustomerPrintMode(quotation) {
  const type = resolveQuotationType(quotation)
  if (type === QUOTATION_TYPES.PRODUCT) {
    return {
      type: QUOTATION_TYPES.PRODUCT,
      showUnitPrice: true,
      showLineTotal: true,
      showPerItemDiscount: quotation?.discount_mode === 'per_item',
      showDiscountSummary: Number(quotation?.discount_amount || 0) > 0,
    }
  }
  return {
    type: QUOTATION_TYPES.PROJECT,
    showUnitPrice: false,
    showLineTotal: false,
    showPerItemDiscount: false,
    showDiscountSummary: false,
  }
}

// ลูกค้าเห็นได้หรือไม่ (ไม่นับการปิดตา): ใบรับงานซ่อนบรรทัดค่าแรง/บริการ
function isCustomerLine(item, mode) {
  return Boolean(item) && !(mode.type === QUOTATION_TYPES.PROJECT && isServiceOrLaborItem(item))
}

// แปลงหนึ่งบรรทัดเป็นข้อมูลสำหรับลูกค้า (ไม่มีต้นทุน/สต็อก)
function toCustomerLine(item, quotation, options) {
  const mode = getCustomerPrintMode(quotation)
  const includePricing = options.includePricing ?? (mode.type === QUOTATION_TYPES.PRODUCT)
  const priceDisplayMode = options.priceDisplayMode || 'pre_vat'
  const vatRate = Number(options.vatRate || 7)
  // unit_price is stored as entered: it already carries VAT on vat_included quotations
  const storedInclVat = inferQuotationTaxType(quotation) === 'vat_included'
  const vatFactor = storedInclVat === (priceDisplayMode === 'post_vat') ? 1 : 1 + vatRate / 100

  const sanitized = {
    id: item.id,
    item_code: item.item_code || null,
    item_name: item.item_name,
    description: item.description || '',
    quantity: item.quantity,
    unit: item.unit || '',
  }
  if (includePricing) {
    const rawUnitPrice = round2(item.unit_price || 0)
    const unitPrice = round2(storedInclVat ? rawUnitPrice / vatFactor : rawUnitPrice * vatFactor)

    sanitized.unit_price = unitPrice
    sanitized.discount_percent = mode.showPerItemDiscount
      ? Number(item.discount_percent || 0)
      : 0
    const gross = round2(unitPrice * (Number(item.quantity) || 0))
    const discountAmt =
      sanitized.discount_percent > 0
        ? round2((gross * sanitized.discount_percent) / 100)
        : 0
    sanitized.total_amount = round2(gross - discountAmt)
  }
  return sanitized
}

/**
 * คัดกรองและทำความสะอาดรายการสินค้าสำหรับพิมพ์ใบเสนอราคาส่งลูกค้า:
 *  - ห้ามเปิดเผยต้นทุน (base_cost / total_cost / markup_percent) และสถานะสต็อกในทุกกรณี
 *  - แบบ 'project' (รับงาน): ซ่อนบรรทัดค่าแรง/บริการ และไม่ส่งราคาต่อหน่วย/ส่วนลดเป็นค่าเริ่มต้น
 *  - แบบ 'product' (ขายสินค้า): ส่งราคา/หน่วย (รวมกำไรแล้ว) และยอดรวมบรรทัด
 *  - รองรับ options ({ includePricing, priceDisplayMode, vatRate }) สำหรับการปรับแต่งก่อนพิมพ์
 * @param {Array} items
 * @param {object|null} quotation
 * @param {object} [options]
 */
export function getCustomerPrintItems(items = [], quotation = null, options = {}) {
  const mode = getCustomerPrintMode(quotation)
  return (items || [])
    .filter((item) => isCustomerLine(item, mode) && !(mode.type === QUOTATION_TYPES.PROJECT && item.print_hidden))
    .map((item) => toCustomerLine(item, quotation, options))
}

/**
 * จัดกลุ่มรายการตามหมวด เรียงตามที่พบครั้งแรก `idx` คือตำแหน่งเดิมใน items; ไม่มีหมวด = null
 */
export function groupLinesByCategory(items = []) {
  const groups = new Map()
  ;(items || []).forEach((item, idx) => {
    const category = categoryName(item?.category) || null
    if (!groups.has(category)) groups.set(category, [])
    groups.get(category).push({ item, idx })
  })
  return [...groups].map(([category, rows]) => ({ category, rows }))
}

/**
 * กลุ่มสำหรับใบพิมพ์ลูกค้า: `total` รวมทุกบรรทัดในหมวด (รวมที่ซ่อนและค่าแรง) จึงบวกลงตัวกับยอดรวม
 * `open[หมวด]` คือ checkbox ในหน้าพิมพ์: false = ซ่อนทั้งหมวด, true = เปิดหมวดที่ปิดตาไว้ทั้งหมด
 */
export function buildCustomerPrintGroups(items = [], quotation = null, options = {}) {
  const mode = getCustomerPrintMode(quotation)
  const open = options.open || {}
  return groupLinesByCategory(items).map(({ category, rows }) => {
    const lines = rows.map((r) => r.item)
    // รวมยอดตามที่เก็บก่อน แล้วแปลง VAT ครั้งเดียว (แปลงรายบรรทัดจะเพี้ยนตามจำนวน)
    const storedTotal = round2(
      lines.reduce((sum, item) => sum + round2(round2(item.unit_price || 0) * (Number(item.quantity) || 0)), 0)
    )
    const total = toCustomerLine({ quantity: 1, unit_price: storedTotal }, quotation, { ...options, includePricing: true }).total_amount
    const wanted = category === null ? undefined : open[category]
    const visible = lines.filter((item) => isCustomerLine(item, mode))
    const reopened = wanted === true && visible.every((item) => item.print_hidden)
    const printed = wanted === false
      ? []
      : visible.filter((item) => reopened || !item.print_hidden)
    return { category, total, printable: visible.length > 0, rows: printed.map((item) => toCustomerLine(item, quotation, options)) }
  })
}

/**
 * ใบส่งลูกค้าแบบงานเหมาตามตัวอย่างของบริษัท: เรียงหัวข้อตาม customerHeadingRank ไม่มีราคารายหัวข้อ
 * 5 หัวข้อแรกแสดงทุกบรรทัดที่ไม่ปิดตา (ตัวอย่าง GATE WAY มี 2 บรรทัด) หัวข้ออื่นแค่ชื่อ บรรทัดที่ไม่มีหัวข้อแสดงเสมอ
 * หัวข้อที่มีแต่ค่าแรง/บริการไม่แสดง `open[หัวข้อ]` คือ checkbox ในหน้าพิมพ์ ชนะค่าเริ่มต้น
 */
export function buildCustomerScopeGroups(items = [], quotation = null, open = {}) {
  const mode = getCustomerPrintMode(quotation)
  const groups = new Map()
  for (const item of items || []) {
    if (!isCustomerLine(item, mode)) continue
    const heading = customerHeading(item.category, item.item_name) || null
    if (!groups.has(heading)) groups.set(heading, [])
    groups.get(heading).push(item)
  }
  return [...groups]
    .sort(([a], [b]) => customerHeadingRank(a) - customerHeadingRank(b))
    .map(([category, lines]) => {
      const wanted = category === null || (open[category] ?? showsCustomerDetail(category))
      const shown = lines.filter((item) => !item.print_hidden)
      // ติ๊กหัวข้อที่ปิดตาไว้ทุกบรรทัด = ใช้บรรทัดที่ปิดตาไว้
      const pool = !wanted ? [] : shown.length > 0 || open[category] !== true ? shown : lines
      return { category, rows: pool.map((item) => toCustomerLine(item, quotation, { includePricing: false })) }
    })
}

/** ใบใช้ภายในเท่านั้น: ทุกบรรทัดรวมที่ปิดตาและค่าแรง พร้อมต้นทุนต่อหน่วย ห้ามใช้กับเอกสารลูกค้า */
export function buildInternalPrintGroups(items = [], quotation = null, options = {}) {
  const totals = buildCustomerPrintGroups(items, quotation, options)
  return groupLinesByCategory(items).map(({ category, rows }, i) => ({
    category,
    total: totals[i].total,
    cost: round2(rows.reduce((sum, { item }) => sum + Number(item.base_cost || 0) * (Number(item.quantity) || 0), 0)),
    rows: rows.map(({ item }) => ({
      ...toCustomerLine(item, quotation, { ...options, includePricing: true }),
      base_cost: round2(item.base_cost || 0),
    })),
  }))
}

/**
 * สรุปยอดรวมและสถานะ VAT สำหรับเอกสารใบเสนอราคาฝั่งลูกค้า (ไม่เปิดเผยต้นทุนหรือราคาซื้อ)
 * @param {object} quotation
 */
export function buildCustomerQuotationSummary(quotation = {}) {
  const taxType = inferQuotationTaxType(quotation)
  const hasVat = taxType !== 'vat_exempt'
  const vatRate = hasVat ? Number(quotation?.vat_rate ?? 7) : 0
  const isExplicitProject = quotation?.type === QUOTATION_TYPES.PROJECT

  const subtotal = round2(quotation?.subtotal ?? 0)
  const discountAmount = isExplicitProject ? 0 : round2(quotation?.discount_amount ?? 0)
  const afterDiscount = isExplicitProject
    ? round2(quotation?.after_discount ?? subtotal)
    : round2(quotation?.after_discount ?? Math.max(0, subtotal - discountAmount))

  const calc = calculateTaxBreakdown({
    rawTotal: afterDiscount,
    taxType,
    whtRate: quotation?.wht_rate || 0,
    vatRate,
  })

  const vatAmount = hasVat
    ? round2(quotation?.vat_amount != null ? quotation.vat_amount : calc.vatAmount)
    : 0

  const amountBeforeVat =
    taxType === 'vat_included'
      ? Math.max(0, round2(afterDiscount - vatAmount))
      : afterDiscount

  const whtRate = Number(quotation?.wht_rate || 0)
  const whtAmount = round2(quotation?.wht_amount != null ? quotation.wht_amount : calc.whtAmount)
  const grandTotal = round2(
    quotation?.grand_total ?? quotation?.total_amount ?? calc.netPayable
  )

  let vatStatusLabel = 'มี VAT 7% (คิดภาษีมูลค่าเพิ่ม 7%)'
  let vatShortTag = 'มี VAT 7%'
  if (taxType === 'vat_included') {
    vatStatusLabel = `มี VAT ${vatRate}% (ราคารวมภาษีมูลค่าเพิ่มแล้ว)`
    vatShortTag = `รวม VAT ${vatRate}% แล้ว`
  } else if (taxType === 'vat_exempt') {
    vatStatusLabel = 'ไม่มี VAT (ไม่คิดภาษีมูลค่าเพิ่ม 0%)'
    vatShortTag = 'ไม่มี VAT'
  }

  return {
    taxType,
    hasVat,
    vatRate,
    subtotal,
    discountAmount,
    afterDiscount,
    amountBeforeVat,
    vatAmount,
    whtRate,
    whtAmount,
    grandTotal,
    vatStatusLabel,
    vatShortTag,
  }
}

/**
 * คำนวณ payload ใหม่เมื่อสลับโหมด VAT บนหน้าใบเสนอราคา (`vat_excluded` | `vat_included` | `vat_exempt`)
 * @param {object} quotation
 * @param {'vat_excluded'|'vat_included'|'vat_exempt'} nextTaxType
 */
export function buildQuotationTaxUpdatePayload(quotation = {}, nextTaxType = 'vat_excluded') {
  const validTaxType = ['vat_excluded', 'vat_included', 'vat_exempt'].includes(nextTaxType)
    ? nextTaxType
    : 'vat_excluded'

  const subtotal = round2(quotation?.subtotal ?? 0)
  const discountAmount = round2(quotation?.discount_amount ?? 0)
  const rawAfterDiscount = round2(
    quotation?.after_discount ?? Math.max(0, subtotal - discountAmount)
  )
  const rawBase =
    rawAfterDiscount > 0
      ? rawAfterDiscount
      : round2(quotation?.grand_total ?? quotation?.total_amount ?? 0)

  const whtRate = Number(quotation?.wht_rate || 0)
  const vatRate = validTaxType === 'vat_exempt' ? 0 : 7
  const breakdown = calculateTaxBreakdown({
    rawTotal: rawBase,
    taxType: validTaxType,
    whtRate,
    vatRate: 7,
  })

  return {
    tax_type: validTaxType,
    vat_rate: vatRate,
    vat_amount: breakdown.vatAmount,
    wht_rate: whtRate,
    wht_amount: breakdown.whtAmount,
    grand_total: breakdown.netPayable,
    total_amount: breakdown.netPayable,
    updated_at: new Date().toISOString(),
  }
}

/** รายละเอียดบรรทัดสินค้า: บรรทัดที่มีคำว่า รับประกัน ย้ายไปต่อท้ายบรรทัดจำนวน "(รับประกัน ...)" ตามใบตัวอย่าง */
export function splitWarranty(description) {
  const lines = String(description || '').split('\n')
  const warranty = lines.filter((l) => l.includes('รับประกัน')).map((l) => l.trim()).map((l) => (/^[([]/.test(l) ? l : `(${l})`))
  return { detail: lines.filter((l) => !l.includes('รับประกัน')).join('\n').trim(), warranty: warranty.join(' ') }
}

/** 'YYYY-MM-DD...' เป็น 'DD/MM/YYYY' (ค.ศ.) ไม่ผ่าน Date จึงไม่เพี้ยนตามเขตเวลา */
export function printDate(value) {
  const [, y, m, d] = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/) || []
  return y ? `${d}/${m}/${y}` : '-'
}

/**
 * หมายเหตุบนใบส่งลูกค้าตามตัวอย่าง: ข้อความผู้ใช้ แล้วเงื่อนไขการชำระตามงวด (แถว quotation_installments) แล้วบรรทัดยืนราคา
 * ส่วนที่ผู้ใช้เขียนในหมายเหตุเองแล้ว (มีคำว่า งวดที่ / ยืนราคา) ไม่เติมซ้ำ
 */
export function customerNotesText(quotation = {}, installments = []) {
  const notes = String(quotation?.customer_notes || '').trim()
  const terms = installments.length > 0 && !notes.includes('งวดที่')
    ? ['เงื่อนไขการชำระ', ...installments.map((r) =>
        [`งวดที่ ${r.seq} (${r.amount_type === 'percent' ? `${Number(r.amount_value)}%` : `${baht(r.amount_value)} บาท`}) :`,
        // ชื่องวดคั่นหัวข้อย่อยด้วย " / " แต่ละหัวข้อเป็นบรรทัด "- ..." ตามตัวอย่าง
        ...String(r.label || '').split(' / ').filter((t) => t.trim()).map((t) => `- ${t.trim()}`)].join('\n'))].join('\n')
    : ''
  const validity = notes.includes('ยืนราคา') ? '' : `กำหนดยืนราคา ${quotation?.validity_days || 30} วัน นับตั้งแต่วันเสนอราคา`
  // ตามตัวอย่าง: ถ้าผู้ใช้ไม่ได้ใส่เลขข้อเอง เติม "ข้อที่ N." ให้แต่ละส่วน และเว้นบรรทัดระหว่างข้อ
  const numbered = !/^(ข้อที่\s*)?\d+\./.test(notes)
  const sections = [notes, terms, validity].filter(Boolean)
  return sections.map((t, i) => (numbered ? `ข้อที่ ${i + 1}. ${t}` : t)).join(numbered ? '\n\n' : '\n')
}
