import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PRINT_FONT_HEAD, printWhenReady } from '../src/lib/printFont.js'
import { wrap50Tawi } from '../src/lib/wht50Tawi.js'
import { expenseVoucherHtml } from '../src/lib/expensePrint.js'

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    return e.isDirectory() ? files(p) : /\.jsx?$/.test(e.name) ? [p] : []
  })
const sources = files('src').filter((p) => !p.endsWith('printFont.js')).map((p) => [p, readFileSync(p, 'utf8')])
const matching = (re) => sources.filter(([, s]) => re.test(s)).map(([p]) => p)

test('the print head loads Sarabun and applies it to every element', () => {
  assert.match(PRINT_FONT_HEAD, /<link[^>]+family=Sarabun/)
  assert.match(PRINT_FONT_HEAD, /body \* \{ font-family: 'Sarabun'[^}]*!important/)
})

test('voucher and 50 tawi pages carry the print head', () => {
  assert.ok(wrap50Tawi('x', []).includes(PRINT_FONT_HEAD))
  assert.ok(expenseVoucherHtml({ company: {}, expense: {} }).includes(PRINT_FONT_HEAD))
})

test('every page built for printing carries the print head', () => {
  const bad = sources.filter(([, s]) => /<html/i.test(s) && !s.includes('${PRINT_FONT_HEAD}')).map(([p]) => p)
  assert.deepEqual(bad, [])
})

test('no print page names a font of its own', () => {
  assert.deepEqual(matching(/font-family\s*:|IBM Plex|Tahoma/), [])
})

test('every print goes through printWhenReady', () => {
  assert.deepEqual(matching(/\.print\(\)/), [])
})

test('pages printed straight from the app use Sarabun too', () => {
  const css = readFileSync('src/index.css', 'utf8')
  assert.match(css, /@import url\('[^']*family=Sarabun/)
  assert.match(css, /@media print \{\s*body, body \* \{\s*font-family: 'Sarabun'/)
})

const fakeWin = ({ load = async () => [{}], images = [], ...rest } = {}) => {
  const log = []
  return { log, document: { readyState: 'complete', images, fonts: { load } }, focus() {}, print() { log.push('print') }, ...rest }
}
const later = (ms) => new Promise((r) => setTimeout(r, ms))

test('printing waits until the font is loaded', async () => {
  let open
  const gate = new Promise((r) => { open = r })
  const win = fakeWin({ load: () => gate })
  const p = printWhenReady(win)
  await later(30)
  assert.deepEqual(win.log, [])
  open()
  await p
  assert.deepEqual(win.log, ['print'])
})

test('a font that is not declared yet is not ready: waits for the stylesheet', async () => {
  // a page written into a new window reads as complete before its stylesheet link has arrived
  let faces = []
  const win = fakeWin({ load: async () => faces })
  const p = printWhenReady(win)
  await later(120)
  assert.deepEqual(win.log, [])
  faces = [{}]
  await p
  assert.deepEqual(win.log, ['print'])
})

test('still prints when the font cannot be loaded', async () => {
  const win = fakeWin({ load: async () => { throw new Error('offline') } })
  await printWhenReady(win)
  assert.deepEqual(win.log, ['print'])
})

test('still prints when the font request hangs', async () => {
  const win = fakeWin({ load: () => new Promise(() => {}) })
  await printWhenReady(win, { fontTimeout: 20 })
  assert.deepEqual(win.log, ['print'])
})

test('waits for images however long they take', async () => {
  const img = { complete: false }
  const win = fakeWin({ images: [img] })
  const p = printWhenReady(win, { fontTimeout: 1 })
  await later(150)
  assert.deepEqual(win.log, [])
  img.complete = true
  await p
  assert.deepEqual(win.log, ['print'])
})

test('does not print a window the user has closed', async () => {
  const win = fakeWin({ closed: true })
  await printWhenReady(win)
  assert.deepEqual(win.log, [])
})
