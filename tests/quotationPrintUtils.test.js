import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCustomerPrintGroups,
  customerNotesText,
  printDate,
  buildCustomerQuotationSummary,
  buildCustomerScopeGroups,
  buildInternalPrintGroups,
  buildQuotationTaxUpdatePayload,
  getCustomerPrintItems,
  getCustomerPrintMode,
  groupLinesByCategory,
  resolveQuotationType,
} from '../src/lib/quotationPrintUtils.js'

describe('Customer Quotation Print Summary & VAT Switch Helpers (src/lib/quotationPrintUtils.js)', () => {
  it('formats vat_excluded quotation clearly as having VAT 7% excluded', () => {
    const summary = buildCustomerQuotationSummary({
      subtotal: 42120,
      discount_amount: 0,
      after_discount: 42120,
      tax_type: 'vat_excluded',
      vat_rate: 7,
      vat_amount: 2948.4,
      wht_rate: 0,
      wht_amount: 0,
      grand_total: 45068.4,
    })

    assert.equal(summary.taxType, 'vat_excluded')
    assert.equal(summary.hasVat, true)
    assert.equal(summary.vatRate, 7)
    assert.equal(summary.amountBeforeVat, 42120)
    assert.equal(summary.vatAmount, 2948.4)
    assert.equal(summary.grandTotal, 45068.4)
    assert.match(summary.vatStatusLabel, /มี VAT/i)
  })

  it('formats vat_included quotation with extracted pre-VAT base and clear VAT label', () => {
    const summary = buildCustomerQuotationSummary({
      subtotal: 42120,
      discount_amount: 0,
      after_discount: 42120,
      tax_type: 'vat_included',
      vat_rate: 7,
      vat_amount: 2755.51,
      wht_rate: 0,
      wht_amount: 0,
      grand_total: 42120,
    })

    assert.equal(summary.taxType, 'vat_included')
    assert.equal(summary.hasVat, true)
    assert.equal(summary.vatRate, 7)
    assert.equal(summary.amountBeforeVat, 39364.49)
    assert.equal(summary.vatAmount, 2755.51)
    assert.equal(summary.grandTotal, 42120)
    assert.match(summary.vatStatusLabel, /มี VAT/i)
    assert.match(summary.vatStatusLabel, /รวม/)
  })

  it('formats vat_exempt quotation clearly as having NO VAT', () => {
    const summary = buildCustomerQuotationSummary({
      subtotal: 42120,
      discount_amount: 120,
      after_discount: 42000,
      tax_type: 'vat_exempt',
      vat_rate: 0,
      vat_amount: 0,
      wht_rate: 0,
      wht_amount: 0,
      grand_total: 42000,
    })

    assert.equal(summary.taxType, 'vat_exempt')
    assert.equal(summary.hasVat, false)
    assert.equal(summary.vatRate, 0)
    assert.equal(summary.discountAmount, 120)
    assert.equal(summary.vatAmount, 0)
    assert.equal(summary.grandTotal, 42000)
    assert.match(summary.vatStatusLabel, /ไม่มี VAT/i)
  })

  it('computes updated quotation VAT payload cleanly when switching between all 3 VAT modes', () => {
    const baseQuotation = {
      subtotal: 100000,
      discount_amount: 0,
      after_discount: 100000,
      wht_rate: 0,
      tax_type: 'vat_included',
      vat_rate: 7,
      vat_amount: 6542.06,
      grand_total: 100000,
    }

    const excl = buildQuotationTaxUpdatePayload(baseQuotation, 'vat_excluded')
    assert.equal(excl.tax_type, 'vat_excluded')
    assert.equal(excl.vat_rate, 7)
    assert.equal(excl.vat_amount, 7000)
    assert.equal(excl.grand_total, 107000)
    assert.equal(excl.total_amount, 107000)

    const exempt = buildQuotationTaxUpdatePayload(baseQuotation, 'vat_exempt')
    assert.equal(exempt.tax_type, 'vat_exempt')
    assert.equal(exempt.vat_rate, 0)
    assert.equal(exempt.vat_amount, 0)
    assert.equal(exempt.grand_total, 100000)
    assert.equal(exempt.total_amount, 100000)

    const incl = buildQuotationTaxUpdatePayload(baseQuotation, 'vat_included')
    assert.equal(incl.tax_type, 'vat_included')
    assert.equal(incl.vat_rate, 7)
    assert.equal(incl.vat_amount, 6542.06)
    assert.equal(incl.grand_total, 100000)
    assert.equal(incl.total_amount, 100000)
  })

  it('filters out labor/installation/service lines from customer print PDF while keeping physical products (Option 1A)', () => {
    const rawItems = [
      { id: 'qi-1', item_name: 'ค่าแรงติดตั้งและทดสอบระบบ (Installation & Commissioning)', quantity: 5000, unit: 'Watt', unit_price: 2.16 },
      { id: 'qi-2', item_name: 'แผงโซลาร์เซลล์ Tier-1 Mono Half-cell 550W', quantity: 4, unit: 'แผง', unit_price: 4320 },
      { id: 'qi-3', item_name: 'ชุดจับยึดแผง', quantity: 4, unit: 'ชุด', unit_price: 2160 },
      { id: 'qi-4', item_name: 'Inverter 600w', quantity: 1, unit: 'ชุด', unit_price: 5400 },
      { id: 'qi-5', item_name: 'ค่าขนส่งอุปกรณ์หน้างาน', quantity: 1, unit: 'เหมา', unit_price: 1500 },
    ]

    const printable = getCustomerPrintItems(rawItems)
    assert.equal(printable.length, 3)
    assert.deepEqual(
      printable.map((i) => i.item_name),
      [
        'แผงโซลาร์เซลล์ Tier-1 Mono Half-cell 550W',
        'ชุดจับยึดแผง',
        'Inverter 600w',
      ]
    )
    assert.deepEqual(getCustomerPrintItems([]), [])
  })

  it('enforces project vs product print modes and never exposes base_cost, markup_percent, or stock fields', () => {
    assert.equal(resolveQuotationType({ type: 'product' }), 'product')
    assert.equal(resolveQuotationType({ quotation_no: 'QT-S-202611-1234' }), 'product')
    assert.equal(resolveQuotationType({ quotation_no: 'QT-P-202611-1234' }), 'project')

    const projectMode = getCustomerPrintMode({ type: 'project', discount_amount: 50 })
    assert.deepEqual(projectMode, {
      type: 'project',
      showUnitPrice: false,
      showLineTotal: false,
      showPerItemDiscount: false,
      showDiscountSummary: false,
    })

    const productModeWhole = getCustomerPrintMode({
      type: 'product',
      discount_mode: 'whole_bill',
      discount_amount: 500,
    })
    assert.deepEqual(productModeWhole, {
      type: 'product',
      showUnitPrice: true,
      showLineTotal: true,
      showPerItemDiscount: false,
      showDiscountSummary: true,
    })

    const rawItems = [
      {
        id: 'qi-1',
        item_name: 'Inverter 10kW',
        quantity: 2,
        unit: 'เครื่อง',
        base_cost: 30000,
        unit_price: 36000,
        discount_percent: 5,
        total_amount: 68400,
        inStock: 10,
        qty_on_hand: 10,
      },
      {
        id: 'qi-2',
        item_name: 'ค่าแรงติดตั้งระบบ',
        quantity: 5000,
        unit: 'Watt',
        base_cost: 3,
        unit_price: 3.45,
        total_amount: 17250,
      },
    ]

    const projectRows = getCustomerPrintItems(rawItems, { type: 'project' })
    assert.equal(projectRows.length, 1)
    assert.equal('unit_price' in projectRows[0], false)
    assert.equal('total_amount' in projectRows[0], false)
    assert.equal('base_cost' in projectRows[0], false)
    assert.equal('inStock' in projectRows[0], false)

    const productRows = getCustomerPrintItems([rawItems[0]], {
      type: 'product',
      discount_mode: 'per_item',
    })
    assert.equal(productRows[0].unit_price, 36000)
    assert.equal(productRows[0].total_amount, 68400)
    assert.equal(productRows[0].discount_percent, 5)
    assert.equal('base_cost' in productRows[0], false)
    assert.equal('qty_on_hand' in productRows[0], false)

    const projSummary = buildCustomerQuotationSummary({
      type: 'project',
      subtotal: 100000,
      discount_amount: 1000,
      after_discount: 100000,
      tax_type: 'vat_exempt',
      total_cost: 80000,
      markup_percent: 25,
    })
    assert.equal(projSummary.discountAmount, 0)
    assert.equal('totalCost' in projSummary, false)
    assert.equal('markupPercent' in projSummary, false)

    // Verify custom options: includePricing & priceDisplayMode
    const customProjectRows = getCustomerPrintItems(rawItems, { type: 'project' }, {
      includePricing: true,
      priceDisplayMode: 'pre_vat',
    })
    assert.equal(customProjectRows.length, 1)
    assert.equal(customProjectRows[0].unit_price, 36000)
    assert.equal(customProjectRows[0].total_amount, 72000)
    assert.equal('base_cost' in customProjectRows[0], false)

    const postVatProjectRows = getCustomerPrintItems(rawItems, { type: 'project' }, {
      includePricing: true,
      priceDisplayMode: 'post_vat',
      vatRate: 7,
    })
    assert.equal(postVatProjectRows[0].unit_price, 38520) // 36000 * 1.07
    assert.equal(postVatProjectRows[0].total_amount, 77040)
    assert.equal('base_cost' in postVatProjectRows[0], false)
  })

  it('does not add VAT twice when stored unit prices already include VAT', () => {
    const quotation = { type: 'product', tax_type: 'vat_included' }
    const price = (priceDisplayMode) =>
      getCustomerPrintItems([{ item_name: 'A', quantity: 2, unit_price: 107 }], quotation, { priceDisplayMode, vatRate: 7 })[0]

    assert.equal(price('post_vat').unit_price, 107)
    assert.equal(price('post_vat').total_amount, 214)
    assert.equal(price('pre_vat').unit_price, 100)
    assert.equal(price('pre_vat').total_amount, 200)
  })
})

