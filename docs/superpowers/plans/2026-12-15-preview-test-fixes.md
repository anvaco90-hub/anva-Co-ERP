# Preview Test Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the 12 findings from the owner's manual preview test so the app can go to production.

**Architecture:** Small, independent fixes in the existing React + Supabase code. Pure logic goes into `src/lib/*.js` with `node --test` tests; screens call it. Database changes are new migration files only (never run by an implementer).

**Tech Stack:** React 18, Vite, Tailwind, Supabase (Postgres RPC, RLS), tests with `node --test tests/*.test.js`.

**Spec:** `docs/superpowers/specs/2026-12-15-preview-test-fixes-design.md`

## Global Constraints

- Tasks run one after another. No parallel implementers.
- UI text is Thai. Reuse existing components (`SearchableSelect`, `CurrencyInput`, `Modal`, `StatusBadge`, `src/components/common/*`). No new styles, no new dependency.
- Commits: allowed by the owner for this work only. Local commits on branch `feat/payment`. Never push, merge, or open a PR. Stage files by explicit path (`git add -- <path>`), never `git add -A` or `git add .`. The working tree holds unrelated files (`CLAUDE.md` edits, `preview_schema.sql`, `prod_schema.sql`, `seed.sql`, `load_schema.sql`): never stage them. End each commit message with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- No database writes. Migrations are files `supabase/migrations/NNN_*.sql`, next free number is 152, idempotent, wrapped in `begin; ... commit;`. Before replacing an existing function, grep all migrations for its name (071/080/083 patch live bodies). The owner applies migrations: `uvtw` first, then `nlcq`.
- Verification for every task: `node --test tests/*.test.js` and `npx vite build` both pass. Browser and DB behavior is NOT verified by implementers: say so in the report.
- Journal entries must balance; do not change posted amounts or stock quantities.
- Do not delete or shorten comments you were not asked to change.
- Each task report lists: files changed, tests run with result, what was not verified (browser, DB).

## Review Focus

- Settings has no payment accounts yet (a freshly built preview or prod has an empty `company_payment_accounts`): every form must show a clear Thai message and block saving, not crash or post to an undefined account. (Task 1)
- An old document points at an account code that was later deactivated or removed from settings: detail and print pages still show the code instead of a blank. (Task 1)
- WHT input receives `""`, `"abc"`, `"-1"`, `"15.01"`, `"7.5"`, `"3"`: only empty and numbers from 0 to 15 with at most 2 decimals pass; empty means no WHT (0). (Task 2)
- Installment plan loaded from the database has values as strings (`"45.00"`), and mixes `%` and `฿` rows: sum and message must agree with the footer. (Task 6)
- Tax id pasted as `1-2345-67890-12-3` or with spaces: keep digits only, cut at 13. (Task 9)
- Print picker with every optional column switched off: table still renders, no NaN, totals unchanged. (Task 5)

---

### Task 1: Payment and receive accounts come from account settings

Finding 1. Root cause (confirmed): `src/lib/companyAccounts.js` hardcodes two banks with fake account numbers. The settings page (`AccountSettingsPage.jsx`) stores accounts in `company_payment_accounts`, read by `fetchPaymentAccounts` in `src/lib/accountRoles.js`.

**Files:**
- Create: `src/lib/paymentAccountOptions.js`, `src/components/usePaymentAccounts.js`, `tests/paymentAccountOptions.test.js`
- Modify (replace every use of `COMPANY_BANKS` / `CASH_SOURCES`): `src/components/payment/PaymentChannelFields.jsx`, `src/components/PaymentActionModal.jsx` (remove the re-export), `src/components/accounting/CreditNoteModal.jsx`, `src/components/reports/SalesDocPrintModal.jsx`, `src/components/sales/CreateTaxReceiptModal.jsx`, `src/pages/sales/SalesDocDetailPage.jsx`, `src/pages/sales/SalesDocFormPage.jsx`, `src/pages/accounting/ExpensesPage.jsx` (line ~1646), `src/pages/accounting/ExpenseFormModal.jsx` (hardcoded `<option value="1110-02">` list near line 958), `tests/salesDocuments.test.js` (drop the two assertions on `COMPANY_BANKS` / `CASH_SOURCES`)
- Delete: `src/lib/companyAccounts.js` (only after no importer is left; grep to prove it)

