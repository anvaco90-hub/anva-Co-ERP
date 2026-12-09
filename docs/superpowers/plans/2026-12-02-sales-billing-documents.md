# Sales Billing Documents (QT → BL → INV → CN) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add installment billing (BL), tax invoice/receipt (INV) and credit note (CN) documents chained from quotations, with user-selected VAT point, correct GL/VAT posting, and atomic cascade cancel (rule B).

**Architecture:** Separate tables per document (`sales_invoices` reused as BL, new `tax_receipts`, existing `credit_notes`, new `quotation_installments`). Pure JS helpers own amounts/titles/validation; Postgres owns posting (trigger + RPCs) and cascade cancel so multi-row changes are atomic. One shared list/detail UI configured by doc type.

**Tech Stack:** React 18 + Vite + Tailwind, Supabase (Postgres/RLS/RPC), Cloudflare Pages Functions + R2, tests with `node:test` (`node --test tests/*.test.js`).

**Spec:** `docs/superpowers/specs/2026-12-02-sales-billing-documents-design.md`

## Global Constraints

- **User rule: announce before editing code.** Before each task's first code edit, tell the user which files the task will change.
- Migrations numbered after `049_*`: `050_…`, `051_…`; idempotent (`if not exists`, `create or replace`, `drop … if exists`).
- Legacy `sales_invoices` rows (`is_legacy = true`) and their JVs / `tax_records` are never modified by new posting logic.
- Status strings (Thai, exact): BL `รอเก็บเงิน` / `เก็บเงินแล้ว` / `ยกเลิก`; INV `ออกแล้ว` / `ยกเลิก`; CN `ออกแล้ว` / `ยกเลิก`; JV pending `รอดำเนินการ`.
- Account codes: AR `1130-01`, Output VAT `2130-01`, Undue Output VAT `2130-02` (new), WHT receivable `1160-01`, revenue `4110-02` (project) / `4120-01` (product), cash `1110-01`, banks `1110-02`, `1110-03`.
- `vat_point` values: `'bl' | 'inv'`; default `project → 'inv'`, `product → 'bl'`.
- Doc numbers: `BLYYYYMMNNNN`, `IVYYYYMMNNNN`, `CNYYYYMMNNNN` (running per prefix per month).
- Reuse house components/helpers: `ListToolbar`, `StatusBadge`, `Pagination`, `SearchableSelect`, `CurrencyInput`, `baht`/`formatBaht`, `round2`, `calculateTaxBreakdown`, `isCancelledStatus`, `printElement`.
- Routes guarded with roles `['admin', 'accounting', 'management']` like other accounting routes.

## Review Focus

