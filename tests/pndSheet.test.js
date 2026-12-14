import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPndSheetHtml } from '../src/lib/pndSheet.js'

const company = { name: 'บริษัท เอ จำกัด', taxId: '0105566000001', branchCode: '00000' }
const row = { id: 'r1', documentNo: 'WT1', date: '2026-12-01', form: 'WHT_53', name: 'บริษัท <ข>', taxId: '0105566012345', address: '2 ถนน', incomeType: 'ค่าเช่า', base: 100, rate: 5, wht: 5, condition: 1, missing: [] }
const build = (rows) => buildPndSheetHtml({ form: 'WHT_53', rows, company, year: 2026, month: 12 })

test('the sheet lists each payee once with numbered lines and totals', () => {
  const html = build([row, { ...row, id: 'r2', date: '2026-12-02' }, { ...row, id: 'r3', taxId: '0105566099999', base: 50, wht: 2.5 }])
  assert.deepEqual([...html.matchAll(/data-seq="(\d+)"/g)].map((m) => m[1]), ['1', '2'])
  assert.match(html, /จำนวน 2 ราย/)
  assert.match(html, /250\.00.*12\.50/s)
  assert.match(html, /ธันวาคม พ\.ศ\. 2569/)
  assert.ok(html.includes('บริษัท &lt;ข&gt;'))
})

test('every printed page says whose sheet it is and which page', () => {
  const html = build([row])
  const head = html.match(/<thead>.*<\/thead>/s)[0] // the browser repeats thead on each page
  for (const text of ['ใบแนบ ภ.ง.ด.53', 'ธันวาคม พ.ศ. 2569', company.name, company.taxId, 'สาขา 00000']) assert.ok(head.includes(text), text)
  assert.match(html, /counter\(page\)[^}]*counter\(pages\)/)
})

test('incomplete payees stop the print', () => {
  assert.throws(() => build([{ ...row, missing: ['ที่อยู่'] }]), /WT1.*ที่อยู่/)
  assert.throws(() => build([]), /ไม่มีรายการ/)
})

test('the payroll sheet numbers one line per employee', () => {
  const lines = [{ ...row, id: 'e1', form: 'WHT_1K', rate: 0, wht: 0 }, { ...row, id: 'e2', form: 'WHT_1K', rate: 0 }]
  const html = buildPndSheetHtml({ form: 'WHT_1K', rows: lines, company, year: 2026 })
  assert.deepEqual([...html.matchAll(/data-seq="(\d+)"/g)].map((m) => m[1]), ['1', '2'])
  assert.match(html, /ภ\.ง\.ด\.1ก · ปีภาษี พ\.ศ\. 2569/)
})
