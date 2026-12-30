import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// the receive button sits far below the page's message banner, so the result must also be a toast
test('PO receive result is shown as a toast, on success and on failure', () => {
  const src = readFileSync(new URL('../src/pages/purchasing/PODetail.jsx', import.meta.url), 'utf8')
  const body = src.slice(src.indexOf('async function receive()'), src.indexOf('function cancelPo()'))
  assert.match(body, /toast\(msg, grRes\?\.accountingError \? 'error' : 'success'\)/)
  assert.match(body, /toast\(err\.message \|\| 'บันทึกรับของไม่สำเร็จ', 'error'\)/)
})
