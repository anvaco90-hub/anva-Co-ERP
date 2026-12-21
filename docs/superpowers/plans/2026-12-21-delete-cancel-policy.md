# Delete / Cancel Policy, Audit Log, Period Lock Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every document removable only through a safe, FlowAccount-like path (delete when nothing is linked, cancel/reverse when posted), enforced in the database, with an audit log, a reverse-journal button and an accounting period lock.

**Architecture:** One DB function `document_links` says what is linked; a BEFORE DELETE trigger on header tables uses it plus an ownership rule to refuse unsafe deletes; the UI asks `document_links` first and shows a named confirmation/blocked dialog. Audit rows come from triggers so API calls are logged too. Period lock is a trigger on `journal_entries`.

**Tech Stack:** React + Vite + Tailwind, Supabase (Postgres RPC, RLS), `node --test` for pure helpers.

**Spec:** `docs/superpowers/specs/2026-12-21-delete-cancel-policy-design.md`

## Global Constraints

- Reply and UI copy in Thai; code and docs in English.
- NEVER commit, push or open PRs: the user does all git. Every task ends with "list changed files", not a commit.
- Ask the owner before any DB write and name the target project: dev `uvtwigedoqnjevamcvre` first; preview `nlcqwnarugheqhlbipfr`; production `kfvsncpylebtmmdqidty` only with an explicit yes after a backup. Apply each migration as one `begin; ... commit;` in the SQL Editor. Remind the owner to reload the PostgREST schema afterwards.
- Migrations take the next free numbers starting at 157; never edit an applied migration. Before any `CREATE OR REPLACE FUNCTION` on an existing function, read its live body in `dev_schema.sql` AND later migrations (071/080/083 patch live bodies); copy it, then change only what the task says.
- No `USING (true)` on new tables. New tables: RLS on, anon has no grants.
- Money paths: journals must balance; keep `rollbackJv`, `isPaid` / `payStatusById` logic intact.
- Reuse `confirmDialog` / `ConfirmHost` / `CancelDocDialog`, `Button`, `StatusBadge`; no new dependency.
- A passing `npx vite build` does not prove runtime correctness; browser/DB checks the agent cannot run are listed to the owner.

## Review Focus

1. Save-failure rollbacks (e.g. `creditNoteAccounting.js`, `ExpensesPage.jsx` JV rollback) delete a just-created row: they must still succeed under the new delete guard.
2. A document whose only link is a cancelled document: delete must be allowed (cancelled links do not block).
3. Another user links a document between dialog open and confirm: the DB guard must win and the UI must show its Thai message, not a raw error.
4. `auth.uid()` is null (anon/API call): delete must be refused, never treated as owner.
5. Reversing a journal that is already reversed, or one dated in a locked period, must be refused.

---

## File Structure

- `src/components/common/ConfirmHost.jsx` (modify): subject highlight, X button, alert-only mode.
- `src/lib/confirmDialog.js` (modify): `subject`, `alertOnly` options; pure `splitSubject`.
- `src/lib/deleteFlow.js` (create): labels, `confirmDeleteDoc`, `showBlockedByLinks`, `tryDeleteDocument`.
- `src/lib/documentLinks.js` (create): `fetchDocumentLinks`, `formatLinkLine`.
- `src/lib/auditLog.js` (create): `fetchAuditLog`, `describeAuditChange`.
- `src/lib/periodLock.js` (create): `isDateLocked`.
- `src/pages/accounting/AuditLogPage.jsx`, `src/pages/accounting/PeriodLockPage.jsx` (create); routes and menu entries in `src/App.jsx` and the layout menu file.
- `supabase/migrations/157..165_*.sql` (create, one per DB task).
- Tests in `tests/`: `deleteFlow.test.js`, `documentLinks.test.js`, `auditLog.test.js`, `periodLock.test.js`, extend `confirmDialog.test.js`.

---

### Task 1: Named delete/cancel dialogs

