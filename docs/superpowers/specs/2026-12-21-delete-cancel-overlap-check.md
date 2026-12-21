# Delete / Cancel Policy: Overlap Check Against the Existing System

Date: 2026-12-21. Scope: read-only check of `docs/superpowers/plans/2026-12-21-delete-cancel-policy.md` against the code and the live schema dump (`dev_schema.sql`, 2026-12-15; no migration after it redefines the functions below). Nothing was written to any database. Browser check covered PR/PO lists and the PO detail menu only (dev, writes blocked by a fetch wrapper, 0 writes captured).

Legend: FIX = plan must change before execution. NOTE = keep in mind. OK = verified, no change.

## A. Plan statements that are wrong or incomplete (FIX)

| # | Task | Finding (evidence) | Required change |
|---|---|---|---|
| 1 | 2 | `purchase_audit_log` already exists (005/006/016), written by PR/PO RPCs, read by `AuditPanel.jsx`. A trigger on `purchase_requisitions`/`purchase_orders` would log twice. | Owner decision needed: skip PR/PO in the new triggers and show both tables on `AuditLogPage` (recommended), or migrate. |
| 2 | 2 | `doc_no` fallback list is wrong: `quote_no` does not exist (real: `quotation_no`). Missing real columns: `boq_no, invoice_no, receipt_no, cn_no, dn_no, grn_no, adj_no, pay_no, transaction_no, project_code, asset_code, retention_no, slip_no, run_code, contact_code, account_code, document_no`. Most rows would get `doc_no = null`. | Use the real per-table column map (script output in section D). |
| 3 | 3 | `stock_lots.project_id` and `stock_adjustments.project_id` do not exist. The PROJECT mapping "via the project FK" is wrong for those two. | Drop them from the PROJECT branch, or join through `stock_issues`/items. Verify the remaining FKs on the live schema before writing. |
| 4 | 4 | `created_by` has NO default on `journal_entries`, `credit_notes`, `quotations`, `boqs`, `tax_receipts`. Client inserts that do not send it (e.g. `receivePayment.js`, `ExpensesPage.jsx` JV insert) store NULL. Rule 2 (owner only) would then refuse the same user's rollback `delete` of a JV they just created, leaving orphan pending JVs. This is Review Focus 1, now confirmed real. | Migration must add `default auth.uid()` (or a BEFORE INSERT stamp trigger) to those columns before the guard is attached. Tables that also lack the column entirely: `projects, company_assets, retention_guarantees, fleet_card_expenses` (plan already adds it). |
| 5 | 4, 10 | `unpost_module_jvs` (113/114) is the existing un-post for RET/LABOR/FLEET/SITE and is called by `post_module_jvs` on every re-post. It HARD-DELETES `journal_entries` whose `accounting_status` is `อนุมัติแล้ว` (module JVs are inserted approved, 113 line 66). Task 4 rule 4 (refuse deleting approved journals) and Task 10's line guard would break every module post/unpost. | Add `unpost_module_jvs` to the bypass (`app.void_journal`) or change it to reversal; decide before Task 4. Period lock (Task 11) will also correctly block un-posting a locked month. |
| 6 | 10 | Live `prevent_modifying_approved_journal_lines` is a NO-OP (the approved branch is `null;`). Replacing it is correct and necessary, but the plan text implies a working guard exists. | Reword; add a test that an approved line UPDATE/DELETE is refused. |
| 7 | 10 | `sales_billing_void_journal` reverses an approved JV with a NEW JV in status `รอดำเนินการ` (pending), dated `current_date`, no period check, no "already reversed" check. Migration 144 approves such a reversal afterwards by looking it up by reference + description. Plan says the reversal is created approved. | `reverse_journal_entry` must reuse `sales_billing_void_journal` (do not write a second reversal routine), then approve the new JV, add the already-reversed check and the locked-period check. |
| 8 | 10 | `coa_protect_role_accounts` (dev_schema 4882) already refuses `is_active=false` and a category change for accounts used in `accounting_account_roles` or active `company_payment_accounts`. | Drop the duplicate COA trigger. Keep only "forbid changing `account_code` of role accounts" if still wanted. |
| 9 | 7 | `projects_status_check` allows only `planning, in_progress, on_hold, completed`. There is no `cancelled`, and no project delete UI exists. Migration 161 as written would fail on the first `cancelled` update. | 161 must drop and recreate the check constraint with `cancelled`; add `cancelled` to `STATUS_LABELS` / `STATUS_STYLES` / `ProjectStatusControl` ICONS. |
| 10 | 8 | `stock_issues_approval_status_check` allows only `รออนุมัติ, อนุมัติแล้ว, ไม่อนุมัติ`. `IssueList.jsx` skips only `ไม่อนุมัติ` when summing issued value (L425). | 162 must extend the check; `IssueList` totals/filters must skip `ยกเลิก` too. |
| 11 | 6 | PR/PO fallbacks that bypass the RPCs: `PurchasingHub.jsx` L343 (PR list direct delete), L456 (PO list direct delete on RPC-missing), L479-493 (PO cancel direct update), `PODetail.jsx` L365-383 (PO cancel direct update), `PRDetail.jsx` L120-123 (PR direct delete on ANY RPC error). Plan removes only the two PR ones. The cancel fallbacks also set the PR to `approved`, while the RPC sets it to `pending`. | Remove all five fallbacks; show the RPC error text. |
| 12 | 6 | `delete_purchase_requisition` refuses when ANY PO references the PR, even a cancelled one (verified live body). New `cancel_purchase_requisition` (only when no non-cancelled PO) does not rescue a PR whose PO was cancelled after receipt. | Decide: allow PR cancel when all its POs are cancelled (recommended; the PR is already returned to `pending` by `cancel_purchase_order`). |
| 13 | 9 | `AssetManagementPage.jsx` L1235-1242 cancels a depreciation posting by a direct `update status='cancelled'` with no JV reversal (the JV delete at L555 is the save-failure rollback). The plan's new RPC is correct. RET/LABOR/FLEET/SITE already have `unpost_module_jvs`; the plan must reuse it, not add a new unpost. | Task 9: new RPC only for assets; modules reuse `unpost_module_jvs` (see item 5). |

