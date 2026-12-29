# Two branches (Yala and Hat Yai) in one system

Status: draft, on hold since 2026-12-28 by the user's decision, not approved yet. Tracked as B3 and B4 in `docs/known-bugs.md`. Size: project. Nothing has been built or tested yet. Database work goes to dev first.

## Intent

The same team runs work at two branches: Yala (main) and Hat Yai. The system has one place to record, so documents, stock and figures of the two branches would mix. Hat Yai work must be recorded in Hat Yai's own books, and Yala work in Yala's.

User decisions on 2026-12-28:
- Sign in once, then pick a branch, like the project list in Supabase.
- Same users and same rights in both branches. Every active user may open both.
- Both branches belong to one company.
- One database with a separate data set per branch.
- Borrowing goods from the other branch is wanted, as a later feature.

## Goals

1. After sign-in the user picks a branch and can switch at any time without signing in again.
2. Nothing saved in one branch appears in, or changes, the other.
3. The current branch is always visible on screen.
4. A link to a document opens it in the branch it belongs to.
5. An account or role is changed in one place and applies to both branches.
6. Every later migration reaches both branches, and a check proves they match.

## Non-goals

- Borrowing goods between branches. It gets its own design. One transaction can cover both data sets, so this design leaves it possible.
- Combined reports. VAT, financial statements and receivables of the two branches are added up outside the system.
- Rights that differ per branch, or users limited to one branch.
- Moving existing records from Yala to Hat Yai.
- More than two branches. The branch list is one constant, but only two are built and tested.

## Anti-goals

- A Hat Yai save that lands in Yala without an error.
- A user who enters a document in the wrong branch because the screens look the same.

## Constraints

- Supabase stays on the Free plan. It allows 2 active projects per owner across all organizations, and 500 MB of database per project. Egress is 5 GB a month per organization. Both branches share these limits. Figures read from the Supabase site on 2026-12-28.
- The user runs all migrations and does all git work.

## Approaches

1. **A second Supabase project for Hat Yai.** Failures stay separate, and each branch has its own 500 MB. It needs one more project than the Free plan allows per owner, a bridge between two sets of accounts, and a repair procedure for a loan that saves on one side only.
2. **One project, one Postgres schema per branch (chosen by the user).** Accounts and roles are shared as they are. Each branch has its own tables, functions and number sequences. The cost: functions name the schema `public` directly, so the copy must be converted completely. An outage stops both branches.
3. **One set of tables with a branch column.** It touches more than 74 tables, all their policies, the `security definer` functions and about 490 queries. One missed filter mixes the data. Rejected.

## Design

### 1. Data sets

| Schema | Holds |
|---|---|
| `public` | Yala, unchanged, plus the shared accounts (`profiles`) |
| `hatyai` | Hat Yai: its own copy of every other table, view, function, trigger, policy and sequence |

`public` keeps its name. Renaming it to `yala` would touch every function for no gain.

Shared objects, the full allowlist of `public` references inside `hatyai`:
- `public.profiles`. Foreign keys from `hatyai` tables point to it.
- `hatyai.profiles`, a read-only view on `public.profiles` with `security_invoker`. Screens and copied functions that read `profiles` work without change.
- The sign-up trigger on `auth.users` and `handle_new_user()` stay in `public` only.

`hatyai.get_my_role()` is a normal copy and reads the view, so both branches give the same role.

### 2. Creating the copy

- **Source:** a fresh schema-only dump of the target project, after migrations through 225 are on it. Not `dev_schema.sql`, which is from 2026-12-15. Not a replay of the migrations, which contain seed data and patches to live functions. The CLI is linked to preview, so the dump command must name the project.
- **Conversion:** a script rewrites every reference to `public`: `public.`, `"public"`, `search_path`, and the literal `'public'` used in catalog queries (for example in migrations 164 and 213). It skips the allowlist above and the backup table `policy_backup_080`.
- **No fall-through:** every function in `hatyai` gets a pinned `search_path` of `hatyai`, plus `extensions` where needed, and never `public`. In the 2026-12-15 dump 19 of 90 functions had none. An object missing from the copy then raises an error and can not reach Yala.
- **Grants:** `hatyai` has its own grants and default privileges: usage for `authenticated` and `service_role`, nothing for `anon`. The lockdown loops in 182 and 183 cover `public` only.
- **API:** the user adds `hatyai` to "Exposed schemas" in each Supabase project, then reloads the PostgREST schema.
- The conversion is rehearsed in a local Docker database before anything runs on dev.

### 3. Starting data for Hat Yai

| Data | Start |
|---|---|
| Chart of accounts, account roles, item, asset and internal expense categories, HR departments | Copied from Yala |
| Company profile | Copied, then the user enters Hat Yai's address and branch code |
| Payment accounts | Empty. The user adds the ones Hat Yai uses |
| Customers, vendors, contacts, stock items | Empty |
| Employees | Shared with Yala, one record per person (owner decision 2026-12-29). Payroll and attendance: see Open questions |
| Documents, stock, journals, number sequences, period locks, audit log | Empty |

