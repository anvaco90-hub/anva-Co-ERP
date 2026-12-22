import { retentionPaymentCosts } from '../src/lib/retention.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadProjectCost, loadProjectTotals } from '../src/lib/projectCostData.js'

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

test('list totals match the project sheet, grouped per project', async () => {
  const data = {
    purchase_orders: [{ id: 'po1', project_id: 'p1', status: 'open', subtotal: 100 }, { id: 'po2', project_id: 'p2', status: 'open', subtotal: 7 }],
    expenses: [{ id: 'e1', project_id: 'p1', subtotal: 50 }],
    daily_labor_lines: [{ id: 'l1', project_id: 'p2', amount: 30, daily_labor_sheets: { status: 'จ่ายแล้ว' } }],
  }
  const client = { from: (table) => ({ select: () => ({ order: () => ({ range: async () => ({ data: data[table] || [], error: null }) }) }) }) }
  const { totals, warnings } = await loadProjectTotals([{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }], { client })
  assert.deepEqual(warnings, [])
  assert.deepEqual([...totals], [['p1', 150], ['p2', 37], ['p3', 0]])
})
