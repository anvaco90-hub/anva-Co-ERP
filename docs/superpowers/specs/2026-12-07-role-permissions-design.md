# Per-department view/edit permissions: design

Status: approved 2026-12-07

## Goal

Every department can see other departments' work, but can edit only the work it is responsible for. The exception is HR data and salaries, which are closed to other departments.

In scope: permissions in the web app and in the database.

Out of scope (later, in this order): employee account management screen, purchase approval step.

This fails if something that works today, and is allowed by the matrix, stops working (for example: purchasing receives goods and the journal posting fails).

## Permission matrix

The manager, who also does HR work, uses the `management` role. The `hr` role is retired (changed 2026-12-07); `hr` below is only the module key. `admin` can do everything.

| Module key | Contents | Manager | Accounting | Purchasing | Store |
|---|---|---|---|---|---|
| `projects` | Projects, project budget | edit | view | view | view |
| `quotations` | Quotations, BOQ, customers | edit | edit | edit | edit |
| `sales_docs` | Billing notes, tax invoices, credit notes | edit | edit | view | view |
| `purchasing` | PR, PO, goods receipt (from a PO or direct stock-in), vendors | edit | edit | edit | edit |
| `stock_issue` | Stock issues | view | view | edit | edit |
| `stock_master` | Stock adjustment, item master | view | view | view | edit |
| `expenses` | Expense documents | edit | edit | edit | view |
| `accounting` | Journals, chart of accounts, account settings, tax, payments, assets | edit | edit | view | view |
| `hr` | Employees, attendance, leave, payroll, user accounts | edit | view payroll only | hidden | hidden |

Designer's calls (the user may override):

- Stock issue approval stays with manager, purchasing and store (migration 079), although the manager cannot create a stock issue.
- Customers follow the `quotations` rights. Vendors follow the `purchasing` rights.
- Accounting has no access to HR, payroll included (changed 2026-12-08, migration 090).
- Paying an expense (and cancelling a payment) is an `accounting` action, not an `expenses` action.
- Purchasing keeps today's limits inside the expense pages.

## Approaches considered

- **A (chosen):** the matrix lives in code, one place per side. Simple and testable. Changing a right needs a migration.
- **B:** the matrix lives in a database table with a settings screen. More flexible, but more work, and a wrong setting opens access immediately.
- **Hide buttons only (rejected):** the database can still be called directly.

## Structure

1. `src/lib/permissions.js`: `can(role, module)` and `canView(role, module)`. They replace `canCreatePurchasing`, `canReceiveGoods`, `canIssueStock`, `canManageStore`, `canEditProjects` and the role lists scattered in pages.
2. SQL `can_write(p_module text)`: reads `get_my_role()` and uses the same matrix. `service_role` always passes.
3. A test compares the JS matrix with the SQL matrix cell by cell.
4. Menu and routes: every department can open every module except `hr`.

## Behavior without permission

- Create, edit, delete and approve buttons: hidden.
- Where hiding is awkward (for example a shared row menu): the click shows the toast "คุณมีสิทธิ์ดูอย่างเดียว".
- A create/edit form opened by direct URL: redirect to the list page and show the same toast.
- Database rejection (`42501`): the same toast.

## Database

- Tables owned by one module: write policies use `can_write('<module>')`.
- Drop all existing policies on that table first (loop over `pg_policies`). Policies combine with OR, so one old permissive policy would cancel the new rule.
- Read policies: open to every signed-in user with a role, except HR tables.
- HR tables (`employees`, `attendance_records`, `leave_requests`): read and write for the manager only. In the migration files today, every role can read `employees`, which holds salaries.
- `payroll_entries`: only the manager can read and write.
- `security definer` functions that write data: add a `can_write` check, because they bypass RLS. This also replaces the role guard added by migration 071.

### Accepted limitation

Some actions of one department write another module's data directly from the web app. For example, goods receipt and stock issue write `journal_entries`, `accounts_payable`, `tax_records`, `inventory_items` and `stock_lots`.

Those tables therefore stay writable by every department that has such an action. **Purchasing and store can still change the journals by calling the database directly**, although the web app does not allow it.

Closing this means moving all automatic postings into RPCs, which is large and risky on money paths. It is not done in this round; the migration carries a `shortcut:` comment.

## Order of work

1. A read-only query the user runs in the SQL Editor to list live policies and functions.
2. `permissions.js` and tests.
3. Web app, module by module (buttons, form routes, toast).
4. Migration (`can_write`, policies, RPCs) with a self-rolling-back check script.
5. Open menu and routes, then test in a browser with an account of every role.

The migration takes the next free number after 079.

## Left to the builder

Internal helper names, grouping of any table found only in the live database, other toast wording.
