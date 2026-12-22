import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildJobCostSheet, contractOf, costDocGroups, expenseBucket, projectAlerts, quotationChoices } from '../src/lib/jobCostSheet.js'
import { accountNameCodeMismatch, boqImportedRows, budgetCategoryByCode, budgetUnitCost, editedBudgetAmount } from '../src/lib/projectFinancials.js'

describe('jobCostSheet', () => {
  it('contract from approved quotation, else project amount as VAT-inclusive', () => {
    assert.deepEqual(contractOf({}, [{ status: 'approved', quotation_no: 'QT1', after_discount: 100000, vat_amount: 7000 }, { status: 'draft', after_discount: 5 }]),
      { subtotal: 100000, vat: 7000, total: 107000, source: 'QT1' })
    assert.deepEqual(contractOf({ contract_amount: 107 }, []), { subtotal: 100, vat: 7, total: 107, source: 'มูลค่าสัญญาในโครงการ' })
  })

  it('buckets expenses by category', () => {
    assert.equal(expenseBucket({ expense_category: 'ค่าแรงช่าง' }), 'labor')
    assert.equal(expenseBucket({ expense_category: 'ค่าขนส่งสินค้า' }), 'transport')
    assert.equal(expenseBucket({ expense_category: 'ค่าน้ำมันรถ' }), 'fuel')
    assert.equal(expenseBucket({ expense_category: 'ค่าเบ็ดเตล็ด' }), 'other')
  })

  it('sums installments, received, costs; skips cancelled and PO-linked expenses', () => {
    const s = buildJobCostSheet({
      quotations: [{ status: 'approved', after_discount: 100000, vat_amount: 7000 }],
      plannedInstallments: [{}, {}, {}],
      billings: [
        { id: 'b1', installment_seq: 1, subtotal: 30000, vat_amount: 2100, total_amount: 32100, status: 'เก็บเงินแล้ว' },
        { id: 'bx', installment_seq: 2, subtotal: 999, status: 'ยกเลิก' },
      ],
      receipts: [{ billing_id: 'b1', status: 'ออกแล้ว', subtotal: 30000, total_amount: 32100, wht_amount: 900, wht_rate: 3, net_received: 31200 }],
      pos: [{ subtotal: 10000, vendors: { vendor_name: 'ร้าน ก' }, status: 'อนุมัติ' }, { subtotal: 5000, status: 'ยกเลิก' }],
      expenses: [
        { subtotal: 2000, expense_category: 'ค่าขนส่ง', status: 'จ่ายเงินแล้ว' },
        { subtotal: 7000, po_id: 'p', expense_category: 'วัสดุ', status: 'จ่ายเงินแล้ว' },
      ],
      fleet: [{ amount: 500 }],
      laborLines: [{ amount: 3000, sheet_status: 'จ่ายแล้ว' }, { amount: 800, sheet_status: 'ร่าง' }],
      retentionPayments: [{ amount: 1000 }],
      officeAllocated: 1500,
    })
    assert.deepEqual(s.installments[0], { id: 'b1', no: undefined, seq: 1, date: undefined, dueDate: undefined, pct: 30, subtotal: 30000, vat: 2100, total: 32100, received: 32100, wht: 900, whtRate: 3, net: 31200 })
    assert.deepEqual(s.billed, { count: 1, planned: 3, pct: 30, subtotal: 30000, vat: 2100, total: 32100 })
    assert.deepEqual(s.buckets, { materials: 10000, stock: 0, transport: 2000, fuel: 500, labor: 4000, office: 1500, salary: 0, other: 0 })
    assert.equal(s.totalCost, 18000)
    assert.equal(s.leftAfterCost, 12000)
    assert.equal(s.projectedMargin, 82000)
    assert.equal(s.laborPending, 800)
    assert.deepEqual(s.vendors, [{ name: 'ร้าน ก', amount: 10000 }])
  })
})

