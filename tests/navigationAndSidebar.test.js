import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { NAV_ITEMS, STORE_ACTIONS, navItemsFor, storeActionsFor } from '../src/lib/roles.js'
import {
  getLocationBreadcrumb,
  getNavSection,
  isNavChildActive,
  isNavSectionActive,
  legacySalesDocRedirect,
} from '../src/lib/navigation.js'

describe('Sidebar Navigation Items (src/lib/roles.js)', () => {
  it('removes redundant QT tabs/pipeline and keeps clean unique sales children', () => {
    const salesSection = NAV_ITEMS.find((item) => item.path === '/quotations')
    assert.ok(salesSection, 'Expected งานขายและเสนอราคา section')
    const childPaths = (salesSection.children || []).map((c) => c.path)

    assert.deepEqual(childPaths, ['/quotations', '/sales/billing', '/sales/receipts', '/sales/credit-notes', '/boq'])
    assert.equal(childPaths.some((p) => p.includes('tab=pipeline')), false)
    assert.equal(childPaths.some((p) => p.includes('tab=signed')), false)
  })

  it('has clean labels without double spaces or typos across all NAV_ITEMS', () => {
    for (const item of NAV_ITEMS) {
      assert.doesNotMatch(item.label, /\s{2,}/, `Double space in label: ${item.label}`)
      assert.doesNotMatch(item.label, /พัปลด/, `Typo in label: ${item.label}`)
      for (const child of item.children || []) {
        assert.doesNotMatch(child.label, /\s{2,}/, `Double space in child label: ${child.label}`)
        assert.doesNotMatch(child.label, /พัปลด/, `Typo in child label: ${child.label}`)
      }
    }
  })
})

describe('Sidebar Section Highlighting & Breadcrumbs (src/lib/navigation.js)', () => {
  const salesItem = NAV_ITEMS.find((i) => i.path === '/quotations')
  const purchasingItem = NAV_ITEMS.find((i) => i.path === '/purchasing')

  it('activates and expands งานขายและเสนอราคา when visiting /boq', () => {
    assert.equal(isNavChildActive('/boq', '/boq', ''), true)
    assert.equal(isNavChildActive('/boq', '/boq/123/edit', ''), true)
    assert.equal(isNavSectionActive(salesItem, '/boq', ''), true)
    assert.equal(isNavSectionActive(salesItem, '/boq/new', ''), true)
    assert.equal(isNavSectionActive(purchasingItem, '/boq', ''), false)
  })

  it('customers and vendors share one top-level module, active for every role filter', () => {
    const owners = NAV_ITEMS.filter((i) => [i, ...(i.children || [])].some((n) => n.path.startsWith('/contacts')))
    assert.deepEqual(owners.map((i) => i.path), ['/contacts'])
    for (const search of ['', '?role=customer', '?role=vendor', '?role=both']) {
      assert.deepEqual(NAV_ITEMS.filter((i) => isNavSectionActive(i, '/contacts', search)).map((i) => i.path), ['/contacts'])
    }
  })

  it('activates จัดซื้อและพัสดุ when visiting purchasing PR/PO routes', () => {
    assert.equal(isNavChildActive('/purchasing?tab=pr', '/purchasing/pr/pr-1', ''), true)
    assert.equal(isNavChildActive('/purchasing?tab=po', '/purchasing/po/new', '?quotation_id=qt-1'), true)
    assert.equal(isNavSectionActive(purchasingItem, '/purchasing/po/new', '?quotation_id=qt-1'), true)
  })

  it('activates ใบเสนอราคา (QT) child for both list and detail routes without matching root dashboard globally', () => {
    const dashboardItem = NAV_ITEMS.find((i) => i.path === '/')
    assert.equal(isNavSectionActive(dashboardItem, '/', ''), true)
    assert.equal(isNavSectionActive(dashboardItem, '/quotations', ''), false)

    assert.equal(isNavChildActive('/quotations', '/quotations', ''), true)
    assert.equal(isNavChildActive('/quotations', '/quotations/qt-99/edit', ''), true)
    assert.equal(isNavSectionActive(salesItem, '/quotations/qt-99', ''), true)
  })

  it('returns clean typo-free breadcrumbs with accurate parent modules', () => {
    const issuesCrumb = getLocationBreadcrumb('/store/issues', '')
    assert.doesNotMatch(issuesCrumb.feature, /พัปลด/)
    assert.equal(issuesCrumb.feature, 'ประวัติเบิก-คืน')

    const purchasingCrumb = getLocationBreadcrumb('/purchasing', '')
    assert.doesNotMatch(purchasingCrumb.feature, /\s{2,}/)

    const customerCrumb = getLocationBreadcrumb('/contacts', '?role=customer')
    assert.equal(customerCrumb.modulePath, '/contacts')
    assert.match(customerCrumb.feature, /ลูกค้า/)

    const vendorCrumb = getLocationBreadcrumb('/contacts', '?role=vendor')
    assert.equal(vendorCrumb.modulePath, '/contacts')
    assert.match(vendorCrumb.feature, /ผู้ขาย/)

    const boqCrumb = getLocationBreadcrumb('/boq', '')
    assert.equal(boqCrumb.modulePath, '/quotations')
  })
})

