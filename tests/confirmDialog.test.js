import test from 'node:test'
import assert from 'node:assert/strict'
import { confirmDialog, promptDialog, subscribeConfirm, splitSubject } from '../src/lib/confirmDialog.js'

test('without a mounted host, dialogs resolve to the safe "cancel" value', async () => {
  assert.equal(await confirmDialog('x'), false)
  assert.equal(await promptDialog('x'), null)
})

test('promptDialog sends an input request and resolves the entered text', async () => {
  let seen = null
  const off = subscribeConfirm((req) => { seen = req; req.resolve('เหตุผล') })
  assert.equal(await promptDialog('why?', { placeholder: 'p' }), 'เหตุผล')
  assert.deepEqual(seen.input, { placeholder: 'p' })
  off()
})

test('confirmDialog requests carry no input field', async () => {
  let seen = null
  const off = subscribeConfirm((req) => { seen = req; req.resolve(true) })
  assert.equal(await confirmDialog('ok?'), true)
  assert.equal(seen.input, undefined)
  off()
})

test('splitSubject splits around the {subject} token', () => {
  assert.deepEqual(splitSubject('ลบ {subject} ถาวร', 'A'), ['ลบ ', 'A', ' ถาวร'])
  assert.deepEqual(splitSubject('ลบ {subject} ถาวร'), ['ลบ {subject} ถาวร'])
  assert.deepEqual(splitSubject('ลบถาวร', 'A'), ['ลบถาวร'])
})

test('promptDialog passes subject through (cancel reason dialogs highlight the doc no)', async () => {
  let seen = null
  const off = subscribeConfirm((req) => { seen = req; req.resolve('r') })
  await promptDialog('ยกเลิก {subject}?', { subject: 'ISS-1' })
  assert.equal(seen.subject, 'ISS-1')
  off()
})

test('confirmDialog passes subject and alertOnly through', async () => {
  let seen = null
  const off = subscribeConfirm((req) => { seen = req; req.resolve(true) })
  await confirmDialog('m {subject}', { subject: 'S', alertOnly: true })
  assert.equal(seen.subject, 'S')
  assert.equal(seen.alertOnly, true)
  off()
})
