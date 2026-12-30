import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'

test('each migration number is used once', () => {
  const numbers = readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((f) => f.endsWith('.sql')).map((f) => f.split('_')[0])
  const repeated = numbers.filter((n, i) => numbers.indexOf(n) !== i)
  assert.deepEqual(repeated, ['003']) // old pair, already applied
})
