import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ISSUE_REASON_BY_TARGET as I, RETURN_REASON_BY_TARGET as R, reasonForTarget } from '../src/lib/storeReasons.js'

test('changing the target picks its reason, but keeps one the user chose', () => {
  assert.equal(reasonForTarget(I, 'project', 'customer', I.project), 'ขายสินค้า / ส่งมอบให้ลูกค้า')
  assert.equal(reasonForTarget(I, 'customer', 'office', I.customer), 'ตัดวัสดุไปใช้')
  assert.equal(reasonForTarget(R, 'project', 'office', R.project), R.office)
  assert.equal(reasonForTarget(I, 'project', 'customer', 'สินค้าสูญหาย'), 'สินค้าสูญหาย')
})

test('every automatic reason is a button on its page', () => {
  for (const [map, page] of [[I, 'IssueForm'], [R, 'AdjustStock']]) {
    const src = readFileSync(new URL(`../src/pages/store/${page}.jsx`, import.meta.url), 'utf8')
    for (const reason of Object.values(map)) assert.ok(src.includes(`{ id: '${reason}'`), reason)
  }
})
