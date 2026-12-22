# Compact layout template

The standard layout for every module. Use it when you build or compact a page.
Reference page: `src/pages/hr/HRDashboard.jsx`.

## List page, top to bottom

The page root uses `space-y-3`.

1. **Module tabs**: `<ModuleTabsBar attached>`, sticky. Tab badges show work that is waiting.
2. **Header**: `<PageHeader>` with an icon, a title equal to the tab name and a one-line subtitle. Actions are `size="sm"`, with one primary button per page.
3. **Summary**: `<StatCards>`, one row. Each card filters the list or opens a tab.
4. **Alerts**: one line each, only on the tabs where they matter.
5. **Filters**: `<FilterBar>` on top of the table card. It holds `<StatusTabs>` with counts, the search box and `<AccountingDateFilter>` if the list has dates.
6. **Table**: `erp-thead`; `th` is `px-3 py-2`, `td` is `px-3 py-1.5`; avatars and icon buttons are `h-7` or `h-8`.
7. **Paging**: `<Pagination className="px-3">` inside the table card.

## Detail page

- First line: document number, status and amount.
- Second line: customer or vendor, project and dates. The view toggle sits at the right end.
- Show at most 2 related documents, then "+N".

## Cards and modals

- Cards use `p-3`.
- Modal headers use `px-4 py-2.5`; modal bodies use `p-4`.

## Rules

- Show each fact once. Do not repeat a count in the cards, tabs and toolbar.
- Status uses `<StatusBadge>`. Cancelled, suspended and inactive are red (`group="danger"`).
- Truncate long text and put the full text in `title`. Never truncate an amount.
- Amounts align right with `tabular-nums`.
- Every table wraps its rows in `<TableState>`: loading, load error with a retry button, empty. A failed load must never look like an empty list.
- Pages that load several tables also show `<LoadError>` under the header, fed by `loadErrorOf(...results)` from `src/lib/loadError.js`. Never swallow a Supabase `error` into an empty list.
- Read whole tables with `fetchAll(() => query)`. A plain query stops at 1,000 rows without an error. Do not use `.limit()` on a list that is summed or searched.
- Simulated data shows only after the user asks for it.
- Dates on screen use `formatThaiDate` and printed documents use `formatThaiDateLong`, both from `src/lib/accounting.js`.
- Status colors: grey for drafts, amber for work that waits for someone, blue for work in progress, green for done, red for cancelled or failed.
- Row hover is `hover:bg-slate-50`.
- Tab changes must update the URL.
- One click on a row opens its detail: `<tr {...rowClick(() => ...)}>` from `src/lib/rowClick.js`. It goes to the document page if there is one, otherwise it opens a `<DetailModal>`. Rows with nothing more to show (line items, totals) are not clickable.

## Checklist for each page

- [ ] No feature, column or button was lost.
- [ ] Checked in light mode, in dark mode and at 600 px width.
- [ ] Checked with an empty list, long names and a cancelled record.
- [ ] `npx vite build` and `node --test tests/*.test.js` pass.
