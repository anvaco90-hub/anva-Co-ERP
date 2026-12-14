import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    return e.isDirectory() ? files(p) : /\.jsx?$/.test(e.name) ? [p] : []
  })

// bank account holder names are a property of the bank account, not the company profile
const ALLOW = ['companyAccounts.js']

test('company identity comes from company_profile, not from literals in the code', () => {
  const bad = files('src')
    .filter((p) => !ALLOW.some((a) => p.endsWith(a)))
    .filter((p) => /\b0105\d{9}\b|123\/45|บริษัท ?อันวา|แอนวา แอนด์|แอนวา คอนสตรัคชั่น|บริษัท อันวา|ANVA (&amp;|&) CO\., ?LTD|ANVA CONSTRUCTION|ANVA CO\., LTD|Anva Accounting/.test(readFileSync(p, 'utf8')))
  assert.deepEqual(bad, [])
})
