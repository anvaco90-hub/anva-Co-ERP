# Stock valued by lot (first in, first out) in the report and in the books

Status: approved by the user on 2026-12-25. Size: project, two phases. Database work goes to dev first.

## Intent

The accountant closes the store at year end from the printed stock report. The report values stock at the moving average (`qty_on_hand x avg_unit_cost`), which the accountant cannot use. Stock that is left must be valued at what its most recent purchases really cost.

User decisions on 2026-12-25:
- Value the remaining lots at their own purchase price (first in, first out). Not "last price x all pieces".
- Change the report and the books together, so both show the same stock value.

## How it works today

- Lots already exist. `stock_lots` holds `received_date`, `qty_remaining` and `unit_cost`, and every decrease cuts the oldest lot first. On dev the lots match the quantity on hand for all 10 stocked items.
- The books do not use them. An issue credits 1140-01 with `quantity x avg_unit_cost`. A stock decrease uses the typed cost, or the average.
- `stock_value_moves` (218) tracks the booked value per item, not per lot.
- `stock_issue_lot_usage` (175) records which lots an issue used. A stock decrease through `adjust_stock` records nothing.
- The report has month, year and custom periods, but the balance and the value are always those of the moment of printing.

Example, item ITM-001: 8 pieces at 150 and 2 at 170, booked at 1,540. Issuing 8 leaves 308 in the books (average 154), while the 2 remaining pieces cost 340.

## Goals

1. An issue or a stock decrease is booked at the cost of the lots it used.
2. Every lot knows its remaining booked value. The sum over all lots is the store value on every screen.
3. The report shows the quantity and value at the end of the chosen period, one sub-line per remaining lot.
4. The report shows the balance of 1140-01 at the same date and the difference, so the accountant can check it.
5. Cancelling a document puts back exactly the quantity and value it moved.

## Non-goals

- Journals already posted are not changed. No automatic journal for the difference that exists at the switch.
- Prices suggested in quotations, PR, PO and BOQ keep their current rule. They read `avg_unit_cost`, whose meaning changes slightly (see Design 2).
- Choosing a lot by hand when issuing. The oldest lot always goes first.
- The cost of goods returned from a project stays the cost typed on the adjustment form.

## Anti-goals

- A report total that differs from the books with no explanation on the page.
- A past balance shown for a date the system cannot reconstruct.

## Approaches

1. **Report only.** Small, no database change. The report and 1140-01 drift apart after each issue and need a manual entry every year. Rejected by the user.
2. **Report and books, with a value per lot and a movement ledger (chosen).** Exact at any later date, and cancellations reverse exactly. It needs a migration that touches the stock functions.
3. **Report and books, with past balances calculated backwards** from the current quantity and the newest lots. No new table, but it is wrong when a receipt is backdated or an issue is cancelled in a later period. Rejected.

The user chose between 1 and 2. Option 3 is a variant of 2 that was rejected while writing this document.

## Design

### 1. Lot value and ledger (migration 222)

- `stock_lots.value_remaining numeric(15,2)`: the part of the booked value still in the lot.
- New table `stock_lot_moves`: `id, lot_id, item_id, qty, amount, move_date, created_at`, plus a copy of the lot's `received_date`, `lot_type` and `unit_cost`, because cancelling a PO deletes the lot. `lot_id` therefore has no cascading delete.
- A trigger on `stock_lots` writes the ledger. All paths (goods receipt, direct receipt, opening stock, issue, adjustment, both cancellations) already change `stock_lots`, so none can be missed:

| Change to the lot | Value moved |
|---|---|
| Insert | `value_remaining` if given, otherwise `qty_remaining x unit_cost` |
| Quantity decreases | `qty x unit_cost`, never more than the lot holds; the last piece takes everything left |
| Quantity increases (cancelled issue) | the value stored on the usage row |
| Value changes, quantity does not (goods receipt posted, VAT rounding) | the difference |
| Delete (cancelled PO) | minus everything left |

- `move_date` is the lot's `received_date` for a new lot and for a value-only change, because receipt journals carry that date. For everything else it is the current date, as in the journals.
- Existing lots get one opening row each, dated on the day the migration runs, at `qty_remaining x unit_cost`.
- Row level security: read for every signed-in role, as on `stock_lots` (every role can open the store page and its report). No direct writes.

### 2. Item totals

- New column `inventory_items.stock_value`: the sum of `value_remaining`, kept by the same trigger.
- `avg_unit_cost` becomes `stock_value / quantity in lots`, rounded to 2 decimals, and is refreshed after every movement. With no stock left it keeps its last value. This replaces the moving-average formulas in the functions below.
- Screens stop multiplying quantity by average and read `stock_value`.

### 3. Functions to change