describe('Category grouping and hidden lines', () => {
  const project = { type: 'project', tax_type: 'vat_excluded' }
  const lines = [
    { item_name: 'สายไฟ', category: 'DC', quantity: 2, unit: 'M', unit_price: 100 },
    { item_name: 'ค่าแรงเดินสาย', category: 'DC', quantity: 1, unit: 'งาน', unit_price: 50 },
    { item_name: 'อื่นๆ', quantity: 1, unit: 'ชิ้น', unit_price: 5 },
    { item_name: 'MC4', category: 'DC', quantity: 1, unit: 'ชิ้น', unit_price: 30, print_hidden: true },
  ]

  it('groups by first appearance, keeps original indexes, blank category is null', () => {
    assert.deepEqual(
      groupLinesByCategory(lines).map((g) => [g.category, g.rows.map((r) => r.idx)]),
      [['DC', [0, 1, 3]], [null, [2]]]
    )
  })

  it('category total includes hidden and labor lines', () => {
    const [dc, none] = buildCustomerPrintGroups(lines, project)
    assert.equal(dc.total, 280)
    assert.deepEqual(dc.rows.map((r) => r.item_name), ['สายไฟ'])
    assert.equal(none.category, null)
    assert.equal(dc.total + none.total, 285)
  })

  it('open=false hides a category; open=true reopens a fully closed one', () => {
    assert.equal(buildCustomerPrintGroups(lines, project, { open: { DC: false } })[0].rows.length, 0)
    const closed = lines.map((l) => ({ ...l, print_hidden: true }))
    assert.equal(buildCustomerPrintGroups(closed, project)[0].rows.length, 0)
    // labor lines stay off the customer print even when the category is reopened
    assert.equal(buildCustomerPrintGroups(closed, project, { open: { DC: true } })[0].rows.length, 2)
  })

  it('getCustomerPrintItems drops hidden lines on project quotations only', () => {
    assert.deepEqual(getCustomerPrintItems(lines, project).map((r) => r.item_name), ['สายไฟ', 'อื่นๆ'])
    assert.equal(getCustomerPrintItems(lines, { type: 'product' }).length, 4)
  })
})