**Files:** modify `src/components/common/ConfirmHost.jsx`, `src/lib/confirmDialog.js`; create `src/lib/deleteFlow.js`, `tests/deleteFlow.test.js`; extend `tests/confirmDialog.test.js`.

**Interfaces:**
- Produces: `confirmDialog(message, { ..., subject?: string, alertOnly?: boolean })`. `message` may contain the token `{subject}`.
- Produces: `splitSubject(message: string, subject?: string): [before: string, subject: string, after: string] | [message]` (exported from `confirmDialog.js`).
- Produces (`deleteFlow.js`): `DOC_TYPE_LABEL: Record<string,string>` (Thai labels for QT, BL, INV, CN, BOQ, PR, PO, GR, EXP, ISS, ADJ, JV, ITEM, ASSET, PROJECT, RET, LABOR, FLEET, SITE); `confirmDeleteDoc({ type, docNo }): Promise<boolean>`; `showBlockedByLinks({ type, docNo, links }): Promise<void>`; `tryDeleteDocument({ type, id, docNo, remove, deps? }): Promise<{ deleted: boolean, blocked: boolean }>` where `deps = { fetchLinks, confirm, showBlocked }` defaults to the real ones.

- [ ] **Step 1: Write failing tests.** `confirmDialog.test.js`: `splitSubject('ลบ {subject} ถาวร','A')` returns `['ลบ ','A',' ถาวร']`; without token or subject returns `[message]`. `deleteFlow.test.js` (injected deps): links non-empty → `{deleted:false, blocked:true}`, `remove` not called; no links + confirm false → `{deleted:false, blocked:false}`; no links + confirm true → `remove` called once, `{deleted:true, blocked:false}`; `remove` throwing error with `.message='ลบไม่ได้: มีเอกสารที่เกี่ยวข้อง'` → rethrown unchanged (UI shows it).
- [ ] **Step 2:** `node --test tests/confirmDialog.test.js tests/deleteFlow.test.js` → FAIL (missing exports).
- [ ] **Step 3:** Implement the interfaces. Delete dialog text: title `ลบ${label}?`, message `รายการนี้จะถูกลบถาวร {subject} ไม่สามารถกู้คืนได้`, confirm label `ลบ${label}`, `danger:true`. Blocked dialog: title `ลบไม่ได้`, message `{subject} มีเอกสารที่เกี่ยวข้องอยู่`, `alertOnly` with the link lines (`formatLinkLine`) listed below the message. `ConfirmHost`: render subject as highlighted `<mark>` span (light green background like the mockup, quoted with “ ”), add an `X` icon button top-right calling `close(false)`, `alertOnly` hides the confirm button and labels the cancel button `ปิด`. Existing callers without `subject` render exactly as before.
- [ ] **Step 4:** Tests PASS; `npx vite build` passes.
- [ ] **Step 5:** List changed files.

---

### Task 2: Audit log (migration 157 + page)

**Files:** create `supabase/migrations/157_audit_log.sql`, `src/lib/auditLog.js`, `src/pages/accounting/AuditLogPage.jsx`, `tests/auditLog.test.js`; modify `src/App.jsx`, layout menu.

**Interfaces:**
- Produces (DB): table `audit_log(id uuid pk, at timestamptz default now(), user_id uuid, user_role text, action text check in (INSERT,UPDATE,DELETE,CANCEL,REVERSE), table_name text, record_id uuid, doc_no text, old_row jsonb, new_row jsonb, note text)`; function `audit_row_change()` (trigger, SECURITY DEFINER, sets `user_id = auth.uid()`, role from `get_my_role()`, `doc_no` from the first present of `doc_no, entry_no, issue_no, po_no, pr_no, quote_no, expense_no, item_code`); function `audit_note(p_table text, p_id uuid, p_action text, p_doc_no text, p_note text)` for RPCs to log CANCEL/REVERSE.
- Consumes nothing.
- Produces (JS): `describeAuditChange(row): { field: string, from: any, to: any }[]` (UPDATE: changed keys only, ignoring `updated_at`; INSERT/DELETE: empty); `fetchAuditLog({ from, to, userId, action, table, docNo, page, pageSize=50 }): Promise<{ rows, total }>`.

