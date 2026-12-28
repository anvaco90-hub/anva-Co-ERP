import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    return e.isDirectory() ? files(p) : /\.jsx?$/.test(e.name) ? [p.replaceAll('\\', '/')] : []
  })
const sources = files('src').map((p) => [p, readFileSync(p, 'utf8')])

// <span ...> opening tags, with up to three levels of {} inside
const SPAN = /<span\b(?:[^>"{]|"[^"]*"|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*>/g
const isFramed = (tag) => /\brounded/.test(tag) && /(?<![\w:-])px?-[0-9]/.test(tag)

// Not labels: counters inside tabs and filter buttons, removable filter or file chips, a tooltip, hints over a photo.
const ALLOWED = {
  'src/components/common/ListToolbar.jsx': 3,
  'src/components/common/ModuleTabsBar.jsx': 1,
  'src/components/common/NotificationCountBadge.jsx': 1,
  'src/components/common/StatusTabs.jsx': 1,
  'src/components/dashboard/ExpenseDashboardSection.jsx': 4,
  'src/pages/Dashboard.jsx': 1,
  'src/pages/accounting/PaymentPreparationFormModal.jsx': 1,
  'src/pages/boq/BOQDetail.jsx': 2,
  'src/pages/contacts/ContactDetailModal.jsx': 2,
  'src/pages/sales/SalesDocDetailPage.jsx': 2,
  'src/pages/store/ItemsMaster.jsx': 2,
  'src/pages/store/StockList.jsx': 2,
}

test('text labels are plain text: no frame, no filled pill', () => {
  const found = Object.fromEntries(sources.map(([p, s]) => [p, (s.match(SPAN) || []).filter(isFramed).length]).filter(([, n]) => n))
  assert.deepEqual(found, ALLOWED)
})

test('printed papers have no boxes around text', () => {
  const css = readFileSync('src/index.css', 'utf8')
  assert.match(css, /:is\(#print-root, #printable-report, #printable-receipts-report, #printable-envelope, #printable-dn\) \[class\*="rounded"\] \{[^}]*border: 0 !important;[^}]*background: transparent !important;/)
})

test('work without a project is called ส่วนกลาง', () => {
  // the old word stays only as a hidden search keyword
  const bad = sources.filter(([, s]) => s.replace(/keywords: '[^']*'/g, '').includes('ของกลาง')).map(([p]) => p)
  assert.deepEqual(bad, [])
})

test('a document number that opens the document is plain text: no frame, no fill', () => {
  const LINK = /<(Link|button)\b((?:[^>"{]|=>|"[^"]*"|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*)>\s*(?:<[A-Z]\w*[^>]*\/>\s*)?(?:<span>)?(?:ใบเสนอราคา: )?\{\w+\.(?:\w+_)?no\b/g
  const bad = sources.flatMap(([p, s]) => [...s.matchAll(LINK)].filter((m) => /\brounded/.test(m[2])).map(() => p))
  assert.deepEqual(bad, [])
})
