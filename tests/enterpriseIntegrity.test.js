import test from 'node:test'
import assert from 'node:assert/strict'

import {
  computeReturnWeightedAvgCost,
  computeIssueTotalCost,
} from '../src/lib/storeAccounting.js'

import {
  resolvePoReceiveUnitCost,
  buildReceivePayloadItems,
} from '../src/lib/goodsReceiptUtils.js'

import {
  calculateStoreMaterialNetCost,
  computeProjectFinancialSummary,
  resolveProjectContractInfo,
  normalizeBudgetCategory,
  resolveExpenseBudgetCategory,
  isCancelledStatus,
  isApprovedQuotationStatus,
} from '../src/lib/projectFinancials.js'

import {
  detectWhtFormType,
  computePoPaymentAccountingPlan,
  ADVANCE_DEPOSIT_ACCOUNT_CODE,
} from '../src/lib/poPaymentAccounting.js'

import { BUDGET_CATEGORIES } from '../src/lib/projects.js'

test('Store Accounting: computeReturnWeightedAvgCost recalculates accurately', () => {
  // 10 units @ 100 baht, return 5 units @ 160 baht -> (1000 + 800) / 15 = 120 baht
  const avg = computeReturnWeightedAvgCost({
    curQty: 10,
    curAvgCost: 100,
    returnQty: 5,
    returnUnitCost: 160,
  })
  assert.equal(avg, 120)

  // Empty stock return: 0 units @ 0 baht, return 4 units @ 250 baht -> 250 baht
  const emptyStockAvg = computeReturnWeightedAvgCost({
    curQty: 0,
    curAvgCost: 0,
    returnQty: 4,
    returnUnitCost: 250,
  })
  assert.equal(emptyStockAvg, 250)

  // Zero return qty keeps current avg cost
  const zeroReturnAvg = computeReturnWeightedAvgCost({
    curQty: 20,
    curAvgCost: 85.5,
    returnQty: 0,
    returnUnitCost: 100,
  })
  assert.equal(zeroReturnAvg, 85.5)
})

test('Goods Receipt Valuation: resolvePoReceiveUnitCost correctly strips VAT for vat_included POs', () => {
  // PO vat_included @ 107 baht/unit -> inventory pre-VAT cost should be 100 baht
  const costIncluded = resolvePoReceiveUnitCost({
    rawUnitPrice: 107,
    po: { tax_type: 'vat_included', vat_rate: 7 },
  })
  assert.equal(costIncluded, 100)

  // PO vat_excluded @ 100 baht/unit -> pre-VAT cost remains 100 baht
  const costExcluded = resolvePoReceiveUnitCost({
    rawUnitPrice: 100,
    po: { tax_type: 'vat_excluded', vat_rate: 7 },
  })
  assert.equal(costExcluded, 100)

  // PO vat_exempt @ 50 baht/unit -> pre-VAT cost remains 50 baht
  const costExempt = resolvePoReceiveUnitCost({
    rawUnitPrice: 50,
    po: { tax_type: 'vat_exempt', vat_rate: 0 },
  })
  assert.equal(costExempt, 50)
})

test('Project Financials: resolveProjectContractInfo priority order', () => {
  // 1. Explicit project contract_amount has top priority
  const resExplicit = resolveProjectContractInfo(
    { contract_amount: 5000000 },
    [{ quotation_no: 'QT-1', status: 'approved', grand_total: 4500000 }],
    [{ boq_no: 'BOQ-1', grand_total: 4000000 }]
  )
  assert.equal(resExplicit.amount, 5000000)
  assert.equal(resExplicit.sourceType, 'project')

  // 2. Approved quotation when contract_amount is 0
  const resApproved = resolveProjectContractInfo(
    { contract_amount: 0 },
    [
      { quotation_no: 'QT-1', status: 'approved', grand_total: 3500000 },
      { quotation_no: 'QT-2', status: 'ลูกค้าอนุมัติ (Approved)', grand_total: 1500000 },
    ],
    [{ boq_no: 'BOQ-1', grand_total: 4000000 }]
  )
  assert.equal(resApproved.amount, 5000000)
  assert.equal(resApproved.sourceType, 'quotation_approved')

  // 3. Latest pending quotation when none is approved
  const resPending = resolveProjectContractInfo(
    { contract_amount: 0 },
    [{ quotation_no: 'QT-9', status: 'sent', grand_total: 2800000 }],
    [{ boq_no: 'BOQ-1', grand_total: 2500000 }]
  )
  assert.equal(resPending.amount, 2800000)
  assert.equal(resPending.sourceType, 'quotation_pending')

  // 4. BOQ selling price when no quotation exists
  const resBoq = resolveProjectContractInfo(
    { contract_amount: 0 },
    [],
    [{ boq_no: 'BOQ-1', status: 'approved', grand_total: 2500000 }]
  )
  assert.equal(resBoq.amount, 2500000)
  assert.equal(resBoq.sourceType, 'boq')
})

