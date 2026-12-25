import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (f) => readFileSync(new URL(`../src/pages/${f}`, import.meta.url), 'utf8')
const FILES = ['store/StockList.jsx', 'store/ItemsMaster.jsx', 'store/AdjustStock.jsx', 'store/IssueForm.jsx', 'Dashboard.jsx']

// newItem (opening stock: typed quantity x typed cost) is left out on purpose
test('stock value comes from the lots, not from quantity x unit cost', () => {
  for (const f of ['store/StockList.jsx', 'store/ItemsMaster.jsx', 'Dashboard.jsx']) {
    assert.doesNotMatch(read(f), /\b(item|i|it|selectedDetailItem|editForm)\.qty_on_hand[^\n]*\*[^\n]*avg_unit_cost/, f)
    assert.match(read(f), /stock_value/, f)
  }
  // every explicit column list that reads the cost reads the value too
  for (const f of ['store/StockList.jsx', 'Dashboard.jsx']) {
    for (const [list] of read(f).matchAll(/'id, item_code[^']*avg_unit_cost[^']*'/g)) assert.match(list, /stock_value/, f)
  }
})

test('store screens show the last purchase price, not an average', () => {
  for (const f of FILES) assert.doesNotMatch(read(f), /ต้นทุนเฉลี่ย|ราคาเฉลี่ย|ต้นทุนของที่เหลือ/, f)
  for (const f of FILES.slice(0, 3)) assert.match(read(f), /lastPriceOf\(/, f)
})

test('a stock decrease sends no cost: the database takes it from the lots', () => {
  assert.match(read('store/AdjustStock.jsx'), /p_unit_cost: activeTab === 'return_stock' \? unitCostNum : null/)
})