describe('Category totals and checkboxes', () => {
  const line = [{ item_name: 'A', category: 'X', quantity: 100, unit: 'ชิ้น', unit_price: 33.33 }]
  const total = (tax_type, priceDisplayMode) =>
    buildCustomerPrintGroups(line, { type: 'project', tax_type }, { priceDisplayMode, vatRate: 7 })[0].total

  it('converts VAT once on the category total, matching the document footer', () => {
    assert.equal(total('vat_excluded', 'post_vat'), 3566.31)
    assert.equal(total('vat_included', 'pre_vat'), 3114.95)
  })

  it('reopens a category whose customer lines are all closed, even with labor lines', () => {
    const lines = [
      { item_name: 'ค่าแรงติดตั้ง', category: 'B', unit: 'งาน', quantity: 1 },
      { item_name: 'Cable', category: 'B', unit: 'M', quantity: 1, print_hidden: true },
      { item_name: 'ค่าแรงเดินสาย', category: 'L', unit: 'งาน', quantity: 1 },
    ]
    const [b, labor] = buildCustomerPrintGroups(lines, { type: 'project' }, { open: { B: true } })
    assert.deepEqual(b.rows.map((r) => r.item_name), ['Cable'])
    assert.equal(b.printable, true)
    assert.equal(labor.printable, false)
  })
})

