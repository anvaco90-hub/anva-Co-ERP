# Delete / Cancel Policy, Audit Log, Period Lock Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Revision 2 (2026-12-21):** revised after the overlap check `docs/superpowers/specs/2026-12-21-delete-cancel-overlap-check.md` (sections A-G). Two choices were not answered explicitly by the owner and were set to the recommended option; change them before execution if wrong: (1) the new audit trigger is ALSO attached to `purchase_orders` / `purchase_requisitions` (two log tables for those documents, one union view for the page); (2) `unpost_module_jvs` keeps hard delete and bypasses the approved-journal guard through a transaction-local setting.

**Goal:** Make every document removable only through a safe, FlowAccount-like path (delete when nothing is linked, cancel/reverse when posted), enforced in the database, with an audit log, a reverse-journal button and an accounting period lock.

**Architecture:** One DB function `document_links` says what is linked; a BEFORE DELETE trigger on header tables uses it plus an ownership rule to refuse unsafe deletes; the UI asks `document_links` first and shows a named confirmation/blocked dialog. Audit rows come from triggers so API calls are logged too. Period lock is a trigger on `journal_entries`. Existing routines are reused, not rewritten: `cancel_sales_document` (QT/BL/INV/CN), `sales_billing_void_journal` (journal reversal), `unpost_module_jvs` (RET/LABOR/FLEET/SITE un-post), `reject_stock_issue`, `coa_protect_role_accounts`, `hasLiveQuotation` (BOQ), `CancelDocDialog`.

**Tech Stack:** React + Vite + Tailwind, Supabase (Postgres RPC, RLS), `node --test` for pure helpers.

**Spec:** `docs/superpowers/specs/2026-12-21-delete-cancel-policy-design.md`

## Global Constraints

- Reply and UI copy in Thai; code and docs in English.
- NEVER commit, push or open PRs: the user does all git. Every task ends with "list changed files", not a commit.
- Ask the owner before any DB write and name the target project: dev `uvtwigedoqnjevamcvre` first; preview `nlcqwnarugheqhlbipfr`; production `kfvsncpylebtmmdqidty` only with an explicit yes after a backup. Apply each migration as one `begin; ... commit;` in the SQL Editor. Remind the owner to reload the PostgREST schema afterwards.
- Migrations take the next free numbers starting at 157; never edit an applied migration. Before any `CREATE OR REPLACE FUNCTION` on an existing function, read its live body in `dev_schema.sql` (dump of 2026-12-15; no migration 144-156 redefines the functions in this plan, but re-check with `grep -n "function <name>" supabase/migrations/*.sql` first); copy it, then change only what the task says.
- Existing bodies already read for this plan (dev_schema.sql line): `cancel_purchase_order` 887, `delete_purchase_order` 2132, `delete_purchase_requisition` 2156, `delete_inventory_item_cascade` 2107, `sales_billing_void_journal` 4144, `unpost_module_jvs` 4925, `prevent_modifying_approved_journal_lines` 4011 (a NO-OP), `_finalize_stock_issue_posting` 84, `approve_stock_issue` 363, `reject_stock_issue` 4035, `confirm_stock_issue` 1399, `trg_coa_protect_role_accounts` 4882.
- Journal bypass: a transaction-local setting `app.void_journal = 'on'` (set with `set_config('app.void_journal','on',true)`) is the ONLY way to delete or change an approved journal or its lines. It is set inside `unpost_module_jvs`, `reverse_journal_entry` and nowhere else. `sales_billing_void_journal` does not need it (it inserts a reversal and leaves the original untouched).
- Maintenance paths (migrations, `supabase/scripts/reset_transactional_data.sql`, SQL Editor) run with `session_user = 'postgres'` and have `auth.uid()` null: the delete guard must let them through (`session_user = 'postgres'`), and must still refuse null `auth.uid()` for API sessions (`session_user = 'authenticator'`). Do not use `current_user` (SECURITY DEFINER RPCs run as postgres). Verify this on dev before relying on it.
- No `USING (true)` on new tables. New tables: RLS on, anon has no grants.
- Money paths: journals must balance; keep `rollbackJv`, `isPaid` / `payStatusById` logic intact.
- Reuse `confirmDialog` / `ConfirmHost` / `CancelDocDialog`, `Button`, `StatusBadge`; no new dependency.
- A passing `npx vite build` does not prove runtime correctness; browser/DB checks the agent cannot run are listed to the owner.

## Review Focus