it('salaryAllocated lands in its own bucket and total cost', () => {
  const s = buildJobCostSheet({ officeAllocated: 100, salaryAllocated: 250 })
  assert.equal(s.buckets.office, 100)
  assert.equal(s.buckets.salary, 250)
  assert.equal(s.totalCost, 350)
})

const input = {
  project: { budget_total: 10000 },
  budgetItems: [{ category: 'หมวดค่าแรงงานและการติดตั้ง', budgeted_amount: 4000, actual_spent: 99999 }],
  pos: [{ id: 'po1', po_no: 'PO1', order_date: '2026-03-01', subtotal: 1000, purchase_order_items: [{ po_id: 'po1', item_id: 'A' }] }],
  stockIssues: [
    { id: 'i1', issue_no: 'ISS1', issue_date: '2026-04-02', approval_status: 'อนุมัติแล้ว', stock_issue_items: [
      { item_id: 'A', quantity: 2, unit_cost: 100 }, { item_id: 'B', quantity: 3, unit_cost: 100 }] },
    { id: 'i2', approval_status: 'รออนุมัติ', stock_issue_items: [{ item_id: 'B', quantity: 50, unit_cost: 100 }] },
  ],
  expenses: [
    { id: 'e1', subtotal: 200, account_code: '5130-01', expense_date: '2026-03-05' },
    { id: 'e2', subtotal: 50, expense_category: 'ค่าแรงช่าง', expense_date: '2026-03-06' },
  ],
  fleet: [{ amount: 40, transaction_date: '2026-03-07' }],
  retentionPayments: [{ amount: 60, pay_date: '2026-04-08' }],
}

it('stock counts only items not bought on the project PO, approved issues only', () => {
  const s = buildJobCostSheet(input)
  assert.equal(s.sources.stock, 300)
  assert.equal(s.stockRows.length, 2)
  assert.equal(s.stockRows.find((r) => r.inPo).amount, 200)
  assert.equal(s.store.netStoreDelta, s.sources.stock)
  assert.equal(s.directCost, 1650)
})

it('categories and months add up from the same lines', () => {
  const s = buildJobCostSheet(input)
  assert.deepEqual(s.categories.map((c) => c.actual), [1300, 50, 0, 260, 40, 0])
  assert.deepEqual(s.monthly, [{ month: '2026-03', amount: 1290 }, { month: '2026-04', amount: 360 }])
})

it('budget ignores actual_spent and falls back to the budget items', () => {
  const s = buildJobCostSheet(input)
  assert.deepEqual([s.budget, s.remaining, s.usagePct], [10000, 8350, 16.5])
  assert.equal(buildJobCostSheet({ ...input, project: {} }).budget, 4000)
})

it('returns above issues go negative', () => {
  const s = buildJobCostSheet({ pos: [{ subtotal: 1000 }], stockAdjustments: [{ item_id: 'B', qty_before: 0, qty_after: 2, unit_cost: 100 }] })
  assert.equal(s.sources.stock, -200)
  assert.equal(s.directCost, 800)
})

// POForm never writes purchase_orders.subtotal: it stays 0, total_amount is the raw item sum, grand_total includes VAT
it('PO cost is grand_total less VAT, whatever the tax type', () => {
  const s = buildJobCostSheet({ pos: [
    { id: 'x', subtotal: 0, total_amount: 3105, grand_total: 3322.35, vat_amount: 217.35, tax_type: 'vat_excluded' },
    { id: 'y', subtotal: 0, total_amount: 107, grand_total: 107, vat_amount: 7, tax_type: 'vat_included' },
  ] })
  assert.equal(s.sources.po, 3205)
})

// seen on dev: a PO line lost its item_id after receipt, but the received lot still names the item
it('an item received against the PO counts as PO-bought even when the PO line has no item_id', () => {
  const s = buildJobCostSheet({
    pos: [{ id: 'po', grand_total: 3322.35, vat_amount: 217.35, purchase_order_items: [{ item_id: null, goods_receipt_items: [{ stock_lots: [{ item_id: 'A' }] }] }] }],
    stockIssues: [{ id: 'i', stock_issue_items: [{ item_id: 'A', quantity: 3, unit_cost: 1035 }] }],
  })
  assert.equal(s.sources.stock, 0)
  assert.equal(s.directCost, 3105)
})

