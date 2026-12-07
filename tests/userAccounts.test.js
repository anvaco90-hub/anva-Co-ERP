import test from 'node:test'
import assert from 'node:assert/strict'
import { callAdminUsers } from '../src/lib/userAccounts.js'

const fake = (result, calls = []) => ({
  functions: { invoke: async (name, opts) => { calls.push([name, opts.body]); return result } },
})
const httpError = (status, body) => ({
  data: null,
  error: { context: { status, json: async () => { if (body === undefined) throw new Error('no json'); return body } } },
})

test('sends the action and returns the function data', async () => {
  const calls = []
  const data = await callAdminUsers(fake({ data: { data: [1] }, error: null }, calls), 'list')
  assert.deepEqual(data, [1])
  assert.deepEqual(calls, [['admin-users', { action: 'list' }]])
})

test('input cannot override the action', async () => {
  const calls = []
  await callAdminUsers(fake({ data: { data: {} }, error: null }, calls), 'update', { id: 'a', action: 'create' })
  assert.deepEqual(calls[0][1], { id: 'a', action: 'update' })
})

test('shows the reason the function gave', async () => {
  await assert.rejects(callAdminUsers(fake(httpError(403, { error: 'ไม่มีสิทธิ์' })), 'list'), { message: 'ไม่มีสิทธิ์' })
})

test('explains a function that is not deployed or a dead session', async () => {
  const deploy = /ยังไม่ได้ deploy/
  await assert.rejects(callAdminUsers(fake(httpError(404, { message: 'Function not found' })), 'list'), { message: deploy })
  await assert.rejects(callAdminUsers(fake(httpError(404)), 'list'), { message: deploy })
  // network or preflight failure: no response at all
  await assert.rejects(callAdminUsers(fake({ data: null, error: { context: new TypeError('fetch') } }), 'list'), { message: deploy })
  await assert.rejects(callAdminUsers(fake(httpError(401, { msg: 'Invalid JWT' })), 'list'), { message: 'กรุณาเข้าสู่ระบบใหม่' })
})
