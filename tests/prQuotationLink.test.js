import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  quotationChoices,
  autoPickQuotation,
  keepQuotationOnProjectChange,
  stripQuotationNoteTag,
  needsPrWarning,
} from '../src/lib/prQuotationLink.js'

const qts = [
  { id: 'a', project_id: 'p1', status: 'approved' },
  { id: 'b', project_id: 'p1', status: 'draft' },
  { id: 'c', project_id: 'p2', status: 'rejected' },
  { id: 'd', project_id: null, status: 'sent' },
]
const ids = (rows) => rows.map((q) => q.id)

describe('PR form quotation rules and PO warning (src/lib/prQuotationLink.js)', () => {
  it('choices follow the project and hide dead quotations', () => {
    assert.deepEqual(ids(quotationChoices(qts, 'p1', '')), ['a', 'b'])
    assert.deepEqual(ids(quotationChoices(qts, '', '')), ['a', 'b', 'd'])
    assert.deepEqual(ids(quotationChoices(qts, 'p1', 'c')), ['a', 'b', 'c']) // saved link stays visible
  })

  it('auto pick needs exactly one approved quotation', () => {
    assert.equal(autoPickQuotation(qts, 'p1').id, 'a')
    assert.equal(autoPickQuotation([...qts, { id: 'e', project_id: 'p1', status: 'approved' }], 'p1'), null)
    assert.equal(autoPickQuotation(qts, ''), null)
  })

  it('a project change drops a quotation of another project', () => {
    assert.equal(keepQuotationOnProjectChange(qts[0], 'p2'), false)
    assert.equal(keepQuotationOnProjectChange(qts[0], 'p1'), true)
    assert.equal(keepQuotationOnProjectChange(qts[0], ''), true)
  })

  it('strips only the automatic reference line', () => {
    const notes = 'ด่วน\nอ้างอิงใบเสนอราคา: QT-P-202612-9432 (ขอซื้อเฉพาะส่วนที่ขาดจากสต็อก)\nส่งหน้างาน'
    assert.equal(stripQuotationNoteTag(notes), 'ด่วน\nส่งหน้างาน')
    assert.equal(stripQuotationNoteTag(''), '')
  })

  it('warns for a new PO without PR unless it is a plain office purchase', () => {
    const base = { isNew: true, hasPr: false, purchaseKind: 'other', hasProject: false, hasQuotation: false }
    assert.equal(needsPrWarning(base), true)
    assert.equal(needsPrWarning({ ...base, purchaseKind: 'office' }), false)
    assert.equal(needsPrWarning({ ...base, purchaseKind: 'office', hasProject: true }), true)
    assert.equal(needsPrWarning({ ...base, purchaseKind: 'office', hasQuotation: true }), true)
    assert.equal(needsPrWarning({ ...base, hasPr: true }), false)
    assert.equal(needsPrWarning({ ...base, isNew: false }), false)
  })
})