it('an old expense whose subtotal column was never filled still counts, less VAT', () => {
  const s = buildJobCostSheet({ expenses: [{ id: 'e', subtotal: 0, total_amount: 107, vat_amount: 7 }] })
  assert.equal(s.sources.expense, 100)
})

it('fuel claimed for input VAT is costed without the VAT', () => {
  const s = buildJobCostSheet({ fleet: [{ id: 'f', amount: 107, vat_claim: true }, { id: 'g', amount: 50 }] })
  assert.equal(s.sources.fleet, 150)
})

it('every one of the six budget categories receives its own spend', () => {
  const s = buildJobCostSheet({
    budgetItems: [],
    expenses: ['5110-01', '5120-01', '5140-01', '5130-01', '5200-01'].map((account_code, i) => ({ id: `e${i}`, account_code, subtotal: i + 1 })),
  })
  assert.deepEqual(s.categories.map((c) => c.actual), [1, 2, 3, 4, 5, 0])
})

// QuotationForm stores after_discount with VAT inside when prices include VAT, and grand_total net of WHT
it('contract value: VAT is not added twice, and withholding tax does not shrink it', () => {
  const inc = contractOf({}, [{ status: 'approved', tax_type: 'vat_included', after_discount: 1070, vat_amount: 70, grand_total: 1060 }])
  assert.deepEqual([inc.subtotal, inc.vat, inc.total], [1000, 70, 1070])
  const exempt = contractOf({}, [{ status: 'approved', tax_type: 'vat_exempt', after_discount: 500, vat_amount: 0 }])
  assert.deepEqual([exempt.subtotal, exempt.vat, exempt.total], [500, 0, 500])
})

const docs = {
  pos: [
    { id: 'p1', po_no: 'PO1', status: 'open', subtotal: 100, vendors: { vendor_name: 'ร้านเล็ก' }, purchase_order_items: [{ item_id: 'A', item_name: 'สายไฟ', quantity: 2, unit: 'ม้วน' }] },
    { id: 'p2', po_no: 'PO2', status: 'received', subtotal: 900, vendors: { vendor_name: 'ร้านใหญ่' } },
  ],
  expenses: [{ id: 'e1', expense_no: 'EXP1', subtotal: 50, description: 'ค่าขนส่ง', vendor_name: 'ขนส่งเร็ว' }],
  stockIssues: [{ id: 'i', issue_no: 'ISS1', stock_issue_items: [{ item_id: 'A', quantity: 1, unit_cost: 40, inventory_items: { item_name: 'สายไฟ', unit: 'ม้วน' } }] }],
}

it('cost documents: biggest first, searchable by number, shop or item; rows already in a PO add nothing', () => {
  const s = buildJobCostSheet(docs)
  const ids = (q) => costDocGroups(s, q).flatMap((g) => g.rows.map((r) => r.no))
  assert.deepEqual(ids(''), ['PO2', 'PO1', 'EXP1', 'ISS1'])
  assert.deepEqual(ids(' po1 '), ['PO1'])
  assert.deepEqual(ids('ขนส่งเร็ว'), ['EXP1'])
  assert.deepEqual(costDocGroups(s, 'สายไฟ').map((g) => [g.key, g.amount]), [['po', 100], ['stock', 0]])
  assert.deepEqual(ids('ไม่มี'), [])
  assert.equal(costDocGroups(s).reduce((t, g) => t + g.amount, 0), s.directCost)
})

