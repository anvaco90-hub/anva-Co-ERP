import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildDocumentChain } from '../src/lib/documentChain.js'

const state = (steps) => Object.fromEntries(steps.map((s) => [s.key, s.state]))
const step = (steps, key) => steps.find((s) => s.key === key)
const qt = { id: 'q1', quotation_no: 'QT-1', status: 'approved' }
const pr = { id: 'pr1', pr_no: 'PR1', status: 'pending' }

describe('8-step document chain (src/lib/documentChain.js)', () => {
  it('no quotation greys the sales steps and keeps purchasing live', () => {
    const steps = buildDocumentChain({ quotation: null, prs: [pr] })
    const s = state(steps)
    assert.deepEqual(steps.map((x) => x.key), ['quote', 'sent', 'approved', 'pr', 'po', 'receive', 'deliver', 'ar'])
    assert.deepEqual([s.quote, s.sent, s.approved, s.deliver, s.ar], ['off', 'off', 'off', 'off', 'off'])
    assert.deepEqual([s.pr, s.po], ['done', 'active'])
  })

  it('enough stock skips purchasing and opens delivery', () => {
    const s = state(buildDocumentChain({
      quotation: qt,
      items: [{ quantity: 2 }],
      stockRows: [{ status: 'enough', alreadyIssued: 0, issueQty: 2 }],
      stockSummary: { totalChecked: 1, shortageCount: 0, issuableCount: 1 },
    }))
    assert.deepEqual([s.pr, s.po, s.receive, s.deliver], ['off', 'off', 'off', 'active'])
  })

  it('a PR without a PO waits at the PO step', () => {
    const steps = buildDocumentChain({ quotation: qt, prs: [pr], currentId: 'pr1' })
    assert.equal(state(steps).po, 'active')
    assert.equal(step(steps, 'po').badge, 'รอเปิด PO')
    assert.deepEqual(step(steps, 'pr').docs, [{ id: 'pr1', no: 'PR1', to: '/purchasing/pr/pr1', current: true }])
  })

  it('partial receipt keeps the receive step active', () => {
    const s = state(buildDocumentChain({
      quotation: qt,
      prs: [{ ...pr, status: 'ordered' }],
      pos: [{ id: 'po1', po_no: 'PO1', pr_id: 'pr1', status: 'partial' }],
    }))
    assert.deepEqual([s.po, s.receive], ['done', 'active'])
  })

  it('rejected quotation with a shortage does not offer a PR', () => {
    const s = state(buildDocumentChain({
      quotation: { ...qt, status: 'rejected' },
      stockSummary: { totalChecked: 1, shortageCount: 1, issuableCount: 0 },
      uncoveredCount: 1,
    }))
    assert.equal(s.pr, 'pending')
  })

  it('a direct PO shows no PR and a missing quotation still shows documents', () => {
    const direct = buildDocumentChain({ quotation: null, pos: [{ id: 'po2', po_no: 'PO2', status: 'open' }] })
    assert.deepEqual([state(direct).pr, step(direct, 'pr').badge], ['off', 'ไม่มี PR'])

    const steps = buildDocumentChain({
      quotation: null,
      prs: [pr],
      pos: [{ id: 'po1', po_no: 'PO1', pr_id: 'pr1', status: 'received' }],
    })
    assert.equal(step(steps, 'po').docs[0].no, 'PO1')
    assert.equal(state(steps).receive, 'done')
  })

  it('cancelled documents do not count', () => {
    const steps = buildDocumentChain({ quotation: qt, prs: [{ ...pr, status: 'cancelled' }] })
    assert.deepEqual(step(steps, 'pr').docs, [])
  })

  it('delivery waits for customer approval', () => {
    const s = state(buildDocumentChain({
      quotation: { ...qt, status: 'sent' },
      items: [{ quantity: 2 }],
      stockRows: [{ status: 'enough', alreadyIssued: 0, issueQty: 2 }],
      stockSummary: { totalChecked: 1, shortageCount: 0, issuableCount: 1 },
    }))
    assert.deepEqual([s.approved, s.deliver], ['active', 'pending'])
  })

  it('a service-only quotation has nothing to issue', () => {
    const steps = buildDocumentChain({
      quotation: qt,
      items: [{ quantity: 1 }],
      stockRows: [{ status: 'service' }],
      stockSummary: { totalChecked: 0, shortageCount: 0, issuableCount: 0 },
    })
    assert.deepEqual([state(steps).deliver, step(steps, 'deliver').badge], ['off', 'ไม่ต้องเบิก'])
  })
})
