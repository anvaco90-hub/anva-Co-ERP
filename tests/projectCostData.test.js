import { retentionPaymentCosts } from '../src/lib/retention.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadProjectCost, loadProjectTotals, loadWriteOffs } from '../src/lib/projectCostData.js'

const fakeClient = (errors = {}) => {
  const tables = []
  return {
    tables,
    from(table) {
      tables.push(table)
      const data = table === 'staff_site_logs' ? [{ staff_id: 's', month: '2026-03', project_id: 'p1', days: 1 }] : []
      const q = { then: (ok) => ok(errors[table] ? { data: null, error: { message: errors[table] } } : { data, error: null }) }
      for (const m of ['select', 'eq', 'is', 'in', 'order', 'range', 'gte', 'lt']) q[m] = () => q
      return q
    },
  }
}

test('without office rights, salaries and office expenses are not read', async () => {
  const client = fakeClient()
  const { input, warnings } = await loadProjectCost('p1', { client, canSeeOffice: false })
  assert.equal(client.tables.includes('staff_salaries'), false)
  assert.equal(client.tables.filter((t) => t === 'expenses').length, 1)
  assert.equal(input.officeAllocated, 0)
  assert.equal(input.salaryAllocated, 0)
  assert.deepEqual(warnings, [])
})

test('one failing table warns and keeps the rest', async () => {
  const { input, warnings } = await loadProjectCost('p1', { client: fakeClient({ fleet_card_expenses: 'boom' }), canSeeOffice: false })
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /boom/)
  assert.deepEqual(input.fleet, [])
})

// a retention payment is net cash (VAT in, WHT out); project cost is the work amount before VAT
test('retention payments are costed at the pre-VAT work amount, to the satang when paid in parts', () => {
  const vatAndWht = { contract_amount: 10000, vat_enabled: true, wht_enabled: true }
  assert.deepEqual(retentionPaymentCosts(vatAndWht, [{ amount: 10400 }]), [10000])
  const parts = retentionPaymentCosts(vatAndWht, [{ amount: 3466.67 }, { amount: 3466.67 }, { amount: 3466.66 }])
  assert.equal(Math.round(parts.reduce((a, b) => a + b, 0) * 100) / 100, 10000)
  assert.deepEqual(retentionPaymentCosts({ contract_amount: 10000, vat_enabled: true, wht_enabled: false }, [{ amount: 5350 }]), [5000])
})

test('list totals match the project sheet, grouped per project', async () => {
  const data = {
    purchase_orders: [{ id: 'po1', project_id: 'p1', status: 'open', subtotal: 100 }, { id: 'po2', project_id: 'p2', status: 'open', subtotal: 7 }],
    expenses: [{ id: 'e1', project_id: 'p1', subtotal: 50 }],
    daily_labor_lines: [{ id: 'l1', project_id: 'p2', amount: 30, daily_labor_sheets: { status: 'จ่ายแล้ว' } }],
    credit_notes: [{ id: 'c1', project_id: 'p1', invoice_id: 'b1', status: 'ออกแล้ว', subtotal: 20 }],
    payroll_entries: [{ id: 'w1', project_id: 'p3', status: 'paid', gross_pay: 40, ssf_employer: 2 }],
    journal_entries: [{ id: 'j1', project_id: 'p3', accounting_status: 'อนุมัติแล้ว', journal_entry_lines: [{ debit: 5 }] }],
    // p2 used one unit of a lot that p1's PO bought: p2 pays, p1 is credited
    stock_issues: [{ id: 'i1', project_id: 'p2', approval_status: 'อนุมัติแล้ว', stock_issue_items: [{ id: 'k1', item_id: 'X', quantity: 1, unit_cost: 12 }] }],
    stock_issue_lot_usage: [{ id: 'u1', issue_item_id: 'k1', qty: 1, lot_unit_cost: 10, lot_type: 'receipt', source_project_id: 'p1', stock_issues: { id: 'i1', project_id: 'p2', approval_status: 'อนุมัติแล้ว' } }],
  }
  const client = {
    from: (table) => {
      const q = { range: async () => ({ data: data[table] || [], error: null }) }
      for (const m of ['select', 'eq', 'order']) q[m] = () => q
      return q
    },
  }
  const { totals, credits, warnings } = await loadProjectTotals([{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }], { client })
  assert.deepEqual(warnings, [])
  assert.deepEqual([...totals], [['p1', 140], ['p2', 49], ['p3', 47]])
  assert.deepEqual([...credits], [['p1', 20], ['p2', 0], ['p3', 0]])
})

test('credit notes and payroll runs of the project are loaded into the sheet input', async () => {
  const client = fakeClient()
  const { input } = await loadProjectCost('p1', { client, canSeeOffice: false })
  assert.ok(client.tables.includes('credit_notes'))
  assert.deepEqual(input.creditNotes, [])
  assert.ok(client.tables.includes('payroll_entries'))
  assert.deepEqual(input.payrollEntries, [])
})