describe('Sales documents under งานขายและเสนอราคา', () => {
  it('BL/INV/CN menu items live in the sales section, not under accounting', () => {
    const acc = NAV_ITEMS.find((i) => i.path === '/accounting')
    const accPaths = acc.children.map((c) => c.path)
    for (const old of ['/accounting/billing', '/accounting/tax-invoices', '/accounting/credit-notes']) {
      assert.equal(accPaths.includes(old), false)
    }
  })

  it('accounting is split into three sidebar modules; only the owning one is active', () => {
    const sections = ['/accounting', '/finance-reports', '/site-work'].map((k) => NAV_ITEMS.find((i) => i.path === k))
    const paths = sections.flatMap((s) => s.children.map((c) => c.path))
    assert.equal(paths.length, 19)
    assert.equal(new Set(paths).size, 19)
    const active = (url) => sections.filter((s) => isNavSectionActive(s, url, '')).map((s) => s.path)
    assert.deepEqual(active('/accounting/journals'), ['/accounting'])
    assert.deepEqual(active('/audit-log'), [])
    assert.deepEqual(active('/accounting/period-lock'), ['/accounting'])
    assert.deepEqual(active('/accounting/ar-aging'), ['/finance-reports'])
    assert.deepEqual(active('/accounting/trial-balance'), ['/finance-reports'])
    assert.deepEqual(active('/accounting/balance-sheet'), ['/finance-reports'])
    assert.deepEqual(active('/accounting/fleet-card'), ['/site-work'])
    assert.equal(getLocationBreadcrumb('/accounting/fleet-card', '').module, 'งานหน้างาน')
    assert.equal(getLocationBreadcrumb('/accounting/job-cost-sheet', '').module, 'รายงานการเงิน')
    assert.equal(getLocationBreadcrumb('/accounting/ap-by-po', '').feature, 'เจ้าหนี้ตาม PO')
    assert.equal(getLocationBreadcrumb('/accounting/ap-aging', '').feature, 'รายงานเจ้าหนี้ (AP)')
  })

  it('financial statements are listed for admin, management and accounting only', () => {
    const pages = ['/accounting/trial-balance', '/accounting/income-statement', '/accounting/balance-sheet']
    const listed = (role) => navItemsFor(role).flatMap((i) => i.children || []).filter((c) => pages.includes(c.path)).length
    assert.deepEqual(['admin', 'management', 'accounting', 'purchasing', 'store'].map(listed), [3, 3, 3, 0, 0])
    assert.ok(navItemsFor('store').find((i) => i.path === '/finance-reports').children.length > 0)
  })

  it('maps old accounting URLs to the new sales URLs', () => {
    assert.equal(legacySalesDocRedirect('/accounting/tax-invoices/abc'), '/sales/receipts/abc')
    assert.equal(legacySalesDocRedirect('/accounting/billing'), '/sales/billing')
    assert.equal(legacySalesDocRedirect('/accounting/credit-notes/x1'), '/sales/credit-notes/x1')
    assert.equal(legacySalesDocRedirect('/accounting/journals'), null)
  })

  it('breadcrumbs for the new sales pages', () => {
    assert.deepEqual(getLocationBreadcrumb('/sales/billing/new'), { module: 'งานขายและเสนอราคา', feature: 'สร้างใบวางบิล', modulePath: '/quotations' })
    assert.deepEqual(getLocationBreadcrumb('/sales/receipts'), { module: 'งานขายและเสนอราคา', feature: 'ใบกำกับภาษี/ใบเสร็จ (INV)', modulePath: '/quotations' })
    assert.deepEqual(getLocationBreadcrumb('/sales/credit-notes/abc'), { module: 'งานขายและเสนอราคา', feature: 'รายละเอียดใบลดหนี้', modulePath: '/quotations' })
  })

  it('sales section is active on /sales pages', () => {
    const sales = NAV_ITEMS.find((i) => i.path === '/quotations')
    assert.equal(isNavSectionActive(sales, '/sales/billing/abc', ''), true)
  })

  it('breadcrumbs accurately reflect Accounting, Expenses, and HR sub-features', () => {
    assert.deepEqual(getLocationBreadcrumb('/accounting/job-cost-report', ''), {
      module: 'รายงานการเงิน',
      feature: 'ต้นทุนงานรายเดือน',
      modulePath: '/accounting/ar-aging',
    })
    assert.deepEqual(getLocationBreadcrumb('/expenses/withholding-tax', ''), {
      module: 'ค่าใช้จ่าย',
      feature: 'หัก ณ ที่จ่าย (WT)',
      modulePath: '/expenses',
    })
    assert.deepEqual(getLocationBreadcrumb('/expenses', ''), {
      module: 'ค่าใช้จ่าย',
      feature: 'แดชบอร์ดค่าใช้จ่าย',
      modulePath: '/expenses',
    })
    assert.deepEqual(getLocationBreadcrumb('/expenses/assets', ''), {
      module: 'ค่าใช้จ่าย',
      feature: 'จัดการสินทรัพย์ (Assets)',
      modulePath: '/expenses',
    })
    // audit log is its own module, listed right above HR
    const order = NAV_ITEMS.map((i) => i.path)
    assert.equal(order.indexOf('/audit-log'), order.indexOf('/hr') - 1)
    assert.equal(getLocationBreadcrumb('/audit-log', '').module, 'ประวัติการแก้ไข')
    assert.deepEqual(getLocationBreadcrumb('/hr', '?tab=payroll'), {
      module: 'บุคลากร',
      feature: 'เงินเดือน (Payroll)',
      modulePath: '/hr',
    })
  })
})

