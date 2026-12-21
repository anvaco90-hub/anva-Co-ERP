# Pending PO filter and sort Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** Add sort, status filter and due filter to the pending-PO tab of the Store goods-receipts page.

**Architecture:** Pure helper `filterAndSortPendingPos` in `src/lib/pendingPoFilter.js` (tested), wired into `filteredPendingPos` in `ReceiptsList.jsx` with three new states.

**Tech Stack:** React, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-18-pending-po-filter-sort-design.md`

## Global Constraints
- Default sort `order_desc` (newest `order_date` first). Tab badge count stays unfiltered.
- Reuse `getPoDueStatus` (`src/lib/poDueStatus.js`) and `TableSortFilter`. No DB or query change.
- User does git. No commits.

## Review Focus
- Missing `expected_delivery_date` sorts last for `due_asc`.
- Vendor name falls back to `custom_vendor_name`, then empty string.
- `grand_total` null falls back to `total_amount`, then 0.
- Equal sort keys fall back to `po_no` descending (stable, deterministic).
- Changing a filter while on page 3 returns to page 1.

### Task 1: Helper with tests

**Files:** Create `src/lib/pendingPoFilter.js`, `tests/pendingPoFilter.test.js`

**Interfaces:**
- Produces: `filterAndSortPendingPos(pos, { status = 'all', due = 'all', sortBy = 'order_desc' }) -> po[]` (does not mutate input). `status`: `all|waiting|partial`. `due`: `all|overdue|soon|no_date`. `soon` = due codes `today` + `urgent`. `sortBy`: `order_desc|order_asc|due_asc|total_desc|vendor_asc`. Partial = sum(qty_received) > 0 and < sum(quantity) over `purchase_order_items`. Also export `PENDING_PO_SORT_OPTIONS` (`[{value,label}]`, Thai labels).

- [ ] Write tests: status filter (waiting/partial), each due filter, each sort incl. missing due date last, vendor fallback, tie-break by `po_no` desc, input not mutated.
- [ ] Run `node --test tests/pendingPoFilter.test.js`; expect FAIL (module missing).
- [ ] Implement helper; run again; expect PASS.

### Task 2: Wire into ReceiptsList

**Files:** Modify `src/pages/store/ReceiptsList.jsx`

**Interfaces:** Consumes Task 1.

- [ ] Add states `pendingSortBy='order_desc'`, `pendingStatusFilter='all'`, `pendingDueFilter='all'`.
- [ ] In `filteredPendingPos`, apply the search predicate, then `filterAndSortPendingPos`; add the three states to deps.
- [ ] Add them to the page-reset effect deps (`[search, startDate, endDate, ...]`).
- [ ] Render two `<select className="input text-sm">` and `TableSortFilter` next to the search box, only when `activeMainTab === 'pending_po'`.
- [ ] Empty-state text: when any filter is active, show "ไม่พบใบสั่งซื้อที่ตรงกับตัวกรอง".
- [ ] Run `npx vite build` and `node --test tests/*.test.js`; expect both pass.