1. Installments that don't divide evenly (3 × 33.33% of 100,000.00) — sum of BLs must equal QT total exactly; last installment absorbs rounding. → Task 1 test.
2. Double-click / two tabs creating the same INV or BL — must not create duplicates. → partial unique indexes (Task 2) + RPC test (Task 3).
3. Cancelling a QT whose chain contains a paid INV — must be blocked with the INV numbers listed, nothing changed. → Task 3 SQL check.
4. INV on an unpaid legacy BL, or with `vat_point='bl'` — must not post output VAT a second time. → Task 3 SQL check.
5. Changing a QT's `vat_point` / plan after a BL exists — must be refused; existing BL keeps its copied `vat_point`. → Task 1 test (`isQuotationBillingLocked`) + Task 6.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/lib/salesDocuments.js` (new) | Pure helpers: installment resolution/validation, VAT-point defaults & titles, BL/INV amount builders, lock check, chain status |
| `src/lib/salesDocumentsApi.js` (new) | Supabase calls: create BL, create INV (RPC), cancel (RPC preview/confirm), fetch lists/chain |
| `src/lib/companyAccounts.js` (new) | `COMPANY_BANKS`, `CASH_SOURCES` moved from `PaymentActionModal.jsx` |
| `supabase/migrations/050_sales_billing_schema.sql` (new) | Columns, tables, indexes, account `2130-02`, `next_monthly_doc_no`, RLS, legacy marking |
| `supabase/migrations/051_sales_billing_accounting.sql` (new) | BL trigger branch, `create_tax_receipt` RPC, `cancel_sales_document` RPC |
| `supabase/tests/051_sales_billing_checks.sql` (new) | Transactional SQL assertions (BEGIN … ROLLBACK) |
| `src/components/sales/SalesDocList.jsx` (new) | Shared list (config per doc type) |
| `src/components/sales/SalesDocDetail.jsx` (new) | Shared detail + chain strip |
| `src/components/sales/CreateTaxReceiptModal.jsx` (new) | INV creation from BL |
| `src/components/sales/CancelDocDialog.jsx` (new) | Preview + confirm cascade cancel |
| `src/components/sales/InstallmentPlanEditor.jsx` (new) | QT form payment plan + VAT point |
| `src/components/reports/SalesDocPrintModal.jsx` (new) | BL/INV/CN print, titles per `vat_point` |
| `src/pages/accounting/{BillingNotesPage,TaxReceiptsPage,CreditNotesPage}.jsx` (new) | Thin route pages wrapping `SalesDocList`/`SalesDocDetail` |
| Modified | `App.jsx`, `lib/roles.js`, `AccountingLayout.jsx`, `QuotationForm.jsx`, `QuotationDetail.jsx`, `QuotationList.jsx`, `CustomerPoModal.jsx`, `PaymentActionModal.jsx`, `CreditNoteModal.jsx`, `creditNoteAccounting.js`, `ArAgingPage.jsx`, `salesBilling.js`, `files.js`, `functions/_lib/files-common.js` |

---

### Task 1: Pure sales-document helpers

**Files:**
- Create: `src/lib/salesDocuments.js`
- Test: `tests/salesDocuments.test.js`

**Interfaces:**
- Consumes: `round2`, `calculateTaxBreakdown` from `src/lib/tax.js`; `isCancelledStatus` from `src/lib/projectFinancials.js`.
- Produces:
  - `defaultVatPoint(quotationType: 'project'|'product') -> 'bl'|'inv'`
  - `docTitles(vatPoint) -> { bl: string, inv: string }` — `'inv'` → `{bl:'ใบแจ้งหนี้/ใบวางบิล', inv:'ใบกำกับภาษี/ใบเสร็จรับเงิน'}`; `'bl'` → `{bl:'ใบแจ้งหนี้/ใบกำกับภาษี', inv:'ใบเสร็จรับเงิน'}`
  - `resolveInstallments({ plan: 'single'|'installments', rows: Array<{seq,label,amount_type,amount_value}>, total: number }) -> Array<{seq,label,amount}>` — single → one row `{seq:1,label:'ชำระเต็มจำนวน',amount:total}`; last row = total − sum(others).
  - `validateInstallmentPlan({ plan, rows, total }) -> { ok: boolean, errors: string[] }` — errors when any amount ≤ 0, percent sum > 100, resolved sum ≠ total (±0.005), empty installments plan.
  - `buildBillingAmounts({ quotation, installmentAmount }) -> { subtotal, vat_rate, vat_amount, wht_rate, wht_amount, total_amount }` — proportional split of QT tax breakdown by `installmentAmount / quotationTotal`.
  - `computeReceiptAmounts({ billing, whtRate }) -> { subtotal, vat_amount, total_amount, wht_amount, net_received }` — WHT on subtotal; `net_received = total − wht`.
  - `isQuotationBillingLocked(billings: Array<{status}>) -> boolean` — true when any non-cancelled BL.
  - `installmentStatus(installment, billings, receipts) -> 'ยังไม่วางบิล'|'รอเก็บเงิน'|'เก็บเงินแล้ว'`
  - `revenueAccountCode(quotationType) -> '4110-02'|'4120-01'`

- [ ] **Step 1: Write failing tests** in `tests/salesDocuments.test.js` (`node:test`, `assert/strict`), at least:

