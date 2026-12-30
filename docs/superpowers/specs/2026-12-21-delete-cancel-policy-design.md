# Delete / Cancel Policy and Audit Log — Design (DRAFT for approval)

Status: draft, not approved. No code written. Target DB for any rollout: dev `uvtwigedoqnjevamcvre` first, then preview, then production (backup first). Next free migration number: 157.

Revision 2 (2026-12-21): updated after the overlap check against the existing system (`2026-12-21-delete-cancel-overlap-check.md`, sections A-G). Two choices were set to the recommended option without an explicit owner answer and are marked "(assumption R2)" below: audit trigger also on PR/PO; module un-post keeps hard delete with a guard bypass.

## 1. Intent

The company already uses FlowAccount, so users expect its behavior. Before real users start, every document from project creation to accounting must have a predictable, safe way to be removed or reversed, with a record of who did what.

An audit (code + `dev_schema.sql` dump of 2026-12-15; migrations 149-156 do not change FKs, triggers or delete policies) found the current system lets users, or any caller of the API, remove documents in ways that leave orphaned money records:

- Quotation hard delete has no guard; BL/INV/CN and their journals survive, orphaned.
- PO delete ignores payments; payment, journal and AP rows survive.
- `delete_inventory_item_cascade` deletes lots, adjustments and issue lines, but leaves journals behind.
- Asset "cancel period" leaves the depreciation journal; re-posting doubles it. Deleting an asset orphans the purchase journal.
- Retention, daily labor, fleet card and site allocation can be deleted after posting; their journals stay.
- No UI can reverse a journal; the approved-journal trigger is a no-op, so any of five roles can edit or delete journals through the API.
- No project delete/cancel, no PR cancel status, no way to cancel an approved stock issue.

## 2. Decisions already made by the product owner

1. Follow FlowAccount's model wherever unsure.
2. A document that has linked documents cannot be deleted. The user sees which documents are linked and must unwind downstream documents first (no automatic cascade delete). Documents with no links can be deleted.
3. Existing cancel buttons (QT, BL, INV, CN, PO, EXP, expense payment, payment preparation) stay, and are the way to remove a posted document.
4. Each user can delete their own records. admin and management can delete other people's.
5. Add an audit-log page: who created, edited, deleted what, with old and new values. Every authenticated user can read it.
6. Add a "reverse journal" button on the Journal page.
7. Confirmation dialog follows the supplied mockup and must name the document (see 6).
8. Period lock: follow FlowAccount (date range + reason, lock/unlock history, blocks changes dated inside the range). Financial close (closing journal) is a separate later plan. Financial statements count approved journals only (assumption from FlowAccount: draft closes do not affect reports; its pages are silent on pending journals).
9. Cancelling an approved stock issue is allowed (returns stock as a new adjustment-type lot, reverses the journal). Allowed to the existing stock-approver roles; requester may equal approver (owner answered "ได้" without restrictions; assumption).
10. Pending (not approved) journals may be deleted only by their creator or admin/management; approved journals are never edited or deleted, only reversed. This keeps the app's save-failure rollbacks working.

## 3. What FlowAccount does (verified from two help pages; not tried in the product)

- Deletion is permanent, no trash. Only documents in pending statuses can be deleted.
- A paid or issued document must first be reset to pending. Linked documents are deleted bottom-up (receipt, then invoice, then quotation; credit note before its invoice).
- Locked accounting period and an existing monthly VAT filing block the change until unlocked or deleted.
- Some documents cannot be deleted from the middle of a numbering sequence.
- Resetting a source expense cancels its auto-created WHT document.
- Period lock: a date range plus a reason, lock/unlock history is kept, blocks opening/creating/editing documents dated inside the range. Financial close posts a closing journal; closings cannot be cancelled, only draft ones deleted.

## 4. Goals / non-goals / anti-goals

Goals
- One rule for every document type: no links and no ledger effect means delete; linked or posted means cancel (reverse), with the linked documents shown.
- Rules enforced in the database, not only in the UI, because the API is reachable by any role.
- Complete, append-only audit trail, including a snapshot of deleted rows.

Non-goals (this phase)
- Financial close (closing journal). Period lock IS in scope (decision 8).
- Payroll correction flow, asset disposal journal, direct stock-in numbering.
- Changing roles' write permissions beyond what is needed for ownership checks.

Anti-goals
- No cascade delete of posted documents.
- No silent orphaning: a delete that would leave a journal, payment or tax row without its document must be refused.

## 5. Design

### 5.1 One source of truth for "what is linked"

