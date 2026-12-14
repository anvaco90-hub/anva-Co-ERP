# Known open bugs and follow-ups

Last updated: 2026-12-14 (O1-O4, P1-P7, M1, M2, M3, M4, M6, M7, M8, M5, M11, M12, M13, D1-PR, P2 revised, 132, 133, 134, 135, D1 closed). Move an item to "Closed" when it is fixed. Next free migration number is 136. Data in the live DB is mock; check flows, not real-world follow-ups.

## Blockers before deploy

| # | Item | Detail | Needs |
|---|------|--------|-------|
| B1 | Anonymous DB access | Audit 2026-12-07 (`supabase/tests/permissions_audit.sql`): `anon` held all table privileges and many `true` policies. Migrations 080 (49 tables) and 081 (`profiles`, signups off) were run. Not re-audited: the remaining tables, `anon` execute on functions, Storage, and 5 `security definer` helpers without a role check. | Owner says when. Fix: revoke `anon` on tables and functions in `public`, set default privileges, add a check script. Do not run before the owner asks. |

## Open bugs

| # | Where | Problem | Impact | Suggested fix |
|---|-------|---------|--------|---------------|

## Performance and cleanup (low)

| # | Where | Problem |
|---|-------|---------|

## Design debt (needs a migration or backfill)

| # | Item | Why it is open |
|---|------|----------------|
| D2 | QT to PR/PO is also matched by `notes ilike` and PR id (`buildQuotationPrQuerySpecs`, `buildQuotationPoQuerySpecs`). | Dropping the notes match needs a backfill of `quotation_id` on old rows. Checked 2026-12-10: still open. `notes.ilike` is still in `buildQuotationPrQuerySpecs` / `buildQuotationPoQuerySpecs` (`salesFlowUtils.js`). Needs a DB check of PR/PO rows with `quotation_id` null before the notes match can go. |
| D3 | Rows in `accounts_payable` written by the old payment code may still have `remaining_amount` above `total_debt`. | Fixed in code on 2026-12-09; old rows are not repaired. The reset on 2026-12-09 probably removed them. Checked 2026-12-10: DB not queried. Run: `select ap_no, total_debt, remaining_amount from accounts_payable where remaining_amount > total_debt + 0.01 and status <> 'cancelled';` and close this if it returns no rows. |
| D4 | Supabase Storage attachments were not deleted by the reset. | Delete by hand in the Storage page if wanted. Checked 2026-12-10: still open, by hand only (Storage page); nothing in code can do it. |

## Money-path audit 2026-12-09

Read-only audit, then client-side fixes (see Closed). Open items:

| # | Where | Problem | Next step |
|---|-------|---------|-----------|


Intended, do not flag: input VAT is booked for an expense even without a vendor tax invoice number (owner confirmed 2026-12-09).

Audited with no money bug found: `tax.js`, `salesBilling.js`, `salesFlowUtils.js` invoice payload, `create_purchase_order` (031: totals from items, VAT added elsewhere). Not audited: `confirm_goods_receipt` live body beyond 042, project budget details. Payroll is separate from accounting by design.

## Not verified in a browser with real writes

Save PR from QT, link a PR to a QT by editing it, the "no PR" warning on PO save, paying a partly received PO, PO save with a new typed vendor. The browser checks on 2026-12-09 blocked all writes.

Also not run since the money-path fixes (unit tests and build pass): direct stock-in, goods receipt guard, installment billing and plan save, PO/AP payment and receive-payment, depreciation posting, employee-advance reimbursement, legacy BL credit note, and the failure paths of each (insert fails, rollback works). Check that each JV ends 'อนุมัติแล้ว' and numbers look like `PAY2026120001`.

## Closed

