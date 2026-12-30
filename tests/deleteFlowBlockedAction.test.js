import test from 'node:test'
import assert from 'node:assert/strict'
import { subscribeConfirm } from '../src/lib/confirmDialog.js'
import { showBlockedByLinks } from '../src/lib/deleteFlow.js'

const links = [{ doc_type: 'BL', doc_no: 'BL-1', status: 'รอเก็บเงิน' }]

test('blocked dialog with actionLabel offers the action and resolves the choice', async () => {
  let req
  const off = subscribeConfirm((r) => { req = r })
  const p = showBlockedByLinks({ type: 'QT', docNo: 'QT-1', links, actionLabel: 'ยกเลิกใบเสนอราคาแทน' })
  assert.equal(req.alertOnly, false)
  assert.equal(req.confirmLabel, 'ยกเลิกใบเสนอราคาแทน')
  req.resolve(true)
  assert.equal(await p, true)
  off()
})

test('blocked dialog without actionLabel stays alert-only and resolves false', async () => {
  let req
  const off = subscribeConfirm((r) => { req = r })
  const p = showBlockedByLinks({ type: 'QT', docNo: 'QT-1', links })
  assert.equal(req.alertOnly, true)
  req.resolve(true)
  assert.equal(await p, false)
  off()
})
