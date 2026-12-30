# Project access, status and summary report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Purchasing can manage projects, status is changed from list and detail pages, and one report per project shows cost including stock issues, matching the project detail page.

**Architecture:** `buildJobCostSheet` becomes the only per-project cost formula. A new loader feeds it and is used by the report page and `ProjectDetail`. Access is widened by one migration.

**Tech Stack:** React, Vite, Tailwind, Supabase (Postgres RLS), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-17-project-access-status-report-design.md`

## Global Constraints

- **No git add, commit, push or merge.** The user does all git. Each task ends with the listed test run instead of a commit.
- **No database writes** without an explicit yes naming the project (`uvtwigedoqnjevamcvre` dev, `nlcqwnarugheqhlbipfr` preview, `kfvsncpylebtmmdqidty` production).
- Migration number is **155**. Never edit 080 or 154.
- Costs and contract value are before VAT.
- The six `BUDGET_CATEGORIES` stay. Do not touch "ดึงงบจาก BOQ" or budget item editing.
- UI text is Thai; reuse existing components (`StatusPillMenu`, `Button`, `PageHeader`, `baht`).
- No new dependency. Do not delete or shorten existing comments.

## Review Focus

1. A purchasing user opens the report: no office or salary lines (not zeros), same direct total as an admin. Task 3.
2. Returns exceed issues: stock cost is negative and lowers the direct total. Task 2.
3. A stock issue still "รออนุมัติ" is not counted and not listed as cost. Task 2.
4. An expense without `account_code` falls into a category by its text, never disappears from the category totals. Task 2.
5. Status change refused by the database: the old status stays and an error toast shows. Task 5.

---

### Task 1: Purchasing access

**Files:**
- Modify: `src/lib/permissions.js`, `src/pages/expenses/ExpenseDetailPage.jsx` (cancel button, about line 189), `src/pages/accounting/JobCostSheetPage.jsx` (`saveExtension`)
- Create: `supabase/migrations/155_purchasing_projects.sql`, `supabase/tests/155_purchasing_projects_checks.sql`
- Test: `tests/permissions.test.js`, `tests/permissionsSql.test.js`

**Interfaces:**
- Produces: `WRITE_ROLES.projects = ['management', 'purchasing']`

- [ ] **Step 1: Change the tests**
  - `permissions.test.js`: `projects: [true, true, false, true, false],`
  - `permissionsSql.test.js`: add `const roleSql = () => read('supabase/migrations/155_purchasing_projects.sql')`; the test "SQL role lists equal the JS matrix" matches against `roleSql()`. Other tests keep reading 080.
  - New test "155 is one transaction and only adds project-linked reads for purchasing":
```js
const sql = roleSql()
assert.match(sql, /^begin;$/m)
assert.match(sql, /^commit;$/m)
assert.equal([...sql.matchAll(/for select to authenticated/g)].length, 2)
assert.match(sql, /project_id is not null/)
assert.doesNotMatch(sql, /using\s*\(\s*true\s*\)/i)
```
- [ ] **Step 2: Run** `node --test tests/permissions.test.js tests/permissionsSql.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement**
  - `permissions.js`: the new list.
  - Migration: `begin;`, `create or replace function public.module_write_roles` copied from 080 lines 15 to its `$$` end with `when 'projects' then array['management','purchasing']`, then:
```sql
drop policy if exists expenses_155_purchasing_project_read on public.expenses;
create policy expenses_155_purchasing_project_read on public.expenses for select to authenticated
  using ((select public.get_my_role()) = 'purchasing' and project_id is not null);

drop policy if exists expense_items_155_purchasing_project_read on public.expense_items;
create policy expense_items_155_purchasing_project_read on public.expense_items for select to authenticated
  using ((select public.get_my_role()) = 'purchasing' and exists (
    select 1 from public.expenses e where e.id = expense_items.expense_id and e.project_id is not null));
```
   then `commit;` and `notify pgrst, 'reload schema';`. Header comment: before applying, compare the live `pg_get_functiondef('public.module_write_roles(text)'::regprocedure)` with the body here.
  - Check script: follow `supabase/tests/080_module_permissions_checks.sql` (one `do $$` block, never commits, ends with `raise exception 'OK: all 155 checks passed'`). Assert `module_write_roles('projects')` contains `purchasing` and both policies exist in `pg_policies`.
  - `ExpenseDetailPage.jsx`: render "ยกเลิกเอกสาร" only when `!(isPurchasing && !e.po_id)`.
  - `saveExtension`: allow when `can(profile?.role, 'accounting') || can(profile?.role, 'projects')`, otherwise `requireWrite(profile?.role, 'projects')` for the denied toast.