**Interfaces:**
- Produces in `src/lib/paymentAccountOptions.js`:
  - `groupPaymentAccounts(rows: PaymentAccountRow[]): { banks: AccountOption[], cash: AccountOption[], all: AccountOption[] }` where input rows are what `fetchPaymentAccounts` returns (`{ id, kind: 'bank'|'cash', display_name, bank_name, account_no, account_code, is_active }`) and `AccountOption = { id, code, name, accountNo: string|null, kind }`. `code` = `account_code`, `name` = `display_name`. Rows without `account_code` are dropped. Order is kept.
  - `paymentAccountLabel(o: AccountOption): string` returns `"<name> - <accountNo> (<code>)"`, or `"<name> (<code>)"` when there is no account number.
  - `accountNameByCode(options: AccountOption[], code: string|null|undefined): string` returns `name`, else `code`, else `'-'`.
- Produces in `src/components/usePaymentAccounts.js`: `usePaymentAccounts({ includeInactive = false } = {}): { banks, cash, all, loading, error }` (calls `fetchPaymentAccounts({ activeOnly: !includeInactive })`, follows the `useCompanyProfile` pattern).

- [ ] **Step 1: Write failing tests** in `tests/paymentAccountOptions.test.js`: `groups by kind and keeps order`, `drops rows without account_code`, `label with and without account number`, `accountNameByCode falls back to code then dash`.
- [ ] **Step 2: Run** `node --test tests/paymentAccountOptions.test.js` and confirm it fails (module missing).
- [ ] **Step 3: Implement** `paymentAccountOptions.js`, then `usePaymentAccounts.js`.
- [ ] **Step 4: Replace the hardcoded lists** in every file above. Rules: dropdown option text is `paymentAccountLabel`; initial selected value is `''` and, once options load and the value is still empty, preselect the first bank (else first cash); when `all` is empty after loading, show the Thai message `ยังไม่ได้ตั้งค่าบัญชีรับ-จ่ายเงิน (ไปที่ บัญชี > ตั้งค่าบัญชี)` in place of the select and make the form's save/confirm validation fail with that message. Detail and print pages use `usePaymentAccounts({ includeInactive: true })` and `accountNameByCode`.
- [ ] **Step 5: Delete** `src/lib/companyAccounts.js` and fix `tests/salesDocuments.test.js`. `grep -rn companyAccounts src tests` must return nothing.
- [ ] **Step 6: Run** `node --test tests/*.test.js` and `npx vite build`; both pass.
- [ ] **Step 7: Commit** the created, modified and deleted files by explicit path. Message: `fix: payment and receive account lists read company_payment_accounts`.
- Not verifiable here: the dropdowns in a browser, and whether `expenseFormUtils.js` labels (`BANK_SHORT`, `'KBANK'` default near lines 267-297) still read right for custom accounts. Note that in the report; do not change them in this task.

---

### Task 2: WHT rate input component, sales screens

Finding 3 (part 1). Owner decision: free percent input, range 0 to 15, empty means no WHT.

**Files:**
- Create: `src/lib/whtRate.js`, `src/components/WhtRateInput.jsx`, `tests/whtRate.test.js`
- Modify: `src/pages/sales/SalesDocFormPage.jsx` (select near line 605), `src/pages/quotations/QuotationForm.jsx` (select near line 1761), `src/components/sales/CreateTaxReceiptModal.jsx` (number input near line 120, `max="100"` becomes the shared input)

**Interfaces:**
- Produces in `src/lib/whtRate.js`:
  - `WHT_MAX_RATE = 15`
  - `parseWhtRate(raw: string|number|null|undefined): { ok: boolean, rate: number, error: string|null }`. `''`, `null`, `undefined` give `{ ok: true, rate: 0, error: null }`. A finite number from 0 to 15 with at most 2 decimals gives `{ ok: true, rate: <number>, error: null }`. Anything else gives `{ ok: false, rate: 0, error: 'หัก ณ ที่จ่ายต้องอยู่ระหว่าง 0 ถึง 15%' }`.
