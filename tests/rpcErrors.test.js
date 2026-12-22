import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isRpcMissing, rpcErrorText } from '../src/lib/rpcErrors.js'

test('only a missing function counts as missing', () => {
  assert.equal(isRpcMissing({ code: 'PGRST202' }), true)
  assert.equal(isRpcMissing({ message: 'Could not find the function public.x' }), true)
  assert.equal(isRpcMissing({ message: 'ไม่มีสิทธิ์ยกเลิกใบสั่งซื้อ' }), false)
  assert.equal(isRpcMissing({ message: 'ลบไม่ได้ เพราะมีการรับของแล้ว' }), false)
  assert.equal(isRpcMissing(null), false)
})

test('rpcErrorText: DB message, or the migration hint when the RPC is missing', () => {
  assert.equal(rpcErrorText({ message: 'ลบไม่ได้ เพราะมีการจ่ายเงินแล้ว — ยกเลิกรายการจ่ายก่อน' }), 'ลบไม่ได้ เพราะมีการจ่ายเงินแล้ว — ยกเลิกรายการจ่ายก่อน')
  assert.match(rpcErrorText({ code: 'PGRST202', message: 'Could not find the function' }), /รัน migration ก่อน/)
  assert.equal(rpcErrorText(null), 'เกิดข้อผิดพลาด')
})