```js
it('3 x 33.33% of 100,000 sums exactly, last absorbs rounding', () => {
  const r = resolveInstallments({ plan: 'installments', total: 100000, rows: [
    { seq: 1, label: 'มัดจำ', amount_type: 'percent', amount_value: 33.33 },
    { seq: 2, label: 'ติดตั้ง', amount_type: 'percent', amount_value: 33.33 },
    { seq: 3, label: 'ส่งมอบ', amount_type: 'percent', amount_value: 33.34 }] })
  assert.deepEqual(r.map(x => x.amount), [33330, 33330, 33340])
})
it('mixed percent + amount', () => { /* 50% + 40% + 30,000 of 300,000 → [150000,120000,30000] */ })
it('validate rejects sum ≠ total', () => { /* 50% + 40% of 300,000 → ok:false, errors.length>0 */ })
it('single plan → one full row', () => { /* amount === total */ })
it('defaultVatPoint/docTitles', () => { assert.equal(defaultVatPoint('product'), 'bl'); assert.equal(docTitles('bl').inv, 'ใบเสร็จรับเงิน') })
it('buildBillingAmounts 50% of 107,000 vat_excluded QT → subtotal 50000, vat 3500, total 53500', () => {})
it('computeReceiptAmounts wht 3% on subtotal 50000 → wht 1500, net 52000', () => {})
it('isQuotationBillingLocked ignores cancelled BLs', () => {})
```

- [ ] **Step 2: Run** `node --test tests/salesDocuments.test.js` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `src/lib/salesDocuments.js` with the signatures above. Use `inferQuotationTaxType` the same way `buildSalesInvoicePayload` in `src/lib/salesFlowUtils.js` does for the QT breakdown.
- [ ] **Step 4: Run** `node --test tests/*.test.js` — Expected: all PASS (existing tests untouched).
- [ ] **Step 5: Commit** `feat(sales): add pure helpers for installments, VAT point and receipt amounts`

---

### Task 2: Schema migration

**Files:**
- Create: `supabase/migrations/050_sales_billing_schema.sql`

**Interfaces:**
- Produces (DB): columns `quotations.payment_plan`, `quotations.vat_point`; table `quotation_installments`; `sales_invoices.{installment_id, installment_seq, vat_point, is_legacy, cancelled_at, cancel_reason}`; table `tax_receipts` (columns exactly as spec §6.1); `credit_notes.{tax_receipt_id, status, cancelled_at, cancel_reason}`; account `2130-02`; function `next_monthly_doc_no(p_prefix text, p_date date) returns text` → `p_prefix || to_char(p_date,'YYYYMM') || lpad(n,4,'0')` using a `doc_sequences_monthly(prefix, ym, last_no)` table with upsert like `next_doc_no` in `016_complete_system_crud_fix.sql:242`.

- [ ] **Step 1:** Write the migration:
  - `alter table … add column if not exists` for every column above with the checks from the spec.
  - `update sales_invoices set is_legacy = true where is_legacy is distinct from true and installment_id is null and created_at < now();` (runs once at apply time; all existing rows become legacy).
  - Partial unique indexes: `ux_bl_active_installment on sales_invoices(quotation_id, installment_seq) where status <> 'ยกเลิก' and installment_seq is not null`; `ux_inv_active_billing on tax_receipts(billing_id) where status <> 'ยกเลิก'`.
  - `insert into chart_of_accounts (account_code, account_name, account_name_en, account_type, is_active, is_system) values ('2130-02','ภาษีขายยังไม่ถึงกำหนด','Undue Output VAT','Liability',true,true) on conflict (account_code) do nothing;` (match the real column list in `012_accounting_seed_dml.sql`).
  - RLS on `quotation_installments`, `tax_receipts` following the policies `048_hardened_rls_policies.sql` uses for `credit_notes`/`sales_invoices`.
  - Extend `journal_entries_reference_type_check` only if a new type is needed (INV journals use existing `'RC'`; CN uses `'CN'`).
- [ ] **Step 2: Verify** — ask the user to apply it in the Supabase SQL editor (or `supabase db push` if they use the CLI), then run:
  `select count(*) filter (where is_legacy) as legacy, count(*) from sales_invoices;` → legacy = total.
  `select next_monthly_doc_no('BL', '2026-12-02');` twice → `BL2026120001`, `BL2026120002` (run inside `begin … rollback`).
