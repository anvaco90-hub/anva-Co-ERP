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

test('adjusting stock sends no cost: a decrease takes the lots, a return the last purchase price (225)', () => {
  assert.match(read('store/AdjustStock.jsx'), /p_unit_cost: null/)
})

// lastPriceOf falls back to the average, so a column list without last_unit_cost would silently suggest the average
test('forms suggest the last purchase price: the column is loaded wherever it is used', () => {
  const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
  for (const f of ['pages/store/StockList.jsx', 'pages/purchasing/PRForm.jsx', 'pages/purchasing/POForm.jsx']) {
    const lists = [...src(f).matchAll(/'id, item_code[^']*avg_unit_cost[^']*'/g)]
    assert.ok(lists.length, f)
    for (const [list] of lists) assert.match(list, /last_unit_cost/, f)
  }
  for (const f of ['pages/quotations/QuotationForm.jsx', 'pages/boq/BOQForm.jsx', 'pages/store/ReceiptsList.jsx', 'pages/purchasing/ItemsEditor.jsx']) {
    assert.match(src(f), /lastPriceOf\(/, f)
    assert.doesNotMatch(src(f), /(found|selectedInv|stock|it|matched|catalogItem)\.avg_unit_cost/, f)
  }
  assert.doesNotMatch(src('components/sales/DocItemsEditor.jsx'), /avg_unit_cost|last_unit_cost/) // a cost is not a selling price
})
