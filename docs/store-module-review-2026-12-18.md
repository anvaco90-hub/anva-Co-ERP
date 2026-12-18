# Store module review (2026-12-18, dev, browser read-only)

Not viewed yet: returns page, issue form, adjust-stock form.

## Bugs
1. Pending-PO tab (my new 6-column table): the action column is clipped at ~1050px width. Narrow project/progress columns or hide progress on small screens.
2. Stock report modal, portrait paper: table columns overflow. FIXED 2026-12-18 in `InventoryReportModal.jsx` (min-w 800px only for landscape; smaller font/padding in portrait; category column hidden when one category is filtered). Checked in the on-screen preview only; real print not tried.

## Fix
3. Goods-receipts page header: duplicate back button vs breadcrumb; title ("ประวัติการรับวัสดุเข้าสโตร์") does not match the open pending-PO tab.
4. Reorder point is 0 on almost all items, so "ใกล้หมด" is always 0. Warn or default it on item create.
5. Unit price shows "฿ -" on 8 of 9 out-of-stock items; "สั่ง PR" has no reference price. Show last purchase price.
6. Only 1 category in use (กาว); 12 items have none, with random MAT-26xxxxx codes. Need bulk assign.
7. "ล้างข้อมูลจำลอง" button sits on the items master page. Move to admin or hide by role.

## Add
8. Pending PO: multi-select receive; filter by project.
9. Issue/return history: Excel/PDF export; filter by item.
10. Stock: cost issued per project.

## Found by click-through (dev DB, mock data written)
11. Return form accepts more than was issued: returned 6 of ชุดจับยึดแผง to PRJ-T-0001 though only 5 were issued (ADJ2026-0001, +4,140.00 baht). Issue form blocks over-stock correctly, return has no matching cap.
12. Issue form: after typing qty 5 (stock 3) then fixing to 1, the red message "ปริมาณที่ระบุจำนวนเกินกว่ายอดคงเหลือในสโตร์" stays under the item until submit.
13. Return form keeps the item and project selected after a successful save (can double-submit by accident).
- Worked: empty-submit validation on return, over-stock block on issue, issue request -> pending -> approve (ISS2026-0004, 1 bottle, 46.73 baht). No console errors.
- Mock rows written on dev: ADJ2026-0001, ISS2026-0004. Stock changed: ชุดจับยึดแผง 0 -> 6, น้ำยาล้างห้องน้ำ 3 -> 2.
- Second click-through round (all worked, no console errors): scrap 1 item from Office (ADJ2026-0002; over-stock scrap blocked, message clears when fixed), PO receive PO2026-0026 (RI2026-0026, GL posted), direct stock-in 3 x แปรงขัด, create item ITM-002 then delete it, reject issue ISS2026-0005, edit modal opens.
- Still not clicked on purpose: "ล้างข้อมูลจำลอง" (deletes data).