it('alerts: what is late, over budget or still waiting; a healthy project has none', () => {
  const s = buildJobCostSheet({
    ...docs,
    project: { budget_total: 500 },
    billings: [
      { id: 'b1', installment_seq: 1, subtotal: 100, total_amount: 107, due_date: '2026-12-01' },
      { id: 'b2', installment_seq: 2, subtotal: 200, total_amount: 214, due_date: '2026-12-18' },
    ],
  })
  const titles = projectAlerts(s, { status: 'in_progress', end_date: '2026-12-10' }, '2026-12-18').map((a) => a.title)
  assert.deepEqual(titles, ['เลยกำหนดสัญญา', 'ใช้เกินงบรวม', 'เลยกำหนดรับเงิน 1 งวด', 'รอรับเงิน 1 งวด', 'PO ยังรับของไม่ครบ 1 ใบ'])
  assert.equal(projectAlerts(s, { end_date: '2026-12-10', contract_extension_end: '2026-12-18' }, '2026-12-18').some((a) => a.title === 'เลยกำหนดสัญญา'), false)
  assert.deepEqual(projectAlerts(buildJobCostSheet({}), {}, '2026-12-18'), [])
})

it('an expense is split over budget categories by its lines, pre-VAT and to the satang', () => {
  const s = buildJobCostSheet({ expenses: [{ id: 'e', subtotal: 100, account_code: '5110-01', expense_items: [
    { line_total: 107, account_code: '5110-01' }, { line_total: 107, account_code: '5120-01' }, { line_total: 107, account_code: '5130-01' },
  ] }] })
  assert.deepEqual(s.categories.map((c) => c.actual), [33.33, 33.33, 0, 33.34, 0, 0])
  assert.equal(s.lines.length, 1)
  assert.equal(s.directCost, 100)
})

it('an expense with no line amounts keeps the header account', () => {
  const s = buildJobCostSheet({ expenses: [{ id: 'e', subtotal: 100, account_code: '5120-01', expense_items: [{ line_total: 0, account_code: '5110-01' }] }] })
  assert.equal(s.categories[1].actual, 100)
})

it('unallocated is the typed budget less the budget items; negative when over-allocated', () => {
  const items = (n) => [{ category: 'หมวดค่าแรงงานและการติดตั้ง', budgeted_amount: n }]
  assert.equal(buildJobCostSheet({ project: { budget_total: 100 }, budgetItems: items(80) }).unallocated, 20)
  assert.equal(buildJobCostSheet({ project: { budget_total: 100 }, budgetItems: items(130) }).unallocated, -30)
  assert.equal(buildJobCostSheet({ budgetItems: items(80) }).unallocated, 0)
})

it('editing a row without a unit cost keeps its budget', () => {
  assert.equal(budgetUnitCost({ unit_cost: 0, quantity: 1, budgeted_amount: 5000 }), 5000)
  assert.equal(Math.round(budgetUnitCost({ unit_cost: 0, quantity: 3, budgeted_amount: 100 }) * 3 * 100) / 100, 100)
  assert.equal(budgetUnitCost({ unit_cost: 25, quantity: 4, budgeted_amount: 100 }), 25)
})

it('a rename keeps the stored budget; changing quantity or price recomputes it', () => {
  const rename = (row) => editedBudgetAmount(row, { ...row, unit_cost: String(budgetUnitCost(row)), item_name: 'x' })
  assert.equal(rename({ unit_cost: 33.33, quantity: 3, budgeted_amount: 100 }), 100)
  assert.equal(rename({ unit_cost: 100, quantity: 0.5, budgeted_amount: 100 }), 100)
  assert.equal(rename({ unit_cost: 0, quantity: 3, budgeted_amount: 100 }), 100)
  assert.equal(editedBudgetAmount({ unit_cost: 10, quantity: 2, budgeted_amount: 20 }, { unit_cost: '10', quantity: '5' }), 50)
})

it('a PO is costed in its budget category; without one it stays materials', () => {
  const s = buildJobCostSheet({ pos: [{ id: 'a', subtotal: 100, budget_category: 'หมวดค่าผู้รับเหมาช่วงและบริการภายนอก' }, { id: 'b', subtotal: 40 }] })
  assert.deepEqual(s.categories.map((c) => c.actual), [40, 0, 0, 100, 0, 0])
})