1. Save-failure rollbacks (`creditNoteAccounting.js` L15-17 / L456 / L563, `receivePayment.js` L181 / L252-253, `ExpensesPage.jsx` L301-302, `AssetManagementPage.jsx` L555-556, `ItemsMaster.jsx` L313, `ReceiptsList.jsx` L373) delete a just-created row: they must still succeed under the new delete guard. `journal_entries`, `credit_notes`, `quotations`, `boqs`, `tax_receipts` have NO `created_by` default today, so Task 4 first gives them one.
2. A document whose only link is a cancelled document: delete must be allowed (cancelled links do not block).
3. Another user links a document between dialog open and confirm: the DB guard must win and the UI must show its Thai message, not a raw error.
4. `auth.uid()` is null on an API session (anon): delete must be refused, never treated as owner. Maintenance sessions (`session_user = 'postgres'`) are the only exception.
5. Reversing a journal that is already reversed, or one dated in a locked period, must be refused.
6. `post_module_jvs` / `unpost_module_jvs` (RET, LABOR, FLEET, SITE) must keep working on approved module journals (they hard-delete and re-insert); the audit trigger records the DELETE snapshot.
7. A reversal journal created by `sales_billing_void_journal` is `รอดำเนินการ`; every new cancel/reverse path must approve it, otherwise the ledger does not net to zero.
8. The new audit trigger and the old `purchase_audit_log` both record PR/PO changes by design; the page must not show them as duplicates of the same change without labelling the source.

---

## File Structure

- `src/components/common/ConfirmHost.jsx` (modify): subject highlight, X button, alert-only mode.
- `src/lib/confirmDialog.js` (modify): `subject`, `alertOnly` options; pure `splitSubject`.
- `src/lib/deleteFlow.js` (create): labels, `confirmDeleteDoc`, `showBlockedByLinks`, `tryDeleteDocument`.
- `src/lib/documentLinks.js` (create): `fetchDocumentLinks`, `formatLinkLine`. The existing client-side chain (`documentChainData.js`, `fetchQuotationLinkedDocs`, `DocumentChain`) stays for display only; blocking uses this.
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
- Produces (DB): table `audit_log(id uuid pk, at timestamptz default now(), user_id uuid, user_role text, action text check in (INSERT,UPDATE,DELETE,CANCEL,REVERSE), table_name text, record_id uuid, doc_no text, old_row jsonb, new_row jsonb, note text)`; trigger function `audit_row_change()` (SECURITY DEFINER, `set search_path = public`, sets `user_id = auth.uid()`, role from `get_my_role()`); function `audit_note(p_table text, p_id uuid, p_action text, p_doc_no text, p_note text)` for RPCs to log CANCEL/REVERSE; view `audit_log_all` (`security_invoker = true`) = `audit_log` UNION ALL the old `purchase_audit_log` mapped to the same columns (`changed_at`→`at`, `changed_by`→`user_id`, `doc_type` PR/PO→`table_name` `purchase_requisitions`/`purchase_orders`, `doc_id`→`record_id`, `action` update/cancel/delete → UPDATE/CANCEL/DELETE, `old_data`/`new_data`→`old_row`/`new_row`, `reason`→`note`, plus a `source` column `'rpc'` vs `'trigger'`); `revoke all on audit_log_all from anon; grant select on audit_log_all to authenticated`.
- `doc_no` per table (the single mapping used by the trigger; first non-null wins, set by `TG_ARGV[0]` per table, not by guessing): projects `project_code`; boqs `boq_no`; quotations `quotation_no`; sales_invoices `invoice_no`; tax_receipts `receipt_no`; credit_notes `cn_no`; delivery_notes `dn_no`; purchase_requisitions `pr_no`; purchase_orders `po_no`; goods_receipts `grn_no`; expenses `expense_no`; payment_transactions `transaction_no`; payment_preparations `pay_no`; stock_issues `issue_no`; stock_adjustments `adj_no`; inventory_items `item_code`; journal_entries `entry_no`; tax_records `document_no`; company_assets `asset_code`; retention_guarantees `retention_no`; daily_labor_sheets (`title` if no number column; check live); fleet_card_expenses `slip_no`; payroll_entries `run_code`; contacts `contact_code`; chart_of_accounts `account_code`.
- Produces (JS): `describeAuditChange(row): { field: string, from: any, to: any }[]` (UPDATE: changed keys only, ignoring `updated_at`/`updated_by`; INSERT/DELETE: empty); `fetchAuditLog({ from, to, userId, action, table, docNo, page, pageSize=50 }): Promise<{ rows, total }>` reading `audit_log_all`.