- [ ] **Step 1: Failing test** `describeAuditChange({action:'UPDATE', old_row:{a:1,updated_at:'x'}, new_row:{a:2,updated_at:'y'}})` equals `[{field:'a',from:1,to:2}]`; INSERT returns `[]`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement helper; write migration: create table, enable RLS, `audit_log_read` select for `authenticated` only, NO insert/update/delete policy, `revoke all on audit_log from anon, authenticated; grant select to authenticated`; attach `AFTER INSERT OR UPDATE OR DELETE ... FOR EACH ROW EXECUTE FUNCTION audit_row_change()` to header tables: `projects, boqs, quotations, sales_invoices, tax_receipts, credit_notes, delivery_notes, purchase_requisitions, purchase_orders, goods_receipts, expenses, payment_transactions, payment_preparations, stock_issues, stock_adjustments, inventory_items, journal_entries, tax_records, company_assets, retention_guarantees, daily_labor_sheets, fleet_card_expenses, payroll_entries, contacts, chart_of_accounts` (skip a table that does not exist on the live schema; check first). `AuditLogPage`: filters, table, expandable row showing `describeAuditChange` (DELETE shows `old_row` snapshot). Menu visible to all roles (route not role-gated).
- [ ] **Step 4:** Test PASS; build passes. Owner approval, then apply 157 on dev. Check: edit a test contact, row appears with user id and old/new values; `delete from audit_log` as authenticated fails.
- [ ] **Step 5:** List changed files; note: `user_id` is null for anonymous calls while anon DB access stays open.

---

### Task 3: `document_links` (migration 158 + client)

**Files:** create `supabase/migrations/158_document_links.sql`, `src/lib/documentLinks.js`, `tests/documentLinks.test.js`.

**Interfaces:**
- Produces (DB): `document_links(p_type text, p_id uuid) returns table(doc_type text, doc_id uuid, doc_no text, status text, relation text)`, `stable`, `security definer`, `search_path=public`, execute for `authenticated` only. Returns non-cancelled referencing rows only. Mapping (type → referencing rows): `QT` → BL/INV/CN via `sales_invoices.quotation_id`, `tax_receipts.quotation_id`, `credit_notes.quotation_id`, `delivery_notes.quotation_id` (any status), `purchase_requisitions.quotation_id`, `purchase_orders.quotation_id`; `BOQ` → `quotations.boq_id`; `BL` → `tax_receipts.billing_id`, `credit_notes.invoice_id`; `INV` → `credit_notes.tax_receipt_id`; `PR` → `purchase_orders.pr_id`; `PO` → `goods_receipts.po_id`, `payment_transactions` (document_type PO/AP, not cancelled), `accounts_payable` with payments, `expenses.po_id`; `EXP` → payments, `payment_preparation_items`, `company_assets.source_expense_id`; `ITEM` → `stock_lots`, `stock_issue_items`, `stock_adjustments`, `purchase_order_items`, `quotation_items` for that item; `ISS`/`ADJ`/`GR`/`PAY`/`EXP`/`INV`/`CN` → their `journal_entries` via `reference_id` + `reference_type` (not cancelled) with relation `journal`; `ASSET` → `asset_depreciation_postings` (not cancelled) and its source expense; `PROJECT` → `quotations`, `journal_entries`, `payroll_entries`, `stock_issues`, `stock_adjustments`, `stock_lots` via the project FK; `RET`/`LABOR`/`FLEET`/`SITE` → posted journal (`source_key` prefix `RET:`, `LABOR:`, `FLEET:`, site prefix); `JV` → approved journals always return one self row `relation='approved'`.
- Produces (JS): `fetchDocumentLinks(type: string, id: string): Promise<Link[]>`; `formatLinkLine(l: Link): string` = `` `${DOC_TYPE_LABEL[l.doc_type] ?? l.doc_type} ${l.doc_no ?? ''} (${l.status ?? '-'})` ``.

