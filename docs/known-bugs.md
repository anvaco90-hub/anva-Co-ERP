# Known open bugs and follow-ups

Last updated: 2026-12-09 (money-path audit added). Move an item to "Closed" when it is fixed. Data in the live DB is mock; check flows, not real-world follow-ups.

## Blockers before deploy

| # | Item | Detail | Needs |
|---|------|--------|-------|
| B1 | Anonymous DB access | Audit 2026-12-07 (`supabase/tests/permissions_audit.sql`): `anon` held all table privileges and many `true` policies. Migrations 080 (49 tables) and 081 (`profiles`, signups off) were run. Not re-audited: the remaining tables, `anon` execute on functions, Storage, and 5 `security definer` helpers without a role check. | Owner says when. Fix: revoke `anon` on tables and functions in `public`, set default privileges, add a check script. Do not run before the owner asks. |

## Open bugs

| # | Where | Problem | Impact | Suggested fix |
|---|-------|---------|--------|---------------|
| O1 | `src/pages/purchasing/PODetail.jsx` (load) | Opening a PO whose item `unit_price` is 0 writes a corrected `unit_price` / `total_amount` to the DB. A read changes data, and it is skipped for roles without write access. | Data changes on view; other pages read the stored value. | Compute the fallback price in the load path only, or fix it once on save. Check GR and AP readers first. |
| O2 | GR VAT (accounting) | No input VAT tax record for RI2026-0001/0002/0004/0003, and stock cost still includes VAT. These rows may be gone after the 2026-12-09 reset. | VAT and stock valuation figures. | Re-check after the reset; if the rows are gone, close it. |
| O3 | `src/pages/hr/HRDashboard.jsx` | The merge on 2026-12-09 kept our permission model and dropped the other branch's role switcher (Admin HR / Manager / Employee) and the Self-Service tab. | Employees lose the self-service view. | Owner confirms whether Self-Service was meant to stay. |
| O4 | `src/pages/accounting/*` (merge) | Merge kept removal of legacy approve/pay buttons, bulk status change, discount field and editable doc number (our branch removed them on purpose). | None if intended. | Owner confirms. |

## Performance and cleanup (low)

| # | Where | Problem |
|---|-------|---------|
| P1 | `src/pages/purchasing/PRForm.jsx` | Loads the whole `quotations` table on every mount and on every `params` change. Move to a mount-only effect or load on open. |
| P2 | `src/lib/documentChainData.js` | `fetchAll` of `inventory_items` on every PR/PO view that has a QT. Cache it; an id-only filter is not safe because stock check also matches by name. |
| P3 | `src/lib/documentChainData.js` | No-QT branch queries `purchase_orders` by `pr_id`, which `PRDetail` already has. Pass `pos` in. |
| P4 | `src/pages/purchasing/PRForm.jsx` | BOQ lookup and `fetchQuotationLinkedDocs` run one after the other; run them with `Promise.all`. Shortfall is computed twice on QT load. |
| P5 | `src/lib/salesBilling.js` `fetchQuotationLinkedDocs` | Item queries are sequential. |
| P6 | `src/pages/purchasing/PRForm.jsx` | Toast wording when saving the QT link fails is imprecise. |
| P7 | `src/lib/salesFlowUtils.js` `computeQuotationWorkflow`, `src/lib/purchasingFlow.js` | Dead fields (`step4*`, `latestPR`, `latestPO` and others) left from the old chart. |

## Design debt (needs a migration or backfill)

| # | Item | Why it is open |
|---|------|----------------|
| D1 | QT to PR/PO link is saved in two steps (PR RPC, then a link update). | An atomic link needs an RPC change (new migration, next free number is 102). |
| D2 | QT to PR/PO is also matched by `notes ilike` and PR id (`buildQuotationPrQuerySpecs`, `buildQuotationPoQuerySpecs`). | Dropping the notes match needs a backfill of `quotation_id` on old rows. |
| D3 | Rows in `accounts_payable` written by the old payment code may still have `remaining_amount` above `total_debt`. | Fixed in code on 2026-12-09; old rows are not repaired. The reset on 2026-12-09 probably removed them. |
| D4 | Supabase Storage attachments were not deleted by the reset. | Delete by hand in the Storage page if wanted. |

## Money-path audit 2026-12-09

Read-only audit, then client-side fixes (see Closed). Open items:

| # | Where | Problem | Next step |
|---|-------|---------|-----------|
| M1 | `PaymentActionModal.jsx` (PO/AP payment) | Paid-so-far is re-read before posting, but there is no row lock. Two users saving in the same instant can still pay twice. | New RPC like `pay_expense` (lock row, sum `payment_transactions`). Needs migration 102 and owner approval before any DB write. |
| M2 | `generate_journal_entry_no` | Max + 1 is not atomic; a same-instant clash is rejected by the unique `entry_no` (no double posting). Random number is the fallback if the RPC fails. | Use a sequence table like `next_monthly_doc_no` if clashes show up. |
| M3 | `pay_expense`, `pay_payment_preparation`, receipts, `confirm_stock_issue`, `_finalize_stock_issue_posting` | JVs from RPCs are left 'รอดำเนินการ' (the stock helper inserts 'อนุมัติแล้ว' inside one transaction, which is safe). Assumed to be an approval workflow. | Owner confirms the pending JVs are approved somewhere. |

Intended, do not flag: input VAT is booked for an expense even without a vendor tax invoice number (owner confirmed 2026-12-09).

Not audited: full body of `confirm_goods_receipt` / `create_purchase_order`, `salesBilling.js`, `salesDocumentsApi.js`, `tax.js`, `purchasingPricing.js`, project budget. Payroll is separate from accounting by design.

## Not verified in a browser with real writes

Save PR from QT, link a PR to a QT by editing it, the "no PR" warning on PO save, paying a partly received PO, PO save with a new typed vendor. The browser checks on 2026-12-09 blocked all writes.

Also not run since the money-path fixes (unit tests and build pass): PO/AP payment and receive-payment, depreciation posting, employee-advance reimbursement, legacy BL credit note, and the failure paths of each (insert fails, rollback works). Check that each JV ends 'อนุมัติแล้ว' and numbers look like `PAY2026120001`.

## Closed

| Item | Closed |
|------|--------|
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
