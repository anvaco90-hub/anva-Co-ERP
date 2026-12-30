# Preview test fixes before production - design

Status: draft, waiting for approval. Date: 2026-12-15.

## Intent

The owner tested the app by hand on the preview environment (department by department) and found 12 problems. All of them must be fixed (or explained) before production goes live. Production (`kfvs`) will be built last, from a fresh dump of dev, so every fix has to exist in dev first.

Not tested yet by the owner, and out of scope here: projects, dashboard, the other accounting modules.

## Goals

- Each finding below is either fixed with a test or closed with a written reason ("by design").
- Money, stock and tax numbers stay consistent between modules (no wrong or duplicated records).
- The owner can retest one department at a time.

## Non-goals and anti-goals

- No new features beyond the list. No redesign of screens.
- The anon-access security fix is a separate, mandatory task before production. It is not part of this work, but nothing here may widen access.
- Failure even if tests pass: a fix that changes posted journal amounts or stock quantities without the owner knowing.

## Findings, grouped by department

Root causes marked "confirmed" were read in the code on 2026-12-15. Others still need investigation (first step of each task).

### A. Accounting
1. Two findings: the payment window bank list, and the receive-money form account list, do not match the account settings page. Probably one cause (`PaymentChannelFields` / `company_payment_accounts` vs account roles). Not confirmed.
2. Expense with installment payment: after paying some installments, business status and accounting status do not update. Not confirmed.
3. Withholding tax (WHT) must be selectable, from none up to 15%, on every screen that handles WHT. Owner decision: free percent input, range 0 to 15, default empty (no WHT). Screens to find in the plan (candidates: `PaymentActionModal`, `PoAccountingSummary`, `CreateTaxReceiptModal`, `receivePayment.js`, `paymentPrepUtils.js`, expense forms). Existing WHT specs: `2026-12-14-wht-completeness-design.md`, `2026-12-14-wht-edit-and-forms-design.md`.
4. Invoice and billing note print: add the same column/row picker that the quotation export has (`QuotationPrintModal`).

### B. Sales
5. Quotation installments: the editor footer says balanced (last row absorbs the remainder), but validation sums every row as typed. A new row defaults to `%`, so "20,000" becomes 20,000% and the error says 32,380,295.50. Confirmed (`InstallmentPlanEditor.jsx:26`, `salesDocuments.js:63-68`). The two calculations must agree and the error must not show twice.
6. A customer created inside a quotation does not appear in the contacts book. Not confirmed.

### C. Purchasing
7. "Go to accounting (AP)" link on a PO opens the dashboard: route `/accounting/ap` does not exist (routes are `ap-aging`, `ap-by-po`). Confirmed (`PurchasingDocumentChain.jsx:8`, `PODetail.jsx:500`, `PODetail.jsx:1390`).
8. PO vendor form: the 13-digit tax id field accepts letters, has no length limit, and is too narrow to show 13 digits. Confirmed (`POForm.jsx:1083`). Fix: digits only, max 13, wider field. This reading of "fixed 13 digits" is the author's; correct it if wrong.

### D. Store and cross-cutting
9. Stock: owner saw the item card created from a PO receipt but not the quantity, while receiving on the store page adds the quantity; the issue/return history shows PO-received items. Code reading says both paths use `confirm_goods_receipt`, which adds `qty_on_hand`, and that the history only reads `stock_issues` and `stock_adjustments`. The owner is unsure it is a bug. First step: run a read-only query on preview for the item, then decide bug or by design. No code change before that decision.
10. Store report "stock on hand": print / save as PDF gives a blank page. Not confirmed.
11. Year rollover: filters and document numbers must follow the new year (2027). Document numbers already use the document date in the database; no hardcoded year list was found in the sampled files. Task: test with a 2027 date and fix what breaks.

The owner's list has 12 lines; items 1 to 11 above cover them (item 1 covers two).

## Constraints

- Project rules in `CLAUDE.md` apply: reply in Thai, no commit/push/merge by Claude, ask before any DB write, validate at boundaries, reuse existing components, journal entries must balance.
- DB changes are new migration files, `supabase/migrations/152_*.sql` onward. Before replacing an existing function, grep all migrations (071/080/083 patch live bodies).
- Rollout order for DB changes: `uvtw` (dev), then `nlcq` (preview). `kfvs` (prod) is created from a new dump of dev at the end. A dump must go through `load_schema.sql` (the `pg_attver` lines removed).
- Verification per task: `node --test tests/*.test.js` and `npx vite build`. Claude cannot open the app or run SQL against a database unless the owner enables it, so browser and DB checks are done by the owner and reported as not run.

## Approaches considered

1. One finding at a time by risk. Safest, slowest.
2. **Chosen by the owner:** four groups by department (A to D). Inside a group, money items first. Each group can be retested by one department.
3. Four agents in parallel. Fastest, but several findings touch the same files (`PaymentChannelFields`, print modals), so merge conflicts are likely.

Execution method (owner's choice): `superpowers:subagent-driven-development`, one implementer per task and a review after each task, tasks run one after another, never in parallel.

## Left to the builder

- Finding the exact screens for item 3 and the root causes of the unconfirmed items.
- Test design per fix; small tests asserting observable behavior.
- Whether item 1 needs a migration.

## Open questions for the owner

- Commit policy: `CLAUDE.md` forbids Claude committing, but the subagent method normally commits per task. Options: (a) implementers leave changes uncommitted and reviews use the working-tree diff, (b) allow local commits on a separate worktree branch that is never pushed or merged by Claude.
- How Claude may run migrations itself (see the chat reply). Without it, the owner runs each migration.
