# Payroll Pay Types Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split payroll into salary / OT / bonus rows with their own pay dates, let HR pay salary and OT per employee with editable amounts, give bonus to management, and add the "หักกรมรายงาน" 0.025% deduction.

**Architecture:** One new migration adds `pay_type`, `bonus`, `dept_report_deduction` to `payroll_entries`, makes the no-overlap constraint per type, and splits RLS / cancel by type. `src/lib/payroll.js` builds rows per type; the HR payroll tab and a new management bonus tab call it. Report and payslip group rows by person.

**Tech Stack:** React + Vite + Tailwind, Supabase Postgres (RLS, RPC), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-25-payroll-pay-types-design.md`

## Global Constraints

- Never commit, push or merge. Each task ends by listing changed files; the user commits.
- Migration file: `supabase/migrations/227_payroll_pay_types.sql` (written as 221; renumbered at the merge, 221 was taken). Never edit 001-220.
- Ask the user before applying SQL to any project. Order: dev `uvtwigedoqnjevamcvre`, then preview `nlcqwnarugheqhlbipfr`, then production `kfvsncpylebtmmdqidty` (explicit yes, backup first). Reload PostgREST schema after each.
- Check live columns / policies on dev before writing the migration (`dev_schema.sql` or SQL Editor).
- `pay_type` values exactly: `'salary'`, `'ot'`, `'bonus'`. Existing rows default to `'salary'`.
- `DEPT_REPORT_RATE = 0.00025` (0.025%), salary rows only, label "หักกรมรายงาน".
- SSF: `ssoContribution({ wage, payDate })` on salary rows only; OT and bonus rows have `ssf_employee = ssf_employer = 0`.
- Bonus: insert / update / cancel only for `get_my_role() in ('management','admin')`; HR can read bonus rows.
- Reuse `CurrencyInput`, `StatusTabs`, `ModuleTabsBar`, existing table styles. No new dependency.
- `ot_amount` is a generated column (`ot_hours * ot_rate`, migration 045): OT is edited as hours and rate, never written directly.
- Verify with `npx vite build` and `node --test tests/*.test.js` at the end of every task.

## Review Focus

- Saving "เงินเดือน + OT" for someone already paid salary this period: salary insert hits the per-type overlap and the whole save rolls back (one insert), Thai error shown. Test in Task 2.
- Employee with 0 approved OT hours in "เงินเดือน + OT" mode: no OT row is created (no zero rows). Test in Task 2.
- HR user (not management) calls bonus insert directly: DB refuses (RLS). Checked by SQL in Task 1.
- Cancelling a salary run must not cancel the bonus or OT rows of the same `run_code` + date. Test in Task 3 (lib passes `pay_type`), SQL check in Task 1.
- Old rows (OT and diligence bonus inside one salary row) still give the same report totals. Test in Task 4.

---

### Task 1: Migration 227

**Files:**
- Create: `supabase/migrations/227_payroll_pay_types.sql`

**Interfaces:**
- Produces: columns `pay_type text`, `bonus numeric(14,2)`, `dept_report_deduction numeric(14,2)`; constraint `payroll_entries_no_overlap` now includes `pay_type with =`; RPC `cancel_payroll_run(p_run_code text, p_pay_date date, p_reason text, p_pay_type text default 'salary')`.

- [ ] **Step 1: Read live schema on dev** — confirm current policies on `payroll_entries` (045 `payroll_entries_all`, 090 `payroll_entries_080_read`), the 169 constraint definition, and the 212 function body.
- [ ] **Step 2: Write the migration** as one `begin; ... commit;`, idempotent, with a rollback comment block:
  - `add column if not exists pay_type text not null default 'salary'` + check constraint on the three values; `bonus` and `dept_report_deduction` `numeric(14,2) not null default 0`.
  - Drop and recreate `payroll_entries_no_overlap` with the 169 definition plus `pay_type with =`.
  - Replace the write policy with two: salary/ot rows `can_write('hr')`; bonus rows `get_my_role() in ('management','admin')` (insert with check + update using/with check).
  - Read policy: `can_write('hr') or (pay_type = 'bonus' and get_my_role() in ('management','admin'))`.
  - `cancel_payroll_run` gains `p_pay_type text default 'salary'`; role check: bonus needs management/admin, others `can_write('hr')`; the `where` adds `and pay_type = p_pay_type`. Keep the 212 tax-filing guard. `drop function` the old 3-arg signature first.
  - `notify pgrst, 'reload schema';`
- [ ] **Step 3: Ask the user** to apply to dev (name the project). After apply, run these checks in the SQL Editor and record results:
  - `select pay_type, count(*) from payroll_entries group by 1;` → all existing rows `salary`.
  - As a non-management HR user, inserting a `bonus` row fails with an RLS error.
- [ ] **Step 4:** List changed files for the user.

### Task 2: payroll.js row building

**Files:**
- Modify: `src/lib/payroll.js`
- Test: `tests/payroll.test.js`

**Interfaces:**
- Consumes: Task 1 columns.
- Produces:
  - `export const DEPT_REPORT_RATE = 0.00025`
  - `export const deptReportDeduction = (baseSalary) => round2(baseSalary * DEPT_REPORT_RATE)`
  - `computePayrollTotals({ baseSalary, otAmount, diligenceBonus, commission, bonus = 0, ssfEmployee, whtAmount, deptReport = 0 }) -> { grossPay, netPay }` (gross adds `bonus`; net subtracts `deptReport`).
  - `toRow(e)` writes `pay_type: e.payType || 'salary'`, `bonus`, `dept_report_deduction`.
  - `export function splitPayrollEntry(entry, mode) -> Array<entry>` where `mode` is `'salary' | 'ot' | 'salary_ot'`: returns the salary part (base, absence, diligence, commission, SSF, deptReport, its WHT) and/or the OT part (otHours, otRate, its WHT, everything else 0), each with `payType` set. OT part is omitted when `otHours * otRate === 0`.

- [ ] **Step 1: Write failing tests** in `tests/payroll.test.js`:
  - `deptReportDeduction(30000) === 7.5`
  - `computePayrollTotals({ baseSalary: 30000, bonus: 1000, ssfEmployee: 875, whtAmount: 0, deptReport: 7.5 })` → `{ grossPay: 31000, netPay: 30117.5 }`
  - `splitPayrollEntry(e, 'salary_ot')` with otHours 2, otRate 100 → two entries, `payType` `'salary'` then `'ot'`; the OT one has `baseSalary 0`, `ssfEmployee 0`, `deptReport 0`.
  - `splitPayrollEntry(e, 'salary_ot')` with otHours 0 → one entry, `payType 'salary'`.
  - `savePayrollRun` sends `pay_type` on every row (extend the existing fake-db insert test).
- [ ] **Step 2: Run** `node --test tests/payroll.test.js` → new tests FAIL.
- [ ] **Step 3: Implement** the Produces list. Existing 23P01 message stays.
- [ ] **Step 4: Run** `node --test tests/payroll.test.js` → PASS.
- [ ] **Step 5:** List changed files.

### Task 3: Cancel by type

**Files:**
- Modify: `src/lib/payroll.js` (`cancelPayrollRun`)
- Test: `tests/payrollCancel.test.js`

**Interfaces:**
- Produces: `cancelPayrollRun({ runCode, payDate, reason, payType = 'salary' })` calls `rpc('cancel_payroll_run', { p_run_code, p_pay_date, p_reason, p_pay_type })`.

- [ ] **Step 1: Failing test:** fake db records rpc args; `cancelPayrollRun({ runCode: 'PAY-1', payDate: '2026-12-31', reason: 'x', payType: 'bonus' })` sends `p_pay_type: 'bonus'`; omitting `payType` sends `'salary'`.
- [ ] **Step 2: Run** `node --test tests/payrollCancel.test.js` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS. Update every caller (`grep -rn cancelPayrollRun src`) to pass the row's `pay_type`.
- [ ] **Step 5:** List changed files.

### Task 4: Report and payslip grouping

**Files:**
- Modify: `src/lib/payrollReport.js`, `src/pages/hr/PayslipModal.jsx`
- Test: `tests/payrollReport.test.js`

**Interfaces:**
- Produces: `toLine` adds `payType: e.pay_type || 'salary'`, `bonus: n(e.diligence_bonus) + n(e.bonus)`, `deptReport: n(e.dept_report_deduction)`; `SUM_KEYS` gains `'deptReport'`. `by: 'employee'` already sums rows per person.

- [ ] **Step 1: Failing tests:**
  - A salary row (base 30000) + an OT row (ot_amount 200) + a bonus row (bonus 1000) of one person, `by: 'employee'` → one line, `base 30000`, `ot 200`, `bonus 1000`, `count 3`.
  - An old row with `pay_type` missing, `ot_amount 500`, `diligence_bonus 300` → `ot 500`, `bonus 300` (totals unchanged from today).
- [ ] **Step 2: Run** `node --test tests/payrollReport.test.js` → FAIL.
- [ ] **Step 3: Implement** in `payrollReport.js`. In `PayslipModal.jsx`, show the type label per row (เงินเดือน / OT / โบนัส) and a "หักกรมรายงาน" line when non-zero; read the file first, reuse its existing row markup.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5:** List changed files.

### Task 5: HR payroll tab

**Files:**
- Modify: `src/pages/hr/HRDashboard.jsx` (payroll form ~L201, row calc ~L665-733, save ~L830-848, table ~L1520-1670)

**Interfaces:**
- Consumes: `splitPayrollEntry`, `deptReportDeduction`, `computePayrollTotals`, `savePayrollRun` (Task 2); `cancelPayrollRun` (Task 3).

- [ ] **Step 1:** Add `payrollForm.payMode` (`'salary_ot'` default) with a `StatusTabs` choice: เงินเดือน / OT / เงินเดือน + OT (วันเดียวกัน).
- [ ] **Step 2:** Make per-employee base salary, OT hours, OT rate, SSF, WHT and หักกรมรายงาน editable with `CurrencyInput`, stored in `empExtras[empId]` overrides; pre-fill from current calculations (`ssoContribution`, `calcOtRate`, `deptReportDeduction`). Hide OT columns in `'salary'` mode and salary columns in `'ot'` mode.
- [ ] **Step 3:** On save, `flatMap` each computed row through `splitPayrollEntry(row, payMode)` and pass to `savePayrollRun` (one insert).
- [ ] **Step 4:** History list shows a type badge per row; cancel passes the row's `pay_type`. Bonus rows show but have no cancel button for HR.
- [ ] **Step 5:** `npx vite build` and `node --test tests/*.test.js` pass. Ask the user to open the HR payroll tab and report console errors. List changed files.

### Task 6: Management bonus tab

**Files:**
- Create: `src/pages/hr/BonusPanel.jsx`
- Modify: `src/pages/hr/HRDashboard.jsx` (tab list, render the panel)

**Interfaces:**
- Consumes: `savePayrollRun`, `cancelPayrollRun`, `fetchPayrollHistory` (Task 2/3); `useAuth()` role.
- Produces: `export default function BonusPanel({ employees, onSaved })`.

- [ ] **Step 1:** Tab "โบนัส" in the HR `ModuleTabsBar`, rendered only when role is `management` or `admin`.
- [ ] **Step 2:** Panel: employee multi-select (same pattern as payroll tab), period start/end, pay date, run code, `CurrencyInput` bonus + WHT per employee. Save builds entries with `payType: 'bonus'`, `bonus`, `whtAmount`, all other amounts 0, via `savePayrollRun`.
- [ ] **Step 3:** List of bonus rows (from `fetchPayrollHistory`, filtered `pay_type === 'bonus'`) with cancel calling `cancelPayrollRun({ ..., payType: 'bonus' })`.
- [ ] **Step 4:** Build and tests pass. Ask the user to test as a management user and as an HR user (HR must not see the tab). List changed files.

---

## Self-review notes

- Spec coverage: pay_type rows (T1, T2), per-type overlap (T1), HR per-employee editable salary/OT (T5), same or separate dates (T2 `salary_ot` vs separate saves, T5), bonus management-only write + HR read (T1, T6), SSF salary only (T2), หักกรมรายงาน (T2, T4, T5), payslip/report grouping (T4), cancel by type (T1, T3).
- OT amount is edited as hours × rate because `ot_amount` is generated (045); a typed OT amount is entered as the rate with hours set accordingly by HR.
