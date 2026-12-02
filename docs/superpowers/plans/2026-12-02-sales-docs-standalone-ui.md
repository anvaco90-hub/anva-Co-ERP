# Standalone Sales Docs + QT-style UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (user chose native). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** BL/INV/CN get QT-style list/form/detail pages under "งานขายและเสนอราคา", and BL/INV can be issued with or without a reference document (CN always references an INV).

**Architecture:** One migration (053) adds item tables, customer snapshot columns, nullable `tax_receipts.billing_id`, and two RPCs (`create_billing_note`, `create_cash_tax_receipt`) so header + items + journal commit atomically. Pure form math/validation lives in a new `src/lib/salesDocForm.js` (tested); data access stays in `src/lib/salesDocumentsApi.js`. Three new shared pages (`SalesDocListPage`, `SalesDocFormPage`, `SalesDocDetailPage`) replace the old list/detail/modal components.

**Tech Stack:** React 18, Vite, Tailwind, Supabase (Postgres RPC/RLS), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-02-sales-docs-standalone-ui-design.md` (builds on `2026-12-02-sales-billing-documents-design.md`)

## Global Constraints

- User rule: announce the files a task will edit before editing code. Migrations are applied by the user in Supabase; Claude never runs SQL against a live DB.
- Never stage `dev_schema.sql` or `supabase/.temp/cli-latest`.
- Doc numbers: `next_monthly_doc_no('BL'|'IV'|'CN', issue_date)` → `BL202612NNNN`.
- Revenue: `sale_type` 'project' → 4110-02, 'product' → 4120-01; legacy BL → 4110-01. Cash/bank receive accounts: code `like '1110-%' or like '1120-%'`. WHT 1160-01. Output VAT 2130-01, undue 2130-02. AR 1130-01.
- Cash INV JV (`reference_type 'RC'`, `accounting_status 'รอดำเนินการ'`, dated issue_date): Dr receive = total − wht; Dr 1160-01 = wht if > 0; Cr revenue = subtotal; Cr 2130-01 = vat if > 0 + `tax_records` OUTPUT_VAT `'รอยื่นภาษี'`. No 1130-01 line. No zero-amount lines (`journal_entry_lines_one_side_positive`).
- Item-based amounts are recomputed server-side with the `calculateTaxBreakdown` formula (`src/lib/tax.js:184`): raw = Σ round2(qty × price × (1 − disc%/100)) − discount_amount; vat_included → vat = round2(raw·r/(100+r)); vat_excluded → vat = round2(raw·r/100); vat_exempt → 0; wht = round2(subtotal·wht%/100).
- Status values unchanged: BL `รอเก็บเงิน|เก็บเงินแล้ว|ยกเลิก` (+ legacy), INV/CN `ออกแล้ว|ยกเลิก`.
- Roles for BL/INV/CN pages and RPCs: admin, accounting, management.
- New URLs: `/sales/billing`, `/sales/receipts`, `/sales/credit-notes` (+ `/new`, `/:id`). Old `/accounting/billing|tax-invoices|credit-notes[/:id]` redirect.
- UI copies `QuotationList`/`QuotationForm`/`QuotationDetail` look (rounded-2xl cards, `text-xs` tables, emerald/amber accent, dark mode classes). Do not edit those three files. Inline error under each invalid field (`FieldError`), `overflow-x-auto` around tables, icon buttons have `aria-label`.
- Ruling (plan): a QT-referenced BL keeps client-computed amounts from `buildBillingAmounts` (as today); the RPC recomputes only item-based (unreferenced) docs — porting `quotationBillingTotal`/installment rounding to SQL risks drift. Cost if wrong: a tampered client could post a wrong BL amount for a QT, same exposure as today.

## Review Focus

1. Cash INV then CN: CN must reverse the right revenue account (from `tax_receipts.sale_type`) and must not touch any BL. → Task 3 test.
2. Unreferenced BL with `vat_point='inv'` then INV from it: VAT moves 2130-02 → 2130-01 exactly once. → Task 1 check.
3. Item rows with qty 0, empty name, or negative price are refused client-side and server-side. → Task 1 check + Task 2 test.
4. Old bookmark `/accounting/tax-invoices/<id>` lands on the same doc at `/sales/receipts/<id>`. → Task 4 test.
5. Doc chain of a cash INV shows the INV and its CNs (no BL, no QT) instead of an empty chain. → Task 3 test.

---

### Task 1: Migration 053 + SQL checks

**Files:**
- Create: `supabase/migrations/053_sales_docs_standalone.sql`
- Create: `supabase/tests/053_sales_docs_standalone_checks.sql`

**Interfaces:**
- Produces:
  - columns on `sales_invoices` and `tax_receipts`: `sale_type text check (sale_type is null or sale_type in ('project','product'))`, `customer_name`, `customer_tax_id`, `customer_address`, `customer_branch`, `tax_type text check (tax_type is null or tax_type in ('vat_included','vat_excluded','vat_exempt'))`; `tax_receipts.discount_amount numeric(15,2) default 0`; `tax_receipts.billing_id` nullable.
  - tables `sales_invoice_items(billing_id → sales_invoices on delete cascade)` and `tax_receipt_items(tax_receipt_id → tax_receipts on delete cascade)`, columns: `id, seq int, item_id uuid null, item_code, item_name text not null, description, quantity numeric(12,2) check > 0, unit, unit_price numeric(15,2) check >= 0, discount_percent numeric(5,2) default 0 check 0..100, total_amount numeric(15,2)`; RLS policy role in (admin, accounting, management); grants like 050.
  - `create_billing_note(p_header jsonb, p_items jsonb) returns sales_invoices`
    header keys: `quotation_id, installment_id, installment_seq, issue_date, due_date, customer_id, contact_id, project_id, customer_name, customer_tax_id, customer_address, customer_branch, sale_type, vat_point, tax_type, vat_rate, wht_rate, discount_amount, notes, customer_po_no` and, only when `quotation_id` is set, `subtotal, vat_amount, total_amount, wht_amount`.
  - `create_cash_tax_receipt(p_header jsonb, p_items jsonb, p_receive_account_code text, p_wht_rate numeric, p_slip_keys jsonb) returns tax_receipts` (header: same party/sale_type/tax_type/vat_rate/discount_amount/notes keys + `issue_date, received_date`).
  - trigger `on_sales_invoice_status_change`: revenue type = `coalesce(quotations.type, new.sale_type)`.

- [ ] **Step 1: Write the checks file** (BEGIN … ROLLBACK, `raise exception` on failure, same style as `supabase/tests/051_sales_billing_checks.sql`). Checks:
  1. unreferenced BL, `sale_type 'product'`, `vat_point 'bl'`, items [{qty 2, price 500}], vat_excluded 7% → BL subtotal 1000.00, vat 70.00, total 1070.00; JV lines Dr 1130-01 1070 / Cr 4120-01 1000 / Cr 2130-01 70; 1 OUTPUT_VAT tax_record; 1 `sales_invoice_items` row.
  2. header total 1.00 sent with the same items → stored total still 1070.00.
  3. item qty 0 → raises; empty `p_items` on unreferenced BL → raises `'ต้องมีรายการอย่างน้อย 1 รายการ'`.
  4. unreferenced BL `vat_point 'inv'` → JV Cr 2130-02; `create_tax_receipt` on it → Dr 2130-02 / Cr 2130-01 once, one OUTPUT_VAT record total.
  5. cash INV, `sale_type 'project'`, items 1×1000 vat_excluded, wht 3%, receive '1110-02', 1 slip → INV total 1070, wht 30, net 1040, `billing_id is null`; JV `RC` Dr 1110-02 1040, Dr 1160-01 30 / Cr 4110-02 1000, Cr 2130-01 70; debits = credits; no 1130-01 line.
  6. cash INV with no slip → raises `'ต้องแนบสลิปอย่างน้อย 1 ไฟล์'`; receive '4110-02' → raises `'บัญชีรับเงินไม่ถูกต้อง'`.
  7. `cancel_sales_document('INV', <cash inv>, 'x', true)` preview reports it blocked (INV cannot be cancelled directly).
  8. QT-referenced BL via `create_billing_note` with installment_seq 1 twice → second call raises (unique index `ux_bl_active_installment`).

- [ ] **Step 2: Write the migration** (idempotent: `add column if not exists`, `create table if not exists`, `drop policy if exists`, `create or replace`). RPCs: `security definer set search_path = public`; role check copied from `create_tax_receipt` (051 line ~181); `revoke all … from public, anon, service_role; grant execute … to authenticated`. `create_billing_note`: when `quotation_id` set, reject a cancelled QT (`'ใบเสนอราคาถูกยกเลิกแล้ว ออกใบวางบิลไม่ได้'`), copy amounts from header, require exactly the items sent (client sends the one "งวดที่ N" line); else require ≥1 item and recompute per Global Constraints. Insert BL with `status 'รอเก็บเงิน'`, `is_legacy false`, `paid_amount 0`, `remaining_amount = total_amount`, `vat_point` default `case sale_type when 'product' then 'bl' else 'inv' end`, number from `next_monthly_doc_no('BL', issue_date)`; then items (seq = array order + 1, total = round2(qty·price·(1−disc/100))). The existing trigger posts the JV. `create_cash_tax_receipt`: validations as `create_tax_receipt`, ≥1 item, recompute, insert INV (`billing_id null`, number `next_monthly_doc_no('IV', issue_date)`), items, JV + tax_record per Global Constraints, set `journal_entry_id`.

- [ ] **Step 3: Ask the user to apply 053 then run the checks file in the Supabase SQL editor.** Expected: completes with no exception. Until the user reports back, continue with Task 2 (JS tasks do not need the DB).

- [ ] **Step 4: Commit** `feat(sales-docs): schema and RPCs for standalone BL and cash INV`

---

### Task 2: Pure form helpers

**Files:**
- Create: `src/lib/salesDocForm.js`
- Test: `tests/salesDocForm.test.js`

**Interfaces:**
- Consumes: `calculateTaxBreakdown`, `round2` (`src/lib/tax.js`); `defaultVatPoint` (`src/lib/salesDocuments.js`).
- Produces:
  - `emptyItem() -> { item_name:'', description:'', quantity:1, unit:'', unit_price:0, discount_percent:0 }`
  - `lineTotal(item) -> number`
  - `computeDocTotals({ items, taxType, vatRate=7, discountAmount=0, whtRate=0 }) -> { gross, subtotal, vat_amount, total_amount, wht_amount, net }` (gross = Σ lineTotal; raw = max(0, gross − discountAmount); rest via `calculateTaxBreakdown`)
  - `validateSalesDocForm(docType, form) -> { ok, errors }` where `errors` is `{ [field]: message }` and item errors use keys `items.<i>.<field>`
  - `buildDocHeader(docType, form) -> object` (header jsonb for the RPCs; drops UI-only keys)
  - `referenceOptions(docType, candidates) -> SearchableSelect options` (BL/INV: first option `{ value:'NONE', badge:'ออกตรง', label:'ไม่อ้างอิง (ออกตรง)' }`; CN: no NONE option)
  - `form` shape: `{ referenceId, issueDate, dueDate, receivedDate, customerName, customerTaxId, customerAddress, customerBranch, customerId, contactId, projectId, saleType, vatPoint, taxType, vatRate, whtRate, discountAmount, notes, items, receiveAccountCode, slipKeys }`

- [ ] **Step 1: Write failing tests**
```js
it('computeDocTotals vat_excluded', () => {
  assert.deepEqual(
    computeDocTotals({ items: [{ quantity: 2, unit_price: 500, discount_percent: 0 }], taxType: 'vat_excluded', whtRate: 3 }),
    { gross: 1000, subtotal: 1000, vat_amount: 70, total_amount: 1070, wht_amount: 30, net: 1040 })
})
it('computeDocTotals vat_included with line discount and doc discount', () => {
  const t = computeDocTotals({ items: [{ quantity: 1, unit_price: 1200, discount_percent: 10 }], taxType: 'vat_included', discountAmount: 10.5 })
  assert.equal(t.gross, 1080); assert.equal(t.total_amount, 1069.5); assert.equal(t.vat_amount, 69.97); assert.equal(t.subtotal, 999.53)
})
it('rejects qty 0, blank name, negative price', () => {
  const r = validateSalesDocForm('BL', { referenceId: 'NONE', customerName: 'A', saleType: 'project', issueDate: '2026-12-02', dueDate: '2026-12-31',
    items: [{ item_name: '', quantity: 0, unit_price: -1 }] })
  assert.equal(r.ok, false)
  assert.ok(r.errors['items.0.item_name']); assert.ok(r.errors['items.0.quantity']); assert.ok(r.errors['items.0.unit_price'])
})
it('INV requires slip and cash/bank account', () => {
  const r = validateSalesDocForm('INV', { referenceId: 'b1', issueDate: '2026-12-02', receivedDate: '2026-12-02', receiveAccountCode: '4110-02', slipKeys: [] })
  assert.ok(r.errors.slipKeys); assert.ok(r.errors.receiveAccountCode)
})
it('CN requires an INV reference', () => {
  assert.ok(validateSalesDocForm('CN', { referenceId: '' }).errors.referenceId)
})
it('referenceOptions: NONE first for BL, absent for CN', () => {
  assert.equal(referenceOptions('BL', [])[0].value, 'NONE')
  assert.equal(referenceOptions('CN', []).some((o) => o.value === 'NONE'), false)
})
```
- [ ] **Step 2: Run** `node --test tests/salesDocForm.test.js` → FAIL (module not found).
- [ ] **Step 3: Implement** `src/lib/salesDocForm.js`. Error copy (Thai): `'กรุณาระบุชื่อรายการ'`, `'จำนวนต้องมากกว่า 0'`, `'ราคาต้องไม่ติดลบ'`, `'กรุณาเลือกลูกค้า'`, `'กรุณาเลือกเอกสารอ้างอิง'`, `'ต้องแนบสลิปอย่างน้อย 1 ไฟล์'`, `'บัญชีรับเงินต้องเป็นเงินสดหรือธนาคาร'`, `'ต้องมีรายการอย่างน้อย 1 รายการ'`. Party/items rules apply only when `referenceId === 'NONE'`.
- [ ] **Step 4: Run** `node --test tests/*.test.js` → all pass.
- [ ] **Step 5: Commit** `feat(sales-docs): form totals and validation helpers`

---

### Task 3: Data access (API) + CN on cash INV

**Files:**
- Modify: `src/lib/salesDocumentsApi.js` (`createBillingForInstallment` ~69-165, `fetchSalesDocs`, `fetchDocChain`)
- Modify: `src/lib/creditNoteAccounting.js:215-220`
- Test: `tests/salesDocumentsApi.test.js`, `tests/creditNoteAccounting.test.js`

**Interfaces:**
- Consumes: Task 1 RPCs; Task 2 `buildDocHeader`.
- Produces:
  - `createBillingNote(header, items, client?) -> sales_invoices row` (rpc `create_billing_note`)
  - `createCashTaxReceipt({ header, items, receiveAccountCode, whtRate, slipKeys }, client?) -> tax_receipts row`
  - `createBillingForInstallment(...)`: same signature and `{ billing, created }` return; when no active BL, calls `create_billing_note` with header from `buildSalesInvoicePayload` + `buildBillingAmounts` + `{ quotation_id, installment_id, installment_seq, vat_point }` and one item `{ item_name: 'งวดที่ N ตามใบเสนอราคา <quotation_no>', quantity: 1, unit_price: <subtotal or total by tax_type> }`; on unique violation re-reads and returns `{ billing: winner, created: false }` (keep existing race test semantics). The column-stripping retry loop goes away.
  - `fetchReferenceCandidates(docType, client?) -> rows` — BL: quotations not cancelled with an installment not yet billed (reuse `loadQuotationInstallments`); INV: BLs `status 'รอเก็บเงิน'` with no active INV; CN: INVs `status 'ออกแล้ว'`.
  - `fetchDocItems(docType, doc, client?) -> items[]` — rows from the item table ordered by seq; none → one synthetic line `{ item_name: <doc title + no>, quantity: 1, unit_price: doc.subtotal, total_amount: doc.subtotal }`.
  - `fetchSalesDocs(docType, { search, status, dateFrom, dateTo, page, pageSize })` adds the date range filter and returns `summary: { [status]: { count, total } }` for the metric cards.
  - `fetchDocChain('INV', id)` for a cash INV returns `{ quotation: null, billings: [], receipts: [inv], creditNotes: <by tax_receipt_id> }`.

- [ ] **Step 1: Failing tests**: `createBillingForInstallment` calls rpc `create_billing_note` once with `p_header.installment_seq === 1` and `p_items.length === 1`; `fetchDocChain('INV')` with `billing_id null` returns `receipts: [inv]` and queries `credit_notes` by `tax_receipt_id`; `fetchDocItems` synthetic fallback; `createCreditNote` with `taxReceipt { billing_id: null, quotation_id: null, sale_type: 'product' }` builds a revenue line on 4120-01 and never calls `from('sales_invoices').update`. Replace the old insert-retry tests that assert column stripping.
- [ ] **Step 2: Run** `node --test tests/salesDocumentsApi.test.js tests/creditNoteAccounting.test.js` → FAIL.
- [ ] **Step 3: Implement.** In `createCreditNote`, select `sale_type, is_legacy` from the BL and use `qt?.type ?? bl?.sale_type ?? taxReceipt.sale_type`; skip both lookups when the ids are null.
- [ ] **Step 4: Run** `node --test tests/*.test.js` → all pass.
- [ ] **Step 5: Commit** `feat(sales-docs): RPC-backed creation, reference lookup, cash INV chain`

---

### Task 4: Routes, menu, breadcrumbs

**Files:**
- Modify: `src/App.jsx:107-116`, `src/lib/roles.js:13-49`, `src/lib/navigation.js:126-160`, `src/pages/accounting/AccountingLayout.jsx:44-46`, `src/components/sales/docMeta.js:3-5`
- Test: `tests/navigationAndSidebar.test.js`

**Interfaces:**
- Produces: `DOC_META[t].base` = `/sales/billing`, `/sales/receipts`, `/sales/credit-notes`; `DOC_META[t].createLabel` = `'สร้างใบวางบิล'`, `'สร้างใบเสร็จ/ใบกำกับภาษี'`, `'สร้างใบลดหนี้'`; `legacySalesDocRedirect(pathname) -> string|null` exported from `src/lib/navigation.js`.

- [ ] **Step 1: Failing tests**: `legacySalesDocRedirect('/accounting/tax-invoices/abc') === '/sales/receipts/abc'`, `'/accounting/billing' → '/sales/billing'`, `'/accounting/journals' → null`; `getLocationBreadcrumb('/sales/billing/new')` → `{ module: 'งานขายและเสนอราคา', feature: 'สร้างใบวางบิล', modulePath: '/quotations' }`; `NAV_ITEMS` section `/quotations` children paths in order `['/quotations','/sales/billing','/sales/receipts','/sales/credit-notes','/boq','/contacts?role=customer']` and section `/accounting` has none of `/accounting/billing|tax-invoices|credit-notes`; the three new children have roles `['admin','accounting','management']`.
- [ ] **Step 2: Run** `node --test tests/navigationAndSidebar.test.js` → FAIL.
- [ ] **Step 3: Implement.** App routes: `sales/billing`, `sales/billing/new`, `sales/billing/:id` (same for receipts, credit-notes) guarded `<ProtectedRoute roles={['admin','accounting','management']}>`, rendering `SalesDocListPage`/`SalesDocFormPage`/`SalesDocDetailPage` with `docType`; old accounting routes become a small `LegacySalesRedirect` element using `legacySalesDocRedirect(location.pathname)`. Pages from Tasks 5-7 do not exist yet: create each as a stub default export returning `null` in this task so the build passes.
- [ ] **Step 4: Run** `node --test tests/*.test.js && npm run build` → pass.
- [ ] **Step 5: Commit** `feat(sales-docs): move BL/INV/CN under sales menu with redirects`

---

### Task 5: List page

**Files:**
- Create: `src/pages/sales/SalesDocListPage.jsx` (replaces stub)

**Interfaces:**
- Consumes: `fetchSalesDocs` (summary), `fetchDocChain`, `DOC_META`, `STATUS_OPTIONS`, `CancelDocDialog`, `SalesDocPrintModal`, `ListToolbar`, `StatusBadge`, `SkeletonTable`, `Pagination`, `AccountingDateFilter`.

- [ ] **Step 1: Build** following `QuotationList.jsx` structure (lines ~390-1065): header (title `DOC_META.title`, one-line subtitle, create button → `${base}/new`); 4 metric cards = ทั้งหมด + each `STATUS_OPTIONS[docType]` entry (count + Σ total, click = filter, active ring as QT); toolbar search + date range; table columns เลขที่/วันที่, ลูกค้า/โครงการ (snapshot `customer_name` first, else QT party via existing `attachParties` logic moved here), อ้างอิง (QT/BL/INV number as link, or chip `ออกตรง`), ยอดรวม (`baht`, `tabular-nums`, right aligned), สถานะ, ⋯ menu (ดู, พิมพ์, BL→ออกใบเสร็จ link `/sales/receipts/new?billing_id=`, INV→ออกใบลดหนี้ link `/sales/credit-notes/new?tax_receipt_id=`, ยกเลิก except INV). Table wrapped in `overflow-x-auto`; ⋯ button `aria-label="การทำงานเพิ่มเติม"`.
- [ ] **Step 2: Verify** `npm run build` passes; run `npm run dev`, open `/sales/billing`, `/sales/receipts`, `/sales/credit-notes`: cards filter, search, paging, menu actions work in light and dark mode.
- [ ] **Step 3: Commit** `feat(sales-docs): QT-style list page`

---

### Task 6: Form page

**Files:**
- Create: `src/pages/sales/SalesDocFormPage.jsx` (replaces stub)
- Create: `src/components/sales/DocItemsEditor.jsx`

**Interfaces:**
- Consumes: Task 2 helpers; Task 3 `fetchReferenceCandidates`, `createBillingNote`, `createBillingForInstallment`, `createTaxReceipt`, `createCashTaxReceipt`, `fetchDocItems`, `loadQuotationInstallments`; `createCreditNote`, `calculateCreditNoteAmounts`; `CustomerSelectField`, `SearchableSelect`, `SearchableProjectSelect`, `CurrencyInput`, `FieldError`, `uploadPaymentSlip`, `COMPANY_BANKS`/cash sources used by `CreateTaxReceiptModal`.
- Produces: `DocItemsEditor({ items, onChange, readOnly, errors })`.

- [ ] **Step 1: Build** numbered step cards like `POForm.jsx:970-1040`:
  1. เอกสารอ้างอิง — `SearchableSelect` with `referenceOptions`. Query params prefill: `quotation_id` + `seq` (BL), `billing_id` (INV), `tax_receipt_id` (CN). BL+QT: second select of unbilled installments.
  2. ลูกค้า & โครงการ — editable only when NONE; picking a customer fills tax id/address from `fetchUnifiedCustomers` match; sale_type radio (งานโครงการ / ขายสินค้า) sets default vat_point via `defaultVatPoint`; vat_point select (BL only).
  3. รายการ — `DocItemsEditor` (read-only when referenced; columns ชื่อ, รายละเอียด, จำนวน, หน่วย, ราคา/หน่วย, ส่วนลด %, รวม, ลบ with `aria-label="ลบรายการ"`; "+ เพิ่มรายการ").
  4. สรุปยอด — tax type, VAT rate, ส่วนลดท้ายบิล, WHT %, totals from `computeDocTotals` (live).
  5. (INV) รับเงิน — วันที่รับเงิน, บัญชีรับเงิน, slip upload (≥1), same widgets as `CreateTaxReceiptModal`.
  CN: after picking the INV, render the credit-note inputs from `CreditNoteModal` (mode, scope, partial, refund method/account, reason) and submit via `createCreditNote({ taxReceipt, ... })`.
  Submit: `validateSalesDocForm`; on errors show inline `FieldError` per field + a `role="alert"` summary at top and focus it; on success navigate to `${base}/${id}`. Save button disabled while saving with label `'กำลังบันทึก...'`.
- [ ] **Step 2: Verify** `npm run build`; in the app: BL from QT installment, BL unreferenced (product, 2 items), INV from BL with slip, INV unreferenced, CN from the cash INV; invalid item shows inline error and blocks save.
- [ ] **Step 3: Commit** `feat(sales-docs): create form with optional reference`

---

### Task 7: Detail page + print

**Files:**
- Create: `src/pages/sales/SalesDocDetailPage.jsx` (replaces stub)
- Modify: `src/components/reports/SalesDocPrintModal.jsx`

**Interfaces:**
- Consumes: `fetchDocChain`, `fetchDocItems`, `printTitle`, `CancelDocDialog`, `R2Image`.

- [ ] **Step 1: Build** following `QuotationDetail.jsx` layout: header card (doc no, `printTitle`, `StatusBadge`, actions พิมพ์ / สร้างเอกสารถัดไป / ยกเลิก), chain strip QT → BL → INV → CN (links; `ออกตรง` chip when no QT/BL), customer card (snapshot first, else QT), items table (`fetchDocItems`), totals card, slips (INV), journal link (`/accounting/journals?ref=<journal_entry_id>` if that route param is supported, else plain JV number).
- [ ] **Step 2: Print** — `SalesDocPrintModal` renders `fetchDocItems` rows and snapshot customer fields when present; otherwise current behaviour.
- [ ] **Step 3: Verify** `npm run build`; open each doc type created in Task 6, print preview shows items.
- [ ] **Step 4: Commit** `feat(sales-docs): QT-style detail page and itemized print`

---

### Task 8: Wire shortcuts, delete replaced code, final check

**Files:**
- Modify: `src/components/sales/QuotationInstallmentsPanel.jsx` (create button → `navigate('/sales/billing/new?quotation_id=<id>&seq=<seq>')`, drop inline confirm)
- Delete: `src/components/sales/SalesDocList.jsx`, `src/components/sales/SalesDocDetail.jsx`, `src/components/sales/CreateTaxReceiptModal.jsx`, `src/pages/accounting/BillingNotesPage.jsx`, `src/pages/accounting/TaxReceiptsPage.jsx`, `src/pages/accounting/CreditNotesPage.jsx`
- Keep: `src/components/accounting/CreditNoteModal.jsx` (used by `PaymentActionModal`, `ArAgingPage`)

- [ ] **Step 1:** `grep -rn "SalesDocList\|SalesDocDetail\|CreateTaxReceiptModal\|BillingNotesPage\|TaxReceiptsPage\|CreditNotesPage\|/accounting/billing\|/accounting/tax-invoices\|/accounting/credit-notes" src` → only the redirect helper matches.
- [ ] **Step 2: Run** `node --test tests/*.test.js && npm run build` → all pass.
- [ ] **Step 3: Manual walk** (after the user applied 053): QT 2 installments → BL งวด 1 from QT panel → INV with slip → CN → cancel CN; unreferenced BL → INV; cash INV → CN; old bookmark `/accounting/billing/<id>` redirects.
- [ ] **Step 4: Commit** `refactor(sales-docs): route QT shortcuts to new form, remove old pages`
- [ ] **Step 5:** one whole-branch review on the most capable model, then `superpowers:finishing-a-development-branch`.
