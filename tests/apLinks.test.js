import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { apByPoPath } from '../src/lib/apLinks.js'

describe('apByPoPath', () => {
  it('path matches a route declared in App.jsx', () => {
    const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
    const segment = apByPoPath().replace('/accounting/', '')
    assert.ok(app.includes(`path="${segment}"`))
  })

  it('does not add a po param because ApByPoPage reads none', () => {
    assert.equal(apByPoPath('abc'), '/accounting/ap-by-po')
  })
})
