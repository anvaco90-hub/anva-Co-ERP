# Stock Lot Costing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Value stock at the cost of the remaining lots (first in, first out) in account 1140-01, on the store screens and in the printed stock report, for any date after the switch.

**Architecture:** Two triggers on `stock_lots` keep a booked value per lot, an append-only ledger `stock_lot_moves`, and the item totals. The stock functions take their journal amounts from the lots instead of `quantity x average`. The report reads one database function, `stock_balance_at(date)`.

**Tech Stack:** Supabase Postgres (plpgsql), React + Vite + Tailwind, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-25-stock-lot-costing-design.md`

## Global Constraints

- The user does all git and runs all SQL. No commit steps: each task ends with the list of changed files. Never write to a database without the user's yes.
- Target order: dev `uvtwigedoqnjevamcvre`, preview `nlcqwnarugheqhlbipfr`, production `kfvsncpylebtmmdqidty`. This plan covers dev only.
- Applied migrations are never edited. New files: `222_stock_lot_costing.sql`, `223_stock_balance_at.sql`.
- Live functions are patched in place: `pg_get_functiondef`, an exact anchor found exactly once (otherwise raise and change nothing), marker `lot-cost-222`, re-running is safe. Keep the `stock-value-218` markers: `migration_status.sql` counts them.
- Money is `numeric(15,2)`, quantity `numeric(12,2)`. No new npm dependency.
- User-facing text is Thai. Migration comments are English.
- Posted journals are not changed. No automatic journal for the difference at the switch.
- Suggested prices in quotations, PR, PO and BOQ are not touched.

## Review Focus

1. The report is filtered by category or search: the total is partial, so the comparison with 1140-01 must not appear. (Task 5)
2. An issue approved before the switch is cancelled after it: the lots get back what its journal credited, not `quantity x lot cost`. (Task 2)
3. A lot with cost 0 is issued: the issue line shows 0, not the estimate from the request, and the issue is not refused. (Task 2)
4. More than 1,000 remaining lots: PostgREST cuts rows at 1,000, so the function returns one `jsonb` value. (Task 4)
5. An item is out of stock today but had stock at the end of the period: it must be listed with that quantity, also under the "in stock" filter. (Task 5)

## Files

| File | Responsibility |
|---|---|
| `supabase/tests/export_stock_functions.sql` (new) | read-only export of the live function bodies |
| `supabase/migrations/222_stock_lot_costing.sql` (new) | lot value, ledger, item totals, patched functions |
| `supabase/tests/222_checks.sql` (new) | rolled-back checks of 222 |
| `supabase/migrations/223_stock_balance_at.sql` (new) | balance at a date |
| `supabase/tests/223_checks.sql` (new) | rolled-back checks of 223 |
| `src/lib/stockBalance.js` (new) | pure report logic |
| `tests/stockBalance.test.js` (new) | its tests |
| `src/components/reports/InventoryReportModal.jsx` | report |
| `src/pages/store/StockList.jsx`, `ItemsMaster.jsx`, `AdjustStock.jsx`, `IssueForm.jsx`, `src/pages/Dashboard.jsx` | values and labels |
| `supabase/tests/migration_status.sql` | lines for 222 and 223 |

---

### Task 1: Get the live function bodies and a local test database

**Files:** Create `supabase/tests/export_stock_functions.sql`. The harness lives in the session scratchpad, not in the repo.

**Interfaces:** Produces `live.json` (scratchpad): `{ function_signature: body }`, and `harness.mjs` with `loadDb(): Promise<PGlite>`, which later tasks use.

- [x] **Step 1:** Write the export as one JSON value `live` with every function, column, constraint and trigger of `public` (wider than first planned, so the harness needs no `dev_schema.sql`).
- [x] **Step 2:** Ask the user to run it on dev and paste the result. **Stop here until it arrives.** `dev_schema.sql` is from 2026-12-15 and misses migrations 160 to 221.
- [x] **Step 3:** Check that every anchor listed in Task 2 occurs exactly once in `live.json`. If one does not, correct the anchor in this plan before writing SQL.
- [x] **Step 4:** Build the harness with PGlite: roles, `profiles`, `get_my_role`, `can_write`, `auth.uid`, `auth.role`, and the tables and helpers the exported functions use (take table definitions from `dev_schema.sql` plus later `alter table` migrations). Load the exported bodies.
- [x] **Step 5:** Run `supabase/tests/218_checks.sql` in the harness. Expected: `OK: all 218 checks passed`. This proves the harness behaves like dev before anything is changed.

---

### Task 2: Migration 222, books by lot

**Files:** Create `supabase/migrations/222_stock_lot_costing.sql`, `supabase/tests/222_checks.sql`. Modify `supabase/tests/migration_status.sql`, and the header of `supabase/tests/218_checks.sql` ("valid only before 222; its cases are in 222_checks").

**Interfaces:**
- Consumes: `loadDb()` from Task 1.
- Produces:
  - `stock_lots.value_remaining numeric(15,2)`, `inventory_items.stock_value numeric(15,2) not null default 0`, `stock_issue_lot_usage.value numeric(15,2)`
  - `stock_lot_moves(id bigint identity, lot_id uuid, item_id uuid, qty numeric(12,2), amount numeric(15,2), move_date date, received_date date, lot_type text, unit_cost numeric(15,2), is_opening boolean default false, created_at timestamptz)`, indexes on `(item_id, move_date)` and `(lot_id)`
  - `consume_stock_lots_fifo_recorded(p_item_id uuid, p_qty numeric, p_issue_id uuid, p_issue_item_id uuid) returns numeric` and `consume_stock_lots_fifo(p_item_id uuid, p_qty numeric) returns numeric`: the value taken

- [x] **Step 1: Write `222_checks.sql`** in the style of `220_checks.sql` (one `do` block, ends with `raise exception 'OK: all 222 checks passed'`). Create items through `inventory_items` with no stock and receive with `receive_stock_direct`, except where a PO is named. `gl()` means the balance of 1140-01 minus its value at the start.

| # | Do | Assert |
|---|---|---|
| 1 | receive 8 at 150, then 2 at 170 | `gl()` = 1540, `stock_value` = 1540, `avg_unit_cost` = 154.00 |
| 2 | issue 8 | journal credit 1200, `gl()` = 340, `stock_value` = 340, `avg_unit_cost` = 170.00, issue line `unit_cost` = 150.00 |
| 3 | cancel that issue | lots 8 and 2 again, no new lot, `gl()` = 1540, values 1200 and 340 |
| 4 | issue 9 | credit 1370, `gl()` = 170 |
| 5 | PO of 10,000 at 0.26 VAT included, received | `gl()` rises by 2429.91 and the lot's `value_remaining` = 2429.91 |
| 6 | issue 9,000, then 1,000 of case 5 | credits 2160.00 and 269.91, item `stock_value` = 0 |
| 7 | lots 5 at 100 and 5 at 120, `adjust_stock_by` -6 with cost 999 | journal 620, `stock_adjustments.unit_cost` = 103.33 |
| 8 | receive a PO, cancel the PO | `gl()` and `stock_value` back to the values before the receipt; ledger sums for that lot are 0 and 0 |
| 9 | lot with cost 0 and quantity 3, request line cost 50, issue 3 | not refused, line `unit_cost` = 0, no journal line on 1140-01 |
| 10 | set `qty_on_hand` 5 above the lots as owner, issue more than the lots hold | refused, message contains `จำนวนในล็อต` |
| 11 | usage row with `value` = 1232 for 8 pieces of a lot at 150 (an issue from before the switch), cancel | the lot's value rises by 1232 |
| 12 | for every item touched | sum of ledger `qty` = sum of `qty_remaining` = `qty_on_hand`; sum of ledger `amount` = sum of `value_remaining` = `stock_value` |
| 13 | as `authenticated` | cannot insert, update or delete `stock_lot_moves`; can select it; `anon` cannot select; neither can execute the two consume functions |

- [x] **Step 2:** Run it in the harness without 222. Expected: an error about the missing column `stock_value` or `value_remaining`.

- [x] **Step 3: Write the tables, columns and triggers.** Rules that the checks do not fully determine:
  - `_stock_lot_value()`, BEFORE INSERT OR UPDATE on `stock_lots`, sets `new.value_remaining`:

```
insert:                       coalesce(new.value_remaining, round(qty_remaining * unit_cost, 2))
value set by the caller:      keep it   (new.value_remaining is distinct from old.value_remaining)
quantity falls to 0:          0
quantity falls:               old value - least(round((old.qty - new.qty) * unit_cost, 2), old value)
quantity rises, value not set: unchanged (the caller must give the value; only cancel_stock_issue raises it)
```

  - `_stock_lot_ledger()`, AFTER INSERT OR UPDATE OR DELETE, `security definer`: writes one move with the change in quantity and value when either is not 0, then sets the item's `stock_value` to the sum of its lots, and `avg_unit_cost` to `round(sum(value) / sum(qty), 2)` when the lots are not empty.
  - `move_date`: the lot's `received_date` for an insert and for a value-only change (a receipt's journal carries the receipt date); `current_date` for everything else.
  - `stock_lot_moves` has no foreign keys: a PO cancel deletes the lot and an item delete cascades to its lots.
  - Policy: select for `authenticated` when `(select public.get_my_role()) is not null`, the same as `stock_lots`.
  - Name the triggers `trg_stock_lot_value` and `trg_stock_lot_ledger`.

- [x] **Step 4: Seed.** Only when `stock_lot_moves` is empty: set `value_remaining = round(qty_remaining * unit_cost, 2)` on every lot, write one `is_opening` move per lot with stock dated `current_date`, and refresh `stock_value` and `avg_unit_cost` of every item. Do this before the triggers exist, so nothing is counted twice. Back-fill `stock_issue_lot_usage.value` from what the issue line really credited: minus the sum of `stock_value_moves.amount` for that line, or `quantity x stock_issue_items.unit_cost` if there is none, spread over its usage rows by quantity with the rounding on the largest row. Skip lines of cancelled issues.

- [x] **Step 5: Replace the consume functions.** One loop: `consume_stock_lots_fifo` calls `consume_stock_lots_fifo_recorded` with null issue ids, which then writes no usage rows. Order stays `received_date, created_at, id`. The value taken per lot is the lot's `value_remaining` before minus after. If quantity is left after the loop, raise `จำนวนในล็อตของวัสดุไม่พอ (ขาด %) ต้องตรวจสอบสต็อกก่อน`. The return type changes, so drop and create, then revoke from `public, anon, authenticated`.

- [x] **Step 6: Patch the live functions** (marker `lot-cost-222`):

| Function | Anchor | Becomes |
|---|---|---|
| `_finalize_stock_issue_posting` | `v_total numeric(15,2) := 0;` | adds `v_line_value numeric(15,2);` |
| | `PERFORM public.consume_stock_lots_fifo_recorded(v_line.item_id, v_line.quantity, p_issue_id, v_line.id);` | `v_line_value := public.consume_...(same arguments);` |
| | `SET unit_cost = coalesce(nullif(v_avg_cost, 0), nullif(unit_cost, 0), 0)` | `SET unit_cost = round(v_line_value / v_line.quantity, 2)` |
| | `public._stock_value_out(v_line.item_id, v_line.id, v_line.quantity * v_avg_cost)` | `v_line_value` |
| `adjust_stock` | `perform public.consume_stock_lots_fifo(p_item_id, v_abs_qty);` | takes the value into `v_val`, sets `v_eff_cost := round(v_val / v_abs_qty, 2)` and updates `unit_cost` of the `stock_adjustments` row `v_adj_id` |
| | the `v_val := case when v_diff > 0 then public._stock_value_in(...) ... end;` statement of 218 | `v_val := case when v_diff > 0 then round(v_abs_qty * v_eff_cost, 2) else v_val end;` |
| `receive_stock_direct` | ` perform public._stock_value_in(p_item_id, v_lot_id, v_val);` | removed |
| `cancel_stock_issue` | `perform public._stock_value_undo(v_line.item_id, v_line.id, v_line.quantity * v_c);` | removed |
| | `set qty_remaining = round(coalesce(qty_remaining, 0) + v_u.qty, 2)` | also sets `value_remaining = value_remaining + coalesce(v_u.value, round(v_u.qty * v_u.lot_unit_cost, 2))` |
| `cancel_purchase_order` | the `perform public._stock_value_undo(...)` statement of 218 | removed |
| `confirm_goods_receipt` | the `avg_unit_cost = case ... end,` assignment | removed: it runs after the lot insert and would overwrite the trigger's value |

  The average formulas in the other functions run before the lot changes, so the trigger overwrites them. Leave them.

- [x] **Step 7:** Rewrite `_stock_value_receipt(p_grn_id uuid, p_amount numeric)` with the same signature and the same share rule as 218. It now sets `value_remaining` of the lots of that receipt, only where `qty_remaining = qty_received`. `post_goods_receipt_accounting_and_ap` is not touched.

- [x] **Step 8:** Drop trigger `trg_stock_value_opening`, functions `_stock_value_opening`, `_stock_value_in`, `_stock_value_out`, `_stock_value_undo`, and table `stock_value_moves`. Before the drop, raise if any function body in `public` still names one of them. End the file with `notify pgrst, 'reload schema';`. The header states purpose, needs (175, 176, 204, 218), that it runs before the new frontend, and the rollback: restore the bodies saved in Task 1.

- [x] **Step 9:** Run 222 twice in the harness, then `222_checks.sql`. Expected: `OK: all 222 checks passed`, and the second run changes no ledger row.

- [x] **Step 10:** Add to `migration_status.sql`: `'222 stock lot costing', (to_regclass('public.stock_lot_moves') is not null)::text`.

  Changes made while building: the seed runs only when `trg_stock_lot_ledger` does not exist yet; usage rows of a line that found too few lots get only their share; `trg_stock_value_guard` stops users from writing `inventory_items.stock_value` (independent of 215, which is run after the frontend on preview and production); a lot that `cancel_stock_issue` creates again takes the stored value; the checks have 15 cases.

- [x] **Step 11:** Hand over: the user runs 222 and its checks on dev. **Stop until they pass.** Then read on dev, without writing: for every item the ledger, lots, `stock_value` and `qty_on_hand` agree.

---

### Task 3: Store screens and dashboard

**Files:** Modify `src/pages/store/StockList.jsx`, `ItemsMaster.jsx`, `AdjustStock.jsx`, `IssueForm.jsx`, `src/pages/Dashboard.jsx`. Create `tests/stockValueScreens.test.js`.

**Interfaces:** Consumes `inventory_items.stock_value` from Task 2.

- [x] **Step 1: Failing test** (source scan, like `tests/loadGuards.test.js`): in `StockList.jsx` and `Dashboard.jsx`, no `qty_on_hand ... * ... avg_unit_cost` product remains and `stock_value` is in the `inventory_items` select; in the five files the text `ต้นทุนเฉลี่ย` does not occur; in `AdjustStock.jsx`, `p_unit_cost` is null unless `activeTab === 'return_stock'`.
- [x] **Step 2:** Run `node --test tests/stockValueScreens.test.js`. Expected: FAIL.
- [x] **Step 3:** Use `stock_value` for the total and the row value in `StockList.jsx`, its detail panel, and `totalInventoryValue` in `Dashboard.jsx`.
- [x] **Step 4:** Labels: sort option and unit cost become `ต้นทุนของที่เหลือ/หน่วย`; the detail row `ราคาเฉลี่ย` likewise.
- [x] **Step 5:** `AdjustStock.jsx`: on the decrease tab hide the cost field, skip its validation, send `p_unit_cost: null`, and show `ระบบใช้ต้นทุนของล็อตเก่าสุดที่ถูกตัด`.
- [x] **Step 6:** `IssueForm.jsx`: the hint becomes `มูลค่าเป็นค่าประมาณ ต้นทุนจริงคิดจากล็อตเก่าสุดตอนอนุมัติ`, and the line label `มูลค่าเบิก (ประมาณ):`.
- [x] **Step 7:** Run all tests and `npx vite build`. Expected: 0 failures, build succeeds.

---

### Task 4: Migration 223, balance at a date

**Files:** Create `supabase/migrations/223_stock_balance_at.sql`, `supabase/tests/223_checks.sql`. Modify `supabase/tests/migration_status.sql`.

**Interfaces:** Produces `stock_balance_at(p_date date) returns jsonb`, `stable security definer`:

```json
{ "start_date": "2026-12-26",
  "lots": [{ "item_id": "", "lot_id": "", "received_date": "", "qty": 8, "value": 1200 }],
  "gl": { "approved": 1540, "pending": 0 } }