| Function | Change |
|---|---|
| `consume_stock_lots_fifo_recorded` | returns the value it took and stores it on the usage row (new column `value`) |
| `consume_stock_lots_fifo` | returns the value it took |
| `_finalize_stock_issue_posting` | journal amount = value taken; `stock_issue_items.unit_cost` = value / quantity |
| `adjust_stock` | a decrease uses the value taken and ignores the typed cost; an increase is booked at the last purchase price since 225 |
| `cancel_stock_issue` | restores quantity and stored value to the same lots |
| `confirm_goods_receipt` | its average formula is removed, because it runs after the lot insert |
| `cancel_purchase_order`, `receive_stock_direct` | the 218 calls are removed; their average formulas stay but the trigger runs later and wins |
| `post_goods_receipt_accounting_and_ap` | spreads the booked amount over its lots (the 218 rule, now on `value_remaining`) |

- `stock_value_moves` and its helper functions are replaced by the ledger and removed in the same migration.
- If the lots hold less than the quantity to be issued, the function refuses with a Thai message. Today it silently cuts what it finds.
- Live function bodies were patched by earlier migrations. The plan must start from `pg_get_functiondef` on dev, not from the migration files or `dev_schema.sql` (dated 2026-12-15).

### 4. Report

A database function `stock_balance_at(p_date)` returns the remaining lots (item, received date, quantity, value) from the ledger. `InventoryReportModal` uses it for every period; "current" means today.

```
รหัส      รายการ      คงเหลือ  หน่วย   ต้นทุน/หน่วย   มูลค่ารวม
ITM-001   (ชื่อวัสดุ)      10   ชิ้น                   1,540.00
          รับ 01/12/69     8            150.00        1,200.00
          รับ 15/12/69     2            170.00          340.00
---------------------------------------------------------------
มูลค่าสต็อกรวม ณ 31 ธันวาคม 2569                       1,540.00
ยอดบัญชี 1140-01 ณ วันเดียวกัน                          1,540.00
ผลต่าง                                                     0.00
```

(The dates in the sketch are made up.)

- An item with one lot stays on one line.
- The two account lines show only for `admin`, `management` and `accounting`, and only when the report is not filtered. They include journals waiting for approval, because an adjustment changes stock before its journal is approved; that part is named on its own line when it is not zero.
- A period that ends before the switch date shows a message instead of numbers: the ledger starts on that day. A period that ends in the future uses today and says so.
- The column "ต้นทุนเฉลี่ย" is removed from this report.

### 5. Other screens

- `StockList.jsx` and `Dashboard.jsx`: total value from `stock_value`. The label "ต้นทุนเฉลี่ย" becomes "ราคาซื้อล่าสุด/หน่วย" on store pages and shows the unit cost of the newest receipt of the item (user decision after the first build). The total value stays the value of the lots, so quantity x price is not the value.
- `IssueForm.jsx`: the amount shown before approval is an estimate and is labelled so, because the lots are chosen at approval.
- `AdjustStock.jsx`: no cost is typed or sent. A decrease takes the cost of the lots; a return is booked at the last purchase price (migration 225, user decision). Goods issued at 150 and returned after a purchase at 170 therefore lower the project cost by 170 each.
- Last purchase price: `inventory_items.last_unit_cost`, kept by a trigger on `stock_lots` (225). Quotation, PR, PO, BOQ and direct receipt suggest it through `lastPriceOf`. Sales documents get no price from the store, because a cost is not a selling price.
- Project cost reports read `unit_cost` of the issue line and need no change. Quantity x unit cost can differ from the journal by rounding, as it already does since 218.

## Order of work

1. **Phase 1, books:** migration 222, its check file, store screens. The user runs it on dev.
2. **Phase 2, report:** migration 223 with `stock_balance_at`, and the report.

Phase 1 comes first because the report reads the ledger that phase 1 creates. This reverses the order mentioned in the chat. On preview and production both migrations run before the new frontend is deployed. The old frontend keeps working with them.

## Checks

SQL check file, always rolled back:
- Lots 8 at 150 and 2 at 170: issuing 8 credits 1,200 and leaves 340; issuing 9 credits 1,370 and leaves 170.
- Cancelling that issue restores the same lots and 1,540.
- 10,000 pieces booked at 2,429.91: after the last piece nothing is left.
- A decrease uses lot cost even when another cost is sent.
- Cancelling a PO removes exactly the booked value.
- A backdated direct receipt appears in the balance of its own date.
- For every item: the ledger, the lots, `stock_value` and `qty_on_hand` agree.
- An issue larger than the lots is refused.

JavaScript tests: grouping lots into report lines, totals, and the message for a date before the switch. Then a browser test on dev.

## Risks

- **Difference at the switch.** Lot values and 1140-01 may already differ. Measured on dev on 2026-12-25: lots 14,175.14 against 14,176.03 at average cost. 1140-01 itself was not read. The report shows the difference and the accountant decides on a single entry.
- **Change of accounting method.** The accountant should confirm first in, first out as the company's method before go-live, because it must be used consistently.
- **Goods received but not yet posted** are in stock before they are in 1140-01 and show up as a difference until posted.

## Left to the builder

Names of triggers and helpers, index choice, exact Thai wording of errors, and how the sub-lines look on portrait paper.