- Produces `WhtRateInput({ id, value: string, onChange: (raw: string) => void, disabled?, className? })`: controlled text input, `inputMode="decimal"`, placeholder `ไม่หัก`, a `%` suffix, and the `error` from `parseWhtRate` shown below it (use the existing `FieldError` component).
- Consumed by Task 3.

- [ ] **Step 1: Write failing tests** `tests/whtRate.test.js`: `empty means no WHT` (`''`, `null`, `undefined`), `accepts 0, 3, 7.5, 15`, `rejects -1, 15.01, abc, 1.234, NaN`, `returns a number not a string` (`parseWhtRate('3').rate === 3`).
- [ ] **Step 2: Run** `node --test tests/whtRate.test.js`; confirm it fails.
- [ ] **Step 3: Implement** `whtRate.js`, then `WhtRateInput.jsx`.
- [ ] **Step 4: Swap the three screens.** Each keeps the raw string in state and calls `parseWhtRate` wherever the numeric rate is read; saving is blocked with the error message when `ok` is false. Existing saved values (numbers) are shown as strings; `0` shows as empty. Keep the existing amount calculations untouched.
- [ ] **Step 5: Run** `node --test tests/*.test.js` and `npx vite build`; both pass.
- [ ] **Step 6: Commit** by explicit path. Message: `feat: free WHT rate input (0-15%) on sales screens`.

---

### Task 3: WHT rate input, purchasing, expense, labor and payment screens

Finding 3 (part 2). Needs Task 2.

**Files:**
- Modify: `src/pages/purchasing/POForm.jsx` (`WHT_RATES` select near line 1611, state at line 107), `src/pages/accounting/ExpenseFormModal.jsx` (`WHT_RATES` near line 829), `src/pages/expenses/ExpenseFormPage.jsx` (select near line 523), `src/pages/accounting/DailyLaborPage.jsx` (select near line 348), `src/pages/accounting/PaymentPreparationFormModal.jsx` (state at line 126), `src/pages/accounting/AssetPurchaseExpenseModal.jsx` (state at line 95), `src/pages/accounting/WithholdingTaxFormModal.jsx` (per-line rate near line 777), and any file that imports the exported `WHT_RATES` constants (grep first; keep an export only if still used)
- Create: `supabase/migrations/152_wht_rate_range_0_15.sql`, `supabase/tests/152_wht_rate_range_checks.sql`

**Interfaces:**
- Consumes: `parseWhtRate`, `WHT_MAX_RATE`, `WhtRateInput` from Task 2.
- Produces: migration 152 replaces constraint `daily_labor_sheets_wht_rate_check` (currently allows only 0, 1, 3) with `check (wht_rate >= 0 and wht_rate <= 15)`.

- [ ] **Step 1: Read** how each screen turns the rate into amounts and what it sends to the RPC (`create_expense`, `update_expense`, `pay_expense`, PO save). The RPCs already accept 0 to 100; confirm by `grep -n "v_wht_rate" dev_schema.sql` and report any other server-side rate list you find. If one exists, add its relaxation to migration 152.
- [ ] **Step 2: Write the migration** (idempotent: `alter table public.daily_labor_sheets drop constraint if exists daily_labor_sheets_wht_rate_check; alter table ... add constraint ... check (wht_rate >= 0 and wht_rate <= 15);`) inside `begin; ... commit;`, and `supabase/tests/152_wht_rate_range_checks.sql` in the style of the other files in `supabase/tests/` (ends in `rollback`): a sheet with rate 7.5 is accepted, 16 is refused.
- [ ] **Step 3: Swap the screens** as in Task 2 step 4. In `WithholdingTaxFormModal` the per-line rate keeps working with the form-type logic that exists today; change only the control.
- [ ] **Step 4: Run** `node --test tests/*.test.js` and `npx vite build`; both pass.
- [ ] **Step 5: Commit** by explicit path. Message: `feat: free WHT rate input on purchasing, expense, labor and payment screens`.
- Not verifiable here: the migration (owner applies it on `uvtw`, then `nlcq`) and every screen in a browser. Say so.