## B. Existing behavior the plan should reuse (NOTE)

- BOQ already has cancel, revert-to-draft and a "live quotation" block (`BOQList.jsx` L153-172, `hasLiveQuotation`). Task 5 should only swap `hasLiveQuotation` for `document_links`, not add buttons.
- QT/BL/INV/CN cancel already goes through `cancel_sales_document` with preview + `CancelDocDialog` (4 pages). QT delete is a bare `.delete()` (`QuotationList.jsx` L335, `QuotationDetail.jsx` L401): the only sales delete with no guard.
- Client-side link computation exists (`fetchQuotationLinkedDocs`, `documentChainData.js`, `DocumentChain`). Keep it for display; use `document_links` for blocking so the rules live in one place.
- Existing DB guards the new triggers must not conflict with: `trg_tax_records_wht_filed_guard` (121), `po_block_cancel_if_tax_filed` (125), `po_lock_terms_after_receipt` (126), `expense_block_cancel_in_pay_prep` (097), `trg_po_delete_expense` (096).
- `delete_purchase_order` blocks only on `goods_receipts` (verified). `cancel_purchase_order` also blocks on payments, deposit, issued lots, filed input VAT, and low stock (verified).
- `delete_inventory_item_cascade` (069) is admin/store only and deletes issue lines, adjustments, lots and stock rows without checks (verified).
- `reject_stock_issue` handles pending issues only; Task 8 cancels approved ones, so no overlap.

## C. Verified OK

- All 25 audit tables exist on the dev dump; all Task 3 link columns exist except those in A3.
- Next free migration number is 157 (latest is 156). No `document_links`, `period_lock`, `cancel_purchase_requisition`, `reverse_journal_entry`, `cancel_stock_issue` or `deleteFlow.js` exists.
- Commit `54f3dd7` contains only the three docs.

## D. Not verified

- `dev_schema.sql` predates migrations 150-156; those do not redefine any function above, but table changes in them were not diffed. Preview and production schemas were not compared.
- Row-level behavior (real delete errors, RLS) was not exercised: no write was run anywhere.
- Task 8 stock-lot restoration and Task 9 asset posting JV references were not re-read in this pass.
- Pages not opened in a browser: QT, BOQ, items, projects, assets, labor, fleet, retention, journals.

## E. Decision inputs (checked 2026-12-21)

**E1. Audit overlap (`purchase_audit_log`).** Columns: `doc_type, doc_id, doc_no, action, reason, old_data, new_data, changed_by, changed_at`. Check constraints allow only `doc_type in (PR, PO)` and `action in (update, cancel, delete)`. Written only by RPCs (`cancel_purchase_order`, `delete_purchase_order`, `delete_purchase_requisition`, update RPCs); direct table writes and inserts are not logged. Only reader: `AuditPanel.jsx` (PR/PO detail). Recommendation: do not attach the new trigger to `purchase_requisitions` / `purchase_orders`; `AuditLogPage` reads a view that unions `audit_log` with `purchase_audit_log` (map `changed_by`->`user_id`, `changed_at`->`at`, `old_data`->`old_row`). Lowest risk: the old table, its constraints and `AuditPanel` stay untouched. Gap that remains: direct (non-RPC) PR/PO writes are not logged; closing it needs the new trigger on those two tables, which brings back the double log, so decide explicitly.