// every query result must land in its own input key (a Promise.all order slip once swapped two of them)
test('each table lands in its own input key', async () => {
  const tagged = {
    from(table) {
      const q = { then: (ok) => ok({ data: table === 'staff_site_logs' ? [] : [{ table }], error: null }) }
      for (const m of ['select', 'eq', 'is', 'in', 'order', 'range', 'gte', 'lt']) q[m] = () => q
      return q
    },
  }
  const { input } = await loadProjectCost('p1', { client: tagged, canSeeOffice: false })
  const keyOf = {
    budgetItems: 'project_budget_items', quotations: 'quotations', billings: 'sales_invoices', receipts: 'tax_receipts',
    creditNotes: 'credit_notes', pos: 'purchase_orders', fleet: 'fleet_card_expenses', stockIssues: 'stock_issues',
    stockAdjustments: 'stock_adjustments', payrollEntries: 'payroll_entries', lotUsage: 'stock_issue_lot_usage',
    lotTransfersOut: 'stock_issue_lot_usage', stockIns: 'journal_entries',
  }
  for (const [key, table] of Object.entries(keyOf)) assert.equal(input[key][0].table, table, key)
  assert.equal(input.project.table, 'projects')
  assert.equal(input.expenses[0].table, 'expenses')
  assert.equal(input.laborLines[0].table, 'daily_labor_lines')
})

test('office cost is shared by contract value over the months the project runs; salaries by site days', async () => {
  const calls = []
  const exp = (expense_date, debit) => ({ expense_date, status: 'จ่ายเงินแล้ว', project_id: null, journal_entries: { accounting_status: 'อนุมัติแล้ว', journal_entry_lines: [{ debit, credit: 0, chart_of_accounts: { account_code: '5270-01' } }] } })
  const data = {
    projects: [
      { id: 'p1', status: 'in_progress', start_date: '2026-11-15', end_date: '2026-12-31', contract_amount: 1070 },
      { id: 'p2', status: 'in_progress', start_date: '2026-12-01', end_date: '2027-03-31', contract_amount: 3210 },
    ],
    staff_site_logs: [{ staff_id: 's', month: '2026-12', project_id: 'p1', days: 1 }],
    staff_salaries: [{ staff_id: 's', month: '2026-12', amount: 500 }],
  }
  const client = {
    from(table) {
      let office = false
      const q = { then: (ok) => ok({ data: table === 'expenses' && office ? [exp('2026-11-20', 100), exp('2026-12-05', 400), exp('2027-01-05', 900)] : data[table] || [], error: null }) }
      for (const m of ['select', 'eq', 'is', 'in', 'order', 'range', 'gte', 'lt']) q[m] = (...a) => { if (m === 'is') office = true; calls.push([table, m, ...a]); return q }
      return q
    },
  }
  const { input } = await loadProjectCost('p1', { client, canSeeOffice: true })
  assert.equal(input.officeAllocated, 200) // all of November, a quarter of December, nothing after its end
  assert.equal(input.salaryAllocated, 500)
  assert.ok(calls.some((c) => c[0] === 'expenses' && c[1] === 'gte' && c[3] === '2026-11-01'))
})

test('a source past 1000 rows is read in full', async () => {
  const client = {
    from(table) {
      let from = 0
      const q = {
        range: (a) => { from = a; return q },
        then: (ok) => ok({ data: table === 'fleet_card_expenses' ? Array.from({ length: from === 0 ? 1000 : 5 }, () => ({ amount: 1 })) : [], error: null }),
      }
      for (const m of ['select', 'eq', 'is', 'in', 'order', 'gte', 'lt']) q[m] = () => q
      return q
    },
  }
  const { input } = await loadProjectCost('p1', { client, canSeeOffice: false })
  assert.equal(input.fleet.length, 1005)
})

test('write-offs take their lots from the history row of the same item and moment', async () => {
  const at = '2026-12-30T07:00:00.123456+00:00'
  const data = {
    stock_lot_moves: [
      { lot_id: 'l1', item_id: 'X', qty: -2, unit_cost: 90, lot_type: 'receipt', created_at: at },
      { lot_id: 'l2', item_id: 'Y', qty: -5, unit_cost: 1, lot_type: 'receipt', created_at: at },
    ],
    stock_lots: [{ id: 'l1', source_project_id: 'p1' }, { id: 'l2', source_project_id: 'p1' }],
  }
  const clientOf = (failing) => ({
    from: (table) => {
      const q = { range: async () => (table === failing ? { data: null, error: { message: 'boom' } } : { data: data[table], error: null }) }
      for (const m of ['select', 'in', 'order']) q[m] = () => q
      return q
    },
  })
  const rows = [
    { id: 'a1', adj_no: 'ADJ1', item_id: 'X', source_project_id: 'p2', qty_before: 5, qty_after: 3, unit_cost: 90, created_at: at },
    { id: 'a2', adj_no: 'ADJ2', item_id: 'X', source_project_id: 'p2', qty_before: 3, qty_after: 4, unit_cost: 90, created_at: at }, // a return
  ]
  const { issues, usage } = await loadWriteOffs(rows, { client: clientOf() })
  assert.deepEqual(issues.map((i) => [i.issue_no, i.project_id, i.stock_issue_items[0].quantity]), [['ADJ1', 'p2', 2]])
  assert.deepEqual(usage.map((u) => [u.qty, u.lot_unit_cost, u.source_project_id, u.stock_issues.project_id]), [[2, 90, 'p1', 'p2']])

  const warn = []
  assert.deepEqual(await loadWriteOffs(rows, { client: clientOf('stock_lot_moves'), warn }), { issues: [], usage: [] })
  assert.equal(warn.length, 1)
})
