# Stock Borrow and Return Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A borrow and return notebook in the store that also moves stock.

**Architecture:** Migration 244 owns every stock change through `security definer` functions on top of the lots of 222. Each document line or return has a target effect on stock; one internal function brings the applied effect to that target, so create, edit and cancel are the same operation. The page reads the tables and calls the functions.

**Tech Stack:** React, Vite, Tailwind, Supabase (Postgres functions, RLS), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-29-stock-borrow-return-design.md`

## Global Constraints

- No journal, no new account, no expense from the fee.
- Rights: `can_write('stock_issue')` (purchasing, store, admin). Everyone reads.
- Whole numbers only. New entries are refused when stock is short; corrections are saved and keep the missing quantity.
- The user runs 244 and does all git. No commit steps.

## Review Focus

- Correcting a borrow after the goods were used: stock stops at 0 and the missing quantity is stored (SQL check).
- Editing a corrected document again: the missing quantity is not cut a second time when new stock has come in (SQL check).
- Returning goods that were lent from lots of two prices: lots and value are exactly as before (SQL check).
- Two loans of one item in both directions: the stock page adds each direction apart (unit test).
- A loan due today is not overdue (unit test).

## Tasks

### Task 1: Database
Files: `supabase/migrations/244_stock_loans.sql`, `supabase/tests/244_checks.sql`, `supabase/tests/migration_status.sql`
Produces:
- `save_stock_loan(p_id uuid, p_data jsonb, p_items jsonb) returns uuid`: `p_data` = direction (`in`|`out`), party_type (`branch`|`contact`|`other`), contact_id, party_name, loan_date, due_date, fee, project_id, notes; `p_items` = `[{item_id, quantity, unit_cost}]`
- `save_stock_loan_return(p_loan_id uuid, p_kind text, p_date date, p_notes text, p_items jsonb)`, kind `return`|`lost`
- `update_stock_loan_return(p_return_id uuid, p_quantity numeric, p_date date, p_notes text)`
- `cancel_stock_loan_return(p_return_id uuid, p_reason text)`, `cancel_stock_loan(p_id uuid, p_reason text)`
- tables `stock_loans`, `stock_loan_items`, `stock_loan_returns`, `stock_loan_lots`
- [ ] Write the check file, then the migration
- [ ] Rehearse both in a local Postgres (PGlite, scratch folder only) with the real triggers of 222. Expected: `OK: all 244 checks passed`

### Task 2: Pure logic
Files: `src/lib/stockLoans.js`, `tests/stockLoans.test.js`, `src/lib/stockMovements.js`, `src/lib/receiptLotDedupe.js` and their tests
Produces: `loanView(loan, today)` = `{ lines, qty, returned, owed, shortage, status }`, `owedByItem(loans)` = `{ [itemId]: { in, out } }`, `stockMovementsOf({ lots, issues, adjustments, loanMoves })`
- [ ] Failing tests, then code

### Task 3: Screens
Files: `src/pages/store/LoansPage.jsx`, `LoanFormModal.jsx`, `LoanDetailModal.jsx`; `App.jsx`, `roles.js`, `StoreLayout.jsx`, `StockList.jsx`, `InventoryReportModal.jsx`, `auditLog.js`
- [ ] Build, all tests, then the browser with writes blocked