- [ ] **Step 1: Failing test** `describeAuditChange({action:'UPDATE', old_row:{a:1,updated_at:'x'}, new_row:{a:2,updated_at:'y'}})` equals `[{field:'a',from:1,to:2}]`; INSERT returns `[]`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement helper; write migration: create table, enable RLS, `audit_log_read` select for `authenticated` only, NO insert/update/delete policy, `revoke all on audit_log from anon, authenticated; grant select to authenticated`; create the view; attach `AFTER INSERT OR UPDATE OR DELETE ... FOR EACH ROW EXECUTE FUNCTION audit_row_change('<doc_no column>')` to the 25 header tables above, INCLUDING `purchase_orders` and `purchase_requisitions` (the old RPC log only covers item/vendor/cancel/delete and misses header money fields and creates: see overlap note F1/F4). Skip a table that does not exist on the live schema (check first). Do not touch `purchase_audit_log` or its policies in this migration. `AuditLogPage`: filters, table, expandable row showing `describeAuditChange` (DELETE shows `old_row` snapshot); a `source` badge distinguishes RPC rows (carry a reason) from trigger rows. Menu visible to all roles (route not role-gated).
- [ ] **Step 4:** Test PASS; build passes. Owner approval, then apply 157 on dev. Check: edit a test contact, row appears with user id and old/new values; edit only the VAT rate of a test PO and see the change in `audit_log_all` (the old table shows an empty diff); `delete from audit_log` as authenticated fails; `select` on `audit_log_all` as anon is refused (run the checks in a transaction and `rollback` where they write).
- [ ] **Step 5:** List changed files; note: `user_id` is null for anonymous calls while anon DB access stays open; `purchase_audit_log` still has an `allow_all` policy (anon can read, and by policy write, old log rows; live write not tested): closing it belongs with the anon-access fix and is out of scope here.

---

### Task 3: `document_links` (migration 158 + client)

**Files:** create `supabase/migrations/158_document_links.sql`, `src/lib/documentLinks.js`, `tests/documentLinks.test.js`.

**Interfaces:**
- Produces (DB): `document_links(p_type text, p_id uuid) returns table(doc_type text, doc_id uuid, doc_no text, status text, relation text)`, `stable`, `security definer`, `search_path=public`, execute for `authenticated` only. Returns non-cancelled referencing rows only. Mapping (type → referencing rows; columns verified on `dev_schema.sql`): `QT` → BL/INV/CN via `sales_invoices.quotation_id`, `tax_receipts.quotation_id`, `credit_notes.quotation_id`, `delivery_notes.quotation_id` (any status), `purchase_requisitions.quotation_id`, `purchase_orders.quotation_id`; `BOQ` → `quotations.boq_id`; `BL` → `tax_receipts.billing_id`, `credit_notes.invoice_id`; `INV` → `credit_notes.tax_receipt_id`; `PR` → `purchase_orders.pr_id`; `PO` → `goods_receipts.po_id`, `payment_transactions` (document_type PO/AP, not cancelled), `accounts_payable` with payments, `expenses.po_id`; `EXP` → payments, `payment_preparation_items`, `company_assets.source_expense_id`; `ITEM` → `stock_lots.item_id`, `stock_issue_items.item_id`, `stock_adjustments.item_id`, `purchase_order_items.item_id`, `quotation_items.item_id`; `ISS`/`ADJ`/`GR`/`PAY`/`EXP`/`INV`/`CN` → their `journal_entries` via `reference_id` + `reference_type` (not cancelled) with relation `journal`; `ASSET` → its source expense journal (via `source_expense_id`) and any non-cancelled `asset_depreciation_postings` whose `period_end >= company_assets.purchase_date` (postings are period-level with no per-asset link; this conservative rule is a stated shortcut: upgrade to a per-asset posting-lines table if it blocks too much); `PROJECT` → `quotations.project_id`, `journal_entries.project_id`, `payroll_entries.project_id`, `stock_issues.project_id`, `stock_adjustments.source_project_id`, `stock_lots.source_project_id` (NOT `project_id`: those two tables have no such column); `RET`/`LABOR`/`FLEET`/`SITE` → posted journal (`source_key` prefix `RET:`, `LABOR:`, `FLEET:`, site prefix); `JV` → approved journals always return one self row `relation='approved'`.
- Produces (JS): `fetchDocumentLinks(type: string, id: string): Promise<Link[]>`; `formatLinkLine(l: Link): string` = `` `${DOC_TYPE_LABEL[l.doc_type] ?? l.doc_type} ${l.doc_no ?? ''} (${l.status ?? '-'})` ``.

- [ ] **Step 1: Failing test** for `formatLinkLine` (known type label, unknown type falls back to code, null `doc_no` gives no double space).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; write the migration. Re-check every table/column in the mapping against `dev_schema.sql` and migrations 150-156 right before writing each branch; a table or column that does not exist is left out and noted in the migration header.
- [ ] **Step 4:** Test PASS. After owner approval apply on dev and check with SQL: a QT with a BL returns the BL; a QT with only a cancelled BL returns nothing; a PO with a deposit payment returns the payment; an item with a lot returns the lot; an asset bought before a non-cancelled posting's period end returns that posting.
- [ ] **Step 5:** List changed files.

