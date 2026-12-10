# Atomic PO/AP disbursement RPC (`pay_po_ap`)

Status: draft, waiting for approval. Closes the code-review finding on `PaymentActionModal.jsx` (claim written before the payment exists).

## Intent and why

Paying a PO or an AP row from `PaymentActionModal` is about ten separate writes from the browser. M1 added a compare-and-set "claim" of the paid total at the start and gives it back in the `catch`. If the tab closes, the network drops, or the page navigates away between the claim and `paymentSaved = true`, the `catch` never runs. The document then shows more paid than was paid, with no payment row and no JV, and it cannot be paid again.

Goal: the whole disbursement is one database transaction. It either fully happens or does not happen at all.

## Goals

- One RPC `public.pay_po_ap(...)` does everything the disburse branch does today, in one transaction: re-check the paid total, claim it, issue the PV number and JV number, create the JV with balanced lines, create the `payment_transactions` row, approve the JV, write the WHT row into `tax_records`, update the PO or AP paid fields and the AP rows of a PO.
- Concurrency: two payers in the same instant cannot both pay the same balance (row lock instead of the client compare-and-set).
- `PaymentActionModal` calls the RPC once for `type === 'disburse'` with `docType` `PO` or `AP`, and keeps only: form validation, slip upload, and the success/error UI.

## Non-goals

- The receive branch (`type === 'receive'`, INV/quotation) stays as it is. It has no claim and no M1 window.
- No move of the WHT and deposit rules (`computePoPaymentAccountingPlan` in `src/lib/poPaymentAccounting.js`) into SQL. See the decision below.
- No change to `pay_expense`, `pay_payment_preparation` or other pay RPCs.
- No data backfill of old payments.

## Anti-goals (a failure even if it works)

- A JV that does not balance, or an approved JV without lines.
- A second way to pay that skips the role check (`can_write('purchasing')`).
- Dropping a column the current insert writes (`payment_transactions` columns must keep their meaning).

## Decision (made by the user)

The accounting numbers (WHT amount, WHT base, WHT rate and form type, deposit to clear, pre-receipt deposit flag) are computed by the browser as today and sent to the RPC. The RPC validates and stores; it does not recompute the tax rules.

Trade-off accepted: the database trusts the WHT numbers the browser sends, within the checks below. The tax rules are not duplicated in SQL.

## Approaches considered

1. Recompute everything in SQL. Strongest, but it moves `detectWhtFormType` and the plan rules into SQL, and doubles the places where tax rules live. Rejected: much larger, high risk of drifting from the JS rules.
2. Validate and store what the browser sends (chosen). Smallest change that removes the M1 window.
3. Keep client steps, only reorder (claim after the payment row). Rejected by the user's scope answer: it narrows the window but does not remove it.

## Design

### Signature

`public.pay_po_ap(p_doc_type text, p_doc_id uuid, p_amount numeric, p_pay_date date, p_expected_paid numeric, p_payload jsonb) returns jsonb`

`security definer`, `set search_path = public`. Execute granted to `authenticated` and `service_role`; revoked from `public` and `anon`.

`p_payload` carries the fields that are only stored: payment method and bank fields, cheque fields, cash fields, slip reference, attachment url and name, vendor bank snapshot, vendor/contact/project ids, notes, `transfer_fee`, `stage`, WHT numbers, `deposit_to_clear`, `is_pre_receipt_deposit`, account codes (cash/bank account code, and the role codes for AP trade, advance deposit and WHT payable), and the WHT tax record data (vendor name, vendor tax id, tax type). One jsonb keeps the signature stable when a field is added.

Returns `{ voucher_no, jv_no, jv_id, payment_id, remaining, stage }`.

### Steps inside the function

