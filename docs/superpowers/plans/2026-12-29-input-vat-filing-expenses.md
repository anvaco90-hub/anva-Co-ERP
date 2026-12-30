# Expenses on the Input VAT Filing Page: Implementation Plan

**Goal:** the filing page shows the input VAT of POs and unlinked expenses together, warns about possible repeats, and marks both in one step.

**Architecture:** `poTaxFiling.js` turns POs and expenses into one row shape; the page renders only that shape. Migration 242 stores the mark on `expenses` and marks both kinds in one transaction.

**Spec:** `docs/superpowers/specs/2026-12-29-input-vat-filing-expenses-design.md`

**Execution:** in one session, task by task. The user does all git and runs the migration.

## Review focus

- PO number inside a longer one: `PO2026-00041` must not warn for `PO2026-0004`.
- Blank or `-` vendor names and invoice numbers must never count as equal.
- One of the two lists fails to load: no filing and no export.
- A repeat of a PO filed in an earlier month, or hidden by a filter, still warns.
- An expense is cancelled by someone else while the page is open: the whole filing is refused.

## Tasks

- [x] **1. Rows and repeat check** (`src/lib/poTaxFiling.js`, `tests/poTaxFiling.test.js`). Test first.
  - `buildFilingRows({ pos, expenses, vendors })` returns `[{ key, kind: 'PO'|'EXP', id, no, date, vendorId, vendor, taxId, project, invoiceNo, invoiceDate, base, vat, month, repeats }]`, newest first; `repeats` holds PO rows.
  - `filterFiling(rows, { view, kind, month })`, `filingTotals(rows)`, `poBeforeVat(po)`.
- [x] **2. Migration 242** (`supabase/migrations/242_expense_tax_filing.sql`, `supabase/tests/242_checks.sql`, a row in `migration_status.sql`).
  - `set_input_vat_filing(p_po_ids uuid[], p_expense_ids uuid[], p_month text) returns int`, trigger `trg_expense_tax_filed_guard`.
- [x] **3. Page and menu label** (`src/pages/accounting/PoTaxFilingPage.jsx`, `src/lib/roles.js`).
- [x] **4. Verify:** all tests, build, browser on dev with writes blocked.
- [x] **5. User:** 242 and 243 run on dev 2026-12-29, both checks passed.
- [x] **6.** Real mark and unmark on the page: `EXP2026120034`, `PO2026-0048`, and `PO2026-0048` with `EXP2026120002` in one step, on dev 2026-12-29; all unmarked again.
- [ ] **7. User:** preview and production: 242 before the frontend, 243 after 242.
