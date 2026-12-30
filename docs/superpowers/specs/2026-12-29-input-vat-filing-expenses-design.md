# Expenses on the input VAT filing page

Status: approved by the user on 2026-12-29 and built the same day. Migration 242 was run on dev the same day and its checks passed. Size: small change. Database work goes to dev first.

## Intent

The page "ยื่นภาษีซื้อจากใบ PO" lists only purchase orders. Before filing each month, the user wants one page that shows the input VAT of both purchase orders and expenses, and can narrow it to one kind. The same VAT must not appear twice because an expense repeats a purchase order.

## User decisions (2026-12-29)

- One page for both kinds, with a choice of what to show.
- An expense that only looks like a repeat of a PO is shown with a warning and needs a confirmation. It is not hidden and not blocked.
- Extend the current page (approach A below).

## Goals

1. An expense with VAT can be marked and unmarked as filed for a month, alone or together with POs.
2. An expense created from a PO never appears. The PO row stands for it.
3. A hand-typed expense that may repeat a PO says which PO.
4. The filing marks that POs already have stay as they are.

## Non-goals

- The PP30 report. It counts tax records by document month and does not read the marks on this page. That stays so.
- VAT from fuel cards and contractor retention.
- Finding two expenses that repeat each other.
- Changing how a filed PO is protected.

## Approaches

| | A. Extend the page (chosen) | B. Rebuild it on `tax_records` |
|---|---|---|
| Gain | Small. PO marks stay. Matches the request | Totals match PP30. Includes fuel and retention |
| Cost | Totals can differ from PP30, because a PO appears before its goods arrive | Rows become goods receipts, POs without a receipt disappear, existing marks must be converted |

Hiding suspected repeats was rejected: a wrong guess would drop a VAT claim without anyone knowing.

## Which rows appear

- **PO:** unchanged. Not cancelled, VAT above 0.
- **Expense:** not cancelled, VAT above 0, and `po_id` is empty. General, internal and legacy expenses all count. A missing tax invoice number does not exclude a row; it shows "ยังไม่มี", as for a PO.

## Repeat warning

An unlinked expense gets "อาจซ้ำกับ <PO number>" when any of these is true for a PO that itself qualifies for the page:

1. The expense's reference number contains the PO number as a whole number. `PO2026-0004` must not match `PO2026-00041`.
2. Both have the same tax invoice number, ignoring case and spaces, and the vendors are not known to be different.
3. Same vendor, and the VAT differs by less than 0.01.

Vendors are the same when their `vendor_id` is equal, or when both names are filled in and equal, since the register can hold one vendor twice. The check uses every qualifying PO, including filed ones and those hidden by the current filters. All matching POs are named, each with its filing month when it is already filed (added 2026-12-29).

On dev today, rule 3 finds one case (EXP2026120002 and PO2026-0049, VAT 280). Rule 2 finds none, because none of the 33 qualifying POs has a tax invoice number. Goods receipts hold no supplier invoice number of their own (042 copies the PO's), so there is nothing else to compare.

Limits: an expense for part of a PO, with no reference and a different VAT amount, is not detected. Expenses imported from CSV have no vendor and no reference, so only rule 2 can catch them.

## The page

- Title "ยื่นภาษีซื้อ (PO / ค่าใช้จ่าย)", menu label "ยื่นภาษีซื้อ". The URL does not change, because cancel messages link to it.
- New choice: ทั้งหมด (default) / PO / ค่าใช้จ่าย. It applies to the tab counts, totals, table and export. Changing it clears the selection.
- New first data column "ประเภท". The number opens the PO or the expense. The warning sits under the expense number and links to the PO.
- The date filter uses the tax invoice date, or the document date when that is empty.
- The amount before VAT of an expense is its `subtotal`, the same base its tax record uses.
- Before filing, the confirmation gives the count of each kind. If the selection holds suspected repeats, it lists each expense with its PO.
- The export gains "ประเภท" and "อาจซ้ำกับ PO". As now, it ignores the search box and the date filter.
- If either list fails to load, the page shows the error and filing is disabled. A partial list must not look complete.
- The purchasing role can read only expenses that have a project or a PO. The database gives no error for the rest. For that role, the only one of the five with partial access, the page says the expense list may be incomplete. Only roles with accounting write access can file, as now.

## Database: migration 242

1. `expenses` gets `tax_filing_month`, `tax_filed_at` and `tax_filed_by`, with the same month check as `purchase_orders` (108).
2. `set_input_vat_filing(p_po_ids, p_expense_ids, p_month)` marks or unmarks both kinds in one transaction. It requires `can_write('accounting')` and reuses `set_po_tax_filing` for the POs. When marking, it refuses the whole call if an expense is missing, cancelled, without VAT, or linked to a PO. It is `security definer` with `set search_path = public`, because `closed_data_guard` refuses an invoker function. Execute is revoked from `public` and `anon` and granted to `authenticated`.
3. A trigger refuses to cancel a filed expense, or to change its `vat_amount` or `subtotal`, until it is unmarked. The message names the expense and the month. It covers every writer, as 125 does for POs.

The suspected-repeat check stays on the page. The database does not refuse those, because the user may confirm them.

`closed_data_guard` (220) already refuses direct writes to the new columns, so the function is the only way to set them. The cancel window (231) shows the trigger's message through its trial run, so 231 does not change.

`set_po_tax_filing` stays, so the current frontend keeps working after 242. Run 242 before deploying the new frontend, because the page reads the new columns.

## Follow-up: migration 243 (approved 2026-12-29)

A filed PO or expense cannot move straight to another month. It must be unmarked first. A trigger on both tables refuses the change, and the page does not let a filed row be ticked in the "ทั้งหมด" view. This replaces the non-goal about filed POs for this one case.

## Files

- `supabase/migrations/242_expense_tax_filing.sql`, `supabase/tests/242_checks.sql`, `supabase/tests/migration_status.sql`
- `src/lib/poTaxFiling.js`: rows of both kinds, filters, totals, repeat check
- `src/pages/accounting/PoTaxFilingPage.jsx`
- `src/lib/roles.js`: menu label
- `tests/poTaxFiling.test.js`

`expenses.vendor_id` has no foreign key to `vendors`, so vendor names and tax IDs need a separate read and cannot be embedded in the query. When an expense has no `vendor_id`, both come from its contact; with neither, the page shows "-".

## Checks

- Unit tests: linked, cancelled and zero-VAT expenses are left out; each warning rule, including the near-miss PO number and different vendors with the same invoice number; filters and totals across both kinds.
- SQL checks, rolled back at the end: mark and unmark a PO and an expense together; each refusal; a filed expense refuses cancel and a VAT change; both work after unmarking.
- Browser on dev with writes blocked: the choice, the warning, the confirmation text and the export.

## Calls made here, not by the user

- The page title and menu label.
- A filed expense still accepts edits that leave its VAT and base unchanged, such as adding the tax invoice number.
- The incomplete-list note for the purchasing role.