- [ ] **Step 1: Failing test** for `formatLinkLine` (known type label, unknown type falls back to code, null `doc_no` gives no double space).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; write the migration. Read actual column names from `dev_schema.sql` before writing each branch; a table or column that does not exist is left out and noted in the migration header.
- [ ] **Step 4:** Test PASS. After owner approval apply on dev and check with SQL: a QT with a BL returns the BL; a QT with only a cancelled BL returns nothing; a PO with a deposit payment returns the payment; an item with a lot returns the lot.
- [ ] **Step 5:** List changed files.

---

### Task 4: Delete guard trigger + ownership (migration 159)

**Files:** create `supabase/migrations/159_delete_guard.sql`.

**Interfaces:**
- Consumes: `document_links` (Task 3), `get_my_role()`.
- Produces: trigger function `enforce_delete_policy()` (BEFORE DELETE, row level) attached to header tables `projects, boqs, quotations, delivery_notes, purchase_requisitions, purchase_orders, inventory_items, company_assets, retention_guarantees, daily_labor_sheets, fleet_card_expenses, expenses, sales_invoices, tax_receipts, credit_notes, journal_entries`. Rules: (1) `auth.uid()` null → raise `'ลบไม่ได้: ไม่ทราบผู้ใช้งาน'`; (2) role not in admin/management and `created_by is distinct from auth.uid()` → raise `'ลบไม่ได้: ลบได้เฉพาะรายการที่ตัวเองสร้าง'`; (3) `document_links(type,id)` non-empty → raise `'ลบไม่ได้: มีเอกสารที่เกี่ยวข้องอยู่ (' || first 3 doc_no || ')'`; (4) `journal_entries`: refuse when `accounting_status = 'อนุมัติแล้ว'`. Tables lacking `created_by` get `alter table ... add column if not exists created_by uuid references profiles(id) on delete set null default auth.uid()`; rows existing before are treated as owned by nobody (only admin/management can delete them).

- [ ] **Step 1:** Read the live column list for each table (dev schema and migrations); list which tables need `created_by` in the migration header.
- [ ] **Step 2:** Write the migration. A transaction-scoped setting `app.allow_delete_by_rpc` is NOT used; guards are unconditional (SECURITY DEFINER RPCs still pass through the trigger).
- [ ] **Step 3:** Owner approval, apply on dev. SQL checks: delete of a QT that has a BL raises the Thai message; delete of an unlinked draft PR by its creator succeeds; delete by another non-admin user fails; delete with no JWT fails.
- [ ] **Step 4:** Confirm the rollback paths (Review Focus 1) by listing every `.delete()` rollback in `src/` (`grep -rn "\.delete()" src`) and checking each deleted row is a row the same user just created with no links; report any that is not.
- [ ] **Step 5:** List changed files.

---

### Task 5: Sales side UI (QT, BOQ)

**Files:** modify `src/pages/quotations/QuotationList.jsx`, `QuotationDetail.jsx`, `src/pages/boq/BOQList.jsx`, `BOQDetail.jsx`; test `tests/deleteFlow.test.js` unchanged.

**Interfaces:** Consumes `tryDeleteDocument` (Task 1), `CancelDocDialog`.

