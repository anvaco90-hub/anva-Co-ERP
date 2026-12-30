import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildJobCostSheet, contractOf, costDocGroups, expenseBucket, projectAlerts, quotationChoices, writeOffIssues } from '../src/lib/jobCostSheet.js'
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

// S2: credit notes cut revenue; only cash/bank refunds take back money already received; cancelled CNs ignored
it('active credit notes reduce projected margin; refunds reduce left-after-cost', () => {
  const s = buildJobCostSheet({
    quotations: [{ status: 'approved', after_discount: 100000, vat_amount: 7000 }],
    receipts: [{ billing_id: 'b1', status: 'ออกแล้ว', subtotal: 30000, total_amount: 32100 }],
    pos: [{ subtotal: 10000, status: 'อนุมัติ' }],
    creditNotes: [
      { invoice_id: 'b1', status: 'ออกแล้ว', subtotal: 1000, total_amount: 1070, refund_method: 'bank' },
      { invoice_id: 'b1', status: 'ออกแล้ว', subtotal: 500, total_amount: 535, refund_method: 'ar' },
      { invoice_id: 'b1', status: 'ยกเลิก', subtotal: 9000, total_amount: 9630, refund_method: 'cash' },
    ],
  })
  assert.deepEqual(s.credited, { count: 2, subtotal: 1500, total: 1605, refunded: 1000 })
  assert.equal(s.received.subtotal, 30000, 'received stays the receipts total')
  assert.equal(s.leftAfterCost, 19000) // 30000 - 1000 refunded - 10000
  assert.equal(s.projectedMargin, 88500) // 100000 - 1500 credited - 10000
})

// H5: payroll runs saved with the project are labor cost at employer cost; cancelled/draft runs are not
it('payroll entries of the project count as labor at gross + employer SSF', () => {
  const s = buildJobCostSheet({
    payrollEntries: [
      { id: 'p1', run_code: 'PAY-1', emp_name: 'ก', pay_date: '2026-12-31', gross_pay: 15000, ssf_employer: 750, status: 'paid' },
      { id: 'p2', run_code: 'PAY-1', emp_name: 'ข', pay_date: '2026-12-31', gross_pay: 9000, ssf_employer: 450, status: 'cancelled' },
      { id: 'p3', run_code: 'PAY-2', emp_name: 'ค', pay_date: '2026-12-31', gross_pay: 1000, ssf_employer: 0, status: 'draft' },
    ],
  })
  assert.equal(s.sources.payroll, 15750)
  assert.equal(s.buckets.labor, 15750)
  assert.equal(s.totalCost, 15750)
  const line = s.lines.find((l) => l.source === 'payroll')
  assert.equal(line.category, 'หมวดค่าแรงงานและการติดตั้ง')
  assert.equal(line.no, 'PAY-1')
})

// P10 (175): lot usage splits an issue line; own PO lots are not costed again, other lots are;
// this project's PO lots used by another project come back as a credit at lot cost
it('lot usage: own-PO lots skipped, other lots costed, lots used elsewhere credited', () => {
  const s = buildJobCostSheet({
    project: { id: 'A' },
    pos: [{ id: 'poA', subtotal: 1000, status: 'อนุมัติ', purchase_order_items: [{ item_id: 'X' }] }],
    stockIssues: [{ id: 'i1', issue_no: 'ISS1', issue_date: '2026-12-01', approval_status: 'อนุมัติแล้ว',
      stock_issue_items: [{ id: 'l1', item_id: 'X', quantity: 15, unit_cost: 110 }] }],
    // 10 from A's own PO lot, 5 from a central lot
    lotUsage: [
      { issue_item_id: 'l1', qty: 10, lot_type: 'receipt', source_project_id: 'A' },
      { issue_item_id: 'l1', qty: 5, lot_type: 'receipt', source_project_id: null },
    ],
    lotTransfersOut: [
      { qty: 2, lot_unit_cost: 100, lot_type: 'receipt', source_project_id: 'A', inventory_items: { item_name: 'X' },
        stock_issues: { id: 'iB', issue_no: 'ISS9', issue_date: '2026-12-05', project_id: 'B', approval_status: 'อนุมัติแล้ว', projects: { project_code: 'PRJ-B' } } },
      { qty: 9, lot_unit_cost: 100, lot_type: 'receipt', source_project_id: 'A',
        stock_issues: { id: 'iC', project_id: 'B', approval_status: 'ยกเลิก' } },
    ],
  })
  // old rule would skip all 15 (item X is on A's PO): 0 stock cost
  assert.equal(s.store.issuedTotal, 550) // 5 x 110
  assert.equal(s.store.transferredOut, 200) // 2 x 100, cancelled issue ignored
  assert.equal(s.sources.stock, 350)
  assert.equal(s.store.netStoreDelta, s.sources.stock)
  assert.equal(s.directCost, 1350)
  assert.ok(s.stockRows.some((r) => r.inPo && r.qty === 10))
  assert.ok(s.stockRows.some((r) => r.kind === 'transfer' && r.itemName.includes('PRJ-B')))
})

