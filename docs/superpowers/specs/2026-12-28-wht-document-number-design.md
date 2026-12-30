# Withholding tax document numbers

Status: approved by the user on 2026-12-28. Size: small change.

## Intent

The WT page shows documents from several sources. Only manual ones had a WT number, and that number was random. Every withholding tax document must have a WT number, whether it comes from a PO, an expense, a payment preparation, labor, retention or the manual form.

## Decisions

- Format: `WT-YL-2026120001` (type, branch, year and month of the document date, running number per month).
- One number per certificate: same source, date and payee share it.
- Existing documents are renumbered too, including filed and cancelled ones.
- The source number moves to a new column, `source_doc_no`. It is shown under the WT number and can be searched.
- The number can no longer be typed by hand. A manual document gets it when it is saved.

## Approaches

1. **One database trigger on `tax_records` (chosen).** Covers every source, present and future, without changing a payment function.
2. Change each payment function. Four large functions that also write journals, each patched in place. More risk, and a new source could be missed.
3. Show a WT number on screen only. The certificate and the filing need a stored number.

## Limits

- A labor round that is un-posted and posted again gets new WT numbers.
- A number is used up when saving a manual document fails after the number was taken.
- Certificates printed before the change show the old number. It stays in `source_doc_no`.

## Not included

Branch codes in other document types (B3) and separate books for Hat Yai (B4) in `docs/known-bugs.md`.