New RPC `document_links(p_type text, p_id uuid)` returning rows `{doc_type, doc_id, doc_no, status, relation}` for downstream and referencing documents, including: journal entries, payments, tax records, stock lots/issues/adjustments, child sales/purchasing documents. It is the single query used by (a) the UI warning and (b) the delete guards, so the two cannot disagree.

Linked means any non-cancelled referencing row, or a journal entry that is not cancelled. Cancelled documents do not block, except where a foreign key still requires removing them first (these remain "cancel only" documents).

The app already computes linked documents on the client for display (`fetchQuotationLinkedDocs`, `documentChainData.js`, `DocumentChain`). That code stays for display; blocking uses `document_links` only, so the rules live in one place. Reuse, do not duplicate: `cancel_sales_document` (QT/BL/INV/CN cascade cancel with preview), `sales_billing_void_journal` (journal reversal), `unpost_module_jvs`, `reject_stock_issue`, `coa_protect_role_accounts`, BOQ `hasLiveQuotation`.

Per-asset depreciation: `asset_depreciation_postings` is period-level with no per-asset link, so the asset rule is conservative: an asset cannot be deleted while a non-cancelled posting has `period_end >= purchase_date` (shortcut; upgrade to per-asset posting lines if too strict).

### 5.2 Decision table (per document)

| Situation | Action offered |
|---|---|
| Draft, no links, no journal/payment/tax row | Delete (permanent, audit snapshot written) |
| Any link, journal, payment, or tax row | Delete disabled. Show linked documents. Offer Cancel if the type has one |
| Tax (VAT/WHT) already filed | Blocked in both cases; user must un-file first (as today) |
| Type has no cancel status yet (project, PR, inventory item) | Add one: project `cancelled` (the `projects_status_check` constraint must be widened; it allows only planning/in_progress/on_hold/completed today), PR `cancelled` (display code already supports it), item `inactive` (new `is_active` column) |

Per-type changes (all enforced in RPC/trigger, UI follows):

- Quotation: remove unguarded hard delete. Delete only when no BL/INV/CN/delivery note/PR/PO references it; otherwise cancel (existing cascade RPC).
- BOQ: cancel, revert-to-draft and the live-quotation block already exist (`BOQList.jsx`); no new buttons. Swap `hasLiveQuotation` for `document_links`; add the role/ownership check to BOQDetail.
- PR: delete only through `delete_purchase_requisition` (audit). Remove every direct-write fallback: PR list direct delete, PR detail fallback delete on any RPC error. Add cancel (`cancel_purchase_requisition`), allowed when no PO or all POs are cancelled (today a PR whose PO was cancelled after receipt can be neither deleted nor cancelled).
- PO: delete refused if any goods receipt, payment, deposit or AP movement exists (today only goods receipts are checked); otherwise allowed. Cancel unchanged in the RPC, but the UI fallbacks that update status directly (PO list, PO detail; they also set the PR to `approved` while the RPC sets `pending`) are removed so the RPC guards cannot be bypassed.
- GR/RI: no single-GR undo in this phase (reversed only via PO cancel).
- Inventory item: refuse delete if any lot, receipt, issue, adjustment or journal exists; otherwise delete. Else deactivate. `delete_inventory_item_cascade` is rewritten to refuse instead of cascading.
- Stock issue (owner confirmed, decision 9): cancel of an approved issue (including direct issues with no approver) restores quantity and adds an `adjustment` lot at the line cost; the issue never changed the average cost, so the average is touched only by an explicit moving-average blend if receipts moved it since. The issue journal is reversed with `sales_billing_void_journal` and the reversal is approved (that function leaves it pending). New status `ยกเลิก` needs the check constraint widened and issue totals/filters to skip it like `ไม่อนุมัติ`. `reject_stock_issue` (pending issues) is unchanged.
- ADJ journal: auto-approve like ISS/PAY (assumption, section 7).
- Asset: cancelling a depreciation period must reverse its journal. Today the button only flips the posting status and leaves the approved 5240-01/1590-01 journal, so re-posting doubles depreciation (existing bug, fixed by `cancel_asset_depreciation_posting`). Deleting an asset with a posting covering its life or a source journal is refused (see 5.1 shortcut).
- Retention, daily labor, fleet card, site allocation: delete only after "unpost"; unpost stays the way to remove the journal and keeps using `unpost_module_jvs` (hard delete of the system-generated journal, replaced wholesale on re-post). It bypasses the approved-journal guard through a transaction-local setting; the audit trigger stores the deleted snapshot and the period lock still blocks locked months (assumption R2: reversal-style un-post would need `source_key` handling because of the unique index and the "posted" display, so it is a separate later plan).
- WHT: cancel stays tax-only but warns that a payment is linked; cancelling the source expense payment cancels its WHT (as FlowAccount).
- Journal entry: manual journal cannot be deleted by anyone. New "reverse" button reuses `sales_billing_void_journal` and approves the reversal.
- Chart of accounts: `coa_protect_role_accounts` already blocks deactivating or re-categorizing role-mapped accounts, so no second trigger. Only add: the code of accounts hard-coded in function bodies (`1140-01`, `5110-01`, `5230-01`, `5240-01`, `1590-01`) and of role-mapped accounts cannot change.