- [ ] **Step 3: Commit** `feat(db): add sales billing schema (installments, tax_receipts, vat_point)`

---

### Task 3: Posting + cascade cancel in Postgres

**Files:**
- Create: `supabase/migrations/051_sales_billing_accounting.sql`
- Create: `supabase/tests/051_sales_billing_checks.sql`

**Interfaces:**
- Consumes: Task 2 schema.
- Produces (RPC):
  - `create_tax_receipt(p_billing_id uuid, p_issue_date date, p_received_date date, p_receive_account_code text, p_wht_rate numeric, p_slip_keys jsonb, p_notes text) returns tax_receipts` — security definer; locks the BL row (`for update`); raises `'BL นี้ออกใบเสร็จแล้ว'` if an active INV exists, `'BL ถูกยกเลิกแล้ว'` if cancelled, `'ต้องแนบสลิปอย่างน้อย 1 ไฟล์'` if `p_slip_keys` empty; computes amounts like `computeReceiptAmounts`; inserts INV with `receipt_no = next_monthly_doc_no('IV', p_issue_date)`; posts JV `reference_type='RC'` per spec §6.2b (VAT transfer + OUTPUT_VAT `tax_records` only when BL `vat_point='inv'` and `is_legacy=false`); sets BL `status='เก็บเงินแล้ว'`, `paid_amount=total_amount`, `remaining_amount=0`.
  - `cancel_sales_document(p_doc_type text /* 'QT'|'BL'|'INV'|'CN' */, p_doc_id uuid, p_reason text, p_preview boolean default false) returns table(doc_type text, doc_id uuid, doc_no text, action text /* 'cancel'|'block' */)` — rules per spec §6.3; when any row is `block`, raises `'ต้องออกใบลดหนี้ก่อน: ' || list` unless `p_preview` (preview returns rows incl. blockers). Cancelling `INV` directly always blocks. Per cancelled doc: JV `รอดำเนินการ` → set its status to `ยกเลิก`; approved JV → insert reversing JV (lines swapped, dated `current_date`); linked `tax_records.status = 'ยกเลิก'`; set doc `status='ยกเลิก'`, `cancelled_at`, `cancel_reason`. QT cancel also sets `quotations.status = 'cancelled'`.
  - `on_sales_invoice_status_change()` replaced: return early when `new.is_legacy`; credit `2130-02` and skip `tax_records` when `new.vat_point='inv'`; credit `2130-01` + insert `tax_records` when `'bl'`; revenue account from the linked QT type (`4110-02` / `4120-01`).

- [ ] **Step 1: Write** `supabase/tests/051_sales_billing_checks.sql` wrapped in `begin; … rollback;`, using `do $$ … assert … $$` blocks that seed one customer, one QT (type project, total 107,000, 2 installments 50/50) and check:
  1. BL insert (`vat_point='inv'`) → JV lines: Dr 1130-01 53,500 / Cr 4110-02 50,000 / Cr 2130-02 3,500; no `tax_records` row.
  2. `create_tax_receipt` (WHT 3%) → Dr bank 52,000, Dr 1160-01 1,500 / Cr 1130-01 53,500; Dr 2130-02 3,500 / Cr 2130-01 3,500; one OUTPUT_VAT row; BL status `เก็บเงินแล้ว`.
  3. Second `create_tax_receipt` on same BL raises.
  4. `cancel_sales_document('QT', qt, 'x', true)` returns a `block` row for the INV; non-preview raises and leaves BL 2 status `รอเก็บเงิน`.
  5. `cancel_sales_document('BL', bl2, 'x')` → BL 2 `ยกเลิก`, its JV `ยกเลิก` (was pending).
  6. Legacy BL (`is_legacy=true`, pre-posted) + `create_tax_receipt` → no 2130-02 lines, no new `tax_records`.
  7. BL with `vat_point='bl'` → BL JV credits 2130-01 and writes `tax_records`; its INV posts no VAT lines.
- [ ] **Step 2: Run** the check file in the Supabase SQL editor before migration 051 — Expected: FAIL (function missing).
- [ ] **Step 3: Implement** `051_sales_billing_accounting.sql`.
- [ ] **Step 4: Ask the user** to apply 051 and re-run the check file — Expected: completes with no assertion error, ends in `ROLLBACK`.
- [ ] **Step 5: Commit** `feat(db): post BL/INV by VAT point and add atomic cascade cancel RPC`

