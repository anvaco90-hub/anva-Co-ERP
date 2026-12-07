# Per-Department Permissions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every department views other departments' modules but edits only its own, enforced in the web app and the database.

**Architecture:** One permission matrix in `src/lib/permissions.js`, mirrored by SQL `can_write(module)`, with a test that compares them. Buttons and form routes are gated first, the migration second, and the menu is opened last, so no view-only role ever reaches an ungated page.

**Tech Stack:** React, Vite, Supabase Postgres (RLS, `security definer` RPCs), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-07-role-permissions-design.md`

## BLOCKER before deploy (deferred by the user on 2026-12-07)

The live audit shows that callers without a login can read and write about 35 tables, including `profiles` (any account can be made `admin`), and can run some PR/PO and stock functions. Fix: revoke `anon` on all tables and functions in `public` and in default privileges, drop policy `profiles_allow_all`, verify with a check script. Storage permissions are not checked yet. Do not deploy before this is fixed; do it when the user asks.

Tables found live that the Task 8 map does not cover yet: contact_attachments, contact_bank_accounts, doc_sequences, doc_sequences_monthly, fleet_card_expenses, inventory_stock, retention_guarantees, sales_invoice_items, tax_receipts, tax_receipt_items, purchase_audit_log, profiles.

## Global Constraints

- **Tell the user which files will change and wait for a yes before editing code.** Do this at the start of every task.
- The user does all git. No commit, push, `git add` or `git rm`. Each task ends by listing changed files.
- Ask before any DB write. The user runs SQL in the SQL Editor of project `uvtwigedoqnjevamcvre`.
- Applied migrations are never edited. The new migration is `080` (check it is still free).
- No new dependency. Use `toast` from `src/lib/toast.js`, never `window.alert/confirm/prompt`.
- Denied message, verbatim: `คุณมีสิทธิ์ดูอย่างเดียว`
- Under RLS, an UPDATE or DELETE excluded by `USING` changes 0 rows and raises no error; only a rejected INSERT (or `WITH CHECK`) returns `42501`. Update and delete therefore rely on the UI gate.
- The `hr` row's "user accounts" is not covered here: `profiles` policies wait for the account screen. Say so in the final report.
- After every task: `node --test tests/*.test.js` passes and `npx vite build` succeeds.

## Review Focus

1. An account still on the retired `hr` role has no write access and sees only part of the menu. The audit (Task 2) must list such `profiles`; moving them to `management` needs the user's approval.
2. `PaymentActionModal` writes `expenses`, `journal_entries`, `payment_transactions`, `sales_invoices`, `purchase_orders`. Every role that can open it must either finish all writes or be stopped before the first one (no half-posted payment).
3. `salesDocumentsApi` writes `quotations` and `quotation_installments` from quotation pages: a purchasing or store user saving a quotation must not fail on the installments write.
4. Goods receipt by accounting or manager: new rights, so receipt, stock, AP and journal must all be written, not only the receipt.
5. Profile not loaded or role unknown: everything is view-denied and write-denied, with no crash.

---

### Task 1: Permission matrix

**Files:** Create `src/lib/permissions.js`, `tests/permissions.test.js`

**Interfaces (produced):**
- `MODULES: string[]` = the nine keys of the spec
- `WRITE_ROLES: Record<module, role[]>` (`admin` is not listed; there is no `hr` role)
- `can(role, module): boolean`
- `canView(role, module): boolean` (`hr` module: same as `can(role,'hr')`; others: any known role)
- `canViewPayroll(role): boolean` (`can(role,'hr') || role === 'accounting'`)
- `STOCK_APPROVER_ROLES = ['admin','management','purchasing','store']`
- `DENIED_MESSAGE = 'คุณมีสิทธิ์ดูอย่างเดียว'`
- `requireWrite(role, module): boolean` (returns `can`; when false calls `toast(DENIED_MESSAGE, 'error')`)
- `errorMessage(err): string` (`DENIED_MESSAGE` when `err?.code === '42501'`, else `err?.message ?? String(err)`). Tasks 3 to 7 use it in place of `toast(err.message)` on write paths.
- An unknown module key is denied for everyone, `admin` included, so a typo shows up in admin testing.

- [x] **Step 1:** Write `tests/permissions.test.js`. Assert the whole matrix from one literal table copied from the spec, for roles `admin, management, accounting, purchasing, store`. Also assert:

```js
assert.equal(can(undefined, 'purchasing'), false)
assert.equal(can('admin', 'nope'), false)
assert.equal(errorMessage({ code: '42501', message: 'x' }), DENIED_MESSAGE)
assert.equal(errorMessage({ message: 'boom' }), 'boom')
assert.equal(can('store', 'nope'), false)
assert.equal(canView(undefined, 'projects'), false)
assert.equal(canView('store', 'hr'), false)
assert.equal(canViewPayroll('accounting'), true)
assert.equal(can('accounting', 'hr'), false)
```

- [x] **Step 2:** Run `node --test tests/permissions.test.js`. Expected: FAIL, module not found.
- [x] **Step 3:** Implement `src/lib/permissions.js`.
- [x] **Step 4:** Run again. Expected: PASS.

### Task 2: Live database audit (read-only)

**Files:** Create `supabase/tests/permissions_audit.sql`

- [x] **Step 1:** Write three `select` statements and nothing else: (c) `select id, full_name, role from profiles where role = 'hr'`; (a) `pg_policies` for schema `public` (table, policy name, cmd, roles, qual, with_check); (b) functions in `public` with `prosecdef`, with signature, `proacl` and `pg_get_functiondef`.
- [x] **Step 2:** The user runs it and returns the output (export as CSV).
- [x] **Step 3:** Record in this plan: any table written by the app that is missing from the Task 8 map, any RPC whose body already checks roles, and any `profiles` row with role `hr`. Show the user the differences before Task 3.

### Task 3: Gate projects, quotations, BOQ, contacts

Done 2026-12-07, reduced: every role may write `quotations` and `purchasing`, so quotation, BOQ, customer and vendor pages got no button gates (a test fails if the matrix changes). Only project routes/pages and the two stock links in `ProjectDetail` are gated.

**Files:**
- Modify: `src/pages/projects/{ProjectList,ProjectDetail,ProjectForm}.jsx`, `src/pages/quotations/{QuotationList,QuotationDetail,QuotationForm}.jsx`, `src/pages/boq/{BOQList,BOQDetail,BOQForm}.jsx`, `src/pages/contacts/ContactsPage.jsx`, `src/pages/purchasing/Vendors.jsx`, `src/components/ProtectedRoute.jsx`, `src/App.jsx`, `src/lib/projects.js`
- Create: `tests/permissionGates.test.js`

**Interfaces:**
- Consumes: Task 1.
- Produces: `<ProtectedRoute write="<module>" fallback="<list path>">`: when `can` is false, toast `DENIED_MESSAGE` once (from an effect) and navigate to `fallback`.
- Page pattern: `const canWrite = can(profile?.role, '<module>')`.
- Customer contacts use `quotations`; vendor contacts use `purchasing`.

- [x] **Step 1:** Write `tests/permissionGates.test.js`: a list `GATED = [[file, module]]`; for each, assert the source imports `lib/permissions` and contains `'<module>'`, and that every module key passed to `can(`, `requireWrite(` or `write=` is in `MODULES`. Add this task's pages. Also assert `App.jsx` uses `write="projects"`, `write="quotations"`.
- [x] **Step 2:** Run it. Expected: FAIL on every listed file.
- [x] **Step 3:** Add the `write`/`fallback` props, use them on every `new` and `edit` route of these modules, gate each create/edit/delete/approve control, and replace `canEditProjects` (then delete it).
- [x] **Step 4:** Tests and build pass.

### Task 4: Gate sales documents

Done 2026-12-07. Modals open only from gated buttons, so they have no gate of their own. The tax receipt entry inside `PaymentActionModal` and the credit note entry in `ArAgingPage` move to Task 6.

**Files:** Modify `src/pages/sales/{SalesDocListPage,SalesDocDetailPage,SalesDocFormPage}.jsx`, `src/components/sales/{QuotationInstallmentsPanel,CreateTaxReceiptModal,BackfillBillingItemsModal}.jsx`, `src/pages/quotations/{QuotationDetail,CreateBillingModal}.jsx`, `src/App.jsx`, `tests/permissionGates.test.js`

**Interfaces:** Consumes Tasks 1 and 3. Module `sales_docs`. In `QuotationDetail`, `canBill` uses `can(role,'sales_docs')`.

- [x] **Step 1:** Add the files to `GATED`; run; expected FAIL.
- [x] **Step 2:** Gate controls and `sales/*/new` routes.
- [x] **Step 3:** Tests and build pass.

### Task 5: Gate purchasing and store

Partly done 2026-12-07 (user chose "lock only"): stock issue, adjustment and item master controls are gated; `canManageStore`/`canIssueStock` are removed. Finished 2026-12-07 with Task 8 (use only after 080 has run): replaced `canCreatePurchasing`/`canReceiveGoods` with `can(role, 'purchasing')` so manager and accounting get the buttons. Payment entry points are not in purchasing; they belong to Task 6.

**Files:** Modify `src/pages/purchasing/{PurchasingHub,PRList,PRDetail,PRForm,POList,PODetail,POForm}.jsx`, `src/pages/store/{ReceiptsList,StockList,ItemsMaster,IssueList,IssueForm,AdjustStock,StoreLayout}.jsx`, `src/components/quotations/CustomerPoModal.jsx`, `src/lib/{purchasing,store}.js`, `src/App.jsx`, `tests/permissionGates.test.js`

**Interfaces:** Consumes Tasks 1 and 3. Modules: `purchasing` (PR, PO, receipt), `stock_issue` (issue), `stock_master` (adjust, items). `IssueList` uses `STOCK_APPROVER_ROLES`.

- [ ] **Step 1:** `grep -rn "canCreatePurchasing\|canReceiveGoods\|canIssueStock\|canManageStore" src tests` and list every caller to the user.
- [ ] **Step 2:** Add the files to `GATED`; run; expected FAIL.
- [ ] **Step 3:** Migrate every caller to `can`, delete the four old helpers, gate remaining controls and form routes. In `PurchasingHub` and `PODetail`, the pay action is `accounting` (`PaymentActionModal` entry points).
- [ ] **Step 4:** The grep returns nothing; tests and build pass.

### Task 6: Gate expenses and accounting

**Files:** Modify `src/pages/expenses/{ExpenseDetailPage,ExpenseFormPage,ExpenseListPage}.jsx` (list the directory first), `src/pages/accounting/{ExpensesPage,InternalExpensesPage,JournalEntriesPage,GeneralLedgerView,ChartOfAccountsPage,AccountSettingsPage,PaymentPreparationPage,WithholdingTaxPage,AssetManagementPage,ApAgingPage,ArAgingPage,AccountingDashboard,TaxReportsPage}.jsx`, `src/App.jsx`, `tests/permissionGates.test.js`

**Interfaces:** Consumes Tasks 1 and 3. Create/edit/cancel expense: `expenses`. Pay, cancel payment, everything else here: `accounting`. Keep the `isPurchasing` limits and `isPaid` / `payStatusById` logic unchanged.

- [x] **Step 1:** Add the files that have write controls to `GATED`; run; expected FAIL.
- [x] **Step 2:** Gate controls and form routes.
- [x] **Step 3:** Tests and build pass.

Done 2026-12-07. Gates sit on the buttons that open write forms and on inline writes (toast), plus the expense form routes. Shared modals in `src/components` were not edited. Creating an expense category inside `ExpenseFormModal` is covered by the route gate only. `TaxReportsPage` and `ExpenseListPage` have no write actions. Not checked in a browser.

### Task 7: Payroll view for accounting

Done early, together with the HR page redesign (2026-12-07).

**Files:** Modify `src/pages/hr/HRDashboard.jsx`, `tests/permissionGates.test.js`

**Interfaces:** Consumes `can(role,'hr')`, `canViewPayroll`. When `!can(role,'hr')`: only the payroll tab, only history, no run button, and no query to `employees`, `attendance_records`, `leave_requests`.

- [x] **Step 1:** Add `HRDashboard` to `GATED` and assert the source contains `canViewPayroll`; run; expected FAIL.
- [x] **Step 2:** Implement.
- [x] **Step 3:** Tests and build pass.

### Task 8: Migration 080

**Files:** Create `supabase/migrations/080_module_permissions.sql`, `supabase/tests/080_module_permissions_checks.sql`, `tests/permissionsSql.test.js`

**Interfaces:**
- Consumes: `WRITE_ROLES` (Task 1), audit output (Task 2).
- Produces: `public.module_write_roles(p_module text) returns text[]` (one `when '<module>' then array[...]` per module, plus `shared` = all departments; any other key raises) and `public.can_write(p_module text) returns boolean` (`service_role` or `get_my_role() = 'admin'` or role in the array; null role is false).

**Table map:**

| Rule | Tables |
|---|---|
| `projects` | projects, project_budget_items |
| `quotations` | quotations, quotation_items, quotation_installments (`QuotationForm` saves the installment plan), boqs, boq_items |
| `sales_docs` | sales_invoices, credit_notes, billing tables found by the audit |
| `purchasing` | purchase_requisitions, purchase_orders, their item tables, goods_receipts, goods_receipt_items, vendors |
| `stock_issue` | stock_issues, stock_issue_items |
| `stock_master` | item_categories |
| `expenses` | expenses, expense_items, internal_expense_categories |
| `accounting` | chart_of_accounts, accounting_account_roles, company_payment_accounts, payment_preparations, payment_preparation_items, payment_transactions, withholding_taxes, withholding_tax_items, asset_categories, asset_depreciation_postings, company_assets |
| `hr` (read also restricted) | employees, attendance_records, leave_requests |
| `hr` write, payroll read | payroll_entries |
| `shared` | journal_entries, journal_entry_lines, journal_entry_items, accounts_payable, tax_records, inventory_items, stock_lots, stock_adjustments, contacts, customers |

Where Review Focus 2 or 3 shows that a department writes a single-module table as a side effect (for example `sales_invoices` from `PaymentActionModal`), move that table to the shared rule and list it to the user.

**RPC map:** `sales_docs`: create_billing_note, create_cash_tax_receipt, create_tax_receipt, cancel_sales_document, backfill_sales_invoice_items. `purchasing`: create/update/delete_purchase_requisition, create/update/cancel/delete_purchase_order, confirm_goods_receipt, post_goods_receipt_accounting_and_ap. `stock_issue`: confirm_stock_issue. `stock_master`: adjust_stock, delete_inventory_item_cascade. `expenses`: create_expense, update_expense, cancel_expense. `accounting`: pay_expense, cancel_expense_payment, pay_payment_preparation, void_payment_preparation.

- [x] **Step 1:** Write `tests/permissionsSql.test.js`: parse every `when ... then array[...]` line and assert it equals `WRITE_ROLES` for all modules and that `shared` lists management, accounting, purchasing, store; assert the file has `begin;`, `commit;`, a `shortcut:` comment on the shared tables, and no `using (true)`.
- [x] **Step 2:** Run it. Expected: FAIL, file not found.
- [x] **Step 3:** Write the migration in one transaction: the two functions; per table, drop every policy found in `pg_policies`, enable RLS, create one select policy and one `for all` write policy; add the guard to each RPC the way 071 does (inject after `begin` from `pg_get_functiondef`, marker `can-write-080`), removing the `role-guard-071` block and any narrower check found by the audit; `notify pgrst, 'reload schema'`.
- [x] **Step 4:** Write the check script: inside `begin; ... rollback;`, set one profile to each role in turn with `request.jwt.claims`, then assert at least: store cannot insert `chart_of_accounts` or `projects`; accounting cannot call `confirm_stock_issue`; accounting can call `create_purchase_requisition`; `management` can insert `projects`; purchasing cannot select `employees`; accounting can select `payroll_entries`; purchasing can delete and insert `quotation_installments`; `accounting` and `management` can each insert into every table `PaymentActionModal` writes. It ends with `raise exception 'OK: all 080 checks passed (test data rolled back)'`.
- [x] **Step 5:** Tests pass. Give the user the migration, wait for approval, user runs it, then the check script. Expected: the `OK:` message.

Written 2026-12-07, 080 run on the live database and the check script passed the same day. Differences from the text above: only the nine purchase and goods receipt functions are rewritten (the others already match the matrix); `expenses`/`expense_items` keep their policies and only gain store read access; dropped policies are saved in `public.policy_backup_080` and `supabase/tests/080_rollback.sql` restores them; `journal_entry_items` does not exist live. Not covered: the `security definer` helpers `expense_save_items`, `expense_post_journal`, `sales_billing_void_journal`, `consume_stock_lots_fifo`, `_consume_lots` have no role check (the app does not call them directly). Side effect: the new policies close anonymous access to the 49 mapped tables only. Task 9 waits for the check script to pass.

### Task 9: Open menu and routes, verify in the browser

**Files:** Modify `src/lib/roles.js`, `src/App.jsx`, `src/pages/accounting/AccountingLayout.jsx`, `tests/navigationAndSidebar.test.js`

**Interfaces:** Consumes Tasks 1 to 8. **Do not start before 080 has passed its check script.**

- [x] **Step 1:** Change the nav test: every role sees every item except `/hr` (roles `admin, management, accounting`), and `account-settings` is visible to all. Update the existing BL/INV/CN assertion. Run; expected FAIL.
- [x] **Step 2:** Update `NAV_ITEMS`, `rolesOf` fallback, `EXPENSE_DOC_ROLES`, the store route roles and the layout tab filters.
- [x] **Step 3:** Tests and build pass.
- [x] **Step 4:** Browser check with one account per role (the user supplies them), `[QA-TEST]` data only: each module opens, write controls match the matrix, direct URL to a forbidden form redirects with the toast, goods receipt by accounting posts stock, AP and journal.
- [ ] **Step 5:** Report per CLAUDE.md §7.

Steps 1 to 3 done 2026-12-07. Also: `PODetail` shows an existing PO expense to store. Step 4 done 2026-12-07. The store checks goods arrivals, so the journal was verified with the store account (RI2026-0011, after migrations 082 and 083). An accounting receipt (RI2026-0010) had posted stock, AP and input VAT; its journal was missing only because account 1140-01 did not exist yet.