test('Project Financials: calculateStoreMaterialNetCost subtracts return transactions correctly', () => {
  const stockIssues = [
    {
      id: 'iss-1',
      status: 'completed',
      stock_issue_items: [
        { quantity: 10, unit_cost: 500 }, // 5,000
        { quantity: 2, unit_cost: 1500 }, // 3,000
      ],
    },
    {
      id: 'iss-2',
      status: 'cancelled', // Should be skipped
      stock_issue_items: [{ quantity: 100, unit_cost: 500 }],
    },
  ]

  const stockAdjustments = [
    {
      id: 'adj-1',
      qty_before: 5,
      qty_after: 8, // Returned 3 units
      unit_cost: 500, // 1,500
    },
  ]

  const result = calculateStoreMaterialNetCost(stockIssues, stockAdjustments)
  assert.equal(result.issuedTotal, 8000)
  assert.equal(result.returnedTotal, 1500)
  assert.equal(result.netStoreDelta, 6500)
  assert.equal(result.netStoreCost, 6500)
})

test('Project Financials: computeProjectFinancialSummary cross-department aggregation', () => {
  const project = {
    id: 'prj-101',
    project_code: 'PRJ-TEST',
    contract_amount: 1000000,
    budget_total: 800000,
  }

  const purchaseOrders = [
    { id: 'po-1', grand_total: 300000, paid_amount: 150000, status: 'open' },
    { id: 'po-2', grand_total: 100000, paid_amount: 100000, status: 'received' },
    { id: 'po-3', grand_total: 50000, status: 'cancelled' }, // Should be excluded
  ]

  const expenses = [
    { id: 'exp-1', total_amount: 50000, status: 'approved', account_code: '5120-01' }, // Labor
    { id: 'exp-2', total_amount: 20000, status: 'approved', account_code: '5210-01' }, // Admin
    { id: 'exp-po', total_amount: 99999, status: 'รอดำเนินการ', account_code: '5110-01', po_id: 'po-1' }, // PO owns this cost: excluded
  ]

  const stockIssues = [
    {
      id: 'iss-1',
      status: 'completed',
      stock_issue_items: [{ quantity: 10, unit_cost: 1000 }], // 10,000
    },
  ]

  const stockAdjustments = [
    {
      id: 'adj-1',
      qty_before: 0,
      qty_after: 2, // returned 2 units @ 1000 = 2,000
      unit_cost: 1000,
    },
  ]

  const summary = computeProjectFinancialSummary({
    project,
    purchaseOrders,
    expenses,
    stockIssues,
    stockAdjustments,
  })

  // PO active = 400,000
  assert.equal(summary.poTotalSpent, 400000)

  // EXP active = 70,000
  assert.equal(summary.expTotalSpent, 70000)

  // Store net = 10,000 - 2,000 = 8,000
  assert.equal(summary.netStoreDelta, 8000)

  // Total actual = 400,000 + 70,000 + 8,000 = 478,000
  assert.equal(summary.totalActualSpent, 478000)

  // Remaining budget = 800,000 - 478,000 = 322,000
  assert.equal(summary.remainingBudget, 322000)

  // Projected Gross Margin = 1,000,000 - 800,000 = 200,000 (20.0%)
  assert.equal(summary.projectedGrossMargin, 200000)
  assert.equal(summary.projectedGrossMarginPct, '20.0')

  // Actual Gross Profit = 1,000,000 - 478,000 = 522,000
  assert.equal(summary.actualGrossProfit, 522000)
})

