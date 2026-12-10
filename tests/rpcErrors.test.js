import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isRpcMissing } from '../src/lib/rpcErrors.js'

test('only a missing function counts as missing', () => {
  assert.equal(isRpcMissing({ code: 'PGRST202' }), true)
  assert.equal(isRpcMissing({ message: 'Could not find the function public.x' }), true)
  assert.equal(isRpcMissing({ message: 'ไม่มีสิทธิ์ยกเลิกใบสั่งซื้อ' }), false)
  assert.equal(isRpcMissing({ message: 'ลบไม่ได้ เพราะมีการรับของแล้ว' }), false)
  assert.equal(isRpcMissing(null), false)
})