### 5.3 Database protection

- Restore the approved-journal guard: the live `prevent_modifying_approved_journal_lines` does nothing (its approved branch is `null;`, identical in dev, preview and the migration itself), so today approved journals are editable and deletable. Block UPDATE/DELETE of journal lines and of an approved journal header. The only bypass is the transaction-local setting `app.void_journal = 'on'`, set inside `unpost_module_jvs` and `reverse_journal_entry` (void functions that only insert a reversal need none).
- Delete guard identity rules: maintenance sessions (`session_user = 'postgres'`, `service_role`) pass; an API session with `auth.uid()` null is refused. `current_user` is not used because SECURITY DEFINER RPCs run as postgres (to be verified on dev).
- Migration 043 intended `ON DELETE SET NULL` for `stock_issues.journal_entry_id` / `stock_adjustments.journal_entry_id` but the dump shows NO ACTION. Keep NO ACTION (it protects the journal); do not "fix" it.
- Replace `USING (true)` policies (retention, fleet card, inventory_stock, doc_sequences, purchase_audit_log) with role-scoped policies. This overlaps the known "anon access open" item; the owner decides timing.
- Ownership: delete allowed when `created_by = auth.uid()` or role in (admin, management). Verified on the dump: `projects`, `company_assets`, `retention_guarantees`, `fleet_card_expenses` lack `created_by` (added with default `auth.uid()`); `journal_entries`, `credit_notes`, `quotations`, `boqs`, `tax_receipts` have the column but NO default, so client inserts that omit it store NULL and a user could not roll back their own just-created row. The migration gives them `default auth.uid()` first. Rows that exist before the migration have NULL and are deletable only by admin/management.
- `purchase_audit_log` has a policy `allow_all` (`USING true`, all commands) and `ALL` grants to anon: confirmed readable by anon on dev (21 rows); writes not tested. Closing it belongs with the anon-access fix (out of scope), but the new audit view must not widen it.

### 5.4 Reverse journal

- Button on an approved journal entry: creates a new entry with debit/credit swapped, same reference, linked to the original (`source_key = 'REV:' || original id`); original stays unchanged. Implemented by calling the existing `sales_billing_void_journal` (no second reversal routine), then approving the result: that function leaves the reversal `รอดำเนินการ`, dated today, with no period check and no "already reversed" check, so `reverse_journal_entry` adds the approval, the already-reversed check, the locked-period check, and refuses journals with a filed tax record (the void function also cancels linked `tax_records`).
- Every cancel path that voids an approved journal (stock issue cancel, asset posting cancel) must approve the reversal as well, otherwise the ledger does not net to zero.
- Reversal date defaults to the date of reversal (assumption, section 7).

### 5.5 Audit log

- Table `audit_log(id, at, user_id, user_role, action [INSERT|UPDATE|DELETE|CANCEL|REVERSE], table_name, record_id, doc_no, old_row jsonb, new_row jsonb, note)`.
- Filled by AFTER triggers on the document tables listed in the audit, so changes made through the API are recorded too. Cancel/void RPCs add `CANCEL` rows with the reason. `doc_no` comes from an explicit per-table column map (e.g. `quotation_no`, `cn_no`, `grn_no`, `item_code`, `project_code`), not a guessed fallback list.
- PR/PO (assumption R2): the trigger is attached to `purchase_requisitions` and `purchase_orders` too. The existing `purchase_audit_log` (written only by RPCs; allows only PR/PO and update/cancel/delete) logs item/vendor edits, cancel and delete, but its snapshots (`_po_snapshot`, `_pr_snapshot`) omit tax type, VAT, WHT, net amount, payment channel/status, notes and dates; `save_purchase_order` / `save_purchase_requisition` apply those header fields after the RPC log is taken; creates are not logged at all. The old table stays (it carries cancel/delete reasons and feeds `AuditPanel`). The audit page reads a view `audit_log_all` that unions both tables, with a `source` column, `security_invoker = true`, no anon grant.
- Append-only: select for all authenticated users; no insert/update/delete policy for anyone; trigger functions are SECURITY DEFINER; anon has no grants.
- Page `/audit-log` (all authenticated users can open): filter by date, user, action, document type, document number; row expands to old/new values. Deleted documents stay findable by number.
- Limitation: while anon access to the DB stays open, `user_id` can be null for anonymous calls. Closing that is a prerequisite for a trustworthy log.

