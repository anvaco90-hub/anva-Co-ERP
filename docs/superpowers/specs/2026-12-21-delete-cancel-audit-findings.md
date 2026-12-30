# Delete / Cancel Audit Findings (2026-12-21)

Companion to `2026-12-21-delete-cancel-policy-design.md` and the plan `docs/superpowers/plans/2026-12-21-delete-cancel-policy.md`. This file keeps the evidence behind the design so a new session does not have to rediscover it.

## How to read this

- Method: four read-only subagents read `src/`, `supabase/migrations/` and `dev_schema.sql` (a dump of the dev DB dated 2026-12-15). Nothing was run in a browser or against a database.
- `DS:NNNN` = line in `dev_schema.sql`. Treat line numbers as approximate: the dump predates migrations 150-156.
- Migrations 149-156 were skimmed by heading only: they change columns/constraints (149, 152, 156), add `tax_filings` (150-151), change `pay_expense` (153), add `boq_item_presets` (154), and change `module_write_roles` plus expense read policies (155). None changes FK actions, delete triggers or delete policies of the tables below. The effect of 155 on write roles was not compared per table.
- Production and preview were not inspected. `prod_schema.sql` is very old and unusable as evidence.
- UNVERIFIED marks anything not confirmed from code or schema.

## 1. Roles behind `can_write(...)` (DS:555-568, 2549-2570)

projects = management; quotations = management, accounting, purchasing, store; sales_docs = management, accounting; purchasing = management, accounting, purchasing, store; stock_issue = purchasing, store; stock_master = store; expenses = management, accounting, purchasing; accounting = management, accounting; hr = management; shared = management, accounting, purchasing, store. `admin` is added to all. Almost every `*_080_write` policy is `FOR ALL TO authenticated USING can_write(X)`, so DELETE is covered and is role-scoped, never `USING (true)`.

## 2. Cross-cutting findings

1. **No UI can delete or reverse a journal entry.** `JournalEntriesPage.jsx` has only "approve" (~L94-118, button ~L462-471) and "create manual JV" (~L975-1030).
2. **Approved journals are not protected at DB level.** `prevent_modifying_approved_journal_lines` (DS ~4011-4026) is a no-op (`null; return old`) since migration 016 overwrote the original. Stale code comments (`ExpensesPage.jsx` ~L290, `receivePayment.js` ~L188) still claim a trigger blocks this. `journal_entries` has no DELETE trigger; its only trigger is `trg_verify_journal_balance` BEFORE UPDATE of status (only checks when moving to approved). RLS `can_write('shared')` lets management, accounting, purchasing, store and admin update or delete journals and lines through the API.
3. **FKs that block deleting a journal:** `stock_adjustments.journal_entry_id` (DS:8259), `stock_issues.journal_entry_id` (DS:8289), `goods_receipts.journal_entry_id` (DS:7979), `payroll_entries.journal_entry_id` (DS:8074) are NO ACTION. Migration 043 meant `ON DELETE SET NULL` but the columns already existed from 004/005, so `add column if not exists` skipped it (inference). **Keep NO ACTION; it protects the ledger.** `expenses`, `credit_notes`, `payment_transactions`, `tax_receipts`, `tax_records` use SET NULL, so a journal delete succeeds and leaves them without a ledger entry.
4. **Indirect reversal exists only via source documents**, all through `sales_billing_void_journal` (DS:4144): pending journal becomes `ยกเลิก`; approved journal gets a NEW reversing journal (same `reference_type/reference_id`, debit and credit swapped) left in `รอดำเนินการ`; linked `tax_records` become `ยกเลิก`.
5. **Journal statuses:** `รอดำเนินการ`, `อนุมัติแล้ว`, `ยกเลิก`. Balance trigger (003:166-207; DS:1180) requires lines and debit = credit > 0 on approval. Created pending: ADJ from `adjust_stock`, manual JV, opening-balance JV, EXP JV until first payment, every reversal JV. Auto-approved: ISS (079:93), PAY via `pay_expense` (130), first payment approves the EXP JV (153), `post_module_jvs`.
6. **No period lock** for accounting (no table, no date check). Closest: WHT filed lock (trigger DS:4735-4750), PO input-VAT filing lock (125/126), depreciation "period lock" on asset fields only (066).
7. **Hard-delete paths in code (not user delete buttons):** `unpost_module_jvs` (DS:4925) deletes MANUAL journals whose `source_key` starts `LABOR:`, `RET:`, `FLEET:` or the site-allocation prefix, approved or not, plus their `tax_records`; save-failure rollbacks delete journals at `ExpensesPage.jsx` ~L301, `AssetManagementPage.jsx` ~L555, `receivePayment.js` ~L181/252, `creditNoteAccounting.js` ~L15-17 and ~L455/561. `receivePayment.js` (`executeReceivePayment`) has no importer found (looks dead, UNVERIFIED).
8. **Open (anon) policies:** no `TO` clause and `USING(true)` on `inventory_stock`, `doc_sequences`, `fleet_card_expenses`, `purchase_audit_log`, `retention_guarantees` (DS ~8409, 8758, 8607, 8689, 9179, 8884, 8988, 9183); default privileges grant ALL to anon (DS:10483); only `sales_invoice_items` and `tax_receipt_items` are SELECT-only for anon. Anon can delete per-project stock, reset document sequences, tamper with the PO/PR audit log, delete retention guarantees. This matches the known "anon access open before deploy" item.
9. **Soft references with no FK:** `sales_invoices.quotation_id`, `payment_transactions.document_id` (polymorphic EXP/PO), `tax_records.source_expense_id`, `company_assets.source_expense_id`. Deleting the parent leaves the child dangling.
10. **Destructive cascades:** `credit_notes.invoice_id` ON DELETE CASCADE (DS:7864); project to `inventory_stock`, `project_budget_items`; quotation to items/installments; employee to attendance/leave/history/documents; contact to bank accounts/attachments; expense to items/schedules; retention guarantee to payments.

