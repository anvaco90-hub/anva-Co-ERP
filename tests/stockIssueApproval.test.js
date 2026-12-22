import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildIssuedQtyByItemId, isStockIssuePosted } from '../src/lib/quotationStockCheck.js'
import { computeQuotationWorkflow } from '../src/lib/salesFlowUtils.js'
import { calculateStoreMaterialNetCost } from '../src/lib/projectFinancials.js'
import { returnableQty } from '../src/lib/returnableQty.js'

const issue = (approval_status, quantity) => ({
  id: `${approval_status}-${quantity}`,
  approval_status,
  stock_issue_items: [{ item_id: 'a', quantity }],
})

describe('stock issue approval status', () => {
  const issues = [issue('อนุมัติแล้ว', 1), issue('รออนุมัติ', 2), issue('ไม่อนุมัติ', 4)]

  it('counts approved and pending toward the already-requested quantity, never rejected', () => {
    assert.equal(buildIssuedQtyByItemId(issues).get('a'), 3)
  })

  it('treats only approved (or status-less) issues as posted to stock and cost', () => {
    assert.deepEqual(issues.filter(isStockIssuePosted).map((i) => i.approval_status), ['อนุมัติแล้ว'])
    assert.equal(isStockIssuePosted({}), true)
  })

  it('does not show a rejected issue as quotation progress', () => {
    const flow = computeQuotationWorkflow({ quotation: { status: 'approved' }, issues })
    assert.equal(flow.activeIssues.length, 2)
  })

  it('treats a cancelled issue (migration 162) like a rejected one everywhere', () => {
    const withCancelled = [...issues, issue('ยกเลิก', 8)]
    assert.equal(buildIssuedQtyByItemId(withCancelled).get('a'), 3)
    assert.equal(isStockIssuePosted({ approval_status: 'ยกเลิก' }), false)
    assert.equal(computeQuotationWorkflow({ quotation: { status: 'approved' }, issues: withCancelled }).activeIssues.length, 2)
    const cost = calculateStoreMaterialNetCost([
      { approval_status: 'อนุมัติแล้ว', stock_issue_items: [{ item_id: 'a', quantity: 1, unit_cost: 10 }] },
      { approval_status: 'ยกเลิก', stock_issue_items: [{ item_id: 'a', quantity: 5, unit_cost: 10 }] },
    ])
    assert.equal(cost.issuedTotal, 10)
    assert.equal(returnableQty({ issues: [{ project_id: 'p', ...issue('ยกเลิก', 5) }], projectId: 'p', itemId: 'a' }), 0)
  })
})