---

### Task 4: Slip uploads + shared company accounts

**Files:**
- Create: `src/lib/companyAccounts.js`
- Modify: `src/components/PaymentActionModal.jsx:18-26` (import instead of define), `src/lib/files.js` (add helper), `functions/_lib/files-common.js:15` (add kind)

**Interfaces:**
- Produces: `COMPANY_BANKS`, `CASH_SOURCES` (same shape as today) from `src/lib/companyAccounts.js`; `uploadPaymentSlip(file: File) -> Promise<string /* r2Key */>` in `src/lib/files.js`; R2 kind `'payment-slips'`: `{ upload: ['accounting', 'admin'], view: ANY_ROLE, types: DOCS_AND_IMAGES }`.

- [ ] **Step 1:** Add a test in `tests/salesDocuments.test.js`: `COMPANY_BANKS` codes are `['1110-02','1110-03']`, `CASH_SOURCES[0].code === '1110-01'`.
- [ ] **Step 2:** Run `node --test tests/salesDocuments.test.js` — FAIL.
- [ ] **Step 3:** Move constants, add kind and helper (`uploadFile(file, 'payment-slips')`, same as `uploadQuotationFile`).
- [ ] **Step 4:** `node --test tests/*.test.js` PASS and `npm run build` succeeds.
- [ ] **Step 5: Commit** `feat(files): add payment-slips upload kind and shared company accounts`

---

### Task 5: Data-access layer

**Files:**
- Create: `src/lib/salesDocumentsApi.js`
- Modify: `src/lib/salesBilling.js` (`ensureSalesInvoiceForQuotation` → delegate to `createBillingForInstallment`; keep `fetchQuotationLinkedDocs`, add `tax_receipts` to it)
- Test: `tests/salesDocumentsApi.test.js`

**Interfaces:**
- Consumes: Task 1 helpers; RPCs from Task 3.
- Produces (all take optional `client = supabase` last, like `salesBilling.js`):
  - `createBillingForInstallment({ quotation, installment: {id?, seq, label, amount}, issueDate, dueDays = 30 }) -> Promise<{ billing, created: boolean }>` — reuses existing active BL for `(quotation_id, installment_seq)`; number via `rpc('next_monthly_doc_no', { p_prefix: 'BL', p_date })`; copies `quotation.vat_point`; keeps the customer/contact matching block currently in `ensureSalesInvoiceForQuotation`.
  - `createTaxReceipt({ billingId, issueDate, receivedDate, receiveAccountCode, whtRate, slipKeys, notes }) -> Promise<taxReceipt>` → `rpc('create_tax_receipt', …)`.
  - `previewCancel(docType, docId) -> Promise<Array<{doc_type, doc_id, doc_no, action}>>`; `cancelDocument(docType, docId, reason) -> Promise<void>`.
  - `fetchSalesDocs(docType: 'BL'|'INV'|'CN', { search, status, page, pageSize }) -> Promise<{ rows, count }>`.
  - `fetchDocChain(docType, docId) -> Promise<{ quotation, billings, receipts, creditNotes }>`.
  - `saveInstallmentPlan(quotationId, { plan, rows, vatPoint }) -> Promise<void>` — rejects (throws `'มีใบวางบิลแล้ว แก้แผนงวดไม่ได้'`) when `isQuotationBillingLocked`.

- [ ] **Step 1:** Write tests with a fake client (object recording `.from/.rpc` calls, as other tests in `tests/` mock Supabase): existing active BL reused (`created:false`); new BL gets `vat_point` from QT and `installment_seq`; `saveInstallmentPlan` throws when an active BL exists; `cancelDocument` calls `rpc('cancel_sales_document', { p_preview: false, … })`.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `node --test tests/*.test.js` PASS.
- [ ] **Step 5: Commit** `feat(sales): add data-access layer for BL/INV/CN`

---

### Task 6: QT payment plan + VAT point