**E2. `unpost_module_jvs`.** Callers: `DailyLaborPage`, `FleetCardPage`, `RetentionPage`, `SiteAllocationPage` through `moduleJournalApi.js`; `post_module_jvs` also calls it on every re-post. The UI promises deletion ("สมุดรายวันที่สร้างไว้จะถูกลบ"). `journal_entries.source_key` has a unique index (`ux_journal_entries_source_key`) and `postedKeys()` uses it to show "posted". Converting un-post to reversal therefore needs: reverse, then clear or rename `source_key` on both rows, else re-post collides and the page keeps showing "posted"; and every re-post would leave a growing pair of JVs. Recommendation: keep hard delete for module JVs (system-generated, replaced wholesale) and bypass the approved-journal guard only inside `unpost_module_jvs` via the same `app.void_journal` setting; the new audit trigger still records the DELETE snapshot and the period lock still blocks locked months. Reversal-style un-post becomes a separate later plan.

## F. Audit write coverage and RLS check (2026-12-21)

**F1. Which RPCs write `purchase_audit_log` (dev_schema + migrations 005/006/093/094).** `update_purchase_order` ('update'), `update_purchase_requisition` ('update'), `cancel_purchase_order` ('cancel'), `delete_purchase_order` ('delete'), `delete_purchase_requisition` ('delete'). The UI saves through `save_purchase_order` / `save_purchase_requisition`, which call `update_*` for an edit (and `create_*` for a new document, which logs nothing).

Gaps:
1. `save_purchase_order` applies `p_extra` (tax type, VAT, WHT, net amount, payment channel/status, notes, delivery date, vendor tax invoice, project, quotation link) AFTER `update_purchase_order` has taken its `new_data` snapshot (dev_schema L4339 vs L4404). A header-only edit logs a row whose old and new snapshots are identical. Money fields are therefore not auditable today.
2. Creates are not logged.
3. Not logged at all: `PODetail.jsx` L171 (`quotation_url`), the direct-update cancel fallbacks (`PODetail.jsx` L369, `PurchasingHub.jsx` L481), `poPaymentAccounting.js` L174, status changes from receiving/payment.
Consequence: the earlier recommendation (skip PR/PO in the new trigger) leaves PO money-field edits unaudited. Revised recommendation: attach the new row trigger to `purchase_orders` / `purchase_requisitions` too, accept two log tables for those two documents, and have `AuditLogPage` show both (union view) with the old table labelled as the RPC-level reason log. The double entry is an accepted cost; it is the only way to cover header edits without rewriting `save_*`.

**F2. RLS on `purchase_audit_log` (dev_schema L8881-8965, L10306).** Two permissive policies: `purchase_audit_log_allow_all` (`USING (true) WITH CHECK (true)`, all commands, all roles) and `read_audit` (select for admin/purchasing/store/management/accounting). Permissive policies are OR-ed, so `allow_all` wins. Grants give `ALL` to `anon`. Live check on dev (`uvtwigedoqnjevamcvre`), GET only, no user JWT: HTTP 200, 21 rows readable by anon. Write access was NOT exercised (no writes were run), but the policy as dumped permits anon insert/update/delete: the existing audit trail can be edited or erased by anyone with the anon key. This is the already-known open anon access, now with a concrete audit consequence.

**F3. Union view.** Not created or run: creating a view is DDL on a database. Static analysis: a default view runs as its owner and bypasses RLS on both tables, so access is decided only by `grant select` on the view; a `security_invoker = true` view applies the caller's RLS, and because of `allow_all` that means no restriction from the old table. Either way the new view must `revoke all ... from anon` and grant `select` to `authenticated`, and the old table's `allow_all` policy should be dropped in the same migration or explicitly deferred with the anon-access fix. Test plan once the owner approves dev DDL: create view in a transaction, `select` as `authenticated` and as `anon`, confirm anon is refused, `rollback`.