- [ ] **Step 1:** Replace the QT delete handlers (`QuotationList.jsx` ~L332, `QuotationDetail.jsx` ~L395) and BOQ delete handlers (`BOQList.jsx` ~L159, `BOQDetail.jsx` ~L280) with `tryDeleteDocument({ type: 'QT'|'BOQ', id, docNo, remove })`. Blocked → dialog lists links and, for QT, the dialog's secondary action opens `CancelDocDialog`. Delete trigger: trash icon button (keep the current menu where the action lives in a row menu).
- [ ] **Step 2:** `CancelDocDialog` header shows the document: `ยืนยันการยกเลิก {docType} {docNo}` (add optional `docNo` prop; callers pass it).
- [ ] **Step 3:** BOQDetail delete respects the same role/ownership rule as the list (UI hides it when `!can(role,'quotations')`).
- [ ] **Step 4:** `npx vite build`; owner checks in browser: delete a QT with a BL shows the blocked dialog; delete an unlinked draft QT works. Not verifiable by the agent without DB writes (use the fetch-wrapper technique for UI-only checks).
- [ ] **Step 5:** List changed files.

---

### Task 6: Purchasing (PR cancel + guards, PO delete)

**Files:** create `supabase/migrations/160_purchasing_cancel_delete.sql`; modify `src/pages/purchasing/PurchasingHub.jsx`, `PRDetail.jsx`, `PODetail.jsx`, `src/lib/purchasingFlow.js` (only if the status list needs `cancelled` for PR).

**Interfaces:**
- Produces (DB): `cancel_purchase_requisition(p_pr_id uuid, p_reason text) returns void` (roles via `can_write('purchasing')`, only when no non-cancelled PO references the PR, sets `status='cancelled'`, writes `audit_note` action `CANCEL`); `delete_purchase_order` patched to also refuse when any non-cancelled `payment_transactions` or `deposit_paid_amount > 0` exists (read the live body first).

- [ ] **Step 1:** Read live `delete_purchase_order`, `delete_purchase_requisition` bodies; write the migration (patch + new RPC).
- [ ] **Step 2:** UI: PR list/detail delete → `tryDeleteDocument` calling the existing RPC only (remove the direct `.delete()` fallbacks at `PurchasingHub.jsx` ~L343 and `PRDetail.jsx` ~L116-123); add "ยกเลิก PR" with `promptDialog` reason calling `cancel_purchase_requisition`; PO delete → `tryDeleteDocument` (`type:'PO'`). The cancelled-PO-with-reversed-GR case: delete button is hidden/blocked and the dialog says why.
- [ ] **Step 3:** Owner approval → apply on dev; check: PO with a deposit cannot be deleted; PR with a cancelled PO only can be cancelled but its PO row still blocks FK delete (known, documented in dialog text).
- [ ] **Step 4:** Build passes. List changed files.

---

### Task 7: Store items and projects

**Files:** create `supabase/migrations/161_item_project_status.sql`; modify `src/pages/store/ItemsMaster.jsx`, `src/pages/projects/ProjectList.jsx`/`ProjectStatusControl.jsx`, `src/lib/projects.js` (status labels).

**Interfaces:** Produces `inventory_items.is_active boolean not null default true`; `delete_inventory_item_cascade` rewritten to refuse (raise `'ลบไม่ได้: มีประวัติรับ/เบิก/ปรับปรุง ให้ปิดใช้งานแทน'`) when `document_links('ITEM', id)` is non-empty, otherwise delete the item plus its `inventory_stock` rows; project status value `cancelled` with Thai label `ยกเลิก`.

- [ ] **Step 1:** Read live `delete_inventory_item_cascade` and `STATUS_LABELS`; write migration.
- [ ] **Step 2:** ItemsMaster: delete → `tryDeleteDocument({type:'ITEM'})`; blocked dialog gets action "ปิดใช้งาน"; inactive items hidden from item pickers (`SearchableItemSelect`) but still shown in history. ProjectList: add "ยกเลิกโครงการ" option and a trash delete for projects with no links.
- [ ] **Step 3:** Failing-then-passing test `tests/projectStatus.test.js`: `STATUS_LABELS.cancelled === 'ยกเลิก'` and the status control offers it.
- [ ] **Step 4:** Owner approval → dev; check an item with a lot is refused, an unused item deletes. Build passes. List changed files.

---

### Task 8: Cancel an approved stock issue (migration 162)

**Files:** create `supabase/migrations/162_cancel_stock_issue.sql`; modify `src/pages/store/IssueList.jsx`, `IssueDetailModal.jsx`.

