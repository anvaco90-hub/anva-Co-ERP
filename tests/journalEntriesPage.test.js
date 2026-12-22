import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { journalCancelBlock } from '../src/lib/journal.js'

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const page = read('src/pages/accounting/JournalEntriesPage.jsx')

test('a hand-made JV is saved with a reference_type the database accepts', () => {
  const allowed = read('supabase/migrations/052_sales_billing_accounts_seed.sql').match(/reference_type in \(([^)]*)\)/)[1]
  const saved = page.match(/reference_type: '([A-Z_]+)'/)?.[1]
  assert.ok(saved && allowed.includes(`'${saved}'`), `saved type: ${saved}`)
})

test('a failed line insert deletes the JV header', () => {
  assert.match(page, /if \(linesErr\) \{[\s\S]{0,200}from\('journal_entries'\)\.delete\(\)\.eq\('id', header\.id\)/)
})

test('approving asks for confirmation before the update', () => {
  const body = page.slice(page.indexOf('const handleApproveEntry'))
  assert.ok(body.indexOf('await confirmDialog(') > 0 && body.indexOf('await confirmDialog(') < body.indexOf('.update('))
})

test('only a pending hand-made JV can be cancelled from the journal page', () => {
  const jv = { entry_no: 'JV1', reference_type: 'MANUAL', accounting_status: 'รอดำเนินการ' }
  assert.equal(journalCancelBlock(jv), '')
  assert.match(journalCancelBlock({ ...jv, reference_type: 'INV' }), /เอกสารต้นทาง/)
  assert.match(journalCancelBlock({ ...jv, reference_id: 'x' }), /เอกสารต้นทาง/)
  assert.match(journalCancelBlock({ ...jv, source_key: 'LABOR:1:' }), /เอกสารต้นทาง/)
  assert.match(journalCancelBlock({ ...jv, accounting_status: 'อนุมัติแล้ว' }), /กลับรายการ/)
  assert.ok(journalCancelBlock({ ...jv, accounting_status: 'ยกเลิก' }))
})
