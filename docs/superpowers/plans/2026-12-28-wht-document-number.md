# Withholding Tax Document Numbers: Implementation Plan

**Goal:** every WHT document has a `WT-YL-YYYYMMNNNN` number and keeps its source number.

**Spec:** `docs/superpowers/specs/2026-12-28-wht-document-number-design.md`

- [x] Migration `226_wht_document_numbers.sql`: `source_doc_no`, `branch_code()`, `next_wht_doc_no(date)`, trigger `trg_wht_doc_no`, renumbering of existing rows.
- [x] Checks `supabase/tests/226_checks.sql`, and a row in `migration_status.sql`.
- [x] Rehearsal on a local Postgres 17 loaded with `dev_schema.sql`: run twice, checks passed, edit upsert as a signed-in user.
- [x] Frontend: manual form takes its number from the database on save; list, detail and search show the source; the PO withholding lookup in `poPaymentAccounting.js` reads `source_doc_no`.
- [x] Run 226 and its checks on dev (run by the user 2026-12-28, checks passed).
- [x] Browser test on dev 2026-12-28: list, detail, search, manual document (create, add a line, print, cancel).
- [x] One real payment from a PO on dev: `PO2026-0054`, two instalments, then cancelled (2026-12-28). Same test from an expense: `EXP2026120036`, two instalments, then cancelled (2026-12-28). Direct line of a payment preparation: `PAY2026124837`, approved, paid, then voided (2026-12-28). Same with form 53, saved and paid in one step: `PAY2026128177`, then voided (2026-12-28).
- [ ] Preview, then production after a backup. The migration goes before the frontend.
