import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as printFont from '../src/lib/printFont.js'
import { expenseVoucherHtml } from '../src/lib/expensePrint.js'
import { projectReportHtml } from '../src/lib/projectReportPrint.js'
import { buildJobCostSheet } from '../src/lib/jobCostSheet.js'
import { buildPndSheetHtml } from '../src/lib/pndSheet.js'

const SIZE = printFont.PRINT_SIZE ?? {}
const scale = Object.values(SIZE)
const sizesOf = (html) => [...html.matchAll(/font(?:-size)?:\s*([\d.]+)(pt|px)/g)].map((m) => `${m[1]}${m[2]}`)
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.jsx?$/.test(e.name) ? [join(dir, e.name)] : []))

test('the paper scale is title 16, heading 12, body 11, table 10, note 9 points', () => {
  assert.deepEqual(SIZE, { title: 16, heading: 12, body: 11, table: 10, note: 9 })
})

for (const [name, html] of Object.entries({
  'expense voucher': expenseVoucherHtml({ company: {}, expense: {} }),
  'project report': projectReportHtml({ sheet: buildJobCostSheet({}), project: {}, company: {}, today: '2026-12-28' }),
  'PND attachment': buildPndSheetHtml({ form: 'WHT_53', year: 2026, month: 12, company: { name: 'ก', taxId: '0105566000001', branchCode: '00000' }, rows: [{ id: '1', documentNo: 'W', date: '2026-12-01', form: 'WHT_53', name: 'ข', taxId: '0105566012345', address: 'ค', incomeType: 'ค่าเช่า', base: 100, rate: 5, wht: 5, condition: 1, missing: [] }] }),
})) {
  test(`${name} only uses sizes of the scale`, () => {
    const used = sizesOf(html)
    assert.ok(used.length > 3)
    assert.deepEqual(used.filter((s) => !scale.includes(Number(s.replace('pt', '')))), [])
  })
}

// the 50 tawi certificate is a Revenue Department form that must fit one page, so it keeps its own sizes
test('no print page writes a size of its own, except the 50 tawi form', () => {
  const bad = files('src').filter((p) => !/printFont\.js$|wht50Tawi\.js$/.test(p)).filter((p) => /font(-size)?:\s*[\d.]+(pt|px)/.test(readFileSync(p, 'utf8')))
  assert.deepEqual(bad, [])
})

// papers drawn as components take their size from utility classes: index.css maps those onto the scale, on paper and in the preview
const rules = [...readFileSync('src/index.css', 'utf8').matchAll(/\/\* print-size: (\w+) \*\/\s*([^{]+)\{\s*font-size: ([\d.]+)pt !important;/g)]
const mapped = new Map(rules.flatMap(([, name, selector, pt]) => [...selector.matchAll(/\[class~="(text-[^"]+)"\]/g)].map((m) => [m[1], [name, Number(pt)]])))

test('the style sheet maps utility classes to the same scale', () => {
  assert.ok(mapped.size > 0)
  for (const [cls, [name, pt]] of mapped) assert.equal(pt, SIZE[name], cls)
  assert.deepEqual(['text-[9px]', 'text-xs', 'text-sm', 'text-base', 'text-lg'].map((c) => mapped.get(c)?.[0]), ['note', 'table', 'body', 'heading', 'title'])
})

test('every size class on a component that prints itself is mapped', () => {
  const papers = files('src').filter((p) => /EnvelopePrintModal|CustomerQuotationPaper/.test(p) || (/\.jsx$/.test(p) && /printElement\(/.test(readFileSync(p, 'utf8'))))
  const used = new Set(papers.flatMap((p) => readFileSync(p, 'utf8').match(/(?<![\w:-])text-(xs|sm|base|lg|\d?xl|\[[\d.]+(px|pt|rem)\])/g) || []))
  assert.ok(papers.length > 10)
  assert.deepEqual([...used].filter((c) => !mapped.has(c)), [])
})

// as on every page from printDoc.js: the name of the document is the largest text, the company comes second
test('component papers print the document name as title and the company as heading', () => {
  const papers = files('src').filter((p) => /\.jsx$/.test(p)).map((p) => [p, readFileSync(p, 'utf8')]).filter(([, s]) => /<(h1|p|div) className="text-(base|lg|xl)[^"]*">\s*\{company\.name\}/.test(s))
  assert.ok(papers.length >= 11)
  for (const [p, s] of papers) {
    const [head, after] = [s.match(/<(?:h1|p|div) className="text-(\w+)[^"]*">\s*\{company\.name\}/), s.slice(s.search(/\{company\.name\}\s*<\/(h1|p|div)>/))]
    assert.equal(head[1], 'base', `${p}: company`)
    assert.match(after.match(/<(?:h1|h2)[^>]*>/)[0], /\btext-lg\b/, `${p}: document name`)
  }
})
