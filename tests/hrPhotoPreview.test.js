import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('check-in photo preview renders the R2 key through R2Image', () => {
  const src = readFileSync(new URL('../src/pages/hr/AttendanceCheckInModal.jsx', import.meta.url), 'utf8')
  assert.match(src, /<R2Image fileKey=\{photoUrl\}/)
  assert.doesNotMatch(src, /<img[^>]*src=\{photoUrl\}/)
})
