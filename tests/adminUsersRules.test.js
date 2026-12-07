import test from 'node:test'
import assert from 'node:assert/strict'
import { assignableRoles, checkRequest, profilePatch } from '../supabase/functions/admin-users/rules.js'

const as = (callerRole, action, input = {}, target) =>
  checkRequest({ callerId: 'me', callerRole, action, input, target })
const staff = { id: 'a', role: 'store' }
const boss = { id: 'a', role: 'admin' }
const self = { id: 'me', role: 'admin' }
const fresh = { email: 'a@b.co', full_name: 'x', role: 'store', password: '12345678' }

test('only admin and management manage accounts', () => {
  assert.deepEqual(assignableRoles('store'), [])
  assert.deepEqual(assignableRoles('management'), ['management', 'accounting', 'purchasing', 'store'])
  assert.deepEqual(assignableRoles('admin'), ['admin', 'management', 'accounting', 'purchasing', 'store'])
  for (const role of ['accounting', 'purchasing', 'store', 'hr', null, undefined]) {
    assert.equal(as(role, 'list').status, 403, String(role))
    assert.equal(as(role, 'create', fresh).status, 403, String(role))
  }
  assert.equal(as('management', 'list'), null)
  assert.equal(as('management', 'create', fresh), null)
  assert.equal(as('admin', 'create', { ...fresh, role: 'admin' }), null)
})

test('a manager cannot create, promote to, or touch an admin', () => {
  assert.equal(as('management', 'create', { ...fresh, role: 'admin' }).status, 403)
  assert.equal(as('management', 'update', { role: 'admin' }, staff).status, 403)
  assert.equal(as('management', 'update', { full_name: 'x' }, boss).status, 403)
  assert.equal(as('management', 'update', { is_active: false }, boss).status, 403)
  assert.equal(as('management', 'reset_password', { password: '12345678' }, boss).status, 403)
  assert.equal(as('management', 'update', { role: 'accounting' }, staff), null)
  assert.equal(as('management', 'reset_password', { password: '12345678' }, staff), null)
})

test('nobody disables themself or changes their own role', () => {
  assert.equal(as('admin', 'update', { is_active: false }, self).status, 403)
  assert.equal(as('admin', 'update', { role: 'store' }, self).status, 403)
  assert.equal(as('admin', 'update', { full_name: 'new' }, self), null)
  // an edit form sends the unchanged values back
  assert.equal(as('admin', 'update', { full_name: 'new', role: 'admin', is_active: true }, self), null)
  assert.equal(as('admin', 'reset_password', { password: '12345678' }, self), null)
})

test('bad input is refused', () => {
  const bad = [
    { ...fresh, email: 'not-an-email' },
    { ...fresh, email: undefined },
    { ...fresh, full_name: '   ' },
    { ...fresh, role: 'hr' },
    { ...fresh, role: undefined },
    { ...fresh, password: '1234567' },
    { ...fresh, password: 12345678 },
  ]
  for (const input of bad) assert.equal(as('admin', 'create', input).status, 400, JSON.stringify(input))
  assert.equal(as('admin', 'update', {}, staff).status, 400)
  assert.equal(as('admin', 'update', { full_name: '' }, staff).status, 400)
  assert.equal(as('admin', 'update', { is_active: 'false' }, staff).status, 400)
  assert.equal(as('admin', 'reset_password', { password: 'short' }, staff).status, 400)
  assert.equal(as('admin', 'delete', {}, staff).status, 400)
})

test('unknown account is 404, and every refusal explains itself', () => {
  assert.equal(as('admin', 'update', { full_name: 'x' }).status, 404)
  assert.equal(as('admin', 'reset_password', { password: '12345678' }, null).status, 404)
  assert.match(as('store', 'list').error, /\S/)
})

test('only name, role and active state can reach the profile row', () => {
  assert.deepEqual(profilePatch({ full_name: ' a ', id: 'z', salary: 1, password: 'x' }), { full_name: 'a' })
  assert.deepEqual(profilePatch({ role: 'store', is_active: false }), { role: 'store', is_active: false })
})

// The function runs on Deno and cannot be executed here, so pin its safety properties in the source.
test('edge function checks the caller before any privileged call', async () => {
  const fs = await import('node:fs')
  const src = fs.readFileSync(new URL('../supabase/functions/admin-users/index.ts', import.meta.url), 'utf8')
  assert.ok(src.includes("rpc('get_my_role')"), 'role comes from the database')
  assert.ok(src.indexOf('checkRequest({') > 0 && src.indexOf('checkRequest({') < src.indexOf('auth.admin.'), 'check first')
  assert.ok(src.includes("env('SUPABASE_SERVICE_ROLE_KEY')") && src.includes('Deno.env.get('), 'key from environment')
  assert.ok(!src.includes('eyJ'), 'no key in the source')
  assert.ok(src.includes("req.method === 'OPTIONS'"), 'answers the browser preflight')
  assert.equal(src.split('deleteUser(').length - 1, 1, 'deleting is only the create rollback')
  assert.ok(!/callerRole:\s*(input|body)\b/.test(src), 'role is never taken from the request')
})

// The live database has no on_auth_user_created trigger, so create must write the profile row itself.
test('creating an account does not depend on a profile trigger', async () => {
  const fs = await import('node:fs')
  const src = fs.readFileSync(new URL('../supabase/functions/admin-users/index.ts', import.meta.url), 'utf8')
  assert.ok(src.includes('.upsert({ id, ...profilePatch(input), is_active: true })'))
})