- [ ] **Step 4: Run** the command from step 2. Expected: PASS.

### Task 2: One cost calculation

**Files:**
- Modify: `src/lib/jobCostSheet.js`
- Test: `tests/jobCostSheet.test.js`

**Interfaces:**
- Consumes: `calculateStoreMaterialNetCost`, `normalizeBudgetCategory`, `resolveExpenseBudgetCategory` from `projectFinancials.js`; `BUDGET_CATEGORIES` from `projects.js`
- Produces: `buildJobCostSheet(args)` takes three more arrays, `budgetItems`, `stockIssues`, `stockAdjustments`, and returns, besides the existing fields:
  - `store`: the result of `calculateStoreMaterialNetCost`
  - `stockRows`: `[{ id, date, no, itemName, unit, qty, unitCost, amount, inPo }]`, returns with negative `qty` and `amount`
  - `lines`: `[{ source: 'po'|'expense'|'stock'|'fleet'|'labor'|'retention', id, no, date, label, amount, category }]` (no `inPo` stock rows)
  - `sources`: `{ po, expense, stock, fleet, labor, retention }`
  - `directCost`: sum of `lines`; `totalCost`: `directCost` plus office and salary
  - `budget`: `project.budget_total` if above 0, else sum of `budgetItems.budgeted_amount`
  - `remaining`: `budget - directCost`; `usagePct`: number, 1 decimal, 0 when budget is 0
  - `categories`: six of `{ name, budgeted, actual, itemsCount }` in `BUDGET_CATEGORIES` order
  - `monthly`: `[{ month: 'YYYY-MM', amount }]` ascending
  - `COST_BUCKETS` gains `['stock', 'เบิกจากสต็อก (สุทธิ)']` after `materials`
  - `ignored`: `budgetItems.actual_spent`

- [ ] **Step 1: Write failing tests.** Add `stock: 0` to the existing `buckets` assertion (its `totalCost` 18000 stays). Add:
```js
const input = {
  project: { budget_total: 10000 },
  budgetItems: [{ category: 'หมวดค่าแรงงานและการติดตั้ง', budgeted_amount: 4000, actual_spent: 99999 }],
  pos: [{ id: 'po1', po_no: 'PO1', order_date: '2026-03-01', subtotal: 1000, purchase_order_items: [{ po_id: 'po1', item_id: 'A' }] }],
  stockIssues: [
    { id: 'i1', issue_no: 'ISS1', issue_date: '2026-04-02', approval_status: 'อนุมัติแล้ว', stock_issue_items: [
      { item_id: 'A', quantity: 2, unit_cost: 100 }, { item_id: 'B', quantity: 3, unit_cost: 100 }] },
    { id: 'i2', approval_status: 'รออนุมัติ', stock_issue_items: [{ item_id: 'B', quantity: 50, unit_cost: 100 }] },
  ],
  expenses: [
    { id: 'e1', subtotal: 200, account_code: '5130-01', expense_date: '2026-03-05' },
    { id: 'e2', subtotal: 50, expense_category: 'ค่าแรงช่าง', expense_date: '2026-03-06' },
  ],
  fleet: [{ amount: 40, transaction_date: '2026-03-07' }],
  retentionPayments: [{ amount: 60, pay_date: '2026-04-08' }],
}
```
  - "stock counts only items not bought on the project PO, approved issues only": `sources.stock === 300`; `stockRows.length === 2`; the row for item A has `inPo === true`; `directCost === 1650`; `store.netStoreDelta === sources.stock`
  - "categories and months": `categories.map((c) => c.actual)` deep equals `[1300, 50, 0, 260, 40, 0]`; `monthly` deep equals `[{ month: '2026-03', amount: 1290 }, { month: '2026-04', amount: 360 }]`
  - "budget ignores actual_spent": `budget === 10000`, `remaining === 8350`, `usagePct === 16.5`; with `project: {}` `budget === 4000`
  - "returns above issues go negative": only `pos: [{ subtotal: 1000 }]` and `stockAdjustments: [{ item_id: 'B', qty_before: 0, qty_after: 2, unit_cost: 100 }]` gives `sources.stock === -200`, `directCost === 800`