it('rows from any BOQ count as already imported, manual rows do not', () => {
  assert.deepEqual(boqImportedRows([{ po_ref: 'BOQ-1' }, { po_ref: 'BOQ-1' }, { po_ref: 'BOQ-2' }, { po_ref: '-' }, {}]), { count: 3, refs: ['BOQ-1', 'BOQ-2'] })
})

it('the store charges the quantity the PO did not pay for', () => {
  const s = buildJobCostSheet({
    pos: [{ id: 'po', subtotal: 500, purchase_order_items: [{ item_id: 'A', quantity: 5 }] }],
    stockIssues: [{ id: 'i', issue_date: '2026-01-01', stock_issue_items: [{ item_id: 'A', quantity: 8, unit_cost: 100 }] }],
  })
  assert.equal(s.sources.stock, 300)
  assert.equal(s.store.netStoreCost, 300)
  assert.deepEqual(s.stockRows.map((r) => [r.qty, r.inPo]), [[5, true], [3, false]])
})

it('without an approved quotation one is the contract: the chosen, else the newest', () => {
  const qs = [
    { id: 'a', quotation_no: 'QT1', status: 'draft', issue_date: '2026-01-01', after_discount: 100, vat_amount: 7 },
    { id: 'b', quotation_no: 'QT2', status: 'draft', issue_date: '2026-02-01', after_discount: 200, vat_amount: 14 },
  ]
  assert.equal(contractOf({}, qs).source, 'QT2')
  assert.equal(contractOf({ contract_quotation_id: 'a' }, qs).source, 'QT1')
  assert.deepEqual(quotationChoices(qs).map((q) => q.id), ['b', 'a'])
  const approved = [...qs, { id: 'c', quotation_no: 'QT3', status: 'approved', after_discount: 50, vat_amount: 0 }]
  assert.equal(contractOf({ contract_quotation_id: 'a' }, approved).source, 'QT3')
  assert.deepEqual(quotationChoices(approved), [])
})

it('forecast profit uses the budget until spending passes it; unpaid and open amounts are reported', () => {
  const base = { project: { budget_total: 500, contract_amount: 1070 }, pos: [{ id: 'po', subtotal: 100, status: 'open', budget_category: 'หมวดค่าผู้รับเหมาช่วงและบริการภายนอก' }] }
  const under = buildJobCostSheet({ ...base, expenses: [{ id: 'e', subtotal: 100, total_amount: 107, remaining_amount: 53.5, pay_status: 'ชำระบางส่วน' }] })
  assert.equal(under.projectedMargin, 500)
  assert.deepEqual(under.pending, { po: 100, expense: 50 })
  assert.equal(under.buckets.labor, 100)
  assert.equal(buildJobCostSheet({ ...base, expenses: [{ id: 'e', subtotal: 800 }] }).projectedMargin, 100)
})

it('office allocation counts against the budget, not on top of it', () => {
  const s = buildJobCostSheet({ project: { budget_total: 500, contract_amount: 1070 }, officeAllocated: 100, expenses: [{ id: 'e', subtotal: 100 }] })
  assert.equal(s.projectedMargin, 500)
})

it('budgetCategoryByCode: prefix decides, unknown prefix is null', () => {
  assert.match(budgetCategoryByCode(' 5280-01 '), /โสหุ้ย/)
  assert.match(budgetCategoryByCode('1520-01'), /เครื่องจักร/)
  assert.equal(budgetCategoryByCode('6100-01'), null)
})

it('accountNameCodeMismatch: flags only a clear conflict between name and code', () => {
  assert.match(accountNameCodeMismatch('5280-01', 'ค่าเช่ารถ').byName, /เครื่องจักร/)
  assert.equal(accountNameCodeMismatch('5140-02', 'ค่าเช่าเครน'), null)
  assert.equal(accountNameCodeMismatch('5270-01', 'ค่าใช้จ่ายเบ็ดเตล็ด'), null)
  assert.equal(accountNameCodeMismatch('6100-01', 'ค่าเช่ารถ'), null)
})