it('lot usage covering part of a line: the rest keeps the old item rule', () => {
  const base = { project: { id: 'A' }, stockIssues: [{ id: 'i1', approval_status: 'อนุมัติแล้ว', stock_issue_items: [{ id: 'l1', item_id: 'X', quantity: 4, unit_cost: 10 }] }],
    lotUsage: [{ issue_item_id: 'l1', qty: 1, lot_type: 'receipt', source_project_id: 'Z' }] }
  assert.equal(buildJobCostSheet(base).store.issuedTotal, 40) // X not on A's PO: all 4 costed
  const bought = buildJobCostSheet({ ...base, pos: [{ subtotal: 1, purchase_order_items: [{ item_id: 'X' }] }] })
  assert.equal(bought.store.issuedTotal, 10) // 1 from Z's lot costed, uncovered 3 skipped (bought on A's PO)
})

// P7 (177): a direct stock-in for the project is costed at once; its own lot is then skipped when issued
it('direct stock-in (STK-IN journal) is project cost; issues from its lot are not costed again', () => {
  const s = buildJobCostSheet({
    project: { id: 'A' },
    stockIns: [
      { id: 'j1', entry_no: 'JV1', entry_date: '2026-12-01', accounting_status: 'อนุมัติแล้ว', journal_entry_lines: [{ debit: 500 }, { debit: 0 }] },
      { id: 'j2', entry_no: 'JV2', entry_date: '2026-12-01', accounting_status: 'รอดำเนินการ', journal_entry_lines: [{ debit: 900 }] },
    ],
    stockIssues: [{ id: 'i1', approval_status: 'อนุมัติแล้ว', stock_issue_items: [{ id: 'l1', item_id: 'X', quantity: 5, unit_cost: 100 }] }],
    lotUsage: [{ issue_item_id: 'l1', qty: 5, lot_type: 'receipt', source_project_id: 'A' }],
  })
  assert.equal(s.sources.stockIn, 500)
  assert.equal(s.sources.stock, 0)
  assert.equal(s.directCost, 500)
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

it('forecast profit takes off credit notes and the larger of budget and cost', () => {
  const base = { project: { budget_total: 500, contract_amount: 1070 }, creditNotes: [{ invoice_id: 'b1', status: 'ออกแล้ว', subtotal: 50 }] }
  assert.equal(buildJobCostSheet(base).projectedMargin, 450)
  assert.equal(buildJobCostSheet({ ...base, expenses: [{ id: 'e', subtotal: 800 }] }).projectedMargin, 150)
})

// a cash sale has no BL and is not in the contract, so its credit note only takes back the money received
it('credit note of a cash sale lowers the money left, not the forecast profit', () => {
  const s = buildJobCostSheet({
    receipts: [{ billing_id: null, status: 'ออกแล้ว', subtotal: 10000, total_amount: 10700 }],
    creditNotes: [{ invoice_id: null, status: 'ออกแล้ว', subtotal: 1000, total_amount: 1070, refund_method: 'cash' }],
  })
  assert.equal(s.projectedMargin, 0)
  assert.equal(s.credited.subtotal, 0) // the project list takes this off the contract too
  assert.equal(s.leftAfterCost, 9000)
})

it('lots decide first; quantity without lots is limited to what is left of the PO', () => {
  const lines = (id, quantity) => [{ id, item_id: 'X', quantity, unit_cost: 100 }]
  const s = buildJobCostSheet({
    project: { id: 'A' },
    pos: [{ id: 'po', subtotal: 500, purchase_order_items: [{ item_id: 'X', quantity: 5 }] }],
    stockIssues: [
      { id: 'old', issue_date: '2026-01-01', stock_issue_items: lines('l1', 4) }, // before 175: no lots
      { id: 'new', issue_date: '2026-02-01', stock_issue_items: lines('l2', 3) },
    ],
    lotUsage: [{ issue_item_id: 'l2', qty: 3, lot_type: 'receipt', source_project_id: 'A' }],
  })
  assert.equal(s.sources.stock, 200) // 7 issued - 5 on the PO
})

it('returning a unit that came from an own PO lot gives no credit', () => {
  const s = buildJobCostSheet({
    project: { id: 'A' },
    pos: [{ id: 'po', subtotal: 300, purchase_order_items: [{ item_id: 'X', quantity: 3 }] }],
    stockIssues: [{ id: 'i', issue_date: '2026-01-01', stock_issue_items: [{ id: 'l', item_id: 'X', quantity: 2, unit_cost: 100 }] }],
    lotUsage: [{ issue_item_id: 'l', qty: 2, lot_type: 'receipt', source_project_id: 'A' }],
    stockAdjustments: [{ id: 'r', item_id: 'X', qty_before: 0, qty_after: 1, unit_cost: 100, created_at: '2026-01-02' }],
  })
  assert.equal(s.sources.stock, 0)
  assert.equal(s.directCost, 300)
})

// Returned goods sit in an 'adjustment' lot of the project. A bought 4 x 100 and issued 3 (dev case NC-027, 2026-12-30).
const returnCase = ({ firstLot = 'A', uses = [] } = {}) => {
  const day = '2026-12-30'
  const issue = (id, project_id) => ({ id, issue_no: id, issue_date: day, project_id, approval_status: 'อนุมัติแล้ว' })
  const usage = [
    { issue_item_id: 'l1', item_id: 'X', qty: 3, lot_unit_cost: 100, lot_type: 'receipt', source_project_id: firstLot, created_at: `${day}T07:00:00Z`, stock_issues: issue('i1', 'A') },
    ...uses.map((u, n) => ({ issue_item_id: `u${n}`, item_id: 'X', lot_unit_cost: 100, source_project_id: 'A', created_at: `${day}T0${8 + n}:00:00Z`, ...u, stock_issues: issue(`iu${n}`, u.to) })),
  ]
  const line = (id, quantity) => [{ id, item_id: 'X', quantity, unit_cost: 100 }]
  return buildJobCostSheet({
    project: { id: 'A' },
    stockIns: firstLot === 'A' ? [{ id: 'j', entry_date: day, accounting_status: 'อนุมัติแล้ว', journal_entry_lines: [{ debit: 400 }] }] : [],
    stockIssues: [
      { ...issue('i1', 'A'), stock_issue_items: line('l1', 3) },
      ...uses.flatMap((u, n) => (u.to === 'A' ? [{ ...issue(`iu${n}`, 'A'), stock_issue_items: line(`u${n}`, u.qty) }] : [])),
    ],
    stockAdjustments: [{ id: 'r', item_id: 'X', qty_before: 1, qty_after: 3, unit_cost: 100, created_at: `${day}T07:30:00Z` }],
    lotUsage: usage.filter((u) => u.stock_issues.project_id === 'A'),
    lotTransfersOut: usage.filter((u) => u.source_project_id === 'A'),
  })
}

it('returned own goods used by another project are credited, on the day of the return too', () => {
  const s = returnCase({ uses: [{ to: 'B', qty: 1, lot_type: 'receipt' }, { to: 'B', qty: 1, lot_type: 'adjustment' }] })
  assert.equal(s.store.transferredOut, 200)
  assert.equal(s.directCost, 200)
})

it('returned own goods issued to the same project again are not costed again', () => {
  const s = returnCase({ uses: [{ to: 'A', qty: 2, lot_type: 'adjustment' }] })
  assert.equal(s.directCost, 400)
})

it('returned goods from central stock were credited by the return: no second credit, and costed when reissued', () => {
  assert.equal(returnCase({ firstLot: null }).directCost, 100) // 3 issued - 2 returned
  const other = returnCase({ firstLot: null, uses: [{ to: 'B', qty: 2, lot_type: 'adjustment' }] })
  assert.equal(other.store.transferredOut, 0)
  assert.equal(other.directCost, 100)
  assert.equal(returnCase({ firstLot: null, uses: [{ to: 'A', qty: 2, lot_type: 'adjustment' }] }).directCost, 300)
})

it('an own unit is credited once: reissued to its project, it is no longer in the store for others', () => {
  const s = returnCase({ uses: [{ to: 'A', qty: 1, lot_type: 'adjustment' }, { to: 'B', qty: 1, lot_type: 'adjustment' }] })
  assert.equal(s.directCost, 300)
})

// write-offs: [who picked, quantity, [[lot type, lot owner, quantity]...]]; events run in order, one minute apart
const storeCase = (events, { bought = 4, project = 'A' } = {}) => {
  const issues = []
  const usage = []
  const adjustments = []
  const moves = []
  events.forEach(([kind, who, qty, cuts = []], n) => {
    const at = `2026-12-30T08:${String(n + 10)}:00Z`
    if (kind === 'issue') {
      const head = { id: `i${n}`, issue_no: `ISS${n}`, issue_date: '2026-12-30', project_id: who, approval_status: 'อนุมัติแล้ว' }
      issues.push({ ...head, stock_issue_items: [{ id: `l${n}`, item_id: 'X', quantity: qty, unit_cost: 100 }] })
      for (const [lot_type, source_project_id, q] of cuts) usage.push({ issue_item_id: `l${n}`, item_id: 'X', qty: q, lot_unit_cost: 100, lot_type, source_project_id, created_at: at, stock_issues: head })
      return
    }
    const [before, after] = kind === 'return' ? [0, qty] : [qty, 0]
    adjustments.push({ id: `a${n}`, adj_no: `ADJ${n}`, item_id: 'X', source_project_id: who, qty_before: before, qty_after: after, unit_cost: 100, created_at: at })
    for (const [lot_type, source_project_id, q] of cuts) moves.push({ item_id: 'X', qty: -q, unit_cost: 100, lot_type, source_project_id, created_at: at })
  })
  const w = writeOffIssues(adjustments, moves)
  const all = [...usage, ...w.usage]
  return buildJobCostSheet({
    project: { id: project },
    stockIns: project === 'A' && bought ? [{ id: 'j', entry_date: '2026-12-30', accounting_status: 'อนุมัติแล้ว', journal_entry_lines: [{ debit: bought * 100 }] }] : [],
    stockIssues: [...issues, ...w.issues].filter((i) => i.project_id === project),
    stockAdjustments: adjustments.filter((a) => a.source_project_id === project),
    lotUsage: all.filter((u) => u.stock_issues.project_id === project),
    lotTransfersOut: all.filter((u) => u.source_project_id === project),
  })
}
const returned = [['issue', 'A', 4, [['receipt', 'A', 4]]], ['return', 'A', 3]]

it('write-off of returned own goods stays the cost of the project, once', () => {
  assert.equal(storeCase([...returned, ['out', 'A', 2, [['adjustment', 'A', 2]]]]).directCost, 400)
})

it('written-off units are not credited again when returned goods are used elsewhere (dev case NC-028)', () => {
  const s = storeCase([
    ...returned,
    ['out', 'A', 2, [['adjustment', 'A', 2]]],
    ['issue', 'B', 1, [['adjustment', 'A', 1]]],
    ['issue', 'A', 2, [['receipt', null, 2]]],
    ['return', 'A', 2],
    ['issue', 'B', 2, [['adjustment', 'A', 2]]],
  ])
  assert.equal(s.directCost, 300) // 4 bought, 1 on site, 2 scrapped, 1 used by B
})

it('write-off of central goods is a cost of the project picked on it', () => {
  const s = storeCase([['out', 'A', 1, [['receipt', null, 1]]]], { bought: 0 })
  assert.equal(s.directCost, 100)
  assert.match(s.stockRows[0].itemName, /ตัดชำรุด/)
})

it('write-off picked by another project or the office credits the owner of the lot', () => {
  for (const who of ['B', null]) assert.equal(storeCase([['out', who, 1, [['receipt', 'A', 1]]]]).directCost, 300)
  assert.equal(storeCase([['out', 'B', 1, [['receipt', 'A', 1]]]], { project: 'B' }).directCost, 100)
})

it('a unit scrapped in the store was never on site: a later return of central goods is still credited', () => {
  const s = storeCase([['out', 'A', 2, [['receipt', 'A', 2]]], ['issue', 'A', 2, [['receipt', null, 2]]], ['return', 'A', 2]])
  assert.equal(s.directCost, 400)
})