## Found in second round
14. "มูลค่าเบิกรวม (ที่แสดง)" on the issue/return history counts rejected issues: 6,701.73 + 46.73 (rejected ISS2026-0005) = 6,748.46. Should exclude rejected and pending.
15. Direct stock-in: typed unit price 30 but the lot was saved at 28.04 (the item's average cost) and the preview also showed 28.04. Either the price field is ignored or my typing did not register (field is hidden from screenshots). Needs a manual check.
16. A stock return (ADJ) and a scrap show up in "ประวัติรับเข้าสโตร์แล้ว" (count 24 -> 25 after my return). Title/count mislead; returns have GL "ไม่ลงบัญชี" while stock value changes by 4,140 baht (known: adjust has no JV).
17. Add-item form: required-field message is the browser's English "Please fill out this field." Other forms use Thai messages.
18. Add-item form: initial qty/unit/reorder fields look empty (grey placeholders) but are pre-filled (reorder defaulted to 5, unit to ชิ้น), so typing appends ("5"+"3" = 53). Use real placeholders or select-on-focus.
19. Edit-item modal has an editable "จำนวนคงเหลือ" field. If it saves directly it changes stock without a movement record. Not tested.
20. Issue form: the destination-required error appears twice under the project field.
21. Project/item search boxes keep old text when reopened; typing appends and gives "not found".
22. Pending-PO table at 1920px wide fits all 6 columns; clipping (item 1) only appears around 1050px.
- Stock now: ชุดจับยึดแผง 6, น้ำยาล้างห้องน้ำ 2, แปรงขัด 3 (1 scrapped, then +3), reorder-alert counts changed (หมดสต็อก 7).

## Notes
- Issues page: 3 issues, all approved, 0 pending. The pending-approval flow is untested.

## Fix status (2026-12-18, build + 625 tests pass; browser re-check pending)
- Fixed: 11 (return capped at issued minus returned, project returns only; `src/lib/returnableQty.js`), 14 (rejected issues excluded from issue total), 13 (item cleared after return/scrap save), 18 and 21 (select-on-focus on add-item fields, price field, project search; new-item initial qty default 10 -> 0), 19 (edit modal: qty read-only, not written).
- 15 was not a save bug: price field is pre-filled with the average cost, typing appended. Lot saved 30.00 and average became 28.53 as expected. Select-on-focus added.
- 23 (new): the receipts list hid a direct stock-in lot when a GRN lot had the same day, item and qty (price ignored). Fixed in `src/lib/receiptLotDedupe.js` (price must match too).
- Open: 4 (reorder points 0), 12, 16, 17, 20, 1, 3, 5, 6. Edit-modal average cost is still editable.
- Round 3 (build + 625 tests pass; browser re-check pending): 12 (stale over-stock error cleared on edit), 20 (duplicate FieldError removed; SearchableProjectSelect already prints it; also AdjustStock), 17 (add-item form `noValidate`, uses its own Thai errors), 3 (receipts page back button removed, title now "รับของเข้าสโตร์"). 1 is not a bug: the table sits in `overflow-x-auto` with `min-w-[1050px]`, so it scrolls sideways under ~1050px.
- Browser re-check (2026-12-18, dev, writes blocked by a fetch wrapper, no DB write): 11 OK (PRJ-T-0001 + MAT-2687324 shows "return up to 0", entering 1 shows "returned more than the project issued", no write request sent), 19 OK (edit modal qty input disabled), add-item form OK (qty defaults to 0, `noValidate` on), 23 OK (receipts list shows the brush 1 pc @30.00 row; title "Goods Receipts - RI"). Not re-checked: 12 and 20 on the issue form, the item-clears-after-save part of 13 (needs a real save), 3 back button.
- Browser re-check round 2 (dev, writes blocked by a fetch wrapper, no DB write): 12 OK (qty 99 shows "over stock (have 6)" plus the summary error; qty 1 clears both), 20 OK (project error shown once), 17 OK (empty add-item form shows the form's own 3 Thai errors, no native popup), 3 OK (receipts page has only the top-bar back button, at y=11; no page-level one). Still not checked: 13 item-clears-after-save (needs a real save), real print of the portrait report.
- Browser re-check round 3 (dev `uvtwigedoqnjevamcvre`, real write, user authorized; mock data): 13 OK. Scrapped 1 unit of MAT-2687324 (origin Office, dept "test"); the page showed "stock is now 5", the item selection cleared, the form reset. Side effect on dev data: MAT-2687324 stock 6 -> 5, one new scrap row in adjust history.
- 16 fixed (build + 626 tests pass): the receipts page total now counts real receipts only (`receiptTotalValue` in `src/lib/receiptLotDedupe.js`); adjustment and opening-balance lots stay listed but are left out of the total. Label is now "real receipt value (excl. adjustments/opening balance)". Browser check on dev: total 22,947.35 -> 18,807.35 (the 4,140 return excluded). Row count "28 items" still includes adjustment rows, and the per-row detail total is unchanged.
- 16 round 2 (build + 629 tests pass; checked in the browser on dev): (a) the "View: store docs / accounting docs (RI/GL)" buttons were dead (`docViewMode` was set but never used). Now accounting view lists only journal-posted lots (RI) and the total becomes "value per accounting RI"; store view lists all lots. (b) new "Source" chips (all / receipt / adjustment / opening balance). (c) count now reads "28 items (27 real receipts)". (d) business-status badge colors: receipt sky, adjustment amber, opening balance violet. (e) existing bug fixed: `shown` was missing `deduplicatedRows` in its deps, so a sort change did not re-sort. Dev numbers: all 28 rows / 18,807.35; accounting view 24 rows / 18,633.23 (the 174.12 gap = direct stock-ins with no journal). Logic in `filterReceiptView` / `isRealReceipt`, `src/lib/receiptLotDedupe.js`.

## Open decision (needs the accountant)
- Direct stock-in (no PO) posts no journal. When an employee buys goods and the company reimburses them, the flow today is two unlinked steps: (1) an expense plus the reimbursement on the expenses page, (2) a direct stock-in on the store page. The expenses module has no link to stock (no inventory/stock reference in `expensesApi.js`, `ExpenseFormModal.jsx` or the expense migrations).
- Question for the accountant: is a reimbursed purchase booked as an immediate expense, or as inventory?
  - Immediate expense: the current system is already correct for money and VAT. Small follow-up: a required "expense/receipt reference" field on the direct stock-in form so the lot can be traced (needs a `stock_lots` column, so migration 157 and a dev DB write).
  - Inventory: direct stock-in must post a journal (Dr inventory / input VAT, Cr cash or employee payable). Large change: RPC plus migration.
- Unchecked risk: `JobCostReportPage.jsx:60` reads `stock_adjustments` and may count issued stock value twice against an expense tied to the same project.
- Until answered: no code change.
- 5 fixed (build + 631 tests pass; list checked in the browser on dev): items with no average cost show the latest PO unit price as a grey reference tagged "latest PO" (grid and table), otherwise "no price yet" instead of "฿ -". The stock value column still uses `avg_unit_cost` only, so the reference price never inflates stock value. "Order PR" from the stock page now prefills the price from the latest PO when the item has no average cost (code only, not opened in a browser). Code: `src/lib/lastPurchasePrice.js`, `StockList.jsx`, `PRForm.jsx`. Shortcut: matches PO lines by exact item name, so a renamed item finds no price.
- 4: the add-item form already defaults the reorder point to 5, so only existing rows are 0. The item master list now shows "not set" (amber) for a reorder point of 0 instead of "0". Existing rows were not bulk-updated.
- 6: dev DB `uvtwigedoqnjevamcvre`, user authorized: inserted category "ไม่มีหมวด" (`code_prefix` NC, `sort_order` 99) and set it on the 12 items that had no category. Result in the browser: pills show "all 13 / glue 1 / no category 12". NOT done on preview or production: the category row is data, not a migration, so it must be created there and the null-category items updated when those environments are populated.
- 24 (new, user report): the stock page's "quick add item" modal failed with `null value in column "qty_received" of relation "stock_lots"`. Root cause: `StockList.jsx` inserted the opening lot without `qty_received` (also no `lot_type` / `received_date`). It was a second, duplicate implementation of "add item" (the item master page has the full form, which writes the lot correctly). Removed the modal, its handler and the success banner; the "+ add item" button on the stock page is now a link to `/store/items`. Checked in the browser: button is a link to `/store/items`, page loads. Not run: a real item create from the item master form with a starting qty (it was fixed earlier and not part of this change). No other code inserts into `stock_lots` without `qty_received`.
- Correction (verified on dev 2026-12-18): stock issues and stock adjustments DO post a journal (`_finalize_stock_issue_posting`, migration 079: Dr 5110-01 or 5230-01 / Cr 1140-01; `adjust_stock`, migration 043). Every approved `stock_issues` row and every `stock_adjustments` row on dev has a `journal_entry_id`. Earlier statements in this doc and in chat that "adjust/issue post no JV" were wrong. The receipts-list badge for adjustment lots said "no journal"; it now says "journal via adjustment (ADJ)". Direct stock-in and opening lots still post nothing.
- Impact on the open accounting decision above: if a reimbursed purchase is booked as an immediate expense AND the goods are then stock-in directly and later issued to a project, the issue posts Dr cost / Cr inventory (1140-01) with no earlier debit to inventory. Cost is counted twice (expense + issue) and 1140-01 goes negative. So "immediate expense" is NOT safe with a direct stock-in; the accountant's answer matters more than stated before.
- 25 (user report follow-up): `StockList.jsx` item detail edit wrote `qty_on_hand` directly (same bypass as 19). The field is now read-only and no longer written; adjust through receive / issue / return-scrap.
- 26: item form with starting qty > 0 created the item with `qty_on_hand` but no `stock_lots` row. Dev example: NC-001 "golden eagle", on hand 5, lots 0 (the only mismatch among 14 items). Issue still works (it checks `qty_on_hand`, FIFO skips silently) but lot-based screens (receipts list, quotation stock check, reports) do not see the stock, and the issue journal credits inventory with no earlier debit. Fixed in code: a `migration` lot is now created with the item (`src/lib/openingLot.js`; the item is deleted if the lot insert fails). Existing NC-001 not repaired. Not run in a browser (needs a dev write).
- 27: the "quick add item" modal on the receive page built the item code from the count of items in the category + 1, which clashes after any delete (unique `item_code`). It now uses the highest existing number + 1 (`src/lib/nextItemCode.js`, 3 unit tests) and retries up to 5 times on a unique-violation. The item master form already did this. Not run in a browser (needs a dev write); the quick form itself still creates the item with qty 0 and cost 0, so it needs no lot.