```

- `start_date`: the smallest `move_date` among `is_opening` moves, or among all moves if there is none.
- `lots`: ledger sums per lot with `move_date <= p_date`, only where quantity or value is not 0, ordered by item, received date, lot.
- `gl`: `sum(debit - credit)` on 1140-01 with `entry_date <= p_date`. Approved = `approved`, `อนุมัติแล้ว`, `posted`; cancelled entries are left out; everything else is pending. It is null unless `can_write('accounting')`.
- Refuses with errcode 42501 when `get_my_role()` is null. Revoke from `public, anon`; grant to `authenticated`.

- [x] **Step 1: Write `223_checks.sql`:**
  - Receive 8 at 150 dated 10 days ago and 2 at 170 dated today. At 5 days ago the item shows one lot, 8 and 1200. Today it shows two lots and 1540.
  - Issue 8 today: today shows one lot, 2 and 340; 5 days ago still shows 8 and 1200.
  - Insert 1,200 lots for one item as owner: `jsonb_array_length` for that item is 1,200.
  - A pending journal of 50 on 1140-01 raises `pending` by 50 and leaves `approved` unchanged.
  - A `store` user gets `gl` null; `anon` cannot execute.
- [x] **Step 2:** Run it in the harness. Expected: function does not exist.
- [x] **Step 3:** Write 223, run it and the checks. Expected: `OK: all 223 checks passed`.
- [x] **Step 4:** Add the line for 223 to `migration_status.sql`. The user runs 223 and its checks on dev. **Stop until they pass.**

---

### Task 5: Report

**Files:** Create `src/lib/stockBalance.js`, `tests/stockBalance.test.js`. Modify `src/components/reports/InventoryReportModal.jsx`.

**Interfaces:**
- Consumes `stock_balance_at` from Task 4.
- Produces:
  - `balanceByItem(lots) -> { [itemId]: { qty, value, lots: [{ lotId, receivedDate, qty, value, unitCost }] } }`, lots oldest first, `unitCost = round2(value / qty)`
  - `balanceDate({ end, today, startDate }) -> { date, isFuture, beforeStart }`; `end` null means today
  - `bookComparison(stockValue, gl) -> null | { book, pending, difference }`; `book = approved + pending`, `difference = stockValue - book`

- [x] **Step 1: Failing tests:**

```js
const lot = (item_id, received_date, qty, value) => ({ item_id, lot_id: `${item_id}-${received_date}`, received_date, qty, value })

