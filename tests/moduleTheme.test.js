import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { NAV_ITEMS } from '../src/lib/roles.js'
import { MODULE_THEME, moduleOf } from '../src/lib/moduleTheme.js'

const css = readFileSync('src/index.css', 'utf8')
const lum = (hex) => {
  const [r, g, b] = hex.match(/\w\w/g).map((h) => parseInt(h, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

test('every sidebar module and its pages get the module colour', () => {
  for (const item of NAV_ITEMS) {
    const theme = MODULE_THEME[item.path]
    assert.ok(theme, item.path)
    for (const { path } of item.children || [item]) {
      const [pathname, query] = path.split('?')
      assert.equal(moduleOf(pathname, query ? `?${query}` : ''), theme, path)
    }
  }
})

test('detail pages keep the colour of their module', () => {
  assert.equal(moduleOf('/sales/billing/1'), 'sales')
  assert.equal(moduleOf('/purchasing/po/1/edit'), 'purchasing')
  assert.equal(moduleOf('/accounting/expenses/1'), 'expense')
  assert.equal(moduleOf('/unknown'), 'home')
})

test('module colours are readable on light and dark cards', () => {
  for (const theme of new Set(Object.values(MODULE_THEME))) {
    const m = css.match(new RegExp(`\\[data-module="${theme}"\\] \\{ --mod-light: (#\\w{6}); --mod-dark: (#\\w{6});`))
    assert.ok(m, theme)
    assert.ok(contrast(m[1], '#FFFFFF') >= 5, `${theme} light`)
    assert.ok(contrast(m[2], '#191D23') >= 6, `${theme} dark`)
  }
})