**Interfaces:** Produces `cancel_stock_issue(p_issue_id uuid, p_reason text) returns void`: roles same as approve (admin, management, purchasing, store); only `approval_status='อนุมัติแล้ว'`; for each issue line: `qty_on_hand += quantity`, insert an `adjustment`-type `stock_lots` row at the line's `unit_cost` (FIFO consumption is not recorded per lot, so exact lots cannot be restored; same method the return flow uses), recompute `avg_unit_cost`; void the issue's JV through `sales_billing_void_journal` (an approved JV gets an auto-approved reversal: spec section 7 assumption); set `approval_status` to a new value `'ยกเลิก'` (extend the check constraint) with `reject_reason = p_reason`; call `audit_note(...,'CANCEL')`. Refuses when the period of the JV date is locked (Task 11 supplies the trigger; this task relies on it).

- [ ] **Step 1:** Read `_finalize_stock_issue_posting` and `sales_billing_void_journal` live bodies. Write migration.
- [ ] **Step 2:** UI: "ยกเลิกใบเบิก" in IssueList row menu and IssueDetailModal for approved issues, `promptDialog` for reason with the issue number as `subject`.
- [ ] **Step 3:** Owner approval → dev (test item as before: create test item, issue, approve, cancel, check `qty_on_hand` and JV net zero, delete test data afterwards with owner approval). Build passes. List changed files.

---

### Task 9: Posted-module documents and assets (migration 163)

**Files:** create `supabase/migrations/163_posted_docs_assets.sql`; modify `AssetManagementPage.jsx`, `RetentionPage.jsx`, `DailyLaborPage.jsx`, `FleetCardPage.jsx`, `SiteAllocationPage.jsx`.

**Interfaces:** Produces `cancel_asset_depreciation_posting(p_posting_id uuid, p_reason text) returns void` (voids the depreciation JV, sets posting `cancelled`; audit CANCEL). The delete guard from Task 4 already refuses deleting RET/LABOR/FLEET/SITE and assets that have a posted journal or non-cancelled depreciation postings; the UI must route through `tryDeleteDocument` and offer "ยกเลิกลงบัญชี" (existing unpost) first.

- [ ] **Step 1:** Read the posting code at `AssetManagementPage.jsx` ~L549-599 and ~L1230-1240 (cancel period) to identify the JV reference; write the RPC and make the page call it instead of updating the status directly.
- [ ] **Step 2:** Asset/retention/labor/fleet/site delete buttons → `tryDeleteDocument` (types `ASSET`, `RET`, `LABOR`, `FLEET`, `SITE`).
- [ ] **Step 3:** Failing-then-passing test: extend `tests/assetManagementUtils.test.js` for any pure helper added (e.g. `canRepostPeriod(postings, period)` returns false when a non-cancelled posting exists, true after cancel).
- [ ] **Step 4:** Owner approval → dev; check cancelling a period then re-posting leaves one net depreciation JV. Build passes. List changed files.

---

### Task 10: Journal reverse, approved-journal guard, ADJ auto-approve, system accounts (migration 164)

**Files:** create `supabase/migrations/164_journal_reverse_guard.sql`; modify `src/pages/accounting/JournalEntriesPage.jsx`, `ChartOfAccountsPage.jsx`.

**Interfaces:** Produces `reverse_journal_entry(p_entry_id uuid, p_reason text) returns uuid` (roles admin/management/accounting; source must be `อนุมัติแล้ว` and not already reversed; creates a new journal with the same `reference_type/reference_id`, lines swapped, status `อนุมัติแล้ว`, description `กลับรายการ <entry_no>: <reason>`, dated today, links back via `source_key = 'REV:' || original id`; `audit_note` REVERSE; refuses locked periods); replacement body of `prevent_modifying_approved_journal_lines` that raises `'JV ที่อนุมัติแล้วแก้ไข/ลบไม่ได้ ให้ใช้กลับรายการ'` for UPDATE/DELETE on lines of approved journals, with a session setting `app.void_journal = 'on'` (set inside `sales_billing_void_journal` and `reverse_journal_entry` only) as the sole bypass; `adjust_stock` patched so its JV is created with status `อนุมัติแล้ว`; `chart_of_accounts` trigger refusing change of `account_code` or `is_active=false` for codes `1140-01, 5110-01, 5230-01` and any account referenced by `acct_role()`.

