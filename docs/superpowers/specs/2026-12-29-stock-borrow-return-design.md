# Borrowing and lending stock

Status: approved by the owner on 2026-12-29. Migration number: 244.

## Intent

Goods move between this company's store and other places without a sale: the Hat Yai branch, other companies, shops, people. The store must know who owes what to whom, and the stock count must stay right while the goods are out or in.

Owner decisions on 2026-12-29:
- Both directions, with the other branch and with outside parties.
- Every movement changes the stock. Borrowed goods are shown as borrowed.
- It is a notebook that also moves stock: where from, when returned, any fee, how many. No accounting entries.
- A wrong entry can be corrected even when the goods were already used.
- Purchasing can record too.
- Hat Yai has no stock in the system yet, so its side is not cut until the branch split. The split waits for the trial run (`docs/known-bugs.md`, B4).

## Goals

1. One document per loan: party, direction, items, fee, due date, return dates, and what is still owed.
2. The document and the stock change together, in one transaction.
3. The stock page shows how much of an item is still owed to others.

## Non-goals

- Journals, new accounts, or an expense made from the fee. The fee is a note on the document.
- Paying money instead of returning goods.
- Cutting Hat Yai's stock, or matching the items of two branches.
- An approval step, or a confirmation of receipt by the other side.

## Anti-goals

- A loan that looks like a purchase, a sale, or damaged goods in any report.
- Two counts of the same goods.

## Approaches

1. **A loan document of its own (recommended; the owner asked to start on this basis).** New tables and functions, on top of the existing lots.
2. **More reasons on the return and write-off page.** Smallest change, but that page posts to material cost and stores no party or balance.
3. **A second warehouse now.** Cuts both sides at once, but every page that reads the quantity on hand must learn about warehouses, and it repeats the chosen branch split.

## Behaviour

| Event | Stock | Owed |
|---|---|---|
| Borrow in | + new lot | we owe them |
| Return what we borrowed | -, the lot of that loan first, then the oldest | less |
| Lend out | -, oldest lots first | they owe us |
| Get back what we lent | +, into the same lots | less |
| Lent goods are not coming back | none | less, with a reason |

- **Fee:** one optional amount per loan. Shown on the document, used nowhere else.
- **Limits:** a return is never more than what is owed. Lending or returning is never more than what is on hand. Quantities are whole numbers, as on the other store pages.
- **Status:** outstanding, overdue (due date before today and something still owed), closed, cancelled. It is calculated, not typed.
- **Corrections:** every detail and quantity of a loan or a return can be edited, and either can be cancelled with a reason, also after the goods were used. The stock changes by the difference. A loan can not go below what was already returned; the return is corrected first. The old values stay in the audit log.
- **When a correction must take out more than is on hand:** the correction is saved, the stock goes to 0 and not below, and the document keeps and shows the missing quantity as "ต้องตรวจนับ". The store then counts and adjusts on the existing page. A new loan or return is still refused when stock is short.
- **Dates:** the document stores the real dates, in the past too. The stock changes on the day of recording, because the lot ledger dates its cuts that way.
- **Rights:** everyone can view. Purchasing, store and admin record (`stock_issue`, the same as issuing goods).

## Effect on cost and the stock report

No journal is made, but a lot needs a unit cost:
- A borrowed lot takes the last purchase price, or the average when there is none. The form asks for a price only when the item has neither. With a cost of 0, a project that uses the goods would get no material cost.
- The stock value then differs from account 1140-01 by the goods that are borrowed or lent. Most of it disappears when the goods are returned. What stays: a price difference between the goods borrowed and the goods returned, and lent goods that never come back.
- The stock report already shows the difference between the two. It gets one more line, "ผลจากของยืม-คืน", with the value of all loan movements up to the report date, so the reason is visible.

## Receiving borrowed goods (added 2026-12-29, migration 245)

- A borrowed loan is saved as waiting ("รอรับของ") and does not change the stock. The button "รับของ" in the detail window takes a date and adds the whole loan to the stock. It then makes way for "คืนของ".
- The price of the borrowed lot is taken on the day of arrival.
- Fewer goods than written: correct the quantity on the loan first, then receive.
- Goods already in hand: tick "ได้รับของแล้ว" in the form. Clearing the tick undoes a receipt entered by mistake, unless goods were already returned.
- A waiting loan is neither owed nor overdue. Lent goods are unchanged: they leave the stock on saving.
- No confirmation between the two sides (owner decision, 2026-12-29).

## New items and free dates (added 2026-12-29, migration 246)

- Borrowing in: a name that is not in the item register can be typed, with its unit and an estimated price. Saving adds it to the register (code `MAT-...`, no category, quantity 0), so its stock, issues and returns work like any other item. Lending still needs an item from the register.
- The loan date and the due date can be any date, for entries made afterwards. The form warns about a loan date in the future and a due date before the loan, but saves. Receiving and returning still happen between the loan date and today.
- The stock changes on the day the entry is recorded, also for an old loan date.

## Daily rent (added 2026-12-29, migration 247)