**F4. Snapshot contents and creates (read from dev_schema L170-195, L1827-1910, L4438-4468).**
- `_po_snapshot` holds only `po_no, vendor, status, total_amount` and items (`item_name, quantity, unit, unit_price`). No tax type, VAT, WHT, net amount, payment channel/status, notes, dates or project. So even without the ordering gap in F1, no money field outside line items would ever appear in the old RPC log.
- `_pr_snapshot` holds `pr_no, project, status, notes` and items (`item_name, quantity, unit, estimated_price`). `save_purchase_requisition` applies `customer_name, custom_project_name, suggested_vendor, quotation_id, sales_quotation_no` after `update_purchase_requisition`: those changes are not logged either.
- `create_purchase_order` / `create_purchase_requisition` contain no `purchase_audit_log` insert (confirmed by reading the bodies). `create_purchase_order` sets the PR to `ordered`; `cancel_purchase_order` sets it back to `pending`.
- Conclusion: the row trigger on `purchase_orders` / `purchase_requisitions` (full `old_row`/`new_row` jsonb) is required for PO/PR money fields and creates; the old table stays as the reason log for cancel/delete.

## G. Task 8 (cancel approved stock issue) and Task 9 (assets / posted modules) re-check, 2026-12-21

Correction to A3: `stock_lots` and `stock_adjustments` carry the project in `source_project_id` (not `project_id`), so the PROJECT branch of `document_links` should use that column rather than drop them.

**G1. Task 8, facts from `_finalize_stock_issue_posting`, `approve_stock_issue`, `confirm_stock_issue`, `reject_stock_issue`.**
- Issue posting lowers `inventory_items.qty_on_hand` only. `avg_unit_cost` is NOT changed by an issue, and `consume_stock_lots_fifo` reduces `qty_remaining` without recording which lots were used. The plan's "recompute `avg_unit_cost`" step on cancel is therefore wrong as written: the issue never moved the average, so cancel must restore quantity and add an `adjustment` lot at the line `unit_cost` (allowed by `stock_lots_lot_type_check`: receipt, adjustment, migration); whether to blend that lot into the moving average must be decided explicitly (moving-average blend is the consistent choice if receipts changed the average since the issue).
- The issue JV is inserted directly as `อนุมัติแล้ว`, dated `current_date` at approval time (not `issue_date`), `reference_type='ISS'`, `reference_id=issue id`, and linked by `stock_issues.journal_entry_id`.
- `sales_billing_void_journal` on that JV creates a reversal in status `รอดำเนินการ`; `cancel_stock_issue` must approve it (same gap as A7), otherwise the GL is not netted.
- Direct issues (`confirm_stock_issue(... p_require_approval := false)`) are `อนุมัติแล้ว` with `approved_by` NULL; cancel must accept them. There is no separate "return" function: the plan's "same method the return flow uses" is `adjust_stock` increase (inserts an `adjustment` lot).
- Role set for approve/reject is admin, management, store, purchasing; plan says same roles for cancel: consistent.
- `stock_issues` has no `created_by` (uses `issued_by`/`requested_by`); it is not on the Task 4 delete-guard list, so no change there, but Task 2's audit trigger records `auth.uid()` anyway.
- `IssueList.jsx` L425 skips only `ไม่อนุมัติ` in totals: add `ยกเลิก` (already item 10 in section A).

**G2. Task 9, facts from `AssetManagementPage.jsx` and `asset_depreciation_postings`.**
- Posting flow: JV inserted `รอดำเนินการ` (`reference_type='ADJ'`, `reference_id` NULL), lines inserted, `asset_depreciation_postings` row (`journal_entry_id` set), then JV approved. Rollbacks (L553-557) delete lines and JV directly. The code comment at L545 says an approved JV's lines cannot be deleted "by trigger"; that comment is stale: the live trigger is a no-op in dev, load and preview dumps and in migration 016 itself.
- "ยกเลิกงวด" (L1235-1242) only sets the posting `status='cancelled'`. The approved depreciation JV (5240-01 / 1590-01) stays in the ledger, and re-posting the period creates a second JV: depreciation is double counted in the GL. This is an existing money bug, independent of the plan; the planned `cancel_asset_depreciation_posting` fixes it (use `journal_entry_id` on the posting row, void via `sales_billing_void_journal`, approve the reversal).
- `asset_depreciation_postings` is period-level (`period_start`, `period_end`, `asset_count`); it has no per-asset link. The plan's `document_links('ASSET')` rule "asset_depreciation_postings (not cancelled)" cannot be answered per asset. Options: block deleting an asset when any non-cancelled posting has `period_end >= asset.purchase_date` (conservative), or add a per-asset posting-lines table (larger change). Default recommendation: the conservative date rule.
- `company_assets` has no journal column; its purchase JV belongs to the source expense (`source_expense_id`), already in the plan's mapping.
- RET/LABOR/FLEET/SITE un-post already exists (`unpost_module_jvs`, hard delete; see E2). Task 9 only needs the UI routing and the bypass.
- Asset "จำหน่าย" (dispose) is a status update with no journal; the plan lists disposal journals as out of scope: unchanged.
