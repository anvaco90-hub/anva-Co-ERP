import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

// Every unit price column is numeric(15,2). An input that takes more makes the PO total differ from the payable:
// 10,000 x 0.255 was a PO of 2,728.50 and a payable of 2,782.00.
test('no money input accepts more decimals than the database keeps', () => {
  const src = new URL('../src/', import.meta.url)
  const found = readdirSync(src, { recursive: true })
    .filter((f) => f.endsWith('.jsx'))
    .filter((f) => /maxDecimals=\{(?![0-2]\})/.test(readFileSync(new URL(f.replace(/\\/g, '/'), src), 'utf8')))
  assert.deepEqual(found, [])
})
