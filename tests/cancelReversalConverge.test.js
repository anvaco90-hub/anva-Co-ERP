import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (f) => readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
// the ('function', step, 'from', 'to') rows of a migration, by step
const rowsOf = (sql) => new Map([...sql.matchAll(/\('public\.[^']+', (\d),\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)'\)/g)]
  .map((m) => [Number(m[1]), [m[2].replace(/''/g, "'"), m[3].replace(/''/g, "'")]]))
const count = (text, part) => text.split(part).length - 1
const swap = (text, [from, to]) => { assert.equal(count(text, from), 1, from); return text.replace(from, () => to) }

const doc170 = rowsOf(read('../superseded/170_document_cancel_reversal_approved.sql'))
const fix199 = rowsOf(read('199_cancel_reversal_converge.sql'))
const sales = read('122_bl_partial_receipts.sql')
const po = read('102_cancel_po_with_reversal.sql')
const poAnchor = /anchor constant text := '(perform sales_billing_void_journal\(v_gr[^']+)'/.exec(read('167_ri_journal_approved.sql'))[1]
const salesAnchors = [...read('171_sales_cancel_approve_reversal.sql').matchAll(/a_(?:cn|inv|bl)\s+constant text := '([^']+)'/g)].map((m) => m[1])

test('199 undoes the four document swaps of 170 exactly', () => {
  assert.equal(doc170.size, 6)
  assert.equal(fix199.size, 6)
  for (const step of [1, 2, 3, 4]) {
    const before = step === 4 ? po : sales
    assert.equal(swap(swap(before, doc170.get(step)), fix199.get(step)), before)
  }
})

test('dev: 170 blocks 167_ri and 171_sales, and 199 makes their anchors match once again', () => {
  assert.equal(salesAnchors.length, 3)
  let s = [1, 2, 3].reduce((t, n) => swap(t, doc170.get(n)), sales)
  let p = swap(po, doc170.get(4))
  assert.deepEqual([...salesAnchors.map((a) => count(s, a)), count(p, poAnchor)], [0, 0, 0, 0])
  s = [1, 2, 3].reduce((t, n) => swap(t, fix199.get(n)), s)
  p = swap(p, fix199.get(4))
  assert.deepEqual([...salesAnchors.map((a) => count(s, a)), count(p, poAnchor)], [1, 1, 1, 1])
})

test('199 patches update_expense with the same text as 170', () => {
  for (const step of [5, 6]) assert.deepEqual(fix199.get(step), doc170.get(step))
})