---

### Task 4: Ownership defaults, delete guard trigger, journal bypass (migration 159)

**Files:** create `supabase/migrations/159_delete_guard.sql`.

**Interfaces:**
- Consumes: `document_links` (Task 3), `get_my_role()`.
- Produces (ownership data): `alter table ... alter column created_by set default auth.uid()` for `journal_entries`, `credit_notes`, `quotations`, `boqs`, `tax_receipts` (existing rows stay NULL = owned by nobody); `alter table ... add column if not exists created_by uuid references profiles(id) on delete set null default auth.uid()` for `projects`, `company_assets`, `retention_guarantees`, `fleet_card_expenses`. Tables that already default `created_by` (`expenses, sales_invoices, purchase_orders, purchase_requisitions, delivery_notes, daily_labor_sheets, inventory_items`) are untouched.
- Produces (bypass): `unpost_module_jvs` re-created with its live body plus `perform set_config('app.void_journal','on',true);` before its two `delete` statements (nothing else changed); `post_module_jvs` is unchanged (it calls `unpost_module_jvs`).
- Produces (guard): trigger function `enforce_delete_policy()` (BEFORE DELETE, row level, SECURITY DEFINER) attached to `projects, boqs, quotations, delivery_notes, purchase_requisitions, purchase_orders, inventory_items, company_assets, retention_guarantees, daily_labor_sheets, fleet_card_expenses, expenses, sales_invoices, tax_receipts, credit_notes, journal_entries`. Rules, in order: (0) `session_user = 'postgres'` or `auth.role() = 'service_role'` → allow (maintenance); (1) `auth.uid()` null → raise `'ลบไม่ได้: ไม่ทราบผู้ใช้งาน'`; (2) role not in admin/management and `created_by is distinct from auth.uid()` → raise `'ลบไม่ได้: ลบได้เฉพาะรายการที่ตัวเองสร้าง'`; (3) `document_links(type,id)` non-empty → raise `'ลบไม่ได้: มีเอกสารที่เกี่ยวข้องอยู่ (' || first 3 doc_no || ')'`; (4) `journal_entries`: refuse when `accounting_status = 'อนุมัติแล้ว'` unless `current_setting('app.void_journal', true) = 'on'`. Rows existing before the migration have NULL `created_by`: only admin/management can delete them.

- [ ] **Step 1:** Read the live column list for each table (dev schema and migrations 150-156); list which tables need `created_by` in the migration header (expected: the 9 above).
- [ ] **Step 2:** Write the migration (defaults and columns first, then the `unpost_module_jvs` patch, then the trigger). Guards are unconditional for API sessions: SECURITY DEFINER RPCs still pass through the trigger (they keep `auth.uid()`).
- [ ] **Step 3:** Owner approval, apply on dev. SQL checks (inside a transaction, `rollback` afterwards): delete of a QT that has a BL raises the Thai message; delete of an unlinked draft PR by its creator succeeds; delete by another non-admin user fails; delete with no JWT fails; delete from the SQL Editor (`session_user = 'postgres'`) is allowed; `post_module_jvs('LABOR:x', ...)` twice still works (approved module JV replaced); deleting an approved manual JV fails.
- [ ] **Step 4:** Confirm the rollback paths (Review Focus 1) by listing every `.delete()` rollback in `src/` (`grep -rn "\.delete()" src`) and checking each deleted row is a row the same user just created with no links (needs the new `created_by` default); report any that is not.
- [ ] **Step 5:** List changed files.

---

### Task 5: Sales side UI (QT, BOQ)

**Files:** modify `src/pages/quotations/QuotationList.jsx`, `QuotationDetail.jsx`, `src/pages/boq/BOQList.jsx`, `BOQDetail.jsx`; test `tests/deleteFlow.test.js` unchanged.

**Interfaces:** Consumes `tryDeleteDocument` (Task 1), `CancelDocDialog` (already used by QT list/detail, BL/INV/CN pages).