- [ ] **Step 2: Run** `node --test tests/jobCostSheet.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.** Build `lines` first; derive `sources`, `categories`, `monthly` and the cost buckets from them, so they cannot disagree. Stock rows use the same filters as `calculateStoreMaterialNetCost`. Category map: po and stock → index 0, labor → 1, retention → 3, fleet → 4, expense → `resolveExpenseBudgetCategory`.
- [ ] **Step 4: Run** the command from step 2. Expected: PASS.

### Task 3: Loader and report page

**Files:**
- Create: `src/lib/projectCostData.js`, `tests/projectCostData.test.js`
- Modify: `src/pages/accounting/JobCostSheetPage.jsx`, `src/lib/roles.js`, `src/lib/navigation.js` (label of `/accounting/job-cost-sheet`, if present)

**Interfaces:**
- Consumes: Task 2
- Produces: `loadProjectCost(projectId, { client, canSeeOffice }) => Promise<{ input, warnings }>`; `input` is passed straight to `buildJobCostSheet` (without `budgetItems`, which it also includes as `input.budgetItems`). `warnings` is `string[]`. Import `client` default from `./supabase` the same way `expensesApi.js` does, so the test can run in node.

- [ ] **Step 1: Write failing tests** with a fake chainable `client` that records table names:
  - `canSeeOffice: false` → `staff_salaries` is never queried, `input.officeAllocated === 0`, no warning about it
  - one table returning `{ error: { message: 'boom' } }` → other data still returned, `warnings.length === 1`
- [ ] **Step 2: Run** `node --test tests/projectCostData.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** by moving `safe` and `load` from `JobCostSheetPage.jsx` (keep their comments). Changed and new selects:
  - `expenses`: `id, expense_no, expense_date, status, po_id, subtotal, total_amount, expense_category, account_code, description`
  - `purchase_orders`: add `purchase_order_items(po_id, item_id)`
  - `stock_issues` (`project_id`): `id, issue_no, issue_date, approval_status, stock_issue_items(item_id, quantity, unit_cost, inventory_items(id, item_name, unit, avg_unit_cost))`
  - `stock_adjustments` (`source_project_id`): `id, adj_no, item_id, qty_before, qty_after, unit_cost, created_at, inventory_items(id, item_name, unit, avg_unit_cost)`
  - `project_budget_items`: `*`; `fleet_card_expenses`: add `id, slip_no, vehicle_plate`; `daily_labor_lines`: add `id, worker_name`; `retention_guarantees`: add `retention_no, contractor_name` (copy into each payment for its label)
- [ ] **Step 4: Run** the command from step 2. Expected: PASS.
- [ ] **Step 5: Report page.** Title "รายงานสรุปโครงการ" (also the `roles.js` menu label). `canSeeOffice = can(profile?.role, 'accounting')`. Order: header with code, name, `StatusBadge`, dates, buttons Excel (`exportToCSV(\`ProjectCost_${code}\`, rows)` from `lines`) and พิมพ์ (`printElement('project-report', ...)`); KPI cards (งบ, ใช้ไป `directCost` with `usagePct`, คงเหลือ, สัญญา − ต้นทุน); cost by source then total direct then office/salary (only if `canSeeOffice`); category table; stock table (`inPo` rows marked "นับใน PO แล้ว"); PO and expense tables linking to `/purchasing/po/:id` and `/accounting/expenses/:id`; monthly table; the existing installments, vendors and cost-type cards. The extension date field stays.
- [ ] **Step 6: Run** `npx vite build`. Expected: success.

### Task 4: Project detail uses the same calculation

**Files:**
- Modify: `src/pages/projects/ProjectDetail.jsx`, `src/lib/projectFinancials.js`
- Test: `tests/enterpriseIntegrity.test.js`

**Interfaces:**
- Consumes: `loadProjectCost`, `buildJobCostSheet`

