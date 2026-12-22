import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { QUOTATION_STATUS_LABELS } from '../src/lib/quotationListUtils.js'

test('every quotation status has a color in StatusBadge', () => {
  const badge = readFileSync(new URL('../src/components/common/StatusBadge.jsx', import.meta.url), 'utf8')
  for (const key of Object.keys(QUOTATION_STATUS_LABELS)) assert.match(badge, new RegExp(`^  ${key}: \\[`, 'm'), key)
})