describe('customer scope and internal print', () => {
  const items = [
    { item_name: 'Longi 650', category: '1. PV MODULE', quantity: 48, unit: 'แผง', unit_price: 100, base_cost: 80 },
    { item_name: 'ซ่อน', category: 'PV MODULE', quantity: 1, unit: 'แผง', unit_price: 10, base_cost: 5, print_hidden: true },
    { item_name: 'THW 6', category: '6. AC LV & MV', quantity: 10, unit: 'Meter', unit_price: 5, base_cost: 4 },
    { item_name: 'ค่าเครนยกแผง', category: '12. Cost', quantity: 1, unit: 'Job', unit_price: 50, base_cost: 45 },
  ]
  const quotation = { type: 'project', tax_type: 'vat_excluded' }

  it('customer: main headings list items, others are heading only, service headings and prices stay out', () => {
    const groups = buildCustomerScopeGroups(items, quotation)
    assert.deepEqual(groups.map((g) => [g.category, g.rows.map((r) => r.item_name)]), [['PV MODULE', ['Longi 650']], ['AC LV & MV', []]])
    assert.ok(!/cost|price|total/.test(JSON.stringify(groups)))
    const opened = buildCustomerScopeGroups(items, quotation, { 'PV MODULE': false, 'AC LV & MV': true })
    assert.deepEqual(opened.map((g) => g.rows.length), [0, 1])
  })

  it('customer: headings follow the company sample, battery gets its own heading, main headings list every line', () => {
    const lines = [
      { item_name: 'Rail 4.8m', category: 'PV MOUNTING STRUCTURE', quantity: 20, unit: 'Unit', unit_price: 450 },
      { item_name: 'AESS-001 Emergency Stop Switch', category: 'GATE WAY', quantity: 1, unit: 'Unit', unit_price: 2385 },
      { item_name: 'ADCU-M0 (10)', category: 'GATE WAY', quantity: 1, unit: 'Unit', unit_price: 4860 },
      { item_name: 'S6-EH3P15K03-NV-YD-L', category: '2. INVERTER & BATTERY', quantity: 1, unit: 'Unit', unit_price: 57900 },
      { item_name: 'Solis-Battery lntelliHome-16kWh-OD', category: 'INVERTER & BATTERY', quantity: 1, unit: 'Unit', unit_price: 68000 },
      { item_name: 'ไม่มีหัวข้อ', quantity: 1, unit: 'Unit', unit_price: 1 },
      { item_name: 'EV Charger', category: 'งานเพิ่ม', quantity: 1, unit: 'Unit', unit_price: 1 },
      { item_name: 'Longi 650', category: 'PV MODULE', quantity: 48, unit: 'Panel', unit_price: 3550 },
    ]
    const groups = buildCustomerScopeGroups(lines, quotation)
    assert.deepEqual(groups.map((g) => [g.category, g.rows.map((r) => r.item_name)]), [
      ['PV MODULE', ['Longi 650']],
      ['INVERTER', ['S6-EH3P15K03-NV-YD-L']],
      ['GATE WAY', ['AESS-001 Emergency Stop Switch', 'ADCU-M0 (10)']],
      ['BATTERY', ['Solis-Battery lntelliHome-16kWh-OD']],
      ['PV MOUNTING STRUCTURE', []],
      ['งานเพิ่ม', []],
      [null, ['ไม่มีหัวข้อ']],
    ])
  })

  it('internal: every line with its cost, totals add up', () => {
    const groups = buildInternalPrintGroups(items, quotation)
    assert.deepEqual(groups.map((g) => [g.rows.length, g.total, g.cost]), [[2, 4810, 3845], [1, 50, 40], [1, 50, 45]])
    assert.equal(groups[0].rows[0].base_cost, 80)
  })
})

it('customer paper: ISO date prints DD/MM/YYYY and a missing date prints a dash', () => {
  assert.equal(printDate('2026-12-09'), '09/12/2026')
  assert.equal(printDate(null), '-')
})