- [ ] **Step 1:** In `load()`, also call `loadProjectCost(id, { canSeeOffice: false })` and keep `input` in state; show its `warnings` in an amber banner like the report page. `sheet = useMemo(() => buildJobCostSheet({ ...costInput, budgetItems: items }), [costInput, items])`. Demo (`prj-`) mode builds `costInput` from the simulated project, POs and expenses.
- [ ] **Step 2:** Replace the `computeProjectFinancialSummary` values: contract `sheet.contract.subtotal` (label `อ้างอิง: ${source}` or "ยังไม่ได้ระบุสัญญาหรือใบเสนอราคา"), budget `sheet.budget`, actual `sheet.directCost`, `sheet.remaining`, `sheet.usagePct`, PO/EXP/store figures from `sheet.sources` plus a "หน้างาน" figure (fleet + labor + retention), store box from `sheet.store`, billed `sheet.billed.total`, collected `sheet.received.total`, margin = contract − budget, category cards from `sheet.categories` (`actual` in place of `actualSpent`). Active PO/expense/invoice counts are `filter((r) => !isCancelledStatus(r.status))` on the lists already loaded.
- [ ] **Step 3:** Delete `computeProjectFinancialSummary` (first confirm with `graphify query` or grep that nothing else calls it) and its two tests in `enterpriseIntegrity.test.js`; keep the `calculateStoreMaterialNetCost` test. The PO double-count case is now covered by Task 2. Keep `resolveProjectContractInfo` (used by `ProjectList`).
- [ ] **Step 4: Run** `node --test tests/*.test.js` and `npx vite build`. Expected: all pass.

### Task 5: Status change and links

**Files:**
- Modify: `src/lib/projects.js`, `src/pages/projects/StatusBadge.jsx`, `src/pages/projects/ProjectList.jsx`, `src/pages/projects/ProjectDetail.jsx`, `src/pages/boq/BOQForm.jsx`
- Test: `tests/projectStatus.test.js`

**Interfaces:**
- Produces: `setProjectStatus(client, id, status) => Promise<string>` (returns the new `updated_at`, throws on error or when no row was updated: use `.update(...).eq('id', id).select('updated_at').single()`); `ProjectStatusControl({ project, canEdit, onChanged(status, updatedAt) })` exported from `StatusBadge.jsx`

- [ ] **Step 1: Failing tests** with a fake client: success sends `status` and `updated_at` and returns it; `{ data: null, error: { message: 'no rows' } }` rejects; a status outside `STATUS_LABELS` rejects without calling the client.
- [ ] **Step 2: Run** `node --test tests/projectStatus.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.** `ProjectStatusControl` renders `StatusBadge` when `!canEdit`, else `StatusPillMenu` inside `<div onClick={(e) => e.stopPropagation()}>` (the card navigates on click and the menu backdrop is a portal). On failure `toast(errorMessage(err), 'error')` and keep the old status. Use it on the list card and the detail header.
- [ ] **Step 4: Links.** List card and detail header: "รายงานสรุป" → `/accounting/job-cost-sheet?project=<id>`. Detail: "+ BOQ" → `/boq/new?project_id=<id>`, "+ ใบเสนอราคา" → `/quotations/new?project_id=<id>`; expense rows → `/accounting/expenses/<id>`; invoice rows → `/sales/billing/<id>`. `BOQForm.jsx`: when new and not a duplicate, after `projects` has loaded, apply `searchParams.get('project_id')` once through `handleProjectChange`.
- [ ] **Step 5: Run** `node --test tests/projectStatus.test.js` and `npx vite build`. Expected: PASS.

### Task 6: Monthly report double count

**Files:**
- Modify: `src/lib/monthlyJobCostUtils.js`, `src/pages/accounting/JobCostReportPage.jsx`
- Test: `tests/monthlyJobCostUtils.test.js`

- [ ] **Step 1: Failing test** "stock bought on the project PO is not counted again, across months": PO dated `2026-02-01` with `purchase_order_items: [{ item_id: 'A' }]` on `p1`; an approved March issue of A (2 × 100) and B (1 × 100); a March return of A. Expect March `storeNetCost === 100`. A cancelled PO's items stay counted.
- [ ] **Step 2: Run** `node --test tests/monthlyJobCostUtils.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.** Before the loops, build `project_id → Set(item_id)` from non-cancelled POs of any date; skip matching issue lines and returns (`line.item_id ?? line.inventory_items?.id`). Page selects: PO `purchase_order_items(item_id)`, issue lines `item_id` (both queries), adjustments `item_id`.
- [ ] **Step 4: Run** the command from step 2. Expected: PASS.

### Task 7: Verify

- [ ] `node --test tests/*.test.js` and `npx vite build`, read the output.
- [ ] Review the diff (`/code-review`).
- [ ] Ask the user before applying 155 on dev (SQL Editor, then the check script).
- [ ] Browser on dev, as admin and as purchasing: report and detail page totals match for one project with a PO, an expense and a stock issue; purchasing sees no office lines; status change from list and detail; new BOQ and quotation arrive with the project selected.
- [ ] Report changed files, what was verified and what was not.