- [ ] **Step 1:** QT: replace the bare `.delete()` handlers (`QuotationList.jsx` ~L332-342, `QuotationDetail.jsx` ~L395-415, which also resets the source BOQ status) with `tryDeleteDocument({ type: 'QT', id, docNo, remove })`; keep the BOQ-restore logic inside `remove`. Blocked → dialog lists links and its secondary action opens the existing `CancelDocDialog` (cascade cancel via `cancel_sales_document` is unchanged). Delete trigger: trash icon button (keep the current menu where the action lives in a row menu).
- [ ] **Step 2:** BOQ: do NOT add buttons. `BOQList.jsx` already has cancel (`handleCancel`), revert-to-draft and `hasLiveQuotation`. Replace only the body of `hasLiveQuotation` and the delete confirmation with `tryDeleteDocument({ type: 'BOQ', ... })` so the rule lives in `document_links`; keep `handleCancel` and its text. Same for `BOQDetail.jsx` delete (~L280-285); hide it when `!can(role,'quotations')`.
- [ ] **Step 3:** `CancelDocDialog` header shows the document: `ยืนยันการยกเลิก {docType} {docNo}` (add optional `docNo` prop; callers pass it).
- [ ] **Step 4:** `npx vite build`; owner checks in browser: delete a QT with a BL shows the blocked dialog; delete an unlinked draft QT works; BOQ with a live QT still blocked. Not verifiable by the agent without DB writes (use the fetch-wrapper technique from skill `erp-browser-verify-without-writes` for UI-only checks).
- [ ] **Step 5:** List changed files.

---

### Task 6: Purchasing (PR cancel + guards, PO delete, remove RPC bypasses)

**Files:** create `supabase/migrations/160_purchasing_cancel_delete.sql`; modify `src/pages/purchasing/PurchasingHub.jsx`, `PRDetail.jsx`, `PODetail.jsx`, `src/lib/purchasingFlow.js` (only if the status list needs `cancelled` for PR).