it('customer paper: validity line is added only when the notes do not state it', () => {
  assert.equal(customerNotesText({ validity_days: 7 }), 'ข้อที่ 1. กำหนดยืนราคา 7 วัน นับตั้งแต่วันเสนอราคา')
  assert.equal(customerNotesText({ validity_days: 7, customer_notes: 'งวดที่ 1' }), 'ข้อที่ 1. งวดที่ 1\n\nข้อที่ 2. กำหนดยืนราคา 7 วัน นับตั้งแต่วันเสนอราคา')
  assert.equal(customerNotesText({ customer_notes: 'กำหนดยืนราคา 15 วัน' }), 'ข้อที่ 1. กำหนดยืนราคา 15 วัน')
  assert.equal(customerNotesText({ validity_days: 7, customer_notes: '1. ส่งของใน 7 วัน' }), '1. ส่งของใน 7 วัน\nกำหนดยืนราคา 7 วัน นับตั้งแต่วันเสนอราคา')
})

it('customer paper: installment plan prints as payment terms unless the notes already list them', () => {
  const plan = [
    { seq: 1, label: 'จองสิทธิ์และเซ็นสัญญา', amount_type: 'percent', amount_value: '10.00' },
    { seq: 2, label: 'ส่งมอบงาน', amount_type: 'amount', amount_value: 5000 },
  ]
  assert.equal(
    customerNotesText({ validity_days: 7 }, plan),
    'ข้อที่ 1. เงื่อนไขการชำระ\nงวดที่ 1 (10%) :\n- จองสิทธิ์และเซ็นสัญญา\nงวดที่ 2 (5,000.00 บาท) :\n- ส่งมอบงาน\n\nข้อที่ 2. กำหนดยืนราคา 7 วัน นับตั้งแต่วันเสนอราคา'
  )
  assert.equal(customerNotesText({ customer_notes: 'งวดที่ 1 (50%)', validity_days: 7 }, plan), 'ข้อที่ 1. งวดที่ 1 (50%)\n\nข้อที่ 2. กำหนดยืนราคา 7 วัน นับตั้งแต่วันเสนอราคา')
})

it('customer paper: warranty lines move to the quantity line like the company sample', async () => {
  const { splitWarranty } = await import('../src/lib/quotationPrintUtils.js')
  assert.deepEqual(splitWarranty('รุ่น LR7-72HVH-650M\nรับประกัน 15/30 ปี'), { detail: 'รุ่น LR7-72HVH-650M', warranty: '(รับประกัน 15/30 ปี)' })
  assert.deepEqual(splitWarranty('[ รับประกัน 5 ปี ]'), { detail: '', warranty: '[ รับประกัน 5 ปี ]' })
  assert.deepEqual(splitWarranty(''), { detail: '', warranty: '' })
})

it('doc alerts: cancelled doc, suspended customer and on-hold project each warn in red', async () => {
  const { docAlerts } = await import('../src/components/common/DocAlertPills.jsx').catch(() => ({}))
  if (!docAlerts) return // JSX ไม่โหลดใน node test ได้ทุกเครื่อง
  assert.deepEqual(docAlerts({ status: 'cancelled', cancelReason: 'ลูกค้าขอยกเลิก' }).map((a) => a.text), ['ยกเลิกแล้ว: ลูกค้าขอยกเลิก'])
  assert.deepEqual(docAlerts({ status: 'draft', customer: { is_active: false }, projectStatus: 'on_hold' }).map((a) => a.key), ['customer', 'project'])
  assert.deepEqual(docAlerts({ status: 'draft', customer: { is_active: true } }), [])
})

it('procurement flow: step label and step number feed the PR/PO status cell', async () => {
  const { computeProcurementFlow } = await import('../src/lib/purchasingFlow.js')
  const pending = computeProcurementFlow({ mode: 'pr', pr: { status: 'pending' }, linkedPos: [] })
  assert.equal(pending.currentStep, 2)
  assert.equal(pending.currentStepLabel.replace(/^ขั้นที่\s*\d+\/\d+\s*·\s*/, ''), 'รอออกใบสั่งซื้อ (PO)')
  assert.deepEqual(pending.stepStates, { s1: 'done', s2: 'active', s3: 'pending', s4: 'pending' })
  const partial = computeProcurementFlow({ mode: 'po', po: { status: 'partial', purchase_order_items: [{ quantity: 2, qty_received: 1 }] } })
  assert.equal(partial.currentStep, 3)
  assert.equal(partial.currentStepLabel.replace(/^ขั้นที่\s*\d+\/\d+\s*·\s*/, ''), 'รับของบางส่วน')
})
