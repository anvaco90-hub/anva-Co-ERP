import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { costLocked, costPatch } from '../src/lib/itemCost.js'

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

test('average cost is locked while there is stock, and left out of the update', () => {
  assert.equal(costLocked({ qty_on_hand: 3 }), true)
  assert.deepEqual(costPatch({ qty_on_hand: 3 }, 99), {})
  assert.equal(costLocked({ qty_on_hand: 0 }), false)
  assert.deepEqual(costPatch({ qty_on_hand: 0 }, 99), { avg_unit_cost: 99 })
  assert.deepEqual(costPatch({ qty_on_hand: 0, avg_unit_cost: 99 }, 99), {}) // not edited: a receipt may have moved it
})

test('both item edit forms use the lock', () => {
  for (const f of ['src/pages/store/ItemsMaster.jsx', 'src/pages/store/StockList.jsx']) {
    const src = read(f)
    assert.match(src, /\.\.\.costPatch\(/, f)
    assert.match(src, /disabled=\{costLocked\(/, f)
  }
})

test('migration 211 refuses a direct cost change on stocked items but not the RPCs', () => {
  const sql = read('supabase/migrations/211_lock_stocked_item_cost.sql')
  assert.match(sql, /^begin;$/m)
  assert.match(sql, /^commit;$/m)
  assert.match(sql, /current_user = 'authenticated'/)
  assert.match(sql, /old\.qty_on_hand > 0\s+and new\.avg_unit_cost is distinct from old\.avg_unit_cost/)
  assert.doesNotMatch(sql.replace(/^--.*$/gm, ''), /security definer/i) // the comment may name it
  const check = read('supabase/tests/211_lock_stocked_item_cost_checks.sql')
  assert.doesNotMatch(check, /^\s*commit\b/im)
  assert.match(check, /raise exception 'OK: all 211 checks passed[^\n]*\n\s*end \$\$;\s*$/)
})
