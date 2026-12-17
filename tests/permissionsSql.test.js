// Migration 080 mirrors src/lib/permissions.js. These checks fail when the two drift apart.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { WRITE_ROLES, MODULES } from '../src/lib/permissions.js'

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const migration = () => read('supabase/migrations/080_module_permissions.sql')
const roleSql = () => read('supabase/migrations/155_purchasing_projects.sql')
const checks = () => read('supabase/tests/080_module_permissions_checks.sql')

const rows = (sql) => [...sql.matchAll(/^\s*\('(\w+)',\s*'(\w+)'\)[,)]?/gm)].map((m) => `${m[1]}:${m[2]}`).sort()

test('SQL role lists equal the JS matrix', () => {
  const found = Object.fromEntries([...roleSql().matchAll(/when '(\w+)'\s+then array\[([^\]]*)\]/g)]
    .map((m) => [m[1], [...m[2].matchAll(/'(\w+)'/g)].map((x) => x[1]).sort()]))
  for (const module of MODULES) assert.deepEqual(found[module], [...WRITE_ROLES[module]].sort(), module)
  assert.deepEqual(found.shared, ['accounting', 'management', 'purchasing', 'store'])
  assert.equal(Object.keys(found).length, MODULES.length + 1)
})

test('migration is one transaction, keeps a backup and opens nothing to everyone', () => {
  const sql = migration()
  assert.match(sql, /^begin;$/m)
  assert.match(sql, /^commit;$/m)
  assert.match(sql, /shortcut:/)
  assert.match(sql, /policy_backup_080/)
  assert.doesNotMatch(sql, /using\s*\(\s*true\s*\)|with check\s*\(\s*true\s*\)/i)
})

test('check script covers the same table map as the migration', () => {
  const map = rows(migration())
  assert.ok(map.length > 40, `only ${map.length} tables`)
  assert.deepEqual(rows(checks()), map)
  assert.match(checks(), /OK: all 080 checks passed/)
})

test('every guard text rewritten by 080 is restored by the rollback', () => {
  const rollback = read('supabase/tests/080_rollback.sql')
  const olds = (sql) => [...sql.matchAll(/\$old\$(.*?)\$old\$/g)].map((m) => m[1]).sort()
  assert.equal(olds(migration()).length, 2)
  assert.deepEqual(olds(rollback), olds(migration()))
})

test('check script never commits what it changes', () => {
  assert.doesNotMatch(checks(), /^\s*commit\b/im)
  assert.match(checks(), /raise exception 'OK: all 080 checks passed[^\n]*\n\s*end \$\$;\s*$/)
})

test('081 closes direct writes to profiles and fails loudly if a hole remains', () => {
  const sql = read('supabase/migrations/081_profiles_lockdown.sql')
  assert.match(sql, /^begin;$/m)
  assert.match(sql, /^commit;$/m)
  assert.match(sql, /drop policy if exists profiles_allow_all on public\.profiles;/)
  assert.match(sql, /revoke all on public\.profiles from anon;/)
  assert.match(sql, /raise exception/)
  assert.doesNotMatch(sql, /using\s*\(\s*true\s*\)/i)
  const check = read('supabase/tests/081_profiles_lockdown_checks.sql')
  assert.doesNotMatch(check, /^\s*commit\b/im)
  assert.match(check, /raise exception 'OK: all 081 checks passed[^\n]*\n\s*end \$\$;\s*$/)
})

test('155 is one transaction and only adds project-linked reads for purchasing', () => {
  const sql = roleSql()
  assert.match(sql, /^begin;$/m)
  assert.match(sql, /^commit;$/m)
  assert.equal([...sql.matchAll(/for select to authenticated/g)].length, 2)
  assert.match(sql, /project_id is not null/)
  assert.doesNotMatch(sql, /using\s*\(\s*true\s*\)/i)
})
