# Pending PO tab: filter and sort (Store > Goods Receipts)

Status: approved by user on 2026-12-18. Size: small. Dev only, no DB change.

## Intent
The tab "นำเข้า / ตรวจรับของเข้าสโตร์" in `src/pages/store/ReceiptsList.jsx` lists POs waiting for goods receipt. It has only a search box. Store staff need to narrow and reorder the list. Default view stays newest PO first.

## Goals
- Sort control, default `order_date` newest first. Options: newest, oldest, nearest delivery date, highest grand total, vendor name A-Z (Thai locale).
- Status filter: all / waiting (not partial) / partially received. Same `isPartial` rule as the row badge.
- Due filter: all / overdue / due soon (`today` + `urgent` codes) / no date. Uses `getPoDueStatus` so it matches the badge in the row.
- Page resets to 1 when any filter or sort changes.

## Non-goals
- No vendor dropdown (search already matches vendor name).
- No change to the Supabase query, the history tab, or the tab badge count (17 stays the unfiltered total).
- No new component: reuse `TableSortFilter` and the `input` class select.

## Approaches
1. Local state in `ReceiptsList.jsx` plus a pure helper `filterAndSortPendingPos` in `src/lib/` (chosen: smallest, testable).
2. Server-side filter in the Supabase query: rejected, list is small and due status is computed client-side.
3. Shared filter component: rejected, no second user.

## Design
- New state: `pendingSortBy` (`order_desc`), `pendingStatusFilter` (`all`), `pendingDueFilter` (`all`). Separate from `sortBy` because the options differ.
- `filteredPendingPos` applies search, status, due, then sort. Pagination slices the result.
- Controls sit next to the search box, shown only on the `pending_po` tab.
- Sort ties fall back to `po_no` descending. Missing delivery date sorts last for "nearest delivery".

## Test
`tests/pendingPoFilter.test.js`: status filter, each due filter, each sort order, missing date placement.
