import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// locks in the column-visibility overflow fix: if a column list loses its
// isXColVisible wrapping again, these tables go back to overflowing at 1400px
test('BOQList: column-visibility menu wired up', () => {
  const src = readFileSync(new URL('../src/pages/boq/BOQList.jsx', import.meta.url), 'utf8')
  assert.match(src, /import ColumnVisibilityMenu from/)
  assert.match(src, /isBoqColVisible\('material'\)/)
})

test('AdjustStock: column-visibility menu wired up', () => {
  const src = readFileSync(new URL('../src/pages/store/AdjustStock.jsx', import.meta.url), 'utf8')
  assert.match(src, /import ColumnVisibilityMenu from/)
  assert.match(src, /isHistColVisible\('unit_cost'\)/)
})

test('PurchasingHub GR table: column-visibility menu wired up, unit hidden by default', () => {
  const src = readFileSync(new URL('../src/pages/purchasing/PurchasingHub.jsx', import.meta.url), 'utf8')
  assert.match(src, /isGrColVisible\('vendor'\)/)
  assert.match(src, /key: 'unit', label: 'หน่วย', visible: false/)
  assert.match(src, /key: 'unit_cost', label: 'ราคา\/หน่วย', visible: false/)
})

// the checkbox accent-color fix: native checkboxes must render in the brand
// color, not the browser default, in both light and dark mode
test('ColumnVisibilityMenu checkbox has an explicit accent-color', () => {
  const src = readFileSync(new URL('../src/components/common/ColumnVisibilityMenu.jsx', import.meta.url), 'utf8')
  assert.match(src, /accent-emerald-600/)
})

test('ListToolbar checkbox has an explicit accent-color', () => {
  const src = readFileSync(new URL('../src/components/common/ListToolbar.jsx', import.meta.url), 'utf8')
  assert.match(src, /accent-\[var\(--primary\)\]/)
})

// sr-only text is absolutely positioned: without a positioned parent it escapes the
// table's scroll box and widens the whole page (loans page: 925px on a 600px screen)
test('SegmentBar keeps its screen-reader text inside the table scroll box', () => {
  const src = readFileSync(new URL('../src/components/common/StatusProgress.jsx', import.meta.url), 'utf8')
  assert.match(src, /<span className=\{`relative inline-flex [^`]*`\} title=\{label\}>/)
})

// counts load after the page opens and widen the tabs, which pushed the active tab off a narrow screen
test('ModuleTabsBar looks for the active tab again when a count loads', () => {
  const src = readFileSync(new URL('../src/components/common/ModuleTabsBar.jsx', import.meta.url), 'utf8')
  assert.match(src, /\[pathname, search, activeKey, badgeKey\]/)
})