### 5.6 Confirmation dialog (UI)

Based on the supplied image: title, body sentence with the document name highlighted, Cancel (outlined) and a red confirm button, a close "X" in the top-right.

- Delete: title "ลบ<document type>?", body "รายการนี้จะถูกลบถาวร “<document no / name>” ไม่สามารถกู้คืนได้", buttons "ยกเลิก" / "ลบ<type>".
- Cancel: title "ยกเลิก<document type>?", body names the document, shows the cascade preview (existing `previewCancel` list), a required reason field, buttons "ปิด" / "ยืนยันยกเลิก".
- Blocked delete: title "ลบไม่ได้", body "<document> มีเอกสารที่เกี่ยวข้องอยู่" plus the linked-document list from `document_links`, single "ปิด" button, and an "ยกเลิกเอกสาร" action when the type has one.
- Trigger button: trash icon button for delete (using the icon set already in the app); keep the existing row/menu pattern where a menu is already used.
- Implementation reuses `confirmDanger` / `ConfirmHost` / `CancelDocDialog`: add an optional `subject` (the highlighted name) and an `X` close to `ConfirmHost`; existing callers keep working without changes. Existing callers that use `confirmDanger` for delete should be moved to pass `subject`.

## 6. Rollout plan (each step independently verifiable)

The executable breakdown is `docs/superpowers/plans/2026-12-21-delete-cancel-policy.md` (12 tasks, migrations 157-165). Order of dependency:

1. Dialogs (UI only, no DB).
2. 157 `audit_log` + triggers (incl. PR/PO) + `audit_log_all` view; audit page.
3. 158 `document_links`.
4. 159 `created_by` defaults/columns, `unpost_module_jvs` bypass patch, delete guard trigger (must precede any guard on journals).
5. UI wiring: QT/BOQ, purchasing (remove RPC-bypass fallbacks, PR cancel, PO delete patch, 160), item/project (161).
6. 162 cancel approved stock issue; 163 asset period cancel; 164 reverse journal + real approved-journal guard + ADJ auto-approve; 165 period lock.

Each DB step: dev, then preview, then production after backup. After each schema change, reload the PostgREST schema. Tests: node tests for the pure helpers (link grouping, dialog text); SQL checks run on dev by the owner's approval, never against production.

## 7. Open items and assumptions (owner to confirm)

Answered 2026-12-21: period lock and statements follow FlowAccount (decision 8); stock issue cancel allowed (decision 9). Still open: financial close design (separate plan).

Assumptions made from FlowAccount or best practice, change if wrong:
- Reversal of an approved journal is auto-approved; reversal date is the date of reversal.
- Document numbers: deleting a tax document (INV, CN, BL) from the middle of its number sequence is refused; only the latest number may be deleted, otherwise cancel. Other documents have no such rule.
- WHT: cancelling the source payment cancels the WHT; cancelling WHT alone does not touch the payment.
- Mistaken AP opening balance: accounting can cancel it when no payment is applied.
- Filed VAT/WHT: must be un-filed before delete or cancel (matches current behavior and FlowAccount's "delete the VAT return first").

## 8. Not verified

- All findings come from code and the 12-15 dump (`dev_schema.sql`); preview and production schemas were not compared. A live read-only GET on dev confirmed only that anon can read `purchase_audit_log`. Migrations 150-156 were only skimmed by headings; no migration after 144 redefines the functions used here, but migration 155 changes `module_write_roles` and its effect on delete rights is unchecked.
- `created_by` presence and defaults were checked on the dump (see 5.3); not on the live DB.
- `session_user` behavior in the Supabase SQL Editor versus PostgREST sessions is assumed, not tested.
- Whether anon can WRITE `purchase_audit_log` is inferred from the policy, not tested. The union view and RLS on it were analysed but not created or run (DDL needs owner approval).
- Browser check covered only the PR/PO lists and the PO detail menu on dev with writes blocked. QT, BOQ, item, project, asset, labor, fleet, retention and journal pages were read in code only.
- FlowAccount behavior is from help pages only; whether deleting a locked-period or filed-VAT document is blocked there is not stated in the pages read.
- No migration or code from this design has been run.
