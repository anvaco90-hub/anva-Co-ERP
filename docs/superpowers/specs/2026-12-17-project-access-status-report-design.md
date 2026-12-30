# Project module: purchasing access, status change, per-project summary report

Date: 2026-12-17. Status: awaiting approval.

## Intent

Purchasing should run projects without waiting for a manager, and one report per project should show what has been spent so far, including material issued from stock. The report and the project detail page must show the same numbers.

## Scope

1. Purchasing may create and edit projects and project budget items.
2. Project status can be changed from the project list and the project detail page.
3. Per-project summary report, built on the existing job cost sheet page.
4. Project detail page: same totals as the report.
5. Missing links from the project detail page.
6. Monthly job cost report: stop counting PO-bought stock twice.

The BOQ team's work is merged (`1947308`). The six budget categories on the project detail page stay as they are.

## Non-goals

- A report across all projects.
- New project statuses or budget categories.
- Changing the contract value shown on project list cards (still VAT-inclusive).
- Fixing anonymous database access (tracked separately, required before production).

## Approaches considered

| Approach | Trade-off | Result |
|---|---|---|
| New report page across projects | Much larger, user wants one project at a time | Rejected |
| Extend the job cost sheet page and share its calculation with the detail page | Reuses installments, labor, fuel, allocation | Chosen |
| New separate per-project page | A fourth page doing the same job | Rejected |

## Decisions from the user

- A PO counts as spent when it is opened. A stock issue counts only for items not bought on that project's POs.
- Purchasing may open every expense document linked to a project.
- Subcontractors and machinery rental are recorded as expense documents, not POs, so a PO always counts as materials.

## Design

### 1. Permissions

- `src/lib/permissions.js`: `projects: ['management', 'purchasing']`.
- New migration `supabase/migrations/155_purchasing_projects.sql`, one `begin; ... commit;`, safe to run twice:
  - `create or replace function public.module_write_roles` with the 080 body plus `purchasing` for `projects`. Start from the live definition, not only from the file.
  - `expenses`: add a SELECT policy for `purchasing` where `project_id is not null`.
  - `expense_items`: add a SELECT policy for `purchasing` where the parent expense has `project_id is not null`.
  - End with `notify pgrst, 'reload schema';`.
- Existing policies stay; Postgres ORs them together.
- Already true and unchanged: `expense_check_role` stops purchasing from creating, editing or cancelling an expense that has no PO.
- `ExpenseDetailPage.jsx`: for purchasing on an expense without a PO, hide the cancel button.
- Consequences to accept: the `projects` write policy also covers delete (same as management today; no delete button exists). Purchasing can also set the contract extension date, because `set_project_extension` already accepts `projects` writers. The page check changes to match: `accounting` or `projects`.
- Tests: `tests/permissions.test.js` (the `projects` row) and `tests/permissionsSql.test.js` (compare against 155 for the role lists). Add `supabase/tests/155_purchasing_projects_checks.sql`.

### 2. Status change

- `ProjectList.jsx` and `ProjectDetail.jsx`: the existing `StatusPillMenu` for users who can write `projects`. Others keep the read-only badge.
- On the list, the whole card navigates on click and the menu backdrop is a portal, so stop click propagation around the menu.
- Update `status` and `updated_at`; show an error toast and keep the old value on failure.

### 3. Shared cost calculation

- Move the data loading of `JobCostSheetPage.jsx` into one loader used by that page and `ProjectDetail.jsx`. Calculations stay in `src/lib/jobCostSheet.js`.
- Costs and contract value are before VAT. Contract uses `contractOf`.
- Total direct cost: PO, general expense, net stock issue, fuel, daily labor, retention.
- Stock value reuses `calculateStoreMaterialNetCost` (approval filter and PO-bought exclusion). Needs `purchase_order_items(item_id)` on the PO query, plus `stock_issues` and `stock_adjustments` (`source_project_id`).
- Budget is `projects.budget_total`, otherwise the sum of budget items.
- `project_budget_items.actual_spent` is ignored: the app only ever writes 0 to it.
- Office and salary allocation is not part of the direct total and is shown only to admin, accounting and management. Other roles cannot read the source rows. The direct total is therefore the same for every role.
- Each cost line carries one of the six budget categories:

| Source | Category |
|---|---|
| PO, net stock issue | 1 materials |
| Expense | `resolveExpenseBudgetCategory` (unchanged) |
| Daily labor | 2 labor and installation |
| Retention payment | 4 subcontractors |
| Fuel | 5 operations and overhead |

- A failed query keeps a warning banner on both pages.
- Tests in `tests/jobCostSheet.test.js`; update the `computeProjectFinancialSummary` tests in `tests/enterpriseIntegrity.test.js` if its contract changes.

### 4. Project summary report

`JobCostSheetPage.jsx`, retitled "รายงานสรุปโครงการ" (menu label in `roles.js` too). Route unchanged. Opened from the menu, the project list cards and the project detail page.

1. Header: code, name, status, dates. Excel and print buttons (`exportToCSV`, `printElement`).
2. Key figures: budget, spent, remaining, percent used, contract minus cost.
3. Cost by source, total direct cost, then office and salary allocation.
4. Budget versus actual by the six categories.
5. Stock issues: date, issue number, item, quantity, unit cost, amount. Returns as negative rows. Items bought on this project's POs are listed, marked "นับใน PO แล้ว", and not added.
6. PO list and expense list, each row linking to its document.
7. Spend by month.
8. Existing cards stay: installments billed and received, materials by vendor, cost by type.

### 5. Project detail page

- Totals, stat cards and category cards use the shared calculation. Layout unchanged. Numbers will change: before VAT, and fuel, labor and retention are added.
- "รายงานสรุป" button in the header.
- "+ ใบเสนอราคา" passes `project_id` (the form already reads it). "+ BOQ" passes `project_id` and `BOQForm.jsx` preselects it for a new document.
- Expense and invoice rows link to their documents.
- "ดึงงบจาก BOQ" and the budget item editing are not touched.

### 6. Monthly job cost report

`buildMonthlyJobCostRows` excludes stock lines for items bought on the same project's non-cancelled POs, across all months. Test in `tests/monthlyJobCostUtils.test.js`. Nothing else on that page changes; its totals still include VAT and omit fuel and labor.

## Verification

- `node --test tests/*.test.js`, `npx vite build`.
- Migration 155 on dev, then preview, run by the user or with an explicit yes. Then check in the browser as a purchasing user.

## Left to the builder

Layout details within the existing page style.