**Files:**
- Create: `src/components/sales/InstallmentPlanEditor.jsx`
- Modify: `src/pages/quotations/QuotationForm.jsx` (render editor, save via `saveInstallmentPlan` after QT save; default `vat_point` from `defaultVatPoint(type)` on new QT)

**Interfaces:**
- Consumes: `resolveInstallments`, `validateInstallmentPlan`, `defaultVatPoint`, `isQuotationBillingLocked`, `saveInstallmentPlan`.
- Produces: `<InstallmentPlanEditor value={{plan, rows, vatPoint}} total={number} locked={boolean} onChange={fn} />`.

- [ ] **Step 1:** Implement editor: radio ก้อนเดียว/แบ่งงวด; rows (seq auto, label, `%`/`฿` toggle, value, resolved amount via `baht`); footer running total vs QT total with red error from `validateInstallmentPlan`; VAT point select `ออกใบกำกับภาษีที่: ใบวางบิล / ใบเสร็จ`; all inputs disabled + note "มีใบวางบิลแล้ว" when `locked`.
- [ ] **Step 2:** Wire into `QuotationForm.jsx`; block save when validation fails.
- [ ] **Step 3: Verify** `npm run build`; then `npm run dev`, create a QT with 50% / 40% / ฿30,000 on 300,000 → saves; change last to ฿20,000 → save blocked with error.
- [ ] **Step 4: Commit** `feat(quotations): payment plan and VAT point on quotation form`

---

### Task 7: Shared list/detail, routes, nav, INV modal, cancel dialog

**Files:**
- Create: `src/components/sales/SalesDocList.jsx`, `SalesDocDetail.jsx`, `CreateTaxReceiptModal.jsx`, `CancelDocDialog.jsx`; `src/pages/accounting/BillingNotesPage.jsx`, `TaxReceiptsPage.jsx`, `CreditNotesPage.jsx`
- Modify: `src/App.jsx:103-113` (routes `billing`, `billing/:id`, `tax-invoices`, `tax-invoices/:id`, `credit-notes`, `credit-notes/:id`), `src/lib/roles.js` (3 nav entries under `/accounting`), `src/pages/accounting/AccountingLayout.jsx` (tabs group "เอกสารขาย")
- Test: `tests/navigationAndSidebar.test.js` (extend)

**Interfaces:**
- Consumes: Task 5 API, Task 1 `docTitles`, Task 4 `COMPANY_BANKS`/`CASH_SOURCES`/`uploadPaymentSlip`.
- Produces: `<SalesDocList docType="BL"|"INV"|"CN" />`, `<SalesDocDetail docType id />`, `<CreateTaxReceiptModal billing onClose onCreated />`, `<CancelDocDialog docType docId onClose onDone />`.

- [ ] **Step 1:** Extend nav test: `/accounting/billing`, `/accounting/tax-invoices`, `/accounting/credit-notes` present for roles admin/accounting/management. Run — FAIL.
- [ ] **Step 2:** Implement list (columns วันที่ · เลขที่ · ลูกค้า/โปรเจกต์ · ยอดสุทธิ · สถานะ · `⋯`; menu per doc/state: BL open → "สร้าง{docTitles(vat_point).inv}", "พิมพ์", "ยกเลิก"; INV → "สร้างใบลดหนี้", "พิมพ์"; CN → "พิมพ์", "ยกเลิก"), detail with chain strip, INV modal (dates, account select banks+cash, WHT %, slip upload ≥1, live `computeReceiptAmounts`), cancel dialog (calls `previewCancel`, lists docs; blockers shown in red with "ต้องออกใบลดหนี้ก่อน" and confirm disabled).
- [ ] **Step 3:** `node --test tests/*.test.js` PASS; `npm run build` OK.
- [ ] **Step 4: Verify in app:** BL list shows a BL created in Task 8 flow; create INV with slip → BL row shows `เก็บเงินแล้ว`; cancel QT with INV → dialog shows blocker.
- [ ] **Step 5: Commit** `feat(accounting): sales document lists, detail, INV creation and cancel dialog`

---

### Task 8: Quotation integration + retire old auto paths

