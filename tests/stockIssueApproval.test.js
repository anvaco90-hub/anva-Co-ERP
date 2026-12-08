import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildIssuedQtyByItemId, isStockIssuePosted } from '../src/lib/quotationStockCheck.js'
import { computeQuotationWorkflow } from '../src/lib/salesFlowUtils.js'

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
})