## 3. Findings per document type

### Sales side
- **Project:** no delete or cancel in the UI (only edit and a status control, `ProjectList.jsx` ~L196-253, `ProjectStatusControl.jsx`). Whether a `cancelled` status value exists was not checked (`STATUS_LABELS`). A raw delete is blocked by NO ACTION FKs from `quotations` (DS:8199), `journal_entries` (DS:8024), `payroll_entries`, `stock_issues`, `stock_adjustments.source_project_id`, `stock_lots.source_project_id`; budget items and `inventory_stock` cascade away silently.
- **Project budget item:** hard delete with only a confirm (`ProjectDetail.jsx` ~L528-544, button ~L972-978); role gate unclear.
- **BOQ:** cancel (`BOQList.jsx` ~L153) and delete (~L159; `BOQDetail.jsx` ~L280). Blocked when a live QT exists (`findLiveBoqQuotation`, `boqToQuotation.js:17-31`, matches `boq_id` or `ref_no`, ignores cancelled QTs). `BOQDetail` delete menu has no role check. Delete cascades `boq_items`, nulls `quotations.boq_id`.
- **Quotation:** two paths. Cancel via `cancel_sales_document` (latest definition `122_bl_partial_receipts.sql:178-383`; roles admin/accounting/management; cascades CN, INV, BL, QT bottom-up; blocked if filed output VAT or legacy payment). **Hard delete has no guard** (`QuotationList.jsx` ~L332-339/L803-811, `QuotationDetail.jsx` ~L395-401/L796-810): no status check, no BL/INV/CN check, no `can()` in the UI. `quotation_items` and `quotation_installments` cascade; `tax_receipts`, `credit_notes`, PR, PO `quotation_id` set to NULL; `delivery_notes.quotation_id` is RESTRICT (even cancelled delivery notes block); BL/INV/CN survive orphaned with their journals. Cancel does not touch delivery notes, direct stock issues from approval, PR/PO or BOQ status.
- **Customer PO:** not a table; three columns on `quotations` (`customer_po_no`, `customer_po_date`, `customer_po_file_url`, migration 025) set by `CustomerPoModal.jsx` (also sets `status='approved'`); no undo button.
- **Installments:** edited through `saveInstallmentPlan` (`salesDocumentsApi.js` ~L364-420); billed installments are frozen. Whether a cancelled BL frees its installment (`billedInstallmentSeqs`) is UNVERIFIED.
- **BL / INV (tax_receipts) / CN:** cancel only, never delete (`SalesDocListPage.jsx` ~L143-153, `SalesDocDetailPage.jsx` ~L208-212). Blocks: paid amount greater than active receipts, or active CN with no receipts (legacy); output VAT filed (`tax_records.status='ยื่นภาษีแล้ว'`), message tells the user to issue a CN. CN cancel refused when its BL is already cancelled (122:233-237). Effects: void journals and OUTPUT_VAT tax rows, recompute BL paid/remaining/status. INV and tax receipt are the same table `tax_receipts`. Receive-payment = creating an INV; cancelling the INV is the undo. Whether payment_transactions/bank movement is touched on INV cancel is UNVERIFIED.
- **Delivery notes:** cancelled by status update (`DeliveryNotesModal.jsx` ~L85-88); no delete.

