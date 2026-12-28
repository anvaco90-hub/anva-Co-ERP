import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPoDocumentSteps } from '../src/lib/documentChain.js'

const po = { id: 'po1', po_no: 'PO-1', order_date: '2026-12-24', status: 'open' }
const grn = (n, extra = {}) => ({ id: `g${n}`, grn_no: `RI-${n}`, received_date: '2026-12-25', ...extra })
const states = (r) => r.steps.map((s) => s.state)

test('direct PO, nothing received: PR is skipped and the next step is receiving', () => {
  const r = buildPoDocumentSteps({ po, term: 'เครดิตเทอม 30 วัน' })
  assert.deepEqual(states(r), ['off', 'done', 'active', 'pending'])
  assert.equal(r.summary, 'ขั้นตอนถัดไป: รับของเข้าสโตร์')
  assert.deepEqual(r.steps[3].rows, [['เงื่อนไขจ่าย', 'เครดิตเทอม 30 วัน']])
})

test('PO from a PR, received in full: every step is done', () => {
  const r = buildPoDocumentSteps({ pr: { id: 'pr1', pr_no: 'PR-1', request_date: '2026-12-20' }, po: { ...po, status: 'received' }, grns: [grn(1), grn(2)], fullyReceived: true })
  assert.deepEqual(states(r), ['done', 'done', 'done', 'done'])
  assert.equal(r.summary, 'ครบทุกขั้นตอนแล้ว')
  assert.equal(r.steps[0].docs[0].to, '/purchasing/pr/pr1')
  assert.deepEqual(r.steps[2].docs.map((d) => d.no), ['RI-1', 'RI-2'])
})

test('partly received stays on the receiving step', () => {
  const r = buildPoDocumentSteps({ po: { ...po, status: 'partial' }, grns: [grn(1)] })
  assert.deepEqual(states(r), ['off', 'done', 'active', 'pending'])
  assert.equal(r.summary, 'ขั้นตอนถัดไป: รับของส่วนที่เหลือ')
})

test('a cancelled receipt does not count as received', () => {
  const r = buildPoDocumentSteps({ po, grns: [grn(1, { accounting_status: 'ยกเลิก' })] })
  assert.deepEqual(r.steps[2].docs, [])
  assert.equal(r.summary, 'ขั้นตอนถัดไป: รับของเข้าสโตร์')
})

test('a cancelled PO has no next step', () => {
  const r = buildPoDocumentSteps({ po: { ...po, status: 'cancelled' } })
  assert.deepEqual(states(r), ['off', 'off', 'off', 'off'])
  assert.equal(r.summary, 'ใบสั่งซื้อนี้ถูกยกเลิก ไม่มีขั้นตอนถัดไป')
})

test('each fact is a label and a value, so the screen can lay them out side by side', () => {
  const { steps } = buildPoDocumentSteps({ po, grns: [grn(1)], fullyReceived: true })
  assert.deepEqual(steps[1].rows, [['วันที่สั่ง', '24 ธ.ค. 2569']])
  assert.deepEqual(steps[2].rows, [['รับล่าสุด', '25 ธ.ค. 2569']])
})