test('Accounting & AP: detectWhtFormType identifies corporate vs individual', () => {
  // Corporate -> WHT_53
  const juristic1 = detectWhtFormType({ vendorName: 'บริษัท เอบีซี จำกัด' })
  assert.equal(juristic1.taxType, 'WHT_53')
  assert.equal(juristic1.accountCode, '2120-02')

  const juristic2 = detectWhtFormType({ vendorName: 'หจก. ยะลา คอนสตรัคชั่น' })
  assert.equal(juristic2.taxType, 'WHT_53')

  // Individual -> WHT_3
  const ind1 = detectWhtFormType({ vendorName: 'นายสมชาย ใจดี' })
  assert.equal(ind1.taxType, 'WHT_3')
  assert.equal(ind1.accountCode, '2120-01')
})

test('Accounting & AP: computePoPaymentAccountingPlan maintains Debit == Credit strictly', () => {
  // 1. Advance deposit payment before goods receipt (Dr. 1170-01 Advance Deposit, Cr. Bank)
  const depositPlan = computePoPaymentAccountingPlan({
    type: 'disburse',
    docType: 'PO',
    payAmount: 30000,
    hasGoodsReceipt: false, // No GR yet
    vendorName: 'บริษัท โซลาร์ ซัพพลาย จำกัด',
  })
  assert.equal(depositPlan.totalDebit, depositPlan.totalCredit)
  assert.equal(depositPlan.totalDebit, 30000)
  assert.equal(depositPlan.debitTargetCode, ADVANCE_DEPOSIT_ACCOUNT_CODE)

  // 2. Post-receipt PO payment with 3% WHT (Dr. 2110-01 AP, Cr. WHT 2120-02, Cr. Bank)
  const paymentPlanWithWht = computePoPaymentAccountingPlan({
    type: 'disburse',
    docType: 'PO',
    payAmount: 97000,
    totalPayable: 97000, // Net payable after WHT
    subtotalBeforeVat: 100000,
    whtRate: 3,
    totalWhtAmount: 3000,
    hasGoodsReceipt: true,
    vendorName: 'บริษัท เอ็นจิเนียริ่ง พลัส จำกัด',
  })
  assert.equal(paymentPlanWithWht.totalDebit, paymentPlanWithWht.totalCredit)
  assert.equal(paymentPlanWithWht.totalDebit, 100000)
  assert.equal(paymentPlanWithWht.whtForThisPayment, 3000)
  assert.equal(paymentPlanWithWht.whtTaxType, 'WHT_53')
})

test('Project Financials: store issue of an item bought on the project PO is not counted twice', () => {
  const summary = computeProjectFinancialSummary({
    project: { id: 'p1' },
    purchaseOrders: [
      { id: 'po1', status: 'received', grand_total: 1000 },
      { id: 'po2', status: 'cancelled', grand_total: 500 }, // its item does not exempt a store issue
    ],
    purchaseOrderItems: [
      { po_id: 'po1', item_id: 'itemA' },
      { po_id: 'po2', item_id: 'itemC' },
    ],
    stockIssues: [
      {
        id: 'iss-1',
        status: 'completed',
        stock_issue_items: [
          { quantity: 2, unit_cost: 100, inventory_items: { id: 'itemA' } }, // bought on po1: skipped
          { quantity: 3, unit_cost: 100, inventory_items: { id: 'itemB' } }, // from other stock: counted
          { quantity: 1, unit_cost: 50, inventory_items: { id: 'itemC' } }, // only on a cancelled PO: counted
        ],
      },
    ],
    stockAdjustments: [{ qty_before: 0, qty_after: 1, unit_cost: 100, inventory_items: { id: 'itemA' } }], // return of itemA: skipped
  })
  assert.equal(summary.netStoreDelta, 350)
  assert.equal(summary.totalActualSpent, 1350)
})