**Files:**
- Modify: `src/pages/quotations/QuotationDetail.jsx:195` (replace direct invoice creation with installment table + "สร้างใบวางบิล (งวด n)" per row, status via `installmentStatus`), `src/pages/quotations/QuotationList.jsx` (action menu item "สร้างใบวางบิล" → next unbilled installment; cancel via `CancelDocDialog`), `src/components/quotations/CustomerPoModal.jsx:125` (remove auto `ensureSalesInvoiceForQuotation`), `src/components/PaymentActionModal.jsx` (non-legacy BL → open `CreateTaxReceiptModal`; legacy unchanged)

**Interfaces:**
- Consumes: Tasks 1, 5, 7.

- [ ] **Step 1:** Add test to `tests/salesDocuments.test.js` for `installmentStatus` across: no BL, open BL, BL with active INV, cancelled BL → `ยังไม่วางบิล`.
- [ ] **Step 2:** Run — FAIL if not yet covered, then make pass.
- [ ] **Step 3:** Implement page changes.
- [ ] **Step 4:** `npm run build`; in app: approve customer PO → no BL auto-created; create BL งวด 1 from QT detail → appears in `/accounting/billing` with `BL…` number.
- [ ] **Step 5: Commit** `feat(quotations): bill per installment and route payments through INV`

---

### Task 9: CN from INV + AR Aging adjustments

**Files:**
- Modify: `src/lib/creditNoteAccounting.js` (`createCreditNote` accepts `taxReceipt`, sets `tax_receipt_id`, `status='ออกแล้ว'`, numbers via `next_monthly_doc_no('CN', …)`, refund method limited to `'cash'|'bank'`), `src/components/accounting/CreditNoteModal.jsx` (source = INV; refund account select from `companyAccounts`), `src/pages/accounting/ArAgingPage.jsx` (hide CN button where no active INV; manual insert sets `is_legacy: true`)
- Test: `tests/creditNoteAccounting.test.js` (extend)

- [ ] **Step 1:** Tests: `calculateCreditNoteAmounts` unchanged results (existing tests stay green); new test that refund method `'ar'` is rejected for INV-sourced CN (`validateCreditNoteRefundMethod('ar') === false`, new exported helper).
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `node --test tests/*.test.js` PASS; in app: create CN from INV, refund via KBANK → CN listed in `/accounting/credit-notes`; then cancelling the QT preview shows no blocker when CN total ≥ INV total.
- [ ] **Step 5: Commit** `feat(accounting): credit notes issued from tax receipts with cash/bank refund`

---

### Task 10: Print BL / INV / CN

**Files:**
- Create: `src/components/reports/SalesDocPrintModal.jsx`
- Modify: `src/components/sales/SalesDocList.jsx`, `SalesDocDetail.jsx` (wire "พิมพ์")

**Interfaces:**
- Consumes: `docTitles`, `printElement`, layout patterns of `QuotationPrintModal.jsx`.
- Produces: `<SalesDocPrintModal docType doc chain onClose />`.

- [ ] **Step 1:** Implement: header title from `docTitles(doc.vat_point)` (CN always `ใบลดหนี้/ใบกำกับภาษี`), company + customer block, reference line (QT no + งวด / BL no / INV no), amounts (subtotal, VAT, total; INV also WHT + net received + receiving account), signature boxes.
- [ ] **Step 2: Verify:** print a BL with `vat_point='inv'` → title "ใบแจ้งหนี้/ใบวางบิล"; with `'bl'` → "ใบแจ้งหนี้/ใบกำกับภาษี"; INV of the latter → "ใบเสร็จรับเงิน".
- [ ] **Step 3: Commit** `feat(reports): printable BL, INV and CN`

---

### Task 11: Final verification

- [ ] `node --test tests/*.test.js` — all PASS.
- [ ] `npm run build` — succeeds.
- [ ] Re-run `supabase/tests/051_sales_billing_checks.sql` — completes, ROLLBACK.
- [ ] Walk the full chain in the app: QT (2 installments) → BL ×2 → INV for BL 1 → CN → cancel QT preview/confirm.
- [ ] `graphify update .` to refresh the knowledge graph.
