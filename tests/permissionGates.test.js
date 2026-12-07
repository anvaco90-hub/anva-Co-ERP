import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { can } from '../src/lib/permissions.js'

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')

// Static check only: each listed page must consult lib/permissions for its module.
const GATED = [['src/pages/hr/HRDashboard.jsx', 'hr']]

test('gated pages use lib/permissions', () => {
  for (const [file, module] of GATED) {
    const src = read(file)
    assert.match(src, /lib\/permissions/, file)
    assert.ok(src.includes(`'${module}'`), `${file} checks ${module}`)
  }
})

test('HR page limits accounting to payroll history', () => {
  const src = read('src/pages/hr/HRDashboard.jsx')
  assert.match(src, /canViewPayroll\(/)
  assert.match(src, /if \(!canEdit\) return setLoading\(false\)/)
})

test('a form route can require write access and falls back to a list with a toast', () => {
  const src = read('src/components/ProtectedRoute.jsx')
  assert.match(src, /write && !can\(profile\.role, write\)/)
  assert.match(src, /toast\(DENIED_MESSAGE, 'error'\)/)
  assert.match(src, /<Navigate to=\{to\} replace/)
})

test('project create and edit routes require projects write access', () => {
  const app = read('src/App.jsx')
  for (const path of ['projects/new', 'projects/:id/edit']) {
    const route = app.split('\n').find((line) => line.includes(`path="${path}"`))
    assert.match(route, /write="projects" fallback="\/projects"/, path)
  }
})

test('project pages use the shared matrix, including the stock issue link', () => {
  for (const file of ['src/pages/projects/ProjectList.jsx', 'src/pages/projects/ProjectDetail.jsx']) {
    assert.match(read(file), /can\(profile\??\.role, ["']projects["']\)/, file)
  }
  assert.match(read('src/pages/projects/ProjectDetail.jsx'), /can\(profile\??\.role, ["']stock_issue["']\)/)
  assert.doesNotMatch(read('src/lib/projects.js'), /canEditProjects/)
})

// Quotation, BOQ, customer and vendor pages have no per-button gate because every role may write them.
// If this fails, gate those pages before changing the matrix.
test('quotations and purchasing stay writable by every role', () => {
  for (const module of ['quotations', 'purchasing']) {
    for (const role of ['admin', 'management', 'accounting', 'purchasing', 'store']) {
      assert.equal(can(role, module), true, `${role} ${module}`)
    }
  }
})

test('project page issue link points at the real issue form route', () => {
  assert.match(read('src/App.jsx'), /path="issue\/new"/)
  assert.match(read('src/pages/projects/ProjectDetail.jsx'), /\/store\/issue\/new\?project=/)
  assert.doesNotMatch(read('src/pages/projects/ProjectDetail.jsx'), /\/store\/issues\/new/)
})

// Every place that offers to create, cancel or edit a billing note, tax receipt or credit note.
test('sales document entry points require sales_docs write access', () => {
  for (const file of [
    'src/pages/sales/SalesDocListPage.jsx',
    'src/pages/sales/SalesDocDetailPage.jsx',
    'src/pages/quotations/QuotationList.jsx',
    'src/pages/quotations/QuotationDetail.jsx',
  ]) {
    assert.match(read(file), /can\(profile\??\.role, 'sales_docs'\)/, file)
  }
  assert.match(read('src/pages/quotations/QuotationList.jsx'), /\{isApproved && canBill && \(/)
  assert.match(read('src/App.jsx'), /write="sales_docs" fallback=\{`\/sales\/\$\{seg\}`\}/)
})

// Every <Link> to a stock form must sit inside the matching {can... && (...)} block.
const STOCK_LINKS = {
  'src/pages/store/StockList.jsx': ['canIssue', 'canManage'],
  'src/pages/store/IssueList.jsx': ['canIssue', 'canManage'],
  'src/pages/store/IssueForm.jsx': ['canManage'],
  'src/pages/store/ItemsMaster.jsx': ['canEdit'],
}

test('links to the issue and adjust forms are gated', () => {
  for (const [file, flags] of Object.entries(STOCK_LINKS)) {
    const lines = read(file).split('\n')
    lines.forEach((line, i) => {
      if (!/to=(\{`|")\/store\/(issue\/new|adjust)/.test(line)) return
      const before = lines.slice(Math.max(0, i - 4), i).join('\n')
      assert.ok(flags.some((f) => before.includes(`{${f} && (`)), `${file}:${i + 1}`)
    })
  }
})

test('stock pages and forms use the shared matrix', () => {
  const app = read('src/App.jsx')
  assert.match(app, /write="stock_issue" fallback="\/store\/issues"/)
  assert.match(app, /write="stock_master" fallback="\/store"/)
  assert.match(read('src/pages/store/StockList.jsx'), /can\(profile\??\.role, 'stock_master'\)/)
  assert.match(read('src/pages/store/IssueList.jsx'), /STOCK_APPROVER_ROLES/)
  assert.match(read('src/pages/store/StoreLayout.jsx'), /can\(profile\??\.role, t\.module\)/)
  assert.doesNotMatch(read('src/lib/store.js'), /canManageStore|canIssueStock/)
})

// vite build does not catch "Cannot access 'profile' before initialization".
test('profile is declared before any permission check that reads it', () => {
  const files = [
    ...['IssueForm', 'IssueList', 'ItemsMaster', 'ReceiptsList', 'StockList', 'StoreLayout'].map((n) => `src/pages/store/${n}.jsx`),
    ...['ProjectList', 'ProjectDetail'].map((n) => `src/pages/projects/${n}.jsx`),
    ...['SalesDocListPage', 'SalesDocDetailPage'].map((n) => `src/pages/sales/${n}.jsx`),
    ...['QuotationList', 'QuotationDetail'].map((n) => `src/pages/quotations/${n}.jsx`),
    'src/components/quotations/CustomerPoModal.jsx',
    'src/pages/hr/HRDashboard.jsx',
  ]
  for (const file of files) {
    const src = read(file)
    const declared = src.search(/const \{[^}]*\bprofile\b[^}]*\} = useAuth\(\)/)
    const used = src.search(/(can\(|canViewPayroll\(|includes\(|requireWrite\()profile\??\./)
    if (used >= 0) assert.ok(declared >= 0 && declared < used, file)
  }
})

// Task 6. [file, anchor, module, kind]: every occurrence of anchor is checked.
// wrap: "check && anchor", if: "if (check) anchor", guard: check on a line right after anchor, before: right before it.
const SITES = [
  ['accounting/AccountingDashboard', 'const handleApproveExpense = async', 'accounting', 'guard'],
  ['accounting/AccountingDashboard', 'setPaymentModalData({', 'accounting', 'before'],
  ['accounting/AccountSettingsPage', 'const run = async', 'accounting', 'guard'],
  ['accounting/AccountSettingsPage', 'setShowCoa(true)', 'accounting', 'wrap'],
  ['accounting/AccountSettingsPage', 'setPayForm({ ...emptyPay })', 'accounting', 'wrap'],
  ['accounting/AccountSettingsPage', 'setPayForm({ ...emptyPay, ...p })', 'accounting', 'wrap'],
  ['accounting/ApAgingPage', 'setShowOpeningModal(true)', 'accounting', 'wrap'],
  ['accounting/ArAgingPage', 'setShowOpeningModal(true)', 'accounting', 'wrap'],
  ['accounting/ArAgingPage', 'setTargetCnReceipt(row.activeInv)', 'sales_docs', 'before'],
  ['accounting/ArAgingPage', 'setTargetCnReceipt(selectedArDetail.activeInv)', 'sales_docs', 'before'],
  ['accounting/AssetManagementPage', 'setShowRegisterModal(true)', 'accounting', 'if'],
  ['accounting/AssetManagementPage', 'setShowCatModal(true)', 'accounting', 'if'],
  ['accounting/AssetManagementPage', 'setShowBuyAssetExpModal(true)', 'accounting', 'if'],
  ['accounting/AssetManagementPage', 'const handlePostDepreciationGL = async', 'accounting', 'guard'],
  ['accounting/AssetManagementPage', 'onSelect={async (nextStatus) => {', 'accounting', 'guard'],
  ['accounting/AssetManagementPage', 'onClick: async () => {', 'accounting', 'guard'],
  ['accounting/AssetManagementPage', 'onClick={async () => {', 'accounting', 'guard'],
  ['accounting/ChartOfAccountsPage', 'setShowOpeningModal(true)', 'accounting', 'wrap'],
  ['accounting/ChartOfAccountsPage', 'setModalAccount({})', 'accounting', 'wrap'],
  ['accounting/ChartOfAccountsPage', 'setModalAccount(acc)', 'accounting', 'if'],
  ['accounting/ExpensesPage', 'setShowImportModal(true)', 'expenses', 'wrap'],
  ['accounting/ExpensesPage', 'setPayTarget({ row,', 'accounting', 'before'],
  ['accounting/ExpensesPage', 'setReimburseTarget(row)', 'accounting', 'before'],
  ['accounting/ExpensesPage', 'setReimburseTarget(target)', 'accounting', 'before'],
  ['accounting/ExpensesPage', 'const handleInlineStatusChange = async', "newStatus === 'ยกเลิก' ? 'expenses' : 'accounting'", 'guard'],
  ['accounting/ExpensesPage', 'const handleBulkStatusUpdate = async', 'accounting', 'guard'],
  ['accounting/ExpensesPage', 'const handleBulkCancel = async', 'expenses', 'guard'],
  ['accounting/GeneralLedgerView', 'const handleApproveEntry = async', 'accounting', 'guard'],
  ['accounting/InternalExpensesPage', 'const handleAddCategory = async', 'expenses', 'guard'],
  ['accounting/InternalExpensesPage', 'const handleDeleteCustomCategory = async', 'expenses', 'guard'],
  ['accounting/JournalEntriesPage', 'const handleApproveEntry = async', 'accounting', 'guard'],
  ['accounting/JournalEntriesPage', 'setShowManualModal(true)', 'accounting', 'wrap'],
  ['accounting/PaymentPreparationPage', 'setShowCreateModal(true)', 'accounting', 'wrap'],
  ['accounting/PaymentPreparationPage', 'setApprovingDoc(doc)', 'accounting', 'wrap'],
  ['accounting/PaymentPreparationPage', 'setPayingDoc(doc)', 'accounting', 'wrap'],
  ['accounting/PaymentPreparationPage', 'setVoidingDoc(doc)', 'accounting', 'wrap'],
  ['accounting/WithholdingTaxPage', 'setShowCreateModal(true)', 'accounting', 'wrap'],
  ['accounting/WithholdingTaxPage', 'const handleStatusChange = async', 'accounting', 'guard'],
  ['accounting/WithholdingTaxPage', 'const handleOnlineFilingExport = async', 'accounting', 'guard'],
  ['expenses/ExpenseDetailPage', 'setCancelDocOpen(true)', 'expenses', 'wrap'],
  ['expenses/ExpenseDetailPage', '(e.po_id ? openPoPayment() : setPayOpen(true))', 'accounting', 'wrap'],
  ['expenses/ExpenseDetailPage', 'setCancelPayment(p)', 'accounting', 'wrap'],
]
const checkOf = (module) => `requireWrite(profile?.role, ${module.includes('?') ? module : `'${module}'`})`

test('every expense and accounting write action checks permission', () => {
  const missing = []
  for (const [name, anchor, module, kind] of SITES) {
    const lines = read(`src/pages/${name}.jsx`).split(/\r?\n/)
    const hits = lines.flatMap((l, i) => (l.includes(anchor) ? [i] : []))
    assert.ok(hits.length, `${name}: anchor gone: ${anchor}`)
    const check = checkOf(module)
    for (const i of hits) {
      const ok = kind === 'wrap' ? lines[i].includes(`${check} && ${anchor}`)
        : kind === 'if' ? lines[i].includes(`if (${check}) ${anchor}`)
        : kind === 'before' ? lines[i - 1].includes(`if (!${check}) return`)
        : lines.slice(i + 1, i + 4).some((l) => l.includes(`if (!${check}) return`))
      if (!ok) missing.push(`${name}:${i + 1} ${anchor}`)
    }
  }
  assert.deepEqual(missing, [])
})

test('expense form routes require expense write access', () => {
  const app = read('src/App.jsx')
  assert.equal(app.match(/write="expenses"/g)?.length, 4)
})

// A component that checks a role must declare profile itself, not borrow a sibling's.
test('each component that checks permission declares its own profile', () => {
  for (const name of new Set(SITES.map(([n]) => n))) {
    const chunks = read(`src/pages/${name}.jsx`).split(/^(?=(?:export )?(?:default )?function )/m)
    for (const chunk of chunks) {
      const used = chunk.indexOf('requireWrite(profile')
      if (used < 0) continue
      const declared = chunk.search(/const \{[^}]*\bprofile\b[^}]*\} = useAuth\(\)/)
      assert.ok(declared >= 0 && declared < used, name)
    }
  }
})

test('purchasing pages use the shared matrix, so manager and accounting get the buttons', () => {
  for (const name of ['PurchasingHub', 'PRList', 'PRDetail', 'POList', 'PODetail', 'Vendors']) {
    const src = read(`src/pages/purchasing/${name}.jsx`)
    assert.match(src, /can\(profile\??\.role, 'purchasing'\)/, name)
    assert.doesNotMatch(src, /canCreatePurchasing|canReceiveGoods/, name)
  }
  assert.doesNotMatch(read('src/lib/purchasing.js'), /canCreatePurchasing|canReceiveGoods/)
  const app = read('src/App.jsx')
  assert.equal(app.split('write="purchasing" fallback="/purchasing"').length - 1, 2)
})

test('employee accounts are loaded and shown only for HR writers', () => {
  const hr = read('src/pages/hr/HRDashboard.jsx')
  assert.ok(hr.includes('async function loadAccounts()') && /loadAccounts\(\) \{\s*if \(!canEdit\) return/.test(hr))
  assert.ok(hr.includes("key: 'accounts'") && hr.includes("filter((t) => canEdit || t.key === 'payroll')"))
  assert.match(read('src/pages/hr/UserAccounts.jsx'), /assignableRoles\(callerRole\)/)
})

test('the inactive account screen has a way back to login', () => {
  const src = read('src/components/ProtectedRoute.jsx')
  assert.ok(src.includes('onClick={signOut}') && src.includes('กลับไปหน้าเข้าสู่ระบบ'))
})

test('every department can receive stock directly, only the store creates items there', () => {
  const src = read('src/pages/store/ReceiptsList.jsx')
  assert.match(src, /const canEdit = can\(profile\?\.role, 'purchasing'\)/)
  assert.match(src, /onCreateNew=\{can\(profile\?\.role, 'stock_master'\) \? handleOpenQuickItemModal : undefined\}/)
  for (const role of ['management', 'accounting', 'purchasing', 'store']) assert.ok(can(role, 'purchasing'), role)
})

test('quotation quick receive issues stock only for roles that may, and an issue failure keeps the receipt', () => {
  const src = read('src/pages/quotations/QuotationDetail.jsx')
  assert.match(src, /const willAutoIssue = autoIssueAfterReceive && userCanIssueStock/)
  assert.match(src, /if \(willAutoIssue\) \{\s+try \{/)
  assert.match(src, /ไม่ต้องรับซ้ำ/)
  assert.match(src, /\{userCanIssueStock && \(\s+<label/)
})