- [ ] **Step 1:** Read live bodies of `prevent_modifying_approved_journal_lines`, `sales_billing_void_journal`, `adjust_stock`, `acct_role`. Write migration; the guard must not break the existing void functions (they set `app.void_journal`).
- [ ] **Step 2:** UI: "กลับรายการ" button on approved rows in `JournalEntriesPage.jsx` using `promptDialog` (reason, entry number as `subject`); disable code/active controls for protected accounts in `ChartOfAccountsPage.jsx` with a tooltip.
- [ ] **Step 3:** Owner approval → dev. Checks: reverse an approved test JV → new balanced approved JV, double reverse refused; editing an approved line via API refused; cancelling an INV still works (void path bypass).
- [ ] **Step 4:** Build passes. List changed files.

---

### Task 11: Accounting period lock (migration 165)

**Files:** create `supabase/migrations/165_period_lock.sql`, `src/lib/periodLock.js`, `src/pages/accounting/PeriodLockPage.jsx`, `tests/periodLock.test.js`; modify `src/App.jsx`, menu.

**Interfaces:**
- Produces (DB): table `accounting_period_locks(id, start_date, end_date, reason, created_by, created_at, cleared_at, cleared_by, clear_reason)`; `assert_period_open(p_date date)` raising `'งวดบัญชีถูกล็อก (วันที่ ' || p_date || ')'`; trigger on `journal_entries` BEFORE INSERT/UPDATE/DELETE checking `OLD.entry_date` and `NEW.entry_date` (status-only UPDATE of a journal inside a locked range is also refused); `set_period_lock(p_start date, p_end date, p_reason text) returns uuid` and `clear_period_lock(p_id uuid, p_reason text) returns void`, both roles admin/management/accounting, both write `audit_note`. Reads open to all authenticated users (history visible), writes only through the RPCs.
- Produces (JS): `isDateLocked(date: string, locks: {start_date:string,end_date:string,cleared_at:string|null}[]): boolean` (inclusive range, cleared locks ignored).

- [ ] **Step 1: Failing test** `isDateLocked('2026-03-31', [{start_date:'2026-03-01',end_date:'2026-03-31',cleared_at:null}])` is true; day after end false; cleared lock false; empty list false.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement helper, migration, page (set lock with date range + reason, list with history including cleared rows, clear with reason).
- [ ] **Step 4:** Owner approval → dev. Checks: with a lock covering a test month, creating or reversing a JV dated inside fails with the Thai message; clearing the lock lets it through; history shows both rows.
- [ ] **Step 5:** Build passes. List changed files.

---

### Task 12: Delivery verification

- [ ] **Step 1:** `node --test tests/*.test.js` → all pass (report the count); `npx vite build` passes.
- [ ] **Step 2:** `pstack:blast-radius` on the change; `/code-review` and `/simplify`; `/security-review` (audit log and delete guard are security-relevant).
- [ ] **Step 3:** Final message to the owner: changed files, migration numbers 157-165 with the order to apply (dev → preview → production after backup), reminder to reload the PostgREST schema, and the list of what was NOT verified (browser runs, real-DB behavior on preview/production, Review Focus items 1-5 unless run on dev).

## Out of scope (recorded)

Financial close, closing journal; replacing `USING (true)` policies on retention/fleet/inventory_stock/doc_sequences/purchase_audit_log (owner decides timing; anon access is still open); single-GR undo; payroll correction; asset disposal journal; direct stock-in numbering.
