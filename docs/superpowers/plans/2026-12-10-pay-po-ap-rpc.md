# Atomic PO/AP disbursement RPC Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Paying a PO or AP row from `PaymentActionModal` becomes one database transaction (`public.pay_po_ap`), so a closed tab can never leave a paid total with no payment row and no JV.

**Architecture:** The browser keeps computing the accounting plan (`computePoPaymentAccountingPlan`) and sends it with the payment details. A pure function builds the RPC arguments. The RPC locks the document row, validates, writes JV + lines + `payment_transactions` + `tax_records` + document paid fields, and approves the JV, all in one transaction. The receive branch is untouched.

**Tech Stack:** React + Vite, Supabase Postgres RPC (plpgsql, `security definer`), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-10-pay-po-ap-rpc-design.md`

## Global Constraints

- Never commit, push, merge or open PRs. The user does all git. Plan steps end at "list changed files", not at a commit.
- Ask the user before any DB write. The user runs SQL in the SQL Editor. Supabase project is `uvtwigedoqnjevamcvre`; never `nlcqwnarugheqhlbipfr`.
- Next free migration number is 133. Applied migrations are never edited. Migration is idempotent (`create or replace`), one `begin; ... commit;`, ends with `notify pgrst, 'reload schema';`.
- Role check inside the function: `not public.can_write('purchasing')` raises.
- Execute granted to `authenticated, service_role`; revoked from `public, anon`.
- No `USING (true)` policy; no new table.
- Journal entries must balance. JV is created `'รออนุมัติ'` and approved (`'อนุมัติแล้ว'`) only after lines and the payment row exist.
- Overpay and "fully paid" tolerance is `0.05`; paid-total comparison tolerance is `0.005` (the values the modal uses today).
- Receive branch (`type === 'receive'`, INV/quotation) keeps its current code.
- Docs and specs in English; chat in Thai. Existing comments in edited files are kept unless the task removes the code they describe.
- Before delivery: `npx vite build` and `node --test tests/*.test.js`.

## Review Focus

- Two payers in the same instant on the same PO: the second must be refused, not double-paid (Task 2 SQL test, stale `p_expected_paid`).
- Payment with WHT where the document is paid in two parts: WHT row per payment, JV balanced each time (Task 2).
- Pre-receipt deposit (paid before goods receipt, no AP row yet): PO has no AP rows; the update must not fail on zero AP rows (Task 2).
- Amount with floating point noise (`0.1 + 0.2` style cents) must not trip the balance check (Task 1 and Task 2 rounding to 2 decimals).
- Cancelled PO or AP: refused with a clear message (Task 2).
- RPC error text reaches the modal and says nothing was saved (Task 3).

---

## File Structure

- Create `supabase/migrations/133_pay_po_ap.sql`: the RPC.
- Modify `src/lib/poPaymentAccounting.js`: add `buildPayPoApRequest`; later remove `claimPaidAmount`, `recordPoPaymentWhtTax`, `syncPoApPayment` if unused.
- Create `tests/payPoApRequest.test.js`: unit tests of the request builder.
- Modify `src/components/PaymentActionModal.jsx`: disburse branch calls the RPC.
- Modify `docs/known-bugs.md`: close the item when verified.

---

### Task 1: Request builder (browser side)

**Files:**
- Modify: `src/lib/poPaymentAccounting.js` (add export)
- Test: `tests/payPoApRequest.test.js`

**Interfaces:**
- Produces: `buildPayPoApRequest(input) -> { p_doc_type, p_doc_id, p_amount, p_pay_date, p_expected_paid, p_payload }` used by Task 3.
  `input` fields: `docType ('PO'|'AP')`, `docId`, `docNo`, `amount`, `payDate`, `expectedPaid`, `stage` (effective stage: `'deposit'|'installment'|'remaining'|'full'`), `method` (`'transfer'|'cheque'|'cash'`), `fee`, `plan` (the `accountingPlan` object: `whtForThisPayment, whtBaseForThisPayment, whtRate, whtTaxType, whtAccountCode, depositToClear, isPreReceiptDeposit`), `codes` (role codes: `ap_trade, advance_deposit`), `cashBankAccountCode`, `bank` (`companyBank`, `chequeBank`, `chequeNo`, `chequeDate`, `chequePayeeName`, `cashSource`, `cashVoucherNo`, `slipRef`, `chequeAttachmentNote`), `vendorBank` (`bank_name, bank_account_no, promptpay_no`), `ids` (`vendorId, contactId, projectId`), `vendor` (`name, taxId`), `attachment` (`url, name`), `notes`.
  Money fields in the result are rounded to 2 decimals. `p_payload` keys are the `payment_transactions` column names the modal writes today (`payment_channel, company_bank_account, company_bank_code, vendor_bank_name, vendor_bank_account, vendor_promptpay_no, transfer_fee, cheque_no, cheque_bank, cheque_date, cheque_payee_name, cash_source_account, cash_voucher_no, slip_reference_no, attachment_url, attachment_name, wht_rate, wht_amount, wht_form_type, tax_base_amount, is_pre_receipt_deposit, notes, payment_stage, vendor_id, contact_id, project_id`) plus `deposit_to_clear`, `cash_bank_account_code`, `ap_trade_code`, `advance_deposit_code`, `wht_account_code`, `wht_tax_type`, `vendor_name`, `vendor_tax_id`.

- [ ] **Step 1: Write the failing tests** in `tests/payPoApRequest.test.js` (import `buildPayPoApRequest` from `../src/lib/poPaymentAccounting.js`). Test names and assertions:
  - `transfer with WHT: amounts are rounded and WHT fields are copied` — input amount `1000.004`, fee `30`, plan WHT 30 on base 1000, form `WHT_53`; expect `p_amount === 1000`, `p_payload.wht_amount === 30`, `p_payload.tax_base_amount === 1000`, `p_payload.wht_form_type === 'WHT_53'`, `p_payload.company_bank_code` equals the bank, `p_payload.transfer_fee === 30`.
  - `no WHT: wht_rate 0 and wht_form_type null` — plan WHT 0; expect `wht_rate === 0`, `wht_form_type === null`.
  - `cheque payment: cheque fields set, bank fields null` — expect `cheque_no`, `cheque_bank`, `cheque_date` set and `company_bank_account === null`, `payment_channel === 'เช็ค'`.
  - `cash payment: cash fields set` — expect `cash_source_account`, `cash_voucher_no` set, `payment_channel === 'เงินสด'`.
  - `slip reference falls back to the attachment url (transfer) and to the cash voucher no (cash)` — same rule as `handleSubmit` today.
  - `pre-receipt deposit flag and deposit_to_clear are passed through` — expect both in `p_payload`.
  - `p_expected_paid is the paid total the page held (rounded)` — input `expectedPaid 0.1 + 0.2` expect `0.3`.

- [ ] **Step 2: Run** `node --test tests/payPoApRequest.test.js`. Expected: FAIL (`buildPayPoApRequest` is not exported).

- [ ] **Step 3: Implement `buildPayPoApRequest` in `src/lib/poPaymentAccounting.js`.** Copy the exact field rules from `PaymentActionModal.jsx` lines 662-701 (the `txPayload` object: channel, bank, cheque, cash and slip rules). Use the file's existing `round2`. Return only the `rpc` argument object; no Supabase call in this function.

- [ ] **Step 4: Run** `node --test tests/payPoApRequest.test.js`. Expected: all PASS.

- [ ] **Step 5:** Run `node --test tests/*.test.js`. Expected: all pass (previous total 445 plus the new tests).

---

### Task 2: Migration 133 `pay_po_ap` (database side)

**Files:**
- Create: `supabase/migrations/133_pay_po_ap.sql`
- Test: SQL rollback block given to the user (not saved in `supabase/migrations`)

**Interfaces:**
- Consumes: the argument object of Task 1 (same key names).
- Produces: `public.pay_po_ap(p_doc_type text, p_doc_id uuid, p_amount numeric, p_pay_date date, p_expected_paid numeric, p_payload jsonb) returns jsonb` with keys `voucher_no, jv_no, jv_id, payment_id, remaining, stage`.

- [ ] **Step 1: Ask the user to run this read-only query in the SQL Editor and paste the result** (the live schema is the source of truth, not older migrations):
  ```sql
  select table_name, column_name, data_type, is_nullable
  from information_schema.columns
  where table_schema = 'public'
    and table_name in ('payment_transactions','tax_records','journal_entries','journal_entry_lines','accounts_payable','purchase_orders')
  order by table_name, ordinal_position;
  ```
  Also ask for `select pg_get_functiondef('public.next_monthly_doc_no(text,date)'::regprocedure);` and the same for `public.generate_journal_entry_no`. Do not write SQL before the answer is read.

- [ ] **Step 2: Write the SQL test block first** (rolls back by `raise exception 'RESULT: ...'`, uses `perform set_config('request.jwt.claims','{"role":"service_role"}',true)`, same style as the earlier tests in this repo). One block per case; each case creates its own vendor, PO (and AP row where noted) with `[QA-TEST]` names inside the block and never commits:
  - `full payment`: PO 1000, pay 1000. Expect PO `deposit_paid_amount = 1000`, `payment_status = 'ชำระครบแล้ว'`, JV `'อนุมัติแล้ว'`, one `payment_transactions` row, JV debit = credit.
  - `partial then closing payment`: pay 400 (expected_paid 0), then 600 (expected_paid 400). Expect two payments, final remaining 0, AP rows follow `total_debt`.
  - `overpay refused`: pay 1001 on a 1000 PO. Expect an exception and no JV, no payment row, paid total unchanged.
  - `stale expected paid refused`: call with `p_expected_paid` different from the row. Expect an exception containing `paid total changed`.
  - `cancelled document refused`.
  - `WHT payment`: payload WHT 30 on base 1000. Expect one `tax_records` row, `status 'รอยื่นภาษี'`, `journal_entry_id` set, JV balanced.
  - `unbalanced lines refused`: payload with `deposit_to_clear` larger than the debit side can cover is not the target; instead send a negative `wht_amount` and expect an exception and no rows.
  - `pre-receipt deposit with no AP row`: expect success and PO updated.
  - `AP document`: pay an AP row partly then fully; status `'partial'` then `'paid'`.
  - `no purchasing role`: set claims to a role without `can_write('purchasing')` and expect an exception.

- [ ] **Step 3: Ask the user to run the test block now. Expected: every case fails** because the function does not exist (`function public.pay_po_ap ... does not exist`). Do not run any DB command yourself.

- [ ] **Step 4: Implement `133_pay_po_ap.sql`.** Signature as in Interfaces. Steps inside, in this order (spec "Steps inside the function"): role check; type/amount checks; `select ... for update` on `purchase_orders` or `accounts_payable`; paid-total equals `p_expected_paid` within 0.005; amount <= outstanding + 0.05; not cancelled; resolve account ids by the codes in `p_payload` (missing code raises naming the code); `next_monthly_doc_no('PV', p_pay_date)`; `generate_journal_entry_no(p_pay_date, 'PAY')`; insert JV `'รออนุมัติ'`; insert lines (same Dr/Cr rules as `PaymentActionModal.jsx` lines 588-647); balance check (debit = credit within 0.005, debit > 0); insert `payment_transactions` using the live column list from Step 1; approve JV; WHT `tax_records` row copied from `recordPoPaymentWhtTax` (`src/lib/poPaymentAccounting.js` lines 324-340); update the PO (`deposit_paid_amount, remaining_amount, payment_status, updated_at`) and every `accounts_payable` row of that PO (`paid_amount`, balance from its own `total_debt`, same rule as `computeApBalance`), or update the AP row (`paid_amount, remaining_amount, status 'paid'|'partial', updated_at`). Include the grants and revokes from Global Constraints. Mark the file with the header comment style of 129–131.

- [ ] **Step 5: Ask the user to run `133_pay_po_ap.sql`, then the test block of Step 2. Expected: every case returns its expected `RESULT:` line (the rollback error is the pass signal).** Then remind the user to reload the PostgREST schema.

---

### Task 3: Wire `PaymentActionModal` to the RPC

**Files:**
- Modify: `src/components/PaymentActionModal.jsx` (the disburse branch of `handleSubmit`, lines about 387-889)

**Interfaces:**
- Consumes: `buildPayPoApRequest` (Task 1), `public.pay_po_ap` (Task 2).

- [ ] **Step 1: Write a failing test** only for logic that can be tested without React: extend `tests/payPoApRequest.test.js` with `request for a PO closing payment sets stage 'remaining'` (input effective stage is already decided by the caller, so assert it is copied to `p_payload.payment_stage`). If this already passes from Task 1, skip the test and say so in the report.

- [ ] **Step 2: Implement.** In `handleSubmit`, for `type === 'disburse' && (docType === 'PO' || docType === 'AP')` and a `docId`:
  1. Keep the existing validation at the top, the slip upload, and the `effectiveStage` / `isClosingPayment` computation.
  2. Replace the claim, PV/JV number calls, JV insert and lines, `payment_transactions` loop, JV approval, `recordPoPaymentWhtTax` call and the PO/AP update with one `supabase.rpc('pay_po_ap', buildPayPoApRequest({...}))`.
  3. On `error`, throw an `Error` whose message is the RPC message followed by `— ยังไม่ได้บันทึกการจ่ายเงิน`. On success call `onSuccess({ payAmount, remaining, voucherNo: data.voucher_no, jvNo: data.jv_no, stage: data.stage })` then `onClose()`.
  4. Remove `claim`, `paymentSaved` and the claim rollback in the `catch` for this branch. The receive branch (`type === 'receive'`) keeps its current code path untouched; if the two branches now share nothing, split into two functions inside the component rather than keeping dead conditions.
  Keep the existing comments of code you do not remove.

- [ ] **Step 3: Run** `npx vite build` and `node --test tests/*.test.js`. Expected: build OK, all tests pass.

- [ ] **Step 4:** `grep` every caller of `claimPaidAmount`, `recordPoPaymentWhtTax`, `syncPoApPayment` and `executePoPayment`-style helpers in `src/` and `tests/`. Delete a helper from `src/lib/poPaymentAccounting.js` only when no caller or test remains; if a test uses it, ask the user before deleting.

---

### Task 4: Verify on QA-TEST data and close the item

**Files:**
- Modify: `docs/known-bugs.md`

- [ ] **Step 1: Ask the user for approval of each browser write.** Target: PO2026-0004 (฿10.70, vendor `[QA-TEST] ผู้ขายจำลอง`, received 1/1). Plan: pay ฿5 by transfer (partial), then the rest (closing). Install the fetch logger from skill `erp-browser-verify-without-writes` first (log only, writes approved by the user).

- [ ] **Step 2: Run the browser flow.** Expected after each payment: one `POST rpc/pay_po_ap` and no other write request; modal closes; PO shows the new paid total; second payment sets `ชำระครบแล้ว`; no console errors.

- [ ] **Step 3: Ask the user to run a read query** to check the JV: `select entry_no, accounting_status from journal_entries where reference_id = '<PO id>' order by created_at;` and the sum of debit and credit of those lines. Expected: both JVs `'อนุมัติแล้ว'`, debit = credit.

- [ ] **Step 4: Update `docs/known-bugs.md`** (English): note that the M1 claim window is closed by migration 133, list what was tested and what was not (receive branch, AP document path if not exercised in the browser, WHT path if not exercised). Update the "next free migration number" to 134.

- [ ] **Step 5:** Final report to the user: changed files list, verified items, not verified (browser paths not exercised), PostgREST reload reminder. No git commands.

---

## Self-review notes

- Spec coverage: RPC steps 1-14 are in Task 2; client change and helper cleanup in Task 3; tests (SQL, node, browser) in Tasks 1, 2, 4; migration constraints in Global Constraints; the "trust the browser" decision is in Architecture and Task 1.
- Type consistency: `buildPayPoApRequest` (Task 1) output keys are the RPC argument names and the `p_payload` keys Task 2 reads; Task 3 only calls the builder.
- Proportion: the plan decides names, signatures, test cases and order; SQL and JSX bodies are left to the implementer, pinned by the cited line ranges of the current code.
