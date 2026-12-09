# Sales Billing Documents (QT → BL → INV → CN) — Design Doc

Date: 2026-12-02 · Status: Draft (awaiting approval)

## 1. Intent / Why

Accounting module needs the full sales document chain, FlowAccount-style:

- **BL** ใบแจ้งหนี้/ใบวางบิล — bill sent to customer, sets up receivable.
- **INV** ใบกำกับภาษี/ใบเสร็จรับเงิน — issued once the customer has paid (slip attached, receiving bank chosen). Tax point.
- **CN** ใบลดหนี้/ใบกำกับภาษี — reduces a paid INV.

Each document is created from the previous one (QT → BL → INV → CN). List/detail UX mirrors the quotation pages. Cancelling a document cascades down its chain, but never through money already received.

Real workflow (from the user): QT approved → BL sent → customer transfers money, sends slip → INV issued with slip + receiving account. Most QTs are paid in installments (งวด), defined as % or Baht.

## 2. Goals

1. QT carries a payment plan: single payment or N installments, each defined by % or Baht.
2. One BL per installment, created from QT (list action menu + detail page).
3. One INV per BL, created when paid: received date, receiving account, WHT deducted by customer, slip upload(s).
4. CN created from an INV (reuse existing CN calculation + modal).
5. Correct GL + VAT: VAT reported on INV date, not BL date.
6. Cascade cancel (rule B, §6).
7. Printable/PDF for BL, INV, CN.
8. Linked-chain view on every document (QT ↔ BL ↔ INV ↔ CN).

## 3. Non-goals

- Partial payment of one BL (one BL = paid in full by one INV).
- Separate deposit (มัดจำ) document type / deposit deduction from later bills — a deposit is simply installment 1.
- ใบเพิ่มหนี้ (debit note), ขายเงินสด screen, e-Tax Invoice, foreign currency, retention (1130-02).
- Rewriting AR Aging / Tax Reports beyond what the new statuses require.

## 4. Anti-goals (failure even if it "works")

- Output VAT posted twice (once at BL, once at INV).
- A cancel that silently reverses received cash.
- A half-finished cascade (some docs cancelled, others not, GL out of balance).
- Breaking existing AR Aging, Tax Reports, `CreditNoteModal`, or posted legacy rows.

## 5. Approaches (user picked A)

| | Approach | Trade-off |
|---|---|---|
| **A ✓** | Separate tables per doc type (`sales_invoices` reused as BL, new `tax_receipts` for INV, existing `credit_notes` for CN, new `quotation_installments`); one shared list/detail UI configured by doc type; cascade cancel + reversals in one Postgres RPC (atomic). | Must modify the existing `sales_invoices` trigger. Existing reports keep working. |
| B | Single `sales_documents` table with `doc_type` + `parent_id`. | Simplest cascade, but migrates `sales_invoices`/`credit_notes` and rewrites AR Aging, tax reports, triggers. High risk. |
| C | A, with cascade done in client JS. | No SQL, but non-atomic: a dropped connection leaves GL half-reversed. Rejected. |

## 6. Decided design

### 6.1 Data model (new migration `050_sales_billing_documents.sql`)

**`quotations`**: add `payment_plan text not null default 'single' check (payment_plan in ('single','installments'))`.

**`quotations`**: add `vat_point text not null default 'inv' check (vat_point in ('bl','inv'))` — which document is the tax invoice (see §6.2a). Default set by QT type on create: `project` → `inv`, `product` → `bl`; user may change it. Locked (with payment plan) once the QT has an active BL. Copied onto each BL as `sales_invoices.vat_point` so a later QT change can never re-route a posted BL.

**`quotation_installments`** (new):
`id, quotation_id → quotations (on delete cascade), seq int, label text, amount_type text check in ('percent','amount'), amount_value numeric(15,2), created_at`. Unique `(quotation_id, seq)`.
- `single` plan = no rows; treated as one implicit 100% installment.
- Sum of resolved installment amounts must equal the QT total exactly (validated in UI and on save).

**`sales_invoices` (= BL)**: add
`installment_id uuid → quotation_installments (on delete set null)`, `installment_seq int`, `is_legacy boolean default false`, `cancelled_at timestamptz`, `cancel_reason text`.
- Also add `vat_point text` (copied from QT at creation).
- Statuses: `รอเก็บเงิน` (open) → `เก็บเงินแล้ว` (INV issued; existing string AR Aging already reads) / `ยกเลิก`.
- Migration marks every existing row `is_legacy = true` (their output VAT is already posted; never re-post or re-route).
- Numbering: `BLYYYYMMNNNN` (running per month, same scheme as QT). Existing column `invoice_no` holds it.
- Unique active BL per `(quotation_id, installment_seq)` (partial unique index where status <> 'ยกเลิก').