After the start, a change to copied data in one branch does not change the other. No R2 file key is copied: the check for unused files looks at one schema, so a shared file could be deleted while the other branch still uses it. The signature and stamp images are therefore uploaded again for Hat Yai.

### 4. Screens

```
/                    sign in, then pick a branch
/yala/...            every page of Yala
/hatyai/...          every page of Hat Yai

+------------------+  +------------------+
| ยะลา             |  | หาดใหญ่           |
| สาขาหลัก         |  | สาขา             |
+------------------+  +------------------+
```

- The branch comes from the first part of the URL and from nowhere else. Two tabs can hold two branches.
- `src/lib/supabase.js` creates the client with the schema of that branch (`db: { schema }`). The router uses the same part as its `basename`, so existing routes and links inside the app stay as they are.
- A link without a branch, such as `/quotations/123`, opens in Yala. All existing links are Yala links.
- Switching loads the page again and opens the dashboard of the other branch. This clears data held in memory (company profile, account roles, file URLs). The app has no warning for unsaved input today, so the switch button always asks for confirmation first, with the existing confirm dialog.
- The sidebar shows the branch name and the switch button, also when it is collapsed. The mobile header shows the name. Each branch has its own accent colour on this label.
- The browser tab title starts with the branch name.
- Outside the router, these places need the branch: the share links in `POShareModal.jsx` and `QuotationShareModal.jsx`, the home button in `ErrorBoundary.jsx`, and the storage key in `internalExpenseCategories.js`.

### 5. Document numbers

User decision on 2026-12-28: every document number shows its branch, `YL` for Yala and `HDY` for Hat Yai.

- Proposed position: after the document type, for example `PO-YL-...` and `PO-HDY-...`. The type must stay first, because code recognises `QT-S`, `CN-` and `AP-OB-` at the start of a number.
- Proposed scope: every document and journal number. Item, vendor, customer and employee codes stay as they are.
- Numbers already issued do not change. Each branch counts on its own.
- The branch code is stored once per schema and read by the numbering functions. Most numbers come from `next_doc_no`, `next_monthly_doc_no` and `generate_journal_entry_no`, but some functions and screens build their own. The plan lists all of them first.
- Yala needs this before its first real document, even if Hat Yai is not open yet.

### 6. Attachments and account management

No change. Both branches use one set of accounts and roles, so `/api/files` and the `admin-users` function keep checking against `public`. File keys contain a random UUID and can not collide.

### 7. Later migrations

- A migration is written once, for `public`. The script from section 2 produces the `hatyai` version, and both go into one file and one transaction. A branch can not be left behind.
- Data statements in a migration are reviewed by hand, because the two branches hold different data.
- `supabase/tests/migration_status.sql` counts functions and triggers without a schema filter in the rows for 215, 218, 219, 220, 224 and 225. These rows would turn false once the copy exists. They are changed to report per schema.

## Checks

1. **Same structure:** a read-only script compares both schemas: columns, constraints, indexes, function bodies after normalizing the schema name, triggers, policies and grants. Expected: no difference outside the allowlist.
2. **No stray reference:** the same script lists every `public` reference inside `hatyai`. Expected: the allowlist only.
3. **No leak:** a script runs the main flows in `hatyai` (purchase, receipt, issue, sales document, receipt of money, expense, cancel), asserts that no row in `public` changed, then rolls back. It repeats the other way round.
4. **Access:** `anon` can read and run nothing in `hatyai`. A role without a right is refused in both.
5. **Frontend tests:** branch from URL, links without a branch, share links, storage key.
6. **Browser on dev:** sign in, pick, switch, two tabs on different branches, open a shared link. Real saves only after the user's yes.

## Order of work

1. **Trial (go or no-go).** In local Docker, copy a few tables and test three things through PostgREST: reading a user's name through the `hatyai.profiles` view (`profiles!changed_by(full_name)`, used in `AuditPanel.jsx` and `IssueList.jsx`), one RPC, and one write that RLS must refuse. If the name lookup fails, use a computed relationship. If the copy can not work, stop and return to the user.
2. Conversion script and check scripts, rehearsed on a full local copy.
3. Dev: the migration with starting data, then all checks.
4. Frontend, tested on dev.
5. Preview, after it is level through 225. Then production, after a backup.

On each project the database goes before the frontend. The old frontend keeps working on `public`. Rollback: deploy the old frontend. Dropping `hatyai` is safe only while it holds no real data.

## Risks

- **Egress.** Earlier rough estimate for one site: 4.2 to 6 GB a month, against a shared 5 GB. A second branch adds to it. The egress work on hold should be done before both branches go live.
- **Size.** Two branches share 500 MB. The present size has not been measured. Measure it in step 3.
- **Restore.** A backup of the project holds both branches. The backup plan must also dump each schema on its own, so one branch can be restored without the other.

## Open questions

It does not block the trial. The default is an assumption, not a user decision.

1. **Employees and payroll.** Employees decided by the owner on 2026-12-29: both branches have the same employees, so one shared list. Assumption to confirm when this work starts: payroll and attendance are shared too, so nobody is paid twice. How `hatyai` reads the shared tables is not designed yet.
