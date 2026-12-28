# Payroll pay types (salary / OT / bonus) — design

Date: 2026-12-25 · Status: all questions answered, awaiting user approval

## Intent

Payroll has three parts: salary, OT and bonus. HR pays salary and OT, per employee, typing the
amounts when needed, on one pay date or on separate dates that HR chooses. Bonus belongs to
management: managers create and pay it, HR does not.

Today all three live in one `payroll_entries` row per employee per period, with one pay date, the
salary taken from the employee record, and only HR able to write.

## Goals

- Each pay type is its own row with its own pay date and status.
- HR can pay salary and OT to a selected set of employees (already possible) and override the amounts.
- Salary and OT for one period can be paid on the same date or on different dates.
- Only `management` (and `admin`) can create and cancel bonus rows; HR can read them.
- Social security (5%, legal wage ceiling) is deducted on the salary row only.

## Non-goals

- No change to how OT hours are requested and approved.
- No accounting journal from payroll (payroll stays HR-only, see `src/lib/payroll.js` header).
- No new OT multipliers (holiday 1x / 3x); the current 1.5x rate stays.

## Anti-goals

- Paying the same employee twice for the same type and period must stay impossible.
- HR must not be able to create, edit or cancel bonus rows (HR can read them).
- ภ.ง.ด.1 / 1ก totals must not change for data already saved.

## Approaches considered

- **A. One row per pay type (chosen).** Add `pay_type` (`salary` | `ot` | `bonus`). Each type has its
  own row, pay date and cancel. The no-overlap constraint becomes per type. RLS splits by type.
  Trade-off: payslip and report must sum several rows per person.
- **B. One row, extra date columns.** Add `ot_pay_date`, `bonus`, `bonus_pay_date`. Less schema work,
  but managers must edit HR's row (RLS cannot split columns cleanly), OT cannot be cancelled alone,
  and tax by pay date is wrong when parts are paid on different dates. Rejected.

User picked A.

## Design

### Data (new migration, next free number)

- `payroll_entries.pay_type text not null default 'salary' check (pay_type in ('salary','ot','bonus'))`.
  Existing rows become `salary` and keep every amount column as is (old rows may carry OT/bonus inside;
  that is fine, totals do not move).
- New column `bonus numeric not null default 0` (the existing `diligence_bonus` and `commission` stay
  for HR's salary row).
- Replace `payroll_entries_no_overlap` with the same exclusion constraint plus `pay_type with =`.
  Idempotent; rollback restores the old constraint.
- RLS:
  - salary / OT rows: unchanged (`can_write('hr')` to write, HR read policy from migration 090).
  - bonus rows: insert / update only when `get_my_role() in ('management','admin')`; select for HR
    (existing read policy) and management / admin.
- `cancel_payroll_run` (212): also accept a `pay_type` (or cancel by row ids) so HR cancels salary/OT
  and management cancels bonus; each checks its own role.
- Reload the PostgREST schema after applying. Rollout: dev, then preview, then production, with the
  user's yes for each.

### Amount rules

- Salary row: base salary pre-filled from the employee, editable. Absence deduction, diligence bonus,
  commission, SSF (5%, ceiling per pay date via `ssoContribution`) and WHT as today. SSF and WHT stay
  editable.
- OT row: approved OT hours × current rate pre-filled, amount editable. No SSF. WHT editable.
- Bonus row: amount typed by the manager. No SSF. WHT editable.
- `gross_pay` / `net_pay` per row via `computePayrollTotals` (bonus added to its inputs).

### Screens

- HR payroll tab: add a choice "ประเภทการจ่าย" with เงินเดือน / OT / เงินเดือน + OT (วันเดียวกัน).
  Choosing the combined option saves two rows (salary and OT) with the same pay date in one insert.
  Amount cells become editable inputs (`CurrencyInput`).
- Bonus: a separate screen or tab visible only to management, using the same employee picker,
  period, pay date and an amount per employee.
- History, payslip and payroll report: group rows by employee and period; show each type as its own
  line and the total.

### Tests

- `computePayrollTotals` with bonus.
- Report grouping sums salary + OT + bonus rows of one person into one line.
- Saving "salary + OT same day" builds two rows with the same pay date and correct types.

## Decisions from the user

1. Answered: "กรมรายงาน" is deducted from salary. Build it as a new column `dept_report_deduction`
   on the salary row only: pre-filled as `round2(base_salary × 0.025%)` (base after absence deduction),
   editable, labelled "หักกรมรายงาน", subtracted in `net_pay` (`computePayrollTotals` gains the input).
   The rate is a single constant `DEPT_REPORT_RATE = 0.00025` (shortcut: hard-coded, move to a setting
   if it ever changes). Who receives it is unknown, so no report or filing is built for it.
   Rate confirmed by the user: 0.025% (30,000 baht salary gives 7.50 baht).
2. Answered: HR may see bonus (on the payslip and history). Bonus rows are readable by HR and
   management; only management / admin can insert, update or cancel them.

## Left to the builder

- Exact UI layout, following `2026-12-21-compact-layout-template.md`.
- Whether WHT for OT/bonus rows is suggested from the month's combined income or left at 0 for manual
  entry (builder's call: suggest from combined income of the same month, editable).