**`tax_receipts` (= INV)** (new):
`id, receipt_no text unique (IVYYYYMMNNNN), billing_id → sales_invoices, quotation_id, customer_id, contact_id, project_id, issue_date, received_date, receive_account_code text (1110-01/1110-02/1110-03…), subtotal, vat_rate, vat_amount, total_amount, wht_rate, wht_amount, net_received, slip_keys jsonb default '[]', status text default 'ออกแล้ว' (ออกแล้ว / ยกเลิก), journal_entry_id, created_by, created_at, cancelled_at, cancel_reason`.
- One active INV per BL (partial unique index on `billing_id` where status <> 'ยกเลิก').
- `net_received = total_amount - wht_amount`.

**`credit_notes`**: add `tax_receipt_id uuid → tax_receipts`, `status text default 'ออกแล้ว'`, `cancelled_at`, `cancel_reason`. Keep `invoice_id` (set to the INV's BL) so existing queries still work.

**`chart_of_accounts`**: insert `2130-02 ภาษีขายยังไม่ถึงกำหนด (Undue Output VAT), Liability`.

**R2 uploads**: add kind `payment-slips` to `KINDS` in `functions/_lib/files-common.js` (upload: accounting + admin roles; view: ANY_ROLE; DOCS_AND_IMAGES) and an `uploadPaymentSlip` helper in `src/lib/files.js`.

RLS: follow `048_hardened_rls_policies.sql` patterns for new tables.

### 6.2 Accounting

#### 6.2a VAT point (user decision)

The user chooses per QT which document is the tax invoice; the whole chain follows that choice:

| `vat_point` | BL is printed as | INV is printed as | Output VAT recognised at |
|---|---|---|---|
| `inv` (default for `project`) | ใบแจ้งหนี้/ใบวางบิล | ใบกำกับภาษี/ใบเสร็จรับเงิน | INV date |
| `bl` (default for `product`) | ใบแจ้งหนี้/ใบกำกับภาษี | ใบเสร็จรับเงิน | BL date |

#### 6.2b Journals

| Event | Journal | `tax_records` |
|---|---|---|
| BL created, `vat_point='inv'` | Dr 1130-01 AR (total) / Cr 4110-0x Revenue (subtotal) / Cr **2130-02** Undue Output VAT (vat) | none |
| BL created, `vat_point='bl'` | Dr 1130-01 / Cr 4110-0x / Cr **2130-01** Output VAT | OUTPUT_VAT dated BL `issue_date`, `document_no = BL no` |
| INV created, `vat_point='inv'` | Dr bank/cash `receive_account_code` (net_received), Dr 1160-01 WHT (wht_amount) / Cr 1130-01 AR (total); **plus** Dr 2130-02 / Cr 2130-01 (vat) — `reference_type = 'RC'` | OUTPUT_VAT dated INV `issue_date`, `document_no = receipt_no` |
| INV created, `vat_point='bl'` or legacy BL | cash/WHT/AR lines only (no VAT transfer) | none |
| CN created (from INV) | existing `creditNoteAccounting` logic, refund method **cash or bank only** (user decision: refund to customer); Dr revenue, Dr 2130-01 / Cr bank/cash | existing behaviour (reduce output VAT) |
| Any cancel | journal still `รอดำเนินการ` (unapproved) → mark it cancelled; already approved → **reversing journal entry** dated cancel date | linked tax record set to status `ยกเลิก` |

- Existing trigger `on_sales_invoice_status_change` branches on `vat_point`; does nothing new for `is_legacy = true`. Keep `reference_type = 'INV'` for BL journals (AR Aging/GL reports already read it).
- Revenue account: `4110-02` for solar/project, `4120-01` for `product` QTs (builder may refine).
- New journals follow the existing convention (created `รอดำเนินการ`, approved in Journal Entries page).
- INV posting runs inside the create RPC (or an insert trigger on `tax_receipts`), same transaction as the BL status change to `ชำระแล้ว` and `sales_invoices.paid_amount/remaining_amount` update.

### 6.3 Cascade cancel — rule B

One RPC: `cancel_sales_document(p_doc_type text, p_doc_id uuid, p_reason text, p_preview boolean default false)` returning the affected document list.

- **QT** → its active BLs. **BL** → its INV. **INV** → its CNs.
- **Blocked** if the target or any descendant is an active INV that is not fully offset by CNs (sum of active CN `total_amount` ≥ INV `total_amount`). Error lists the blocking INV numbers: "ต้องออกใบลดหนี้ก่อน".
- **INV itself cannot be cancelled** — the user must issue a CN (legal record stays).
- **CN can be cancelled** (reverses its JV/tax record).
- Otherwise cancel target + all descendants in one transaction, reversing each posted JV.
- `p_preview = true` returns the list without changing anything; UI shows it in a confirm dialog before the real call.

### 6.4 UI

- **Accounting sidebar** (`AccountingLayout.jsx`): new group "เอกสารขาย" with
  `/accounting/billing` (BL), `/accounting/tax-invoices` (INV), `/accounting/credit-notes` (CN). Routes added in `App.jsx`, guarded like other accounting routes.
- **Shared list component** configured by doc type, same look as `QuotationList`: columns วันที่ · เลขที่ · ลูกค้า/โปรเจกต์ · ยอดสุทธิ · สถานะ · `⋯` action menu. Action menu items depend on doc + state (e.g. BL: "สร้างใบกำกับภาษี/ใบเสร็จ", "พิมพ์", "ยกเลิก").
- **Detail page per doc**: header, amounts, chain strip (QT → BL งวด n → INV → CN, each clickable), slips gallery on INV.
- **QT form** (`QuotationForm.jsx`): payment plan section — single / installments table (seq, label, % or ฿, resolved amount, running total check).
- **QT detail + list**: installment table with per-installment status; action "สร้างใบวางบิล (งวด n)". Replaces the current direct `ensureSalesInvoiceForQuotation` call in `QuotationDetail.jsx` (that function is retargeted to create a BL for a given installment).
- **Create BL**: prefilled from QT + installment (amount not editable; dates/notes/due days editable).
- **Create INV** (modal from BL): issue date, received date, receiving account (`COMPANY_BANKS` + `CASH_SOURCES` from `PaymentActionModal.jsx`, moved to a shared lib), WHT rate/amount, slip upload (≥1 required).
- **Create CN**: reuse `CreditNoteModal`, sourced from an INV; refund method limited to cash/bank (pick account).
- **QT form**: VAT point selector (`ออกใบกำกับภาษีที่: ใบวางบิล / ใบเสร็จ`), default by QT type; locked with the payment plan once an active BL exists.

### 6.5 Existing paths that must change

- `PaymentActionModal` (from `AccountingDashboard`): non-legacy BL → opens the new Create INV modal instead of its own RC posting; legacy BLs keep the old path.
- `CustomerPoModal`: stop auto-calling `ensureSalesInvoiceForQuotation`; BLs are created only from installments.
- `ArAgingPage`: hide CN button on unpaid invoices (CN only from INV); manual `sales_invoices` insert (opening balances) kept and marked `is_legacy = true`.
- Unpaid legacy BLs (`รอเก็บเงิน`) may still get an INV; it posts cash/AR only (their VAT was already posted).
- **Print**: BL/INV/CN print modals built on `QuotationPrintModal` + `printElement` layout.
- Cancel buttons call the RPC preview first, then confirm.

## 7. Constraints

- Stack: React 18 + Vite + Tailwind, Supabase (Postgres + RLS), Cloudflare Pages Functions + R2 for files.
- Reuse house components (`ListToolbar`, `StatusBadge`, `Pagination`, `SearchableSelect`, `CurrencyInput`) and helpers (`baht`, `round2`, `calculateTaxBreakdown`, `isCancelledStatus`, `fetchUnifiedCustomers`).
- Thai status strings, consistent with existing tables.
- Migrations numbered after `049_*`; must be idempotent (`if not exists`).
- Legacy `sales_invoices` rows and their posted JVs/tax records must not change.

## 8. My calls (user may override)

- Installment `percent` applies to the QT **net total incl. VAT**; each BL's subtotal/VAT is derived proportionally via `calculateTaxBreakdown`; the **last installment absorbs rounding** so the sum equals the QT exactly.
- Running document numbers per month (not random suffix like current `generateInvoiceNo`).
- Reversing JVs rather than deleting/mutating posted JVs.
- Status string `เก็บเงินแล้ว` (existing) rather than a new one.
- QT total + payment plan + VAT point locked while an active BL exists; to change, cancel the BLs first (allowed under rule B when no INV).
- `COMPANY_BANKS` / `CASH_SOURCES` moved from `PaymentActionModal.jsx` to a lib module so both modals share them.

## 9. Left to the builder

- Component/file split of the shared list/detail.
- Whether INV posting lives in an RPC or an insert trigger (must be atomic with the BL status update).
- Print layout details.
- Test layout (pure helpers for installment resolution, chain/cancel-preview logic get unit tests in `tests/`).