describe('Every department can view every module except HR and the financial statements', () => {
  const everyone = ['accounting', 'admin', 'management', 'purchasing', 'store']
  it('opens all other menu items to all roles', () => {
    const items = NAV_ITEMS.filter((i) => i.path !== '/hr').flatMap((i) => [i, ...(i.children || [])])
      .filter((i) => !/trial-balance|income-statement|balance-sheet/.test(i.path))
    for (const item of items) assert.deepEqual([...item.roles].sort(), everyone, item.path)
  })
  it('keeps HR for admin and manager only', () => {
    const hr = NAV_ITEMS.find((i) => i.path === '/hr')
    for (const item of [hr, ...hr.children]) assert.deepEqual([...item.roles].sort(), ['admin', 'management'], item.path)
  })
  it('opens the first HR page for /hr alone and for an unknown tab name', () => {
    const { children } = NAV_ITEMS.find((i) => i.path === '/hr')
    assert.deepEqual(children.filter((c) => isNavChildActive(c.path, '/hr', '')).map((c) => c.path), ['/hr?tab=employees'])
    assert.equal(getLocationBreadcrumb('/hr', '?tab=nope').feature, 'ข้อมูลพนักงาน')
  })
  it('routes and accounting tabs have no narrower role list of their own', () => {
    for (const file of ['src/App.jsx', 'src/pages/accounting/AccountingLayout.jsx']) {
      const src = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
      assert.doesNotMatch(src, /\[\s*'(admin|accounting|management|purchasing|store)'\s*,/, file)
    }
  })
  it('PO page shows the expense link to store only when a document exists', () => {
    const src = fs.readFileSync(new URL('../src/pages/purchasing/PODetail.jsx', import.meta.url), 'utf8')
    assert.match(src, /\(poExpense \|\| can\(profile\??\.role, 'expenses'\)\) && \(/)
  })
})

describe('Sidebar, tabs and breadcrumb agree on every menu page', () => {
  const split = (path) => { const [p, q] = path.split('?'); return [p, q ? `?${q}` : ''] }
  it('each menu page opens under its own module with its own name, and only one entry is active', () => {
    for (const section of NAV_ITEMS.filter((i) => i.children)) {
      for (const child of section.children) {
        const [p, q] = split(child.path)
        assert.equal(getNavSection(p, q)?.path, section.path, child.path)
        assert.deepEqual(section.children.filter((c) => isNavChildActive(c.path, p, q)).map((c) => c.path), [child.path])
        const crumb = getLocationBreadcrumb(p, q)
        assert.equal(crumb.feature, child.label)
        assert.equal(crumb.module, section.label)
      }
    }
  })
  it('every role sees the same five store pages; issuing and adjusting are cards only for roles that may do it', () => {
    const cards = (role) => storeActionsFor(role).map((a) => a.path.replace('/store', ''))
    for (const role of ['accounting', 'purchasing', 'store', 'admin']) {
      const pages = navItemsFor(role).find((i) => i.path === '/store').children.map((c) => c.label)
      assert.deepEqual(pages, ['ทำรายการ', 'คลังพัสดุ', 'รับของเข้า', 'ประวัติเบิก-คืน', 'ทะเบียนวัสดุ'])
    }
    assert.deepEqual(cards('accounting'), ['/loans'])
    assert.deepEqual(cards('purchasing'), ['/issue/new', '/loans'])
    for (const role of ['store', 'admin']) assert.deepEqual(cards(role), ['/issue/new', '/adjust', '/loans'])
  })
  it('detail pages keep the module of their menu page', () => {
    for (const [url, section] of [['/accounting/expenses/e1', '/expenses'], ['/accounting/expenses/new', '/expenses'], ['/purchasing/po/p1', '/purchasing'], ['/boq/b1', '/quotations'], ['/sales/billing/b1', '/quotations']]) {
      const item = NAV_ITEMS.find((i) => i.path === section)
      assert.equal(getNavSection(url, '')?.path, section, url)
      assert.equal(getLocationBreadcrumb(url, '').module, item.label, url)
    }
  })
  it('a page behind a store card selects only ทำรายการ and keeps its own name', () => {
    const { children } = NAV_ITEMS.find((i) => i.path === '/store')
    for (const a of STORE_ACTIONS) {
      assert.deepEqual(children.filter((c) => isNavChildActive(c.path, a.path, '')).map((c) => c.path), ['/store/actions'])
      assert.deepEqual(getLocationBreadcrumb(a.path, ''), { module: 'สโตร์', feature: a.label, modulePath: '/store' })
    }
  })
  it('every menu page has an icon', () => {
    const src = fs.readFileSync(new URL('../src/components/common/moduleTabs.js', import.meta.url), 'utf8')
    for (const c of [...NAV_ITEMS.flatMap((i) => i.children || []), ...STORE_ACTIONS]) assert.ok(src.includes(`'${c.path}':`), c.path)
  })
})
