# Quotation category grouping and print visibility

Status: draft, awaiting approval.

## Intent

A project quotation built from a BOQ has many small lines. The customer document can be too long. The user must be able to hide lines with an eye toggle (as in Photoshop layers), so that a category can print as its name and total only.

## Current state

- `boq_items.category` exists. `buildQuotationItemsFromBoq` (`src/lib/boqToQuotation.js`) and `applyBoqData` in `QuotationForm.jsx` drop it.
- `quotation_items` has no category column and no order column. Some screens order by `id` (a random UUID), others do not order.
- The project print hides line prices by default and filters out service and labor lines (`getCustomerPrintItems`).

## Approaches

1. Checkboxes in the print modal, not saved. Smallest change, but the user must choose again at every print.
2. **Eye toggles in the form, saved with the quotation, plus a temporary override in the print modal (chosen by the user).** Reprints stay identical. Costs one more column.

## Design

Data (migration `156`, dev only, ask before applying):
- `quotation_items.category text` (nullable).
- `quotation_items.sort_order integer not null default 0`.
- `quotation_items.print_hidden boolean not null default false`.

Carry the three fields through: BOQ conversion (form and the direct create from BOQ pages), form load, duplicate and save. Order lines by `sort_order`, then `id`, in the form, detail page and list print.

Form and detail page: keep the current row layout. Add a category header row (name and category total) above each category, as on the BOQ screens. The form allows adding a line inside a category.

Eye toggles (project quotations only):
- Each line has an eye. Closed: the line does not print. The row stays in the form, dimmed, and still counts in every total.
- Each category header has an eye that opens or closes all its lines. It stores nothing of its own. A category with every line closed prints as its name and total.
- The detail page shows the state, read only.
- Billing-locked quotations do not re-save their lines, so their eyes are disabled.

Print modal (project quotations that have categories). The initial state comes from the saved eyes; changes here are not saved:
- `แสดงหมวด` (default on). Off gives today's flat list.
- `ราคารวมหมวด` (default on).
- One checkbox per category: show its sub-items (on unless every line is closed), plus select all / clear all. Ticking a closed category shows all its lines.

Category total is the sum of all its lines, including hidden lines and labor lines the print does not list, so category totals add up to the subtotal. It follows the pre-VAT / VAT-included display mode.

Lines without a category have no header on a quotation that has no categories. When the quotation also has named categories they get a `รายการอื่นๆ` header, so they do not look like part of the previous category. Existing quotations therefore look unchanged. A closed eye also hides an uncategorised line.

## Non-goals

- No extra header rows in `quotation_items` (PR, PO, stock issue, billing and reports read every row as a real item).
- No creating or renaming categories in the quotation.
- No backfill of existing quotations.
- No change to product quotations, billing documents, PR or PO.
- The layout of the attached sample PDF is not reproduced.

## Test

Put grouping and totals in one pure function in `src/lib/quotationPrintUtils.js`, with a `node --test` case: totals include hidden and labor lines and add up to the subtotal; uncategorised lines stay ungrouped.

## Open risk

A category made only of labor or internal cost (for example the BOQ category `12 Cost`) prints its name and total to the customer.
