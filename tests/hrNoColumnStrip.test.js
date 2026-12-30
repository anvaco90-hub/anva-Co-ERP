import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

// a save retried without the "missing" columns reports success and loses what the user typed
test('HR screens never retry a save with columns removed', () => {
  const dir = new URL('../src/pages/hr/', import.meta.url)
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.jsx'))) {
    const code = readFileSync(new URL(f, dir), 'utf8')
    assert.doesNotMatch(code, /column \.\* does not exist|find the \.\* column|hasExtendedCols/, f)
  }
})
