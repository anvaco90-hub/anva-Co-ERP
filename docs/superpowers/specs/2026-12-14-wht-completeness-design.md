# Withholding tax (WHT): complete data, certificates and filing output

Status: draft, waiting for approval. No code has been changed for this design.

## Intent

The WHT screen (`/accounting/withholding-tax`) should be usable for real filing, the way common Thai accounting software is. Two outputs, both from the same data:

1. A file the accountant imports through RD Prep / e-Filing.
2. Printed 50 tawi certificates plus PND summary and attachment sheets for manual keying.

The real company name, tax ID and address are not known yet. Users must be able to enter them in the app later.

## Current state (verified in code and on the live schema)

- WHT rows in `tax_records` come from five writers, each filling a different payee shape:

  | Writer | Payee data stored |
  |---|---|
  | `pay_expense` | `contact_id` only |
  | `pay_po_ap` | `contact_id` only |
  | `pay_payment_preparation` | recipient name, tax ID, address |
  | `post_module_jvs` (labor, retention) | `party_name` only |
  | Manual form | recipient name, tax ID, address |

- Payroll (`payroll_entries.wht_amount`) never reaches the WHT screen.
- 0 of 10 contacts have a tax ID. Nothing requires one.
- The WHT page export passes field names that `exportRDPrepWHT` does not read, so tax ID is all zeros and name is empty.
- The manual form writes columns that do not exist in `withholding_taxes` and swallows the error. The table has 0 rows.
- The printed 50 tawi has no payer tax ID or address, one income line, and a fake signature graphic.
- Four different company tax IDs are hard-coded across print documents; `companyProfile.js` holds a placeholder.
- `tax_records` is readable by every signed-in role. `payroll_entries` and `employees` are HR only.

## Goals

- Company data entered once, used by every printed document.
- Every WHT row resolves to the same payee fields, whoever wrote it.
- Missing data is visible before filing; no file or certificate is produced with blank required fields.
- RD file, 50 tawi, PND 3 / 53 / 1 summary and attachment sheets, PND 1 Kor.

## Non-goals

- Gross-up calculation for "paid on behalf" conditions.
- PND 54, e-Withholding Tax, direct submission to the Revenue Department.
- Pixel copies of the official PDF forms.
- Changing how payments or journals are posted.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| A | Fix the broken spots only | Small, but new rows stay incomplete |
| **B (chosen)** | Make the data complete at one place, then add outputs | Needs a migration; no payment RPC is rewritten |
| C | New certificate tables, one certificate per payment | Most correct, touches every payment path |

## Design

### 1. Company profile

New single-row table `company_profile`: legal name, 13-digit tax ID, branch code, address, postcode, phone, authorized signer name, signature image key, stamp image key.

- Edited in the existing account settings page (`ตั้งค่าบัญชี`).
- RLS: any signed-in role with a profile reads; `can_write('accounting')` writes.
- Images upload through the existing file upload flow. With no image, the certificate prints an empty signature line. The fake "E-SIGNATURE" graphic is removed.
- All places that hard-code company identity read this table instead.
- As in FlowAccount, a later change affects new documents only. When a WHT row is marked filed, the payer data is stored on the row (`payer_snapshot jsonb`).

### 2. Payee data

- A `before insert` trigger on `tax_records` (WHT types only) fills blank `recipient_name`, `recipient_tax_id`, `recipient_address`, new `recipient_branch`: by `contact_id` (contacts, then vendors), else by an exact and unique contact name match on `party_name`. No match leaves them blank.
- `shortcut: name matching for labor and retention payees; add a contact picker to those forms if names collide.`
- Unfiled rows with blank fields fall back to the current contact when read. Marking filed stores what was used.
- The WHT page shows a "missing data" badge and a "complete payee" action. It saves to the contact (creating one if needed) and links the row, so a module re-post finds it again by name.
- Payments are not blocked by a missing tax ID. Export and certificate printing are, with a list of what is missing.

### 3. One reader

A pure function in `src/lib/` turns a row plus contact into the payee, income and tax fields. Screen, certificate, summary sheets, RD file and the tax reports page all use it. It has unit tests.

### 4. Manual form

One `tax_records` row per income line, same `document_no`. New column `wht_condition` (1 withheld, 2 paid for the payee always, 3 paid once; default 1). Errors are shown. Writes to `withholding_taxes` stop; the table is left in place. Status changes apply to all rows of the document.

### 5. Outputs

- 50 tawi: grouped by document and payee, several income lines, payer and payee identity, condition, sequence number in the month.
- PND 3 / 53 summary and attachment sheets.
- RD file: one builder, used by both export buttons. Marking rows filed stays a separate confirmation.

### 6. Payroll: PND 1 and 1 Kor

Salary amounts are **not** copied into `tax_records`, because every role can read it.

- A `security definer` RPC returns paid payroll tax rows to admin, accounting and HR.
- New table `tax_filings` (form, year, month, filed_at, filed_by) holds filed status for payroll forms.
- PND 1 Kor sums paid payroll per employee for the year, including employees with zero tax.
- `employees` gains an address column; `id_card_no` already exists.
- No journal or expense is created for payroll.

### 7. PND 2 Kor and 3 Kor

Deferred until the accountant confirms. 2 Kor applies only if the company pays interest or dividends. For 3 Kor the only readable source names government bodies as filers.

## Delivery order

| Phase | Content | Migration |
|---|---|---|
| 1 | Company profile and replacing hard-coded identity | yes |
| 2 | Payee trigger, one reader, form fix, export fix, 50 tawi | yes |
| 3 | PND 3 / 53 sheets, RD file to official layout | no |
| 4 | PND 1 and 1 Kor | yes |
| 5 | PND 2 Kor / 3 Kor, if confirmed | to be decided |

Each phase ends with tests, a build, and a browser check.

## To confirm with the accountant or from official documents

- Required items on 50 tawi against the current Director-General notification.
- Who must file 3 Kor, and the current filing deadlines.

## Phase 3 as built

- Source: RD "FORMAT" v2.0 (16/06/2568) for PND 3/3 Kor and PND 53, https://www.rd.go.th/63724.html.
- `src/lib/rdFile.js` writes the file and numbers the attachment lines; the sheet (`pndSheet.js`) and 50 tawi use the same numbering.
- Addresses are parsed from the one-line text (approach chosen by the user: no new contact fields).
- Assumed, to confirm with the accountant: sender role 1, section 3 tredecim only, branch type V, filing channel 1 (file deposit), sender ID 0000, and the replacement of banned characters ("/" to "-").
- Not yet test-imported into any Revenue Department program.

## Phase 4 as built

- Migration 150: `employees.address`, `payroll_tax_rows(year)` (admin, accounting, management), `tax_filings`.
- PND 1 / 1 Kor come from paid payroll only; manual WHT_1 documents are excluded (user decision).
- The monthly PND 1 lists every paid employee, including those with no tax (user decision).
- Employee ID card number and address are entered on the employee form.
- Assumed, to confirm with the accountant: income type 1 (40(1)), condition 1, tax rate field 0.00.
- Not included: 50 tawi for employees.