### Purchasing and payables
- **PR:** delete only (no cancel UI; display code supports `status='cancelled'`, `purchasingFlow.js:57`). List delete is a direct `.delete()` (`PurchasingHub.jsx` ~L343) that bypasses `delete_purchase_requisition` and its audit log; `PRDetail.jsx` ~L116-123 falls back to a direct delete on ANY RPC error. The RPC (DS:2156) refuses when any PO references the PR, whatever its status. A PR whose PO was cancelled after receipt is stuck: the PO cannot be deleted (goods receipt rows remain) so neither can the PR.
- **PO:** cancel and delete. `cancel_purchase_order` (DS:887-969): refuses with an active payment or `deposit_paid_amount > 0`, issued lots, filed input VAT, stock below received; reverses GRs (lots deleted, qty and average cost rolled back, journal voided, input VAT cancelled), zeroes AP, cancels the expense, returns the PR to pending. `delete_purchase_order` (DS:2132-2150) blocks only when a `goods_receipts` row exists. **It does not check payments:** a PO with a deposit paid through `pay_po_ap` can be deleted, leaving `payment_transactions`, its journal, and the AP row (`po_id` set NULL). Whether AP aging counts such orphan AP rows is UNVERIFIED. Trigger `trg_po_delete_expense` cancels the linked expense.
- **GR/RI:** no UI delete or cancel; created by `confirm_goods_receipt`; reversible only by cancelling the whole PO. A separate store-side receive path in `ReceiptsList.jsx` ~L367-373 was not traced.
- **PO/AP payment:** cancel only (`cancel_po_payment`, `PODetail.jsx` ~L1449-1452; roles accounting/management/admin; reason required; refused when WHT is filed). Opening AP balance `AP-OB-*` (`ApAgingPage.jsx` ~L205/490) has no void or delete UI.
- **Payment preparation (PAY):** void only (`PaymentPreparationPage.jsx` ~L391-397, `void_payment_preparation`); a paid preparation reverses payments, journals and WHT with only a reason box (no extra confirm). Unpaid-draft hard delete exists only as save-failure rollback. The remaining body of `pay_payment_preparation` was not read (whether it rejects a cancelled expense is UNVERIFIED).
- **Vendors / contacts:** vendors page edit-only; contacts page can soft-disable (`ContactsPage.jsx` ~L206-226, no open-document check, no client role check).

### Store
- **Inventory item:** delete through `delete_inventory_item_cascade` (069/DS:2107-2125; admin/store only). No check of quantity, receipts, issues or journals. It deletes `stock_issue_items`, `stock_adjustments`, `stock_lots`, `inventory_stock` and the item, and nulls PO/quotation item links, but **leaves `stock_issues` headers and all journals**. A pending issue left with zero lines can still be approved (no journal, status flips). UI: `ItemsMaster.jsx` ~L430-439.
- **Item category:** direct delete, UI-guarded and FK-guarded; low risk. `delete_item_category` and `clear_mock_store_data` RPCs are unused.
- **Stock lots / direct stock-in:** no delete or cancel. "รับเข้าโดยตรง" (`ReceiptsList.jsx` ~L331-385) writes a lot and quantity with no document number and no journal (the UI says so); the only offset is an ADJ write-down, which posts Dr 5110 / Cr 1140 for a stock-in that never posted Dr 1140.
- **ISS (issue):** create, approve, reject only. Approve (`_finalize_stock_issue_posting`, 079:24-105) cuts stock, consumes FIFO lots (`consume_stock_lots_fifo`, which does not record which lots), posts Dr 5110-01 (or 5230-01 for office) / Cr 1140-01 as approved. After approval nothing reverses it. Requester may approve their own issue (no check).
- **ADJ:** create only (`AdjustStock.jsx` ~L340 to `adjust_stock`, 043/071; store/admin). Posts the journal as `รอดำเนินการ`; silently skips the journal if account 1140-01 or 5110-01 is missing or inactive. No undo (the opposite entry was verified to net to zero on dev earlier in this session).