- Each line has an optional rate: baht per unit per day (`stock_loan_items.daily_rate`). The fee stays as a flat amount for the whole loan. Total = daily rent + fee.
- Rent starts on the loan date for lent goods and on the day of arrival for borrowed goods. A waiting or cancelled loan has none.
- Each return, and each quantity closed as not coming back, is charged up to its own date. What is still owed is charged up to today.
- Days = end date minus start date, at least 1. From the 1st to the 3rd is 2 days.
- The rent is calculated, not stored: correcting a date, a quantity or the rate changes it, also on a closed loan.
- Still no bill and no accounting entry.

## History and printing (added 2026-12-29)

- Button "ประวัติ / พิมพ์" on the loans page, for everyone who can view. Two forms: every movement by date (borrowed, returned, not coming back, with its effect on stock), or one block per loan with what is owed and the rent.
- Filters: period, direction, text, cancelled entries (hidden at first). Rent is up to the day of printing.
- Button "พิมพ์" in the detail window prints one document with both tables. Ticked rows are printed together with "พิมพ์ใบลงนาม", one sheet per loan; cancelled loans cannot be ticked. Signatures are only on this document: two people, lender and borrower. Columns that repeat the heading or are empty are left out. The combined report has none.

## Page layout (changed 2026-12-29)

- The button "วิธีใช้" in the header opens the guide in a window (`LoanGuideModal.jsx`); it takes no room on the page.
- Top to bottom: header, one filter card (status with counts and rent totals, direction and search, loan date), the table. Same layout as the input VAT filing page (`PoTaxFilingPage.jsx`).
- One row = tick box, direction, number, date, party, items, owed, due date, rent, status with a strip of returned/total (`StatusProgress.jsx`, shared by every status that has a count), and the button of the next step. That button opens the detail window with its form ready.
- Detail window: next step, form, items, rent, details, history. The form is in four numbered steps: who, what, dates and money, extras.

## Rule until the branch split

The system holds one stock. A loan from Hat Yai is correct only when those goods are not in that stock already. Goods that were bought and received in this system must not be borrowed in, because they would be counted twice. The form shows this note when Hat Yai is chosen as the lender.

**After the split:** Loans with Hat Yai that are still open at the split must be matched with Hat Yai's opening stock count.

## Screens

New store tab "ยืม-คืน" (`/store/loans`), visible to everyone; the buttons follow the right above.

```
[ค้างคืน] [รอรับของ] [เกินกำหนด] [ปิดแล้ว] [ยกเลิก]   [ทั้งหมด v]   [+ ยืมเข้า] [+ ให้ยืม]
เลขที่              ประเภท   คู่ยืม        วัสดุ       จำนวน  คืนแล้ว  ค้าง  กำหนดคืน
BR-YL-2026120001  ยืมเข้า   สาขาหาดใหญ่  สายไฟ 2.5   10      4      6   15/01/2027
BR-YL-2026120002  ให้ยืม    ร้าน ก.       สว่าน        2      0      2   เกิน 3 วัน
```

- **Form:** direction, party (Hat Yai branch, a contact from the register, or a typed name), date, due date (optional), fee (optional), project (optional, for information only), note, and one or more items.
- **Detail window:** items, what is owed, history of returns with user and date, and the buttons return, not coming back (lent goods only), edit and cancel.
- **Stock page:** next to the quantity, "ยืมมาค้างคืน 10" and "ให้ยืมอยู่ 2". Both come from the loans, not from the lots: borrowed goods that were already used are still owed, so the figure can be higher than the quantity on hand.

## Data

- `stock_loans`: number, direction, party type, contact, party name, dates, fee, project, note, cancelled by, at and why.
- `stock_loan_items`: loan, item, quantity, unit cost.
- `stock_loan_returns`: one row per returned or lost line, with date, note, user and cancel details.
- `stock_loan_lots`: append-only list of what each entry did to which lot (quantity and value), including the missing quantity of a correction.
- Row level security: read for signed-in active users, no direct writes, nothing for `anon`. Audit triggers as on other documents.
- Functions, `security definer`: create, edit, return, not coming back, correct or cancel an entry. They check `can_write('stock_issue')`, keep `qty_on_hand` themselves and lock the item rows first. The triggers of 222 keep the value.
- Lots of borrowed goods get the new type `borrow`. `receipt` would change the last purchase price (225) and count as a purchase.
- Number: `next_monthly_doc_no('BR-' || branch_code() || '-', date)`, so it already carries the branch.

## Existing places to change

- `ReceiptsList.jsx`, `receiptLotDedupe.js`: borrowed lots are left out of the receipts list. They are not purchases, and the new tab shows them.
- `stockMovements.js`, `InventoryReportModal.jsx`: loan movements come from the loan tables, so in, out and balance agree. The new line of the comparison.
- `StockList.jsx`: the two labels above.
- `roles.js`, `StoreLayout.jsx`, `App.jsx`: tab and route.
- `auditLog.js`: table names.

## Checks

- SQL check file that always rolls back: all five events, partial returns, corrections before and after the goods were used, the missing quantity, every refusal, rights per role, lots equal to `qty_on_hand`, and no new journal.
- Unit tests: status, amount owed, movements, receipt filters.
- Browser on dev with writes blocked. Real saves only after the owner's yes.

## Rollout

The owner runs 244, 245, 246, then 247 in the SQL Editor, dev first, before the frontend. Preview and production need 222, 225 and 226 first.
