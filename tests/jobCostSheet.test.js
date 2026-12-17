import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildJobCostSheet, contractOf, expenseBucket } from '../src/lib/jobCostSheet.js'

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
    assert.deepEqual(s.installments[0], { id: 'b1', no: undefined, seq: 1, pct: 30, subtotal: 30000, vat: 2100, total: 32100, received: 32100, wht: 900, whtRate: 3, net: 31200 })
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
