# Quotation to purchasing link, and one workflow chart

Date: 2026-12-09. Status: draft, waiting for approval.

## Why

The company works as: BOQ (optional), quotation (QT), purchase requisition (PR), purchase order (PO), goods receipt into stock. The app does not keep these documents connected, so the QT does not show how far purchasing has got.

Causes found in the code:

1. Commit `4beb637` replaced the "open PR" buttons on `QuotationDetail.jsx` with "open PO" buttons.
2. `PRForm.jsx` and `POForm.jsx` have no field to choose a QT. A project alone is not a link (`salesFlowUtils.js`, `buildQuotationPoQuerySpecs`, on purpose).
3. `PRForm.jsx` saves the link in a second `update` and ignores most errors from it.
4. When only a PR covers a shortage, the QT page says the PO is fully ordered.
5. `ProjectDetail.jsx` links to `?project=`, which neither form reads.

## Goals

- A PR made from a QT, or linked to one by hand, shows on that QT, and so do its POs and receipts.
- QT, PR and PO pages show the same workflow chart.
- Applies to both quotation types (product sales and project work).

## Non-goals

- No database change and no migration.
- No change to the `PurchasingHub` lists or their 4-step mini chart.
- No change to permissions, accounting, or stock posting.
- Nothing is blocked from saving. Missing PR gives a warning only.

## Approaches considered

| Question | Options | Chosen |
|---|---|---|
| How a PR made from the purchasing menu gets a QT | A: QT field on the PR form. B: link by project (sibling QTs would mix). C: only from the QT page | A |
| Where the "office purchase" choice lives | 1: new column on `purchase_orders` (needs SQL). 2: form only, not saved | 2 |
| What "same chart" means | A: one chain from QT to AR on all three pages. B: same look, separate steps | A |

## Decided by the user

### Quotation page

- The "open PO for the shortage" button and the per-line "open PO" links become "open PR".
- Opening a PR does not need customer approval.
- Rejected, expired and cancelled QTs show no PR button and cannot be chosen on the PR form.
- A PO is opened from the PR page.

### PR form

- A searchable QT field. It is filled automatically when the chosen project has exactly one approved QT. It may be left empty.

### PO without a PR

- Office supplies may be ordered without a PR, with no warning.
- Everything else, including central stock replenishment, shows a warning and can still be saved.

### The chart

Used on QT, PR and PO pages. The card style follows the current QT page.

1. Quotation
2. Sent to customer
3. Customer approved
4. PR
5. PO
6. Goods received
7. Issued and delivered (the stock issue buttons live here)
8. Accounting (AR)

- Enough stock and no purchase documents: steps 4 to 6 are grey, "no purchase needed", and step 7 is available.
- A PR or PO with no QT shows all steps, with the quotation steps grey, "no quotation".

## Proposed by Claude, please check

These are not decided yet.

1. **Picking a QT on the PR form only links it.** Items already typed are not replaced. (Items are still pulled in when the PR is opened from the QT page, as today.) The limit: the QT page matches ordered items to quoted items by name (`summarizeQuotationPrCoverage`). An item typed under a different name still shows as short after linking.
2. **QT choices follow the project.** With a project selected, only that project's QTs are listed. With no project, all open QTs are listed.
3. **Linking old PRs.** An existing PR with no QT can be linked by editing it. Its POs then show on the QT. Once a PR is ordered and already has a QT, the field is locked.
4. **On PR and PO pages the chart covers the whole QT**, including its other PRs and POs. The current document is shown in bold.
5. **Buttons** appear on the page that can do the work. Other pages show a link to that page. Print PDF, receive goods, "add another PO" and the AP link keep working.
6. **No QT:** steps 7 and 8 are grey, "not applicable". A PO with no PR shows step 4 grey, "no PR".
7. **Layout:** two rows of four cards.
8. **Office choice:** on a new PO with no PR, a field with two values, "office supplies" and "other". The default is "other". The warning appears when saving a new PO, not when editing. Office supplies with a project or QT selected still warns.
9. **Stock issue and billing still need customer approval**, as today. Only the PR no longer waits.

## Build notes

### Two gates, not one

Today `canOpenPr` (from `canCreatePrFromQuotation`) means "customer approved" and controls three things. Split it:

- PR gate: false only for rejected, expired and cancelled QTs. Used by the PR button, the per-line PR links and the PR form QT list.
- Approval gate: unchanged. Used by stock issue and billing.

Call sites to review: `QuotationDetail.jsx` lines 591, 1077, 1218, 1249, 1474, 1585, 1609; `computeQuotationWorkflow` (returns `canOpenPr`, and its "waiting for approval" text says the PR must wait); the `isApproved` warning in `PRForm.jsx`.

### Data for the chart

PR and PO pages load only their own document today. Add one shared loader, used by all three pages: the QT and its items, `fetchQuotationLinkedDocs` (PRs, POs, issues, invoices), inventory items. The stock figures come from `buildIssuedQtyByItemId`, `checkQuotationStock` and `summarizeQuotationStock`. `deliveryProgress` is computed inside `QuotationDetail.jsx` and moves to `quotationStockCheck.js`.

### Keep

- `computeQuotationWorkflow`: build the 8 steps on top of it. It has tests, and `QuotationDetail.jsx` reads `activePRs`, `activePOs`, `latestInvoice` and `totalRemaining` from it.
- `CompactProcurementSteps` and `computeProcurementFlow`: `PurchasingHub.jsx` imports them.

### QT page buttons and the step each moves to

| Button | Step |
|---|---|
| Send to customer, print PDF | 2 |
| Record customer approval, view evidence | 3 |
| Open PR | 4 |
| Quick receive and deliver | 6 |
| Issue from stock, detailed issue form | 7 |

The QT list badge needs no code change. It reads the same links.

### Other

- One pure function builds the 8 step states from the QT, PRs, POs, receipts, stock summary, issues and invoices. One component draws them. It replaces the full-size `ProcurementWorkflowStepper` chart and the inline chart in `QuotationDetail.jsx`.
- Step 5 is done when every active PR has an active PO. `shortcut: a partly ordered PR counts as done, compare line quantities if that misleads.`
- Steps 4 to 6 show "no purchase needed" only when there are no PRs or POs, so received goods do not hide their documents.
- Changing or clearing the QT field must also remove the automatic "อ้างอิงใบเสนอราคา: QT-..." line from the PR notes, because the QT page also matches on notes.
- If saving the link fails after the PR is created, open the PR page and show the error. Do not leave the user on the form, where saving again would create a second PR.
- Both forms read `?project=`.
- The `quotation_id` path in `POForm.jsx` stays, although no button leads to it any more.
- Tests with `node --test` for the step function: no QT, enough stock, PR without PO, partial receipt, rejected QT.
