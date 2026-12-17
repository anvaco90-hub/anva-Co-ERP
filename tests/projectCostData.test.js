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