### Expenses and accounting
- **EXP:** cancel only (`cancel_expense`, DS:647-682; admin/accounting/management, purchasing only for PO-linked). Needs no active payment, VAT not filed; blocked while in a pending/approved payment preparation (trigger DS:2191). **PO-linked EXP skips all checks and the journal void** (DS:665-679); intent UNVERIFIED. `set_expense_status` (DS:4471) "revert" on a paid expense cancels all payments then the document in one click. Old-form rows with no AP journal cannot be cancelled, edited or paid.
- **EXP payment:** cancel (`cancel_expense_payment`, DS:705-760): reason required, refused when WHT filed, when an employee advance was reimbursed, or when it came from a paid preparation.
- **WHT:** status cancel only (`WithholdingTaxPage.jsx` ~L183-207); the dialog states the ledger is not changed. Cancelling WHT leaves the payment and journal; `cancel_expense_payment` blocks only on `ยื่นภาษีแล้ว`. Filed WHT rows cannot be deleted (trigger DS:4735).
- **Payroll:** insert only; no update, cancel or delete of `payroll_entries`; no journal or expense (per project memory). Employee delete is blocked only when paid payroll exists this or last year.
- **Assets:** "จำหน่าย" (status only, no journal), hard delete with no check for depreciation postings or source journal (`AssetManagementPage.jsx` ~L957-974), "ยกเลิกงวด" sets the posting `cancelled` (~L1230-1240) but **does not reverse the depreciation journal** (reference type `ADJ`, approved); re-posting is allowed because the lock looks only at non-cancelled postings (~L215), so depreciation doubles.
- **Retention:** delete (`RetentionPage.jsx` ~L105-111) with no posted check; payments cascade; journals (`RET:`) remain; RLS is `USING(true)`.
- **Daily labor / fleet card / site allocation:** delete without a posted check; `LABOR:` / `FLEET:` / site journals remain or become inconsistent with the rows. Fleet is `USING(true)`.
- **Manual and opening-balance JV:** create and approve only; an approved wrong entry cannot be corrected in the UI.
- **Chart of accounts:** no delete; edit form can change `account_code` and `is_active` for system accounts. RPCs look accounts up by hard-coded codes, so a rename or deactivation can silently skip journal posting (UNVERIFIED in a browser).
- **tax_records:** no delete button; VAT rows change only via document voids; `tax_filings` (payroll tax flag) insert/delete by accounting.

## 4. Chains

```
Project > BOQ > QT (+customer PO columns) > installments > BL > INV(tax_receipts) > CN
QT > PR > PO > GR/RI (lots + RI journal + AP)   PO > EXP (auto) > PAY / payment_transactions > WHT
Stock: ISS > ISS journal; ADJ > ADJ journal; direct stock-in > lot only
EXP > company_assets > depreciation journal (type ADJ)
Module journals (MANUAL, source_key LABOR:/RET:/FLEET:/site): post / unpost
```

## 5. FlowAccount behavior (two help pages read; product not tried)

- Source pages: `flowaccount.com/help-center/category/ios/delete-doc`, `.../use-case/edit-document-flowaccount`, `.../flowaccount-setting/locking-period`, `.../financial-close/how-to-use-flowaccount-close-financial`.
- Delete is permanent (no trash) and allowed only in pending statuses. A paid or issued document is first reset to pending. Linked documents are deleted bottom-up (receipt, invoice, quotation; credit note before invoice); deposits and installments must all be deleted first; a goods receipt that became a payment voucher needs the voucher deleted first. A locked period and an existing monthly VAT filing block it until unlocked or deleted. Some documents cannot be deleted from the middle of a numbering sequence. Resetting a source expense cancels the auto-created WHT document.
- Period lock: set a date range and a reason; changing or clearing requires a reason; lock history is kept; blocks opening documents dated in the range, creating monthly VAT and payroll entries there; locked documents show a lock icon and are not editable when reopened. The pages do not say whether delete or cancel are blocked, nor the exact wording of the blocking pop-up. Not available to companies connected through Open API.
- Financial close: pick period and closing date and a profit/loss account, approve to post a closing journal; draft closes do not affect reports; approved closes cannot be cancelled but can be reset and re-approved; closing zeroes income and expense accounts. The pages say nothing about whether pending journals count in statements.

## 6. Not verified

Live dev, preview and production DB state; migrations 150-156 bodies beyond headings; `cancel_po_payment` body after migration 144; `void_payment_preparation` and `pay_payment_preparation` bodies; AP aging behavior for orphan AP rows; behavior of `billedInstallmentSeqs`; which tables have `created_by`; browser behavior of any flow above; FlowAccount behavior beyond the four pages.
