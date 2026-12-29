import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (f) => readFileSync(new URL(`../src/pages/${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)))

test('site log month is not deleted before the saved rows were loaded, and office cost is not posted on a partial load', () => {
  const src = read('accounting/SiteAllocationPage.jsx')
  assert.match(between(src, 'const save = async', ".rpc('replace_site_logs'"), /if \(!logsReady\) return/)
  assert.doesNotMatch(src, /from\('staff_site_logs'\)\s*\.(delete|insert)\(/) // 221: a failed insert after the delete lost the month
  // office cost is shared by contract value: a source that failed to load must stop the posting, not shrink the split
  assert.match(between(src, 'const post = async', 'postModuleJvs('), /fetchContractProjects\(\)/)
  assert.match(between(src, 'const fetchContractProjects', 'function AllocTab'), /if \(warn\.length\) throw/)
  assert.match(src, /fetchAll\(\(\) => supabase\.from\('staff_site_logs'\)/) // over 1,000 rows the newest month was cut
})

test('a posted labor sheet is not edited, so its journal and tax cannot keep the old figures', () => {
  const src = read('accounting/DailyLaborPage.jsx')
  assert.match(between(src, 'const openEdit = ', 'setEditing({'), /if \(isPosted\(sheet\)\) \{ toast\(POSTED_EDIT_BLOCKED, 'error'\); return \}/)
  assert.match(between(src, 'const save = async', "rpc('save_daily_labor_sheet'"), /if \(sheet\.id\) await assertNotPosted\(/)
})

test('payroll is not saved while attendance is missing', () => {
  assert.match(between(read('hr/HRDashboard.jsx'), 'async function handlePostPayroll', 'savePayrollRun('), /if \(loading \|\| loadError\) return/)
})

test('a manual journal takes its number from the database, never a random one', () => {
  const src = read('accounting/JournalEntriesPage.jsx')
  assert.doesNotMatch(src, /Math\.random/)
  assert.match(src, /entry_no: entryNo\.trim\(\) \|\| await nextJournalNo\(/)
})

test('a check-out after midnight closes the shift of the night before', () => {
  const src = between(read('hr/AttendanceCheckInModal.jsx'), "if (mode === 'check_out')", '.update(upd)')
  assert.match(src, /\.is\('check_out_at', null\)/)
  assert.match(src, /\.gte\('check_in_at'/)
})