---

### Task 4: Expense paid by installments keeps old statuses

Finding 2. Root cause not yet known.

**Files:** to be found in step 1. Candidates: `src/pages/accounting/ExpensesPage.jsx`, `src/lib/expenseFormUtils.js`, `src/lib/expensesApi.js`, `src/pages/expenses/*`, and DB functions `pay_expense`, `expense_sync_accounting_status` (migrations 097, 099, 123).
- Possibly create: `supabase/migrations/153_*.sql` with a rollback-style check in `supabase/tests/`.

**Interfaces:** none known yet. Expected behavior (author's call, the owner may adjust labels at retest): with a payment schedule, after a partial payment (0 < paid < net) the business status shows a partially paid state, after full payment it shows paid; the accounting status follows the journal of the payments (approved or pending), not left at its value from creation.

- [ ] **Step 1: Investigate first, write nothing.** Read how the list and the detail page get `status` and `accounting_status`, what `pay_expense` writes to `expenses` and `payment_transactions`, and the sync trigger from migration 097. Write a short finding in the report: which field is stale after a partial payment, and at which layer (screen derivation, RPC, or trigger).
- [ ] **Step 2: Write a failing test** at that layer: a JS test in `tests/expenseFormUtils.test.js` (or a new `tests/expenseInstallmentStatus.test.js`) if the logic is in the front end; a rollback-style SQL check in `supabase/tests/` if it is in the database.
- [ ] **Step 3: Run** it and confirm it fails for the reason found in step 1.
- [ ] **Step 4: Fix at that layer only.** If the fix is a migration, take the next free number (153 or higher), grep all migrations for the function name first, and keep earlier patches (`role-guard-071`, `can-write-080` markers).
- [ ] **Step 5: Run** `node --test tests/*.test.js` and `npx vite build`; both pass.
- [ ] **Step 6: Commit** by explicit path. Message: `fix: expense status after installment payments`.
- If the root cause turns out to need a product decision (for example a new status value), stop with status NEEDS_CONTEXT and describe the options.

---

### Task 5: Billing note and invoice print: choose columns like the quotation export

Finding 4.

**Files:**
- Modify: `src/components/reports/SalesDocPrintModal.jsx` (item table at lines ~140-160)
- Create: `src/lib/salesDocPrintColumns.js`, `tests/salesDocPrintColumns.test.js`
- Reference (do not edit): `src/components/reports/QuotationPrintModal.jsx` (toggle panel near line 187, state near line 52)

**Interfaces:**
- Produces in `src/lib/salesDocPrintColumns.js`:
  - `DEFAULT_PRINT_COLUMNS = { quantity: true, unit: true, unitPrice: true, discount: true, lineTotal: true }`
  - `visibleItemColumns(opts: typeof DEFAULT_PRINT_COLUMNS): Array<'quantity'|'unit'|'unitPrice'|'discount'|'lineTotal'>` in table order.
  - `printColSpan(opts): number` = 2 (the `#` and item columns) + number of visible columns. Used for footer rows.

- [ ] **Step 1: Write failing tests**: `default shows all five in table order`, `switching off unitPrice and discount hides them`, `all off leaves only # and item (colspan 2)`, `colspan matches visible count`.
- [ ] **Step 2: Run** and confirm they fail.
- [ ] **Step 3: Implement** the helper.
- [ ] **Step 4: Add a toggle panel** to `SalesDocPrintModal` using the same look as the quotation modal's panel (copy its checkbox markup and classes), state initialised from `DEFAULT_PRINT_COLUMNS`, a reset button, wrapped in `no-print`. The table header, body and every footer row use `visibleItemColumns` and `printColSpan`. The totals block is unchanged. The panel must not appear in the printed output.
- [ ] **Step 5: Run** `node --test tests/*.test.js` and `npx vite build`; both pass.
- [ ] **Step 6: Commit** by explicit path. Message: `feat: column picker for billing note and invoice print`.

---

### Task 6: Quotation installments: one calculation, one message

Finding 5. Root cause (confirmed): `validateInstallmentPlan` (`src/lib/salesDocuments.js:57-69`) sums every row as typed (`rawInstallmentAmount`), while `resolveInstallments` lets the last row absorb the remainder, so the footer in `InstallmentPlanEditor.jsx` shows a balanced total while the validator reports 32,380,295.50 (a new row defaults to `%`, so `20,000` means 20,000%). The error text is also rendered twice.

**Files:**
- Modify: `src/lib/salesDocuments.js`, `src/components/sales/InstallmentPlanEditor.jsx`, `tests/salesDocuments.test.js`
- Check for the second render of the error: `src/pages/quotations/QuotationForm.jsx` and the editor

**Interfaces:**
- Keep `resolveInstallments({ plan, rows, total })` and `validateInstallmentPlan({ plan, rows, total })` signatures. Add in `salesDocuments.js`: `installmentRowsSum(rows, total): number` = sum of raw row amounts, rounded to 2 decimals (same maths the validator uses; the editor footer must call it).
- Decisions (author's calls): the footer shows `installmentRowsSum / total`, not the absorbed amounts. When a row in `%` mode has a value above 100, the validator adds `งวดที่ N: เปอร์เซ็นต์เกิน 100` and the editor marks the row. Amount cells for each row show the row's own amount as typed, the last row no longer hides the difference.

- [ ] **Step 1: Write failing tests** in `tests/salesDocuments.test.js`: `footer sum equals validator sum for the 45% / 20% / 36,418.42 / 20,000% case (total 161,195.50)`, `percent above 100 is reported with the row number`, `rows loaded as strings ("45.00") sum correctly`, `valid plan: 45% + 20% + 35% passes`, `mixed % and baht rows summing exactly to total passes`.
- [ ] **Step 2: Run** and confirm the new tests fail.
- [ ] **Step 3: Implement** `installmentRowsSum` and the over-100 rule in `validateInstallmentPlan`; make the editor footer use `installmentRowsSum`.
- [ ] **Step 4: Show the plan error once**: find where it renders twice and remove the duplicate.
- [ ] **Step 5: Run** `node --test tests/*.test.js` and `npx vite build`; both pass.
- [ ] **Step 6: Commit** by explicit path. Message: `fix: quotation installment total and validation use one calculation`.

---

### Task 7: Customer created on a quotation is missing from the contacts book

Finding 6. Root cause not yet known. `QuotationForm.jsx` calls `ensureCustomerByName(customerName).catch(() => null)` (about line 725) which creates a legacy `customers` row; `ContactsPage.jsx` reads `contacts` first. The `.catch(() => null)` also hides failures, and the address, tax id and branch typed on the quotation are not passed.

**Files:** `src/lib/contactsSync.js` (`ensureEntityByName`, `ensureLegacyCustomerId`, `upsertUnifiedContactFromLegacy`), `src/pages/quotations/QuotationForm.jsx`, `tests/` (a new `tests/contactsSyncNewCustomer.test.js`, style of the existing tests that pass a fake client, see `tests/accountRoles.test.js`)

**Interfaces:** `ensureCustomerByName(name, client?)` keeps its signature and returns the entity with an `id`. Add an optional second argument object only if needed to pass `{ address, tax_id, postal_code, branch }`; callers that pass only a name keep working.

- [ ] **Step 1: Investigate**: trace what a typed-in new customer writes (tables and columns) and what `ContactsPage` lists. Write the finding in the report.
- [ ] **Step 2: Write a failing test** with a fake client: after `ensureCustomerByName('บริษัท ทดสอบ')` a `contacts` row for that name exists (role customer) and the typed address and tax id are saved on it.
- [ ] **Step 3: Run** and confirm it fails.
- [ ] **Step 4: Fix** in `contactsSync.js`; in `QuotationForm.jsx` pass the typed address, postal code, tax id and branch, and stop swallowing the error silently: on failure show the existing toast with `ไม่สามารถบันทึกลูกค้าใหม่ลงสมุดรายชื่อได้` and still save the quotation as today.
- [ ] **Step 5: Run** `node --test tests/*.test.js` and `npx vite build`; both pass.
- [ ] **Step 6: Commit** by explicit path. Message: `fix: customer typed on a quotation is saved to contacts`.

---

### Task 8: "Go to accounting (AP)" link on a PO opens the dashboard

Finding 7. Root cause (confirmed): the link target `/accounting/ap` has no route; the routes in `src/App.jsx` are `ap-aging` and `ap-by-po`.

**Files:**
- Modify: `src/components/purchasing/PurchasingDocumentChain.jsx` (`ApLink`, line 8), `src/pages/purchasing/PODetail.jsx` (links near lines 500 and 1390)
- Create: `src/lib/apLinks.js`, `tests/apLinks.test.js`

**Interfaces:**
- Produces `apByPoPath(poId?: string): string` returns `/accounting/ap-by-po` (with `?po=<poId>` only if `ApByPoPage` reads such a parameter: check the page first and use what it supports).

- [ ] **Step 1: Read** `src/pages/accounting/ApByPoPage.jsx` (and `ApAgingPage.jsx`) to pick the target page that shows a PO's payable, and check which query parameter, if any, it reads. Record the choice in the report.
- [ ] **Step 2: Write failing tests** `tests/apLinks.test.js`: `path matches a route declared in App.jsx` (read `src/App.jsx` as text and assert the route segment exists), `includes po id when supported`.
- [ ] **Step 3: Run** and confirm it fails.
- [ ] **Step 4: Implement** `apLinks.js` and use it in the three places.
- [ ] **Step 5: Run** `node --test tests/*.test.js` and `npx vite build`; both pass.
- [ ] **Step 6: Commit** by explicit path. Message: `fix: AP link on PO opens the AP page`.

---

### Task 9: PO vendor form: tax id field takes 13 digits

Finding 8 (the owner's reading, confirmed by the author: digits only, at most 13, wide enough to read). Root cause (confirmed): `src/pages/purchasing/POForm.jsx:1083-1089` has no filter or limit and sits in a three-column row where 13 digits get cut.

**Files:**
- Modify: `src/pages/purchasing/POForm.jsx`
- Create: `src/lib/taxId.js` (check first whether an equivalent helper already exists, for example in `src/lib/companyProfile.js` or `contactsSync.js`; reuse it if so and skip creating the file), `tests/taxId.test.js`

**Interfaces:**
- Produces `normalizeTaxIdInput(raw: string): string` keeps digits only and cuts to 13.

- [ ] **Step 1: Write failing tests**: `keeps only digits`, `cuts at 13`, `accepts pasted 1-2345-67890-12-3`, `empty stays empty`.
- [ ] **Step 2: Run** and confirm it fails.
- [ ] **Step 3: Implement** and apply on the field's `onChange`. Give the tax id its own full-width row (or a layout where it is at least wide enough for 13 digits in `font-mono` at the form's size). Add `inputMode="numeric"` and `maxLength={13}`. On save, a non-empty value shorter than 13 digits blocks the save with `เลขประจำตัวผู้เสียภาษีต้องมี 13 หลัก`.
- [ ] **Step 4: Run** `node --test tests/*.test.js` and `npx vite build`; both pass.
- [ ] **Step 5: Commit** by explicit path. Message: `fix: PO vendor tax id accepts 13 digits only`.

---

### Task 10: Stock on hand report prints a blank page

Finding 10. Likely cause (to confirm): `src/components/reports/InventoryReportModal.jsx:205` calls `window.print()` with its own inline print stylesheet, while the other nine report modals call `printElement('<id>', title)` from `src/lib/printElement.js`.

**Files:**
- Modify: `src/components/reports/InventoryReportModal.jsx`

**Interfaces:** consumes `printElement(elementOrId, title, options?)` from `src/lib/printElement.js`; the printable block is `id="printable-report"` (line ~574).

- [ ] **Step 1: Read** `printElement.js` and one working modal (`GoodsReceiptReportModal.jsx` line ~275) and check how `paperOrientation` (landscape or portrait) can be passed (`options`). Report what you found.
- [ ] **Step 2: Replace** `window.print()` with `printElement('printable-report', 'รายงานสินค้าคงเหลือ', ...)`, passing the orientation if `printElement` supports it. Remove the inline `@media print` block only if `printElement` makes it dead; keep it if the "save as PDF" path still uses it.
- [ ] **Step 3: Run** `node --test tests/*.test.js` and `npx vite build`; both pass.
- [ ] **Step 4: Commit** by explicit path. Message: `fix: inventory report print uses printElement`.
- Not verifiable here: that the page is no longer blank. The owner must print it in a browser.

---

### Task 11: Year rollover audit (2027)

Finding 11. Year lists found so far are computed from the current date (`getAvailableAccountingYears`, `now.getFullYear() ± 1` in `JobCostReportPage`, `WithholdingTaxPage`, `ExpenseModuleDashboardPage`). Document numbers come from the database using the document date (`to_char(p_date, 'YYYYMM')`).

**Files:** whichever audit step 1 finds; tests in `tests/accountingDateFilter.test.js` (and others as needed).

**Interfaces:** none new.

- [ ] **Step 1: Audit**: grep `src` for a year captured once at module load (`const ... = new Date().getFullYear()` outside a component), default states that never follow a date change, `2026` / `2025` literals used as logic (not placeholders), and sequence prefixes built in the client. List each hit with a verdict (bug or fine).
- [ ] **Step 2: For each bug**, write a failing test that fixes the clock or passes the year in (for example `getAvailableAccountingYears(2027)` contains 2028 and 2022), then fix it.
- [ ] **Step 3: If the audit finds no bug**, change nothing: report `no change needed` with the list of what was checked.
- [ ] **Step 4: Run** `node --test tests/*.test.js` and `npx vite build`; both pass.
- [ ] **Step 5: Commit** (only if there were fixes) by explicit path. Message: `fix: year-dependent defaults follow the current year`.
- Not verifiable here: document numbering across 31 Dec to 1 Jan in the database; the owner tests with a 2027 date.

---

### Task 12: Stock quantity after receiving from a PO: diagnostic only

Finding 9. The owner is unsure it is a bug. By code reading, `confirm_goods_receipt` adds `inventory_items.qty_on_hand` in the same transaction for both receive paths, and the issue/return history reads only `stock_issues` and `stock_adjustments`. No product code changes in this task.

**Files:**
- Create: `supabase/tests/diagnose_po_receipt_stock.sql`

**Interfaces:** none.

- [ ] **Step 1: Write one read-only query** (single `select`, no DDL or DML, header comment says READ-ONLY and which project to run it in) that, for a given item name pattern, returns per item: `qty_on_hand`, the sum of `stock_lots.qty_remaining`, the sum of `goods_receipt_items.qty_received` via its lots, the list of `stock_adjustments` rows (`adj_no`, `qty_before`, `qty_after`, `reason`) and the list of `goods_receipts.grn_no` for the POs that contain the item. Include a column `qty_gap` = lots remaining minus `qty_on_hand`.
- [ ] **Step 2: Commit** by explicit path. Message: `test: read-only diagnostic for PO receipt stock`.
- The owner runs it on preview with the item they tested and reports the result; a code fix, if any, becomes a new task.

---

## Self-Review

- Spec coverage: findings 1 (Task 1), 2 (Task 4), 3 (Tasks 2-3), 4 (Task 5), 5 (Task 6), 6 (Task 7), 7 (Task 8), 8 (Task 9), 9 (Task 12), 10 (Task 10), 11 (Task 11). The owner's 12 lines: item 1 covers two (pay and receive accounts).
- Type consistency: `parseWhtRate` / `WhtRateInput` defined in Task 2, used in Task 3; `groupPaymentAccounts`, `paymentAccountLabel`, `accountNameByCode`, `usePaymentAccounts` defined and used only in Task 1.
- Order: money first (1-4), then print and sales (5-7), then the quick fixes (8-11), diagnostic last.
- Out of this plan: the anon-access security fix (mandatory before production), the production database build, applying migrations 152 and later.
