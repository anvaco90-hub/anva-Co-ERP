# WHT documents: seven form types and editing

Date: 2026-12-14. Approved by the user in chat.

## Forms

`tax_records.tax_type` is one of `WHT_1`, `WHT_1K`, `WHT_2`, `WHT_2K`, `WHT_3`, `WHT_3K`, `WHT_53` (`WHT_FORMS`). Payment RPCs still write only `WHT_3`/`WHT_53`; the others come from manual creation or editing. The 50 tawi form has no box for monthly ภ.ง.ด.1, so it ticks 1ก.

## Editing

Every field of every document is editable, including documents created by a payment (option "ค"). The journal entry is never changed. Filed rows stay locked until reset; cancelled rows are not editable.

- A confirm dialog lists the changes. It turns red when money or the date changed on a document that has a journal entry.
- `edit_note` (migration 149) keeps the history; the list shows a badge, red when the books may differ.
- Lines whose amount, rate and VAT mode are untouched keep their stored money.
- One upsert saves the document. Removed lines become `ยกเลิก`, nothing is deleted.

## Approaches considered

- Lock money fields on payment documents: keeps the books matching. Not chosen.
- Manual documents only: simplest. Not chosen.
- Edit everything with warnings: chosen by the user, who accepts that the books can differ.

No record of who edited.
