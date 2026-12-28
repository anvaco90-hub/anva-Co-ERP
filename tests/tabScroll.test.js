import test from 'node:test'
import assert from 'node:assert/strict'
import { tabScrollLeft } from '../src/lib/tabScroll.js'

// a 350px wide tab strip holding 1000px of tabs
const strip = { viewWidth: 350, contentWidth: 1000 }

test('a tab hidden on the right is moved to the middle of the strip', () => {
  assert.equal(tabScrollLeft({ ...strip, scrollLeft: 0, tabLeft: 600, tabWidth: 100 }), 475)
})

test('a tab hidden on the left is moved to the middle of the strip', () => {
  assert.equal(tabScrollLeft({ ...strip, scrollLeft: 600, tabLeft: 300, tabWidth: 100 }), 175)
})

test('a tab cut off at the edge counts as hidden', () => {
  assert.equal(tabScrollLeft({ ...strip, scrollLeft: 0, tabLeft: 300, tabWidth: 100 }), 175)
})

test('a tab already in full view does not move the strip', () => {
  assert.equal(tabScrollLeft({ ...strip, scrollLeft: 40, tabLeft: 100, tabWidth: 100 }), 40)
})

test('the strip never scrolls past its first or last tab', () => {
  assert.equal(tabScrollLeft({ ...strip, scrollLeft: 0, tabLeft: 900, tabWidth: 100 }), 650)
  assert.equal(tabScrollLeft({ ...strip, scrollLeft: 300, tabLeft: 0, tabWidth: 100 }), 0)
})