**Interfaces:**
- Produces (DB): `cancel_purchase_requisition(p_pr_id uuid, p_reason text) returns void` (roles via `can_write('purchasing')`; allowed when the PR has no PO or every PO referencing it is `cancelled`; sets `status='cancelled'`; writes `purchase_audit_log` (action `cancel`, doc_type `PR`, same pattern as `cancel_purchase_order`) and `audit_note`). `delete_purchase_order` patched (copy live body at dev_schema 2132) to also refuse when any non-cancelled `payment_transactions` (document_type PO, or AP for this PO's AP rows) or `deposit_paid_amount > 0` exists; message `'ลบไม่ได้ เพราะมีการจ่ายเงินแล้ว — ยกเลิกรายการจ่ายก่อน'`. `delete_purchase_requisition` (dev_schema 2156) patched to ignore POs with `status='cancelled'` ONLY if the plan keeps allowing PR delete after PO cancel without receipts; otherwise leave it and rely on `cancel_purchase_requisition` (decide in Step 1 and write the decision in the migration header). `purchase_audit_log_action_check` is extended with `'cancel'` already present: no change needed (check allows update/cancel/delete).

- [ ] **Step 1:** Read live `delete_purchase_order`, `delete_purchase_requisition`, `cancel_purchase_order` bodies; write the migration (patch + new RPC).
- [ ] **Step 2:** UI, remove EVERY direct-write fallback that bypasses these RPCs: `PurchasingHub.jsx` L343 (PR list direct `.delete()`), L454-458 (PO list fallback delete when the RPC is missing), L479-493 (PO cancel direct update + PR status `approved`), `PODetail.jsx` L365-383 (same cancel fallback), `PRDetail.jsx` L120-123 (direct delete on ANY RPC error). On RPC error show `err.message` (Thai from the DB). Keep `isRpcMissing` only to show "รัน migration ก่อน" text. PR/PO delete → `tryDeleteDocument` (`type:'PR'|'PO'`) calling the RPC only; add "ยกเลิก PR" with `promptDialog` reason calling `cancel_purchase_requisition` (visible when no non-cancelled PO). PO list/detail menus: hide delete/cancel according to `document_links('PO')` instead of the current partial rules (list shows delete even for a partially received PO such as PO2026-0033; detail hides delete only when fully received).
- [ ] **Step 3:** Owner approval → apply on dev; check: PO with a deposit cannot be deleted; PO with a goods receipt still cannot; PR whose only PO is cancelled can be cancelled (the PO row still blocks FK delete: documented in the dialog text); cancelling a PO returns the PR to `pending` (the old fallback set `approved`: that path is gone).
- [ ] **Step 4:** Build passes. List changed files.

---

### Task 7: Store items and projects

**Files:** create `supabase/migrations/161_item_project_status.sql`; modify `src/pages/store/ItemsMaster.jsx`, `src/pages/projects/ProjectList.jsx`/`ProjectStatusControl.jsx`/`ProjectDetail.jsx`, `src/lib/projects.js` (`STATUS_LABELS`, `STATUS_STYLES`).

**Interfaces:** Produces `inventory_items.is_active boolean not null default true`; `delete_inventory_item_cascade` (live body dev_schema 2107; roles store/admin) rewritten to refuse (raise `'ลบไม่ได้: มีประวัติรับ/เบิก/ปรับปรุง ให้ปิดใช้งานแทน'`) when `document_links('ITEM', id)` is non-empty, otherwise delete the item plus its `inventory_stock` rows; **`projects_status_check` dropped and recreated to allow `planning, in_progress, on_hold, completed, cancelled`** (today it has no `cancelled`; without this the status update fails); project status value `cancelled` with Thai label `ยกเลิก`. There is no project delete UI today: add a trash delete (guarded by `enforce_delete_policy` and `document_links('PROJECT')`).

- [ ] **Step 1:** Read live `delete_inventory_item_cascade` and `STATUS_LABELS`; write migration.
- [ ] **Step 2:** ItemsMaster: delete → `tryDeleteDocument({type:'ITEM'})`; blocked dialog gets action "ปิดใช้งาน"; inactive items hidden from item pickers (`SearchableItemSelect`) but still shown in history. ProjectList/ProjectDetail: add "ยกเลิกโครงการ" option and a trash delete for projects with no links; `ProjectStatusControl` OPTIONS/ICONS get the new status (`STATUS_STYLES.cancelled`).
- [ ] **Step 3:** Failing-then-passing test `tests/projectStatus.test.js`: `STATUS_LABELS.cancelled === 'ยกเลิก'`, `STATUS_STYLES.cancelled` exists, and the status control offers it.
- [ ] **Step 4:** Owner approval → dev; check an item with a lot is refused, an unused item deletes, and `update projects set status='cancelled'` succeeds (in a transaction, rollback). Build passes. List changed files.

---

### Task 8: Cancel an approved stock issue (migration 162)

**Files:** create `supabase/migrations/162_cancel_stock_issue.sql`; modify `src/pages/store/IssueList.jsx`, `IssueDetailModal.jsx`.

**Interfaces:** Produces `cancel_stock_issue(p_issue_id uuid, p_reason text) returns void`: roles same as approve/reject (admin, management, store, purchasing; requester may equal approver); only `approval_status='อนุมัติแล้ว'` (this includes direct issues from `confirm_stock_issue(..., p_require_approval := false)` whose `approved_by` is NULL); reason required. For each issue line: `inventory_items.qty_on_hand += quantity`, insert a `stock_lots` row `lot_type='adjustment'` at the line's `unit_cost` (FIFO consumption is not recorded per lot, so exact lots cannot be restored; `stock_lots_lot_type_check` allows `adjustment`). **Do NOT recompute `avg_unit_cost` blindly**: an issue never changed the average (dev_schema 117-120), so restoring quantity alone leaves it correct; if receipts moved the average since the issue, blend the restored quantity at `unit_cost` with the moving-average formula `round((q*a + n*c)/(q+n), 2)` and state that choice in the migration header. Void the issue's JV (`stock_issues.journal_entry_id`, approved, `reference_type='ISS'`) with `sales_billing_void_journal(v_jv, null)`, then APPROVE the pending reversal it creates (find it by `reference_id` + description `'กลับรายการ ' || …`, as migration 144 does; shortcut noted there) so the ledger nets to zero. Set `approval_status='ยกเลิก'` (drop and recreate `stock_issues_approval_status_check` with `รออนุมัติ, อนุมัติแล้ว, ไม่อนุมัติ, ยกเลิก`) and `reject_reason = p_reason`; call `audit_note(...,'CANCEL')`. Refuses when the JV date period is locked (Task 11 supplies the trigger; reversal is dated `current_date`).

- [ ] **Step 1:** Re-read `_finalize_stock_issue_posting` (dev_schema 84) and `sales_billing_void_journal` (4144), and migration 144 for the reversal-approval pattern. Write migration.
- [ ] **Step 2:** UI: "ยกเลิกใบเบิก" in IssueList row menu and IssueDetailModal for approved issues, `promptDialog` for reason with the issue number as `subject`. `IssueList.jsx` totals (L425 skips only `ไม่อนุมัติ`) and any status filter/badge must treat `ยกเลิก` the same way (excluded from issued value, shown with its own badge).
- [ ] **Step 3:** Owner approval → dev (test item: create test item, issue, approve, cancel; check `qty_on_hand`, one new `adjustment` lot, JV net zero with both journals approved, status `ยกเลิก`; delete test data afterwards only with owner approval). Build passes. List changed files.

---

### Task 9: Posted-module documents and assets (migration 163)

**Files:** create `supabase/migrations/163_posted_docs_assets.sql`; modify `AssetManagementPage.jsx`, `RetentionPage.jsx`, `DailyLaborPage.jsx`, `FleetCardPage.jsx`, `SiteAllocationPage.jsx`.

**Interfaces:** Produces `cancel_asset_depreciation_posting(p_posting_id uuid, p_reason text) returns void` (roles `can_write('accounting')`; posting must be `posted`; refuses when its period is locked; voids the depreciation JV from `asset_depreciation_postings.journal_entry_id` with `sales_billing_void_journal` and approves the reversal; sets posting `cancelled`; `audit_note` CANCEL). This fixes an EXISTING bug: the current "ยกเลิกงวด" button (`AssetManagementPage.jsx` ~L1235-1242) only flips `status='cancelled'` and leaves the approved 5240-01/1590-01 journal, so re-posting the period doubles depreciation.
RET/LABOR/FLEET/SITE already have un-post through `unpost_module_jvs` (hard delete, see Task 4 bypass): no new un-post routine. The delete guard from Task 4 refuses deleting a record that has a posted journal (`document_links` RET/LABOR/FLEET/SITE); the UI routes delete through `tryDeleteDocument` and the blocked dialog points to the existing "ยกเลิกลงบัญชี" button first.

- [ ] **Step 1:** Read the posting code at `AssetManagementPage.jsx` ~L513-609 (post) and ~L1215-1245 (cancel period); write the RPC and make the page call it instead of updating the status directly. Note: the comment at L545 saying a trigger blocks deleting approved journal lines is stale (the live trigger is a no-op until Task 10); leave the code order as is, fix only the comment if the owner asks.
- [ ] **Step 2:** Asset/retention/labor/fleet/site delete buttons → `tryDeleteDocument` (types `ASSET`, `RET`, `LABOR`, `FLEET`, `SITE`). Asset delete is blocked by the conservative date rule from Task 3 (shortcut).
- [ ] **Step 3:** Failing-then-passing test: extend `tests/assetManagementUtils.test.js` for any pure helper added (e.g. `canRepostPeriod(postings, period)` returns false when a non-cancelled posting exists, true after cancel).
- [ ] **Step 4:** Owner approval → dev; check cancelling a period then re-posting leaves one net depreciation effect (two approved JVs of equal and opposite sign for the cancelled one, one for the new). Build passes. List changed files.

---

### Task 10: Journal reverse, approved-journal guard, ADJ auto-approve (migration 164)

**Files:** create `supabase/migrations/164_journal_reverse_guard.sql`; modify `src/pages/accounting/JournalEntriesPage.jsx`, `ChartOfAccountsPage.jsx`.

**Interfaces:** Produces `reverse_journal_entry(p_entry_id uuid, p_reason text) returns uuid` (roles admin/management/accounting; source must be `อนุมัติแล้ว`, not already reversed (a journal whose `source_key` starts `REV:` is itself a reversal; "already reversed" = a journal with `source_key = 'REV:' || p_entry_id` exists), and its period must be open). It REUSES `sales_billing_void_journal(p_entry_id, null)` to create the swapped journal (that function copies lines with debit/credit swapped and `reference_type/reference_id`, status `รอดำเนินการ`, dated today), then sets the new journal's `source_key = 'REV:' || p_entry_id`, description `กลับรายการ <entry_no>: <reason>` and status `อนุมัติแล้ว`, and calls `audit_note(..., 'REVERSE')`. Do not write a second reversal routine. Note: `sales_billing_void_journal` also voids `tax_records` tied to the journal; `reverse_journal_entry` must refuse a journal that has a filed tax record (`ยื่นภาษีแล้ว`).
Produces a replacement body of `prevent_modifying_approved_journal_lines` (live body at dev_schema 4011 does nothing; the trigger `trg_prevent_approved_lines_mod` already exists on `journal_entry_lines`) that raises `'JV ที่อนุมัติแล้วแก้ไข/ลบไม่ได้ ให้ใช้กลับรายการ'` for UPDATE/DELETE of lines of an approved journal unless `current_setting('app.void_journal', true) = 'on'` (set only by `unpost_module_jvs` [Task 4] and `reverse_journal_entry`). Check first that no existing function edits approved lines: `cancel_po_payment` (144) approves a reversal by updating the journal header only (fine); `post_module_jvs` goes through `unpost_module_jvs`; client rollbacks delete only pending journals' lines.
Also add a BEFORE UPDATE trigger on `journal_entries` (found in Task 4 review: policy `journal_entries_080_write` lets any `can_write('shared')` user UPDATE headers) that, when OLD.`accounting_status = 'อนุมัติแล้ว'`, refuses changing `accounting_status` away from approved and any change to `source_key`, unless `app.void_journal = 'on'`. Moving a journal TO approved stays allowed (cancel flows approve reversals that way). Otherwise rule 4 of 159 can be bypassed by flipping the status then deleting, or by setting `source_key` and calling `unpost_module_jvs`.
`adjust_stock` patched (read live body: 043 version, dev_schema 228) so its JV is created `อนุมัติแล้ว` like ISS/PAY.
`chart_of_accounts`: do NOT add a duplicate protection trigger. `coa_protect_role_accounts` (dev_schema 4882) already refuses deactivating or changing the category of role-mapped accounts. Add only a BEFORE UPDATE OF `account_code` guard for codes hard-coded in function bodies (`1140-01, 5110-01, 5230-01`, `5240-01, 1590-01`) and any account in `accounting_account_roles`.

- [ ] **Step 1:** Read live bodies of `prevent_modifying_approved_journal_lines`, `sales_billing_void_journal`, `adjust_stock`, `acct_role`. Write migration; the guard must not break any existing function (list the callers checked in the migration header).
- [ ] **Step 2:** UI: "กลับรายการ" button on approved rows in `JournalEntriesPage.jsx` using `promptDialog` (reason, entry number as `subject`); in `ChartOfAccountsPage.jsx` disable the code field for protected accounts with a tooltip (active/category controls already follow `coa_protect_role_accounts`).
- [ ] **Step 3:** Owner approval → dev. Checks: reverse an approved test JV → new balanced approved JV, net zero, double reverse refused; editing or deleting an approved line via API refused; `post_module_jvs` re-post still works; cancelling an INV still works; `cancel_po_payment` still works.
- [ ] **Step 4:** Build passes. List changed files.

---

### Task 11: Accounting period lock (migration 165)

**Files:** create `supabase/migrations/165_period_lock.sql`, `src/lib/periodLock.js`, `src/pages/accounting/PeriodLockPage.jsx`, `tests/periodLock.test.js`; modify `src/App.jsx`, menu.

**Interfaces:**
- Produces (DB): table `accounting_period_locks(id, start_date, end_date, reason, created_by, created_at, cleared_at, cleared_by, clear_reason)`; `assert_period_open(p_date date)` raising `'งวดบัญชีถูกล็อก (วันที่ ' || p_date || ')'`; trigger on `journal_entries` BEFORE INSERT/UPDATE/DELETE checking `OLD.entry_date` and `NEW.entry_date` (status-only UPDATE of a journal inside a locked range is also refused); `set_period_lock(p_start date, p_end date, p_reason text) returns uuid` and `clear_period_lock(p_id uuid, p_reason text) returns void`, both roles admin/management/accounting, both write `audit_note`. Reads open to all authenticated users (history visible), writes only through the RPCs.
- Interplay checked in plan, to be tested: reversals made by `sales_billing_void_journal` are dated `current_date`, so cancelling a document is refused only when TODAY is inside a locked range; `unpost_module_jvs` is refused for a locked month (intended); the depreciation JV is dated `period_end`; stock-issue JV is dated approval day. The Thai lock message must reach the user in each flow (cancel dialogs show `err.message`).
- Produces (JS): `isDateLocked(date: string, locks: {start_date:string,end_date:string,cleared_at:string|null}[]): boolean` (inclusive range, cleared locks ignored).

- [ ] **Step 1: Failing test** `isDateLocked('2026-03-31', [{start_date:'2026-03-01',end_date:'2026-03-31',cleared_at:null}])` is true; day after end false; cleared lock false; empty list false.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement helper, migration, page (set lock with date range + reason, list with history including cleared rows, clear with reason).
- [ ] **Step 4:** Owner approval → dev. Checks: with a lock covering a test month, creating or reversing a JV dated inside fails with the Thai message; clearing the lock lets it through; history shows both rows; un-posting a module JV of the locked month fails.
- [ ] **Step 5:** Build passes. List changed files.

---

### Task 12: Delivery verification

- [ ] **Step 1:** `node --test tests/*.test.js` → all pass (report the count); `npx vite build` passes.
- [ ] **Step 2:** `pstack:blast-radius` on the change; `/code-review` and `/simplify`; `/security-review` (audit log and delete guard are security-relevant).
- [ ] **Step 3:** Re-run the overlap check commands against the final tree: `grep -rn "\.delete()" src` (no direct delete of a guarded table without `tryDeleteDocument`, except documented rollbacks), and confirm no fallback bypass remains in PR/PO pages.
- [ ] **Step 4:** Final message to the owner: changed files, migration numbers 157-165 with the order to apply (dev → preview → production after backup), reminder to reload the PostgREST schema, and the list of what was NOT verified (browser runs, real-DB behavior on preview/production, Review Focus items 1-8 unless run on dev, `session_user` behavior in the SQL Editor, live write access of anon to `purchase_audit_log`).

## Out of scope (recorded)

Financial close, closing journal; replacing `USING (true)` policies on retention/fleet/inventory_stock/doc_sequences/purchase_audit_log (owner decides timing; anon access is still open); reversal-style (instead of hard-delete) un-post for module journals; per-asset depreciation posting lines; single-GR undo; payroll correction; asset disposal journal; direct stock-in numbering; HR employee delete.