test('lots are grouped per item, oldest first, with their own unit cost', () => {
  const b = balanceByItem([lot('a', '2026-12-15', 2, 340), lot('a', '2026-12-01', 8, 1200)])
  assert.equal(b.a.qty, 10)
  assert.equal(b.a.value, 1540)
  assert.deepEqual(b.a.lots.map((l) => [l.qty, l.unitCost]), [[8, 150], [2, 170]])
})
test('the balance date is the end of the period, never later than today', () => {
  const today = '2027-01-05', startDate = '2026-12-26'
  assert.deepEqual(balanceDate({ end: '2026-12-31', today, startDate }), { date: '2026-12-31', isFuture: false, beforeStart: false })
  assert.deepEqual(balanceDate({ end: '2027-12-31', today, startDate }), { date: today, isFuture: true, beforeStart: false })
  assert.equal(balanceDate({ end: '2026-11-30', today, startDate }).beforeStart, true)
  assert.equal(balanceDate({ end: null, today, startDate }).date, today)
})
test('the difference includes journals that wait for approval', () => {
  assert.deepEqual(bookComparison(1540, { approved: 1500, pending: 50 }), { book: 1550, pending: 50, difference: -10 })
  assert.equal(bookComparison(1540, null), null)
})
```

- [x] **Step 2:** Run `node --test tests/stockBalance.test.js`. Expected: FAIL, module not found. Then implement and run again. Expected: PASS.
- [x] **Step 3: Load the balance in the modal** whenever the end date changes, for every period including "current". Ignore answers that arrive after a newer request, as `fetchMovements` does. A failed load shows `LoadError` wording and no numbers; printing is disabled while loading, after a failure, and before the start date.
- [x] **Step 4: Use the balance everywhere in the modal.** Build the rows from `rawItems` with `qty_on_hand` replaced by the balance quantity (0 when absent) before any filter, so the status filters, low and out counts and the total describe the same date. An item in the balance that is missing from `rawItems` gets a row `วัสดุที่ถูกลบแล้ว`.
- [x] **Step 5: Rows.** The column `ต้นทุนเฉลี่ย` becomes `ต้นทุน/หน่วย`. One lot: one line with its unit cost. Several lots: the unit cost cell of the item line is empty, followed by one sub-line per lot with `รับ <date>`, quantity, unit cost and value. Sub-lines appear only when `showValuation` is on.
- [x] **Step 6: Footer.** Heading `มูลค่าสต็อกรวม ณ <date>`. Below it `ยอดบัญชี 1140-01 ณ วันเดียวกัน` and `ผลต่าง`, plus `รวมรายการที่รออนุมัติ <amount>` when pending is not 0. Show these only when `gl` is present, `showValuation` is on, and no category, status or search filter is set and `reportType` is not `reorder`.
- [x] **Step 7: Messages.** Before the start: `ระบบเริ่มเก็บต้นทุนตามล็อตวันที่ <date> จึงไม่มียอดก่อนหน้านั้น`. Future end: `งวดนี้ยังไม่จบ แสดงยอด ณ วันนี้`.
- [x] **Step 8:** Add source-scan assertions to `tests/stockBalance.test.js`: the modal contains no `avg_unit_cost`, and calls `rpc('stock_balance_at'`. Run all tests and `npx vite build`. Expected: 0 failures, build succeeds.

---

### Task 6: Verify on dev

- [x] **Step 1:** Confirm the browser uses this repo and dev: `supabase.supabaseUrl` contains `uvtwigedoqnjevamcvre` (on 2026-12-25 a second connected Chrome served older code on preview).
- [x] **Step 2:** With writes blocked: the report for "current", December 2026, November 2026 (message), and year 2026, in landscape and portrait. Check ITM-001 for its sub-lines, the total against `StockList` and the dashboard, a category filter (no 1140-01 lines), and mocked answers for: more than one page of items, an item with stock then but not now, and a failed load.
- [x] **Step 3:** Ask the user before real saves. Then, with a QA item: receive twice at different prices, issue, read the journal amount, cancel, decrease. Compare the report with 1140-01 after each step.
- [x] **Step 4:** Give the user the difference the report shows on dev, for the accountant.
- [x] **Step 5:** Update the rollout memory: 222 and 223 on dev; preview and production need both before the frontend; next free number 224.