1. `can_write('purchasing')` or raise.
2. `p_doc_type` in (`PO`, `AP`); `p_amount > 0`.
3. Lock the document row `for update` (`purchase_orders` or `accounts_payable`). Not found: raise.
4. Paid total in the row must equal `p_expected_paid` (within 0.005), else raise "paid total changed". This replaces the client re-read and the compare-and-set.
5. Outstanding check: `p_amount` must not exceed the outstanding balance (PO: order total minus paid; AP: `total_debt` minus paid), with the same 0.05 tolerance the form uses. Overpay raises.
6. Document must not be cancelled.
7. Resolve account ids from `chart_of_accounts` by the codes in the payload. Any missing account raises, naming the code (same message intent as today's "ไม่พบบัญชีในผังบัญชี").
8. PV number: `next_monthly_doc_no('PV', p_pay_date)`. JV number: `generate_journal_entry_no(p_pay_date, 'PAY')`.
9. Insert the JV header with `accounting_status = 'รออนุมัติ'`, then the lines (same lines as `handleSubmit`: Dr 1170-01 or AP trade for amount + WHT + deposit to clear, Dr bank fee, Cr advance deposit when clearing, Cr WHT payable, Cr bank/cash for amount + fee).
10. Check the lines balance (sum debit = sum credit within 0.005) and debit total > 0, else raise.
11. Insert `payment_transactions` with the same columns the client writes today. Insert errors are errors; no column-dropping retry loop.
12. Approve the JV (`accounting_status = 'อนุมัติแล้ว'`) after the lines and the payment row exist.
13. If WHT amount > 0: insert the `tax_records` row exactly as `recordPoPaymentWhtTax` does (`status` 'รอยื่นภาษี', `journal_entry_id` set). Contact resolution (`ensureContactIdForEntity`) stays in the browser; the browser sends `contact_id` (it already has it for most vendors). If it has none, the row is written with `vendor_id` as today's fallback.
14. Update the document:
    - PO: `deposit_paid_amount`, `remaining_amount`, `payment_status` ('ชำระครบแล้ว' when remaining <= 0.05, else 'จ่ายมัดจำแล้ว'), `updated_at`; then every `accounts_payable` row of the PO gets `paid_amount` and the balance from its own `total_debt` (same rule as `computeApBalance`).
    - AP: `paid_amount`, `remaining_amount`, `status` ('paid' or 'partial'), `updated_at`.

Any raise rolls everything back, including the claim. Nothing can stay half done.

### Client change (`PaymentActionModal.jsx`)

For `type === 'disburse'` and `docType` PO or AP: after the slip upload, build `p_payload` from the existing state and `accountingPlan`, call `supabase.rpc('pay_po_ap', ...)`, then `onSuccess` and `onClose`. Remove, for that branch only: `claimPaidAmount` use, the client JV insert and lines, the `payment_transactions` retry loop, the JV approval, the `recordPoPaymentWhtTax` call, the PO/AP update and `syncPoApPayment` call, and the claim rollback in the `catch`. The receive branch code stays. The uploaded slip is not rolled back if the RPC fails (an orphan file, harmless).

`claimPaidAmount`, `recordPoPaymentWhtTax` and `syncPoApPayment` are deleted from `poPaymentAccounting.js` only if no other caller remains (grep first).

### Errors

Errors from the RPC are shown as they are in the modal. All of them mean "nothing was saved", so the message must say so.

## Constraints

- Applied migrations are never edited. This is `133_pay_po_ap.sql`, idempotent (`create or replace`), no table changes expected. Check live columns of `payment_transactions` and `tax_records` before writing (the live schema is the source, not older migration files).
- Supabase project `uvtwigedoqnjevamcvre` only. The user runs the SQL in the SQL Editor. After it runs, reload the PostgREST schema.
- No `USING (true)` policies; no new table.

## Tests

- SQL rollback test (`do $$ ... raise exception 'RESULT: ...'`) run by the user: full pay of a PO; partial then closing payment; overpay is refused; a stale `p_expected_paid` is refused; unbalanced lines are refused (no JV, no payment row, paid total unchanged); WHT payment writes a `tax_records` row.
- Node test for the new request builder (pure function that turns modal state and `accountingPlan` into the RPC arguments): amount, WHT, deposit clearing, pre-receipt deposit, cheque and cash fields.
- Browser check on QA-TEST data only, each write approved by the user: pay PO2026-0004 (฿10.70) in part, then close it; check JV approved, PO and AP updated, one `payment_transactions` row per payment.

## Left to the builder

- Exact keys of `p_payload` and the exact `payment_transactions` columns (read the live table).
- Whether the request builder lives in `src/lib/poPaymentAccounting.js` or a new small file next to it.
- Rounding helper naming in SQL.

## Known limits

- The database trusts the WHT numbers sent by the browser. A client with write access to purchasing can send wrong WHT numbers. The balance, overpay, lock and role checks still hold.
- Slip upload is outside the transaction.