| Item | Closed |
|------|--------|
| D1 QT to PO link was saved in two steps (PO RPC, then `applyExtraFields` UPDATE), and a direct PO was inserted by the browser with item insert errors ignored. Migration 135 `save_purchase_order(p_po_id, p_pr_id, p_project_id, p_vendor_id, p_items, p_extra)` saves it all in one transaction: edit calls `update_purchase_order`, PR-linked create calls `create_purchase_order`, a direct PO is created inside the function (`next_doc_no('PO')`, item checks like `update_purchase_order`). The 30 extra fields are read with `jsonb_populate_record` on `purchase_orders`, so a missing key clears the column, same as the old UPDATE. `POForm.jsx` calls only this RPC; `applyExtraFields`, the direct inserts and the column-stripping fallback are gone. PR side was closed earlier by migration 131. SQL checks (rollback) `supabase/tests/135_save_purchase_order_checks.sql` passed 4 of 4 on the live DB (direct PO, edit, empty items refused, bad quantity leaves no PO). Browser with all writes mocked: direct PO, edit of paid PO2026-0006 (qty 100 to 110) and create from PR2026-0001 each sent one `POST rpc/save_purchase_order` with the right arguments (QT link and customer included). NOT exercised: a real write through the page, creating from a PR on the live DB (the SQL checks do not call `create_purchase_order`), editing a PO below the received quantity. The AP sync after editing a paid PO is still a separate browser `PATCH accounts_payable`, outside the transaction | 2026-12-14 |
| M1 PO/AP payment race: migration 133 `pay_po_ap` replaces the client compare-and-set (and its closed-tab window). One transaction locks the document row, checks the paid total the page saw, issues PV/JV numbers, writes the JV and lines, the `payment_transactions` row and the WHT `tax_records` row, approves the JV, and updates the PO / AP rows; `PaymentActionModal` calls it for PO and AP (`buildPayPoApRequest`). SQL test (rollback) passed 10 of 11 cases on the live DB; case 2 failed only because `trg_sync_po_to_ap` resets AP `total_debt` to the value received on every PO update (the old code behaved the same), the test was changed. Browser: PO2026-0004 paid in two parts (5.35 then 5.35), one `POST rpc/pay_po_ap` each, no console error. Browser, later round (QA-TEST, each payment one `POST rpc/pay_po_ap` returning 200, no console error): pre-receipt deposit PO2026-0007 (฿321 of ฿1,070, JV Dr 1170-01 / Cr 1110-02), cheque instalment PO2026-0006 (฿535, `cheque_no` stored), cash payment closing PO2026-0006 (฿535, `cash_voucher_no` and `cash_source_account` stored), then goods receipt of PO2026-0007 after the deposit and payment of the remaining ฿749. Live DB checked by query: all 5 JVs of these POs are approved with debit = credit and a method label in the text; `payment_transactions` rows carry the stage, channel, cheque / cash fields and the JV id; for PO2026-0007 accounts 1170-01 and 2110-01 both net to 0.00 (the RI journal clears the deposit, the final payment does not clear it twice). NOT exercised: AP-only document in the browser, two payers at the same instant. `payment_channel` stores the bank code for a transfer but the words เช็ค / เงินสด for the other methods, and `cheque_bank` stores the bank code; the old code wrote the same values, so it was left. The receive branch (AR, INV) lost its disburse-only code and was not re-tested in the browser. Removed `claimPaidAmount`, `syncPoApPayment`, `recordPoPaymentWhtTax` and their tests. Code review fixes in 134 (JV text keeps the method label, a WHT payment is refused when the payee contact cannot be resolved; the browser resolves it first); SQL checks in `supabase/tests/134_pay_po_ap_checks.sql` passed 13 of 13; browser: PO2026-0005 (฿1,040, WHT 3%) paid in full, one `PATCH contacts` and one `POST rpc/pay_po_ap`, `tax_records` row correct (WHT_3, base 1,000, 30, contact set). Accepted limits: the database trusts the WHT / deposit numbers the browser sends (only non-negative and balanced checks); the slip file key is lost when the user also types a slip reference (`payment_transactions` has no attachment columns); an uploaded slip stays in storage when the RPC rejects the payment | 2026-12-10 |
| M5 `create_billing_note` DB check: migration 128 refuses a BL (with quotation_id) whose subtotal or VAT is negative or whose subtotal + VAT differs from the total by more than 0.01. Tested by rollback SQL (mismatch and negative refused, a consistent BL created) | 2026-12-10 |
| M4 `confirm_goods_receipt` DB guard: migration 127 locks the PO row and refuses a cancelled PO, a line not on the PO, and received + this receipt above the ordered quantity. Tested by rollback SQL (4 refusals, no receipt created); the normal receive path was not re-run after 127 | 2026-12-10 |
| M11 PO cancel with reversal and PO/AP payment cancel: migrations 102 (cancel_po_payment, patched cancel_purchase_order), 103 (goods_receipts.accounting_status), 104 (reset qty_received on cancel); run on the live DB and tested in the browser on QA-TEST data. Follow-ups 124 (cancelled AP rows carry zero balance) and 125 (a PO with a filed input VAT month cannot be cancelled) | 2026-12-10 |
| M12 PO edit after receipt: migration 126 locks vendor, tax_type, vat_rate and wht_rate once a live goods receipt exists (quantity edits stay allowed, price and name are already locked by `update_purchase_order`); the PO form disables the VAT and WHT selects. Trigger tested by SQL; form checked read-only in the browser | 2026-12-10 |
| M13 BOQ unit cost: total material cost is now divided by the real BOQ quantity when > 0 (`purchasingPricing.js`), with a test | 2026-12-10 |
| M8 `ensureGrnAccountingAndAp` (client second writer of `accounts_payable`, JV and INPUT_VAT) removed with its helpers and 6 tests. `confirm_goods_receipt` already posts all three through `post_goods_receipt_accounting_and_ap` in one transaction. It also had a real bug: it counted cancelled payments, so after the DB set paid correctly it wrote the cancelled amount back. Not run in a browser or against the DB after the change | 2026-12-10 |
| M2 `generate_journal_entry_no` is atomic: migration 129 bumps a per-prefix-per-month counter row (`journal_no_sequences`) with one upsert, never below the highest existing `entry_no`. Checked in SQL (consecutive numbers, new month restarts at 0001, rolled back). Two simultaneous sessions and a posting through the web were not run | 2026-12-10 |
| M7 `ReceiptsList.jsx` direct stock-in posts no JV: owner decided to keep it (intended). The success message already says "เพิ่มสต็อกเท่านั้น ไม่ได้ลงบัญชี". Effect to remember: stock value can exceed the 1140-01 balance by the sum of direct stock-ins. No code change | 2026-12-10 |
| M3 Payment and receipt JVs: migration 130 makes `pay_expense`, `pay_payment_preparation`, `create_tax_receipt` and `create_cash_tax_receipt` approve their own JV after the lines are in (confirm_stock_issue already did; EXP JV from `expense_post_journal` still goes through manual approval). Checked on the web for `pay_expense` only (EXP2026120004, PV2026120004: JV2026120021 came out 'อนุมัติแล้ว', cancelling the payment made a reversing JV2026120022 which is still 'รอดำเนินการ' as before). The other 3 functions were patched (no error from 130) but not run. Old pending JVs were not backfilled | 2026-12-10 |
| M6 Project budget: owner kept VAT inside PO and EXP totals. `poPaidTotal` removed (read a `purchase_orders.paid_amount` column that does not exist; nothing used it). Double count fixed with the owner's rule 3: PO cost counts in full, and a store issue or return counts only for items that are not on an active PO of this project (`purchase_order_items.item_id`, set at first receipt; `ProjectDetail.jsx` embeds it in the PO query). Test added. Limits: an item bought on a project PO and also issued from older stock is not counted at all; the "เบิก / คืน / สุทธิ" line on the project page now shows only the counted part. Not opened in a browser | 2026-12-10 |
| O1 `PODetail.jsx` no longer writes a corrected `unit_price` / `total_amount` when a PO is opened; the fallback price is computed in memory only (GR already computes its own fallback cost; `POForm` always saves real prices) | 2026-12-10 |
| O2 GR VAT: checked in the DB. RI2026-0001 (live) has its INPUT_VAT row; RI2026-0002 and RI2026-0003 are cancelled receipts (no tax row expected); RI2026-0004 is gone after the reset | 2026-12-10 |
| O3 HR Self-Service tab: owner says leave requests and LINE notification already exist elsewhere, so the dropped tab is accepted. Nothing changed | 2026-12-10 |
| O4 Accounting merge: treated as intended (owner delegated the call). Facts: the doc-number field on `ExpensesPage` is still there (empty = auto number) and the GL approve button is still there; no discount field or bulk status change was found in `ExpensesPage`. Not diffed button by button across the 30 changed files | 2026-12-10 |
| P1 `PRForm.jsx`: projects / customers / vendors / quotations lists load once per mount, not on every `params` change (the ?project= preset is read at mount) | 2026-12-10 |
| P2 `documentChainData.js`: loads of the stock list that overlap share one read (the chain loads twice when a page opens); the read is dropped when it settles. The first version kept a 20 s cache, which could show old stock right after a receipt, issue or adjust on another page (code review 2026-12-10), so it was removed. Test: `tests/documentChainInventory.test.js` | 2026-12-10 |
| P3 `documentChainData.js`: `loadDocumentChain` takes `knownPos`; `PRDetail` passes its POs so the no-QT branch no longer queries `purchase_orders` (test added) | 2026-12-10 |
| P4 `PRForm.jsx`: BOQ lookup and `fetchQuotationLinkedDocs` run together. The shortfall is still computed twice in memory (cheap, left as is) | 2026-12-10 |
| P5 `salesBilling.js` `fetchQuotationLinkedDocs`: PR items, PO items, issue items and tax receipts are read in parallel | 2026-12-10 |
| P6 `PRForm.jsx`: the toast now says what failed (extra data save error shown as is, or the missing `quotation_id` column) | 2026-12-10 |
| P7 Unused return fields removed from `computeQuotationWorkflow` (isApproved, canOpenPr, activeInvoices, latestPR, latestPO, hasCreditNote, totalBilled, totalPaid) and `computeProcurementFlow` (hasPr, prNo, prId, totalOrdered, totalReceived, isFullyReceived, isPartialReceived, grnCount, hasActivePo, someReceived); the `grns` argument is gone (PODetail still passes it, ignored) | 2026-12-10 |
| Stock lots posted twice and issue/adjust without a journal (client helpers deleted; DB RPCs own lots and journals; migration 091) | 2026-12-08 |
| GR journals skipped when `1140-01` was missing (migration 082, 083) | 2026-12-07 |
| AP `remaining_amount` above `total_debt` after paying a partly received PO (`syncPoApPayment`) | 2026-12-09 |
| Failed new-vendor insert silently used `vendors[0]` on PO save (`resolveTypedVendor`) | 2026-12-09 |
| Duplicate auto vendor code `VEND-xxxx` failed PO save; now retried with a new code | 2026-12-09 |
| `src/pages/store/IssueList.jsx`: `filtered` was undeclared and the sort option did nothing | 2026-12-09 |
| PO detail loaded the document chain twice | 2026-12-09 |
| JV rollback blocked by the approved-lines trigger: JV is now created pending and approved last in `PaymentActionModal`, `AssetManagementPage` (depreciation), `ExpensesPage` (reimbursement), `creditNoteAccounting` (legacy BL CN) | 2026-12-09 |
| PO paid-total update failure and WHT `tax_records` insert failure were silent; now a toast says the payment is saved (do not pay again) | 2026-12-09 |
| PO/AP payment used a stale `alreadyPaid` prop; now re-read before posting (lock still open, see M1) | 2026-12-09 |
| Random 4-digit JV/voucher numbers (`PAY`, `RC`, `PV-REIMB`, `DEP`) clashed often; now DB-generated (`src/lib/journalNo.js`) | 2026-12-09 |
| Legacy BL credit note: `credit_notes` insert errors were swallowed and there was no cap; CN row is now inserted first and required, capped by BL total minus active CNs | 2026-12-09 |
| Direct stock-in lost update: now reads fresh stock and updates with a compare-and-set; on a changed qty the new lot is deleted and the save is refused (`ReceiptsList.jsx`) | 2026-12-09 |
| Goods receipt over-receipt and cancelled PO: client reads fresh PO status and remaining qty before the RPC and refuses; fully received lines are skipped and capped (`goodsReceiptAccounting.js`, `goodsReceiptUtils.js`; DB side still open, M4) | 2026-12-09 |
| Billing note from an installment with inconsistent amounts: refused unless total > 0 and subtotal + VAT = total within 0.01 (`createBillingForInstallment`; DB side still open, M5) | 2026-12-09 |
| Fractional quotation quantity was raised to 1 by `Math.max(1, qty)` in `buildPurchaseItemsFromQuotation`; now kept | 2026-12-09 |
| `saveInstallmentPlan` deleted old rows before inserting; on insert failure the old rows are now restored | 2026-12-09 |
| PO cancel (`PODetail`, `PurchasingHub`) and delete (`PurchasingHub`) fell back to a direct table write on ANY RPC error; now only when the RPC is missing (`isRpcMissing`, `src/lib/rpcErrors.js`), other errors are shown | 2026-12-09 |
