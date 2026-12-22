import test from 'node:test'
import assert from 'node:assert/strict'
import { tryDeleteDocument, DOC_TYPE_LABEL } from '../src/lib/deleteFlow.js'

const mk = ({ links = [], ok = true, removeErr } = {}) => {
  const calls = { remove: 0, confirm: 0, blocked: 0 }
  return {
    calls,
    remove: async () => { calls.remove++; if (removeErr) throw removeErr },
    deps: {
      fetchLinks: async () => links,
      confirm: async () => { calls.confirm++; return ok },
      showBlocked: async () => { calls.blocked++ },
    },
  }
}

test('links present: blocked, remove not called', async () => {
  const t = mk({ links: [{ doc_type: 'INV', doc_no: 'INV-1', status: 'x' }] })
  const r = await tryDeleteDocument({ type: 'QT', id: 1, docNo: 'QT-1', remove: t.remove, deps: t.deps })
  assert.deepEqual(r, { deleted: false, blocked: true })
  assert.equal(t.calls.remove, 0)
  assert.equal(t.calls.blocked, 1)
  assert.equal(t.calls.confirm, 0)
})

test('no links + confirm false: nothing deleted', async () => {
  const t = mk({ ok: false })
  const r = await tryDeleteDocument({ type: 'QT', id: 1, docNo: 'QT-1', remove: t.remove, deps: t.deps })
  assert.deepEqual(r, { deleted: false, blocked: false })
  assert.equal(t.calls.remove, 0)
})

test('no links + confirm true: remove once', async () => {
  const t = mk()
  const r = await tryDeleteDocument({ type: 'QT', id: 1, docNo: 'QT-1', remove: t.remove, deps: t.deps })
  assert.deepEqual(r, { deleted: true, blocked: false })
  assert.equal(t.calls.remove, 1)
})

test('remove error is rethrown unchanged', async () => {
  const err = new Error('ลบไม่ได้: มีเอกสารที่เกี่ยวข้อง')
  const t = mk({ removeErr: err })
  await assert.rejects(
    tryDeleteDocument({ type: 'QT', id: 1, docNo: 'QT-1', remove: t.remove, deps: t.deps }),
    (e) => e === err,
  )
})

test('DOC_TYPE_LABEL covers every type', () => {
  for (const k of ['QT','BL','INV','CN','BOQ','PR','PO','GR','EXP','ISS','ADJ','JV','ITEM','ASSET','PROJECT','RET','LABOR','FLEET','SITE']) {
    assert.ok(DOC_TYPE_LABEL[k], k)
  }
})
