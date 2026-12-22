import { retentionPaymentCosts } from '../src/lib/retention.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadProjectCost } from '../src/lib/projectCostData.js'

const fakeClient = (errors = {}) => {
  const tables = []
  return {
    tables,
    from(table) {
      tables.push(table)
      const data = table === 'staff_site_logs' ? [{ staff_id: 's', month: '2026-03', project_id: 'p1', days: 1 }] : []
      const q = { then: (ok) => ok(errors[table] ? { data: null, error: { message: errors[table] } } : { data, error: null }) }
      for (const m of ['select', 'eq', 'is', 'in', 'order']) q[m] = () => q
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
      for (const m of ['select', 'eq', 'is', 'in', 'order']) q[m] = () => q
      return q
    },
  }
  const { input } = await loadProjectCost('p1', { client: tagged, canSeeOffice: false })
  const keyOf = {
    budgetItems: 'project_budget_items', quotations: 'quotations', billings: 'sales_invoices', receipts: 'tax_receipts',
    creditNotes: 'credit_notes', pos: 'purchase_orders', fleet: 'fleet_card_expenses', stockIssues: 'stock_issues',
    stockAdjustments: 'stock_adjustments', payrollEntries: 'payroll_entries', lotUsage: 'stock_issue_lot_usage',
    lotTransfersOut: 'stock_issue_lot_usage',
  }
  for (const [key, table] of Object.entries(keyOf)) assert.equal(input[key][0].table, table, key)
  assert.equal(input.project.table, 'projects')
  assert.equal(input.expenses[0].table, 'expenses')
  assert.equal(input.laborLines[0].table, 'daily_labor_lines')
})
