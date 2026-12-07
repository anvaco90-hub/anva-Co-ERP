# Employee Account Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The manager creates and manages employee login accounts in the HR page.

**Architecture:** A Supabase Edge Function holds every privileged action. Its permission rules are a pure module tested with `node --test`. The HR page calls it through a small wrapper, and migration `081` closes direct writes to `profiles`.

**Tech Stack:** React, Vite, Supabase Edge Functions (Deno), Postgres RLS, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-07-employee-accounts-design.md`

## Global Constraints

- Tell the user which files will change and wait for a yes before editing code, at the start of every task.
- The user does all git. The user deploys the function and runs SQL in project `uvtwigedoqnjevamcvre`.
- The service role key is read only from the function environment. It never appears in `src/`, the repository or a local file.
- No new npm dependency. Use `toast` and `confirmDanger`, never `window.alert/confirm/prompt`.
- Assignable roles: `management`, `accounting`, `purchasing`, `store`, plus `admin` for an admin caller.
- Passwords have at least 8 characters. Email is not editable. Accounts are never deleted by a user action.
- After every task: `node --test tests/*.test.js` passes and `npx vite build` succeeds.

## Review Focus

1. A manager sends a request by hand that targets an admin or assigns `admin`: refused.
2. The request body carries extra fields (`role` inside a name update, `id` of another user): only whitelisted fields are written.
3. Creating an email that already exists: a clear message, and no existing account changes.
4. The function is not deployed yet: the tab says so and the rest of HR still works.
5. An admin or manager acts on their own row: cannot disable themself or change their own role.

---

### Task 1: Permission rules

**Files:** Create `supabase/functions/admin-users/rules.js`, `tests/adminUsersRules.test.js`

**Interfaces (produced):**
- `assignableRoles(callerRole): string[]` (empty for anyone except `admin` and `management`)
- `checkRequest({ callerId, callerRole, action, input, target }): null | { status: number, error: string }`
  - `action`: `list`, `create`, `update`, `reset_password`; anything else is 400.
  - `target`: `{ id, role }` of the account for `update` and `reset_password`; missing is 404.
  - `status` is 403 for permission, 400 for bad input. `error` is a Thai sentence shown to the user.
- `profilePatch(input): { full_name?, role?, is_active? }` copies only those three keys, `full_name` trimmed.

- [x] **Step 1:** Write the test. At least:

```js
assert.deepEqual(assignableRoles('store'), [])
assert.equal(assignableRoles('management').includes('admin'), false)
const as = (callerRole, action, input = {}, target) => checkRequest({ callerId: 'me', callerRole, action, input, target })
assert.equal(as('accounting', 'list').status, 403)
assert.equal(as(null, 'list').status, 403)
assert.equal(as('management', 'update', { full_name: 'x' }, { id: 'a', role: 'admin' }).status, 403)
assert.equal(as('management', 'reset_password', { password: '12345678' }, { id: 'a', role: 'admin' }).status, 403)
assert.equal(as('management', 'create', { email: 'a@b.co', full_name: 'x', role: 'admin', password: '12345678' }).status, 403)
assert.equal(as('admin', 'create', { email: 'a@b.co', full_name: 'x', role: 'hr', password: '12345678' }).status, 400)
assert.equal(as('admin', 'create', { email: 'a@b.co', full_name: 'x', role: 'store', password: '1234567' }).status, 400)
assert.equal(as('admin', 'update', { is_active: false }, { id: 'me', role: 'admin' }).status, 403)
assert.equal(as('admin', 'update', { role: 'store' }, { id: 'me', role: 'admin' }).status, 403)
assert.equal(as('admin', 'update', { full_name: 'new' }, { id: 'me', role: 'admin' }), null)
assert.equal(as('admin', 'update', { full_name: 'x' }).status, 404)
assert.deepEqual(profilePatch({ full_name: ' a ', id: 'z', salary: 1 }), { full_name: 'a' })
```

- [x] **Step 2:** Run it. Expected: FAIL, module not found.
- [x] **Step 3:** Implement `rules.js` with no imports.
- [x] **Step 4:** Run again. Expected: PASS.

### Task 2: Edge function

**Files:** Create `supabase/functions/admin-users/index.ts`; Modify `tests/adminUsersRules.test.js`

**Interfaces:**
- Consumes: Task 1.
- Produces: `POST admin-users` with `{ action, ... }`.
  - `list` returns `{ data: [{ id, email, full_name, role, is_active, last_sign_in_at }] }`.
  - `create` takes `{ email, full_name, role, password }`; `update` takes `{ id, full_name?, role?, is_active? }`; `reset_password` takes `{ id, password }`. Each returns `{ data: { id } }`.
  - Failure: `{ error }` with status 400, 401, 403, 404 or 500.

- [x] **Step 1:** Add source assertions to the test: `index.ts` calls `get_my_role`, calls `checkRequest` before the first `auth.admin.` use, reads `SUPABASE_SERVICE_ROLE_KEY` from `Deno.env`, answers `OPTIONS`, and calls `deleteUser` only inside the create failure path (exactly one occurrence). Run; expected FAIL.
- [x] **Step 2:** Implement. The caller id comes from `auth.getUser(token)` and the role from `get_my_role` through a client that carries the caller token. The admin client uses the service role key. `create` uses `email_confirm: true`, then updates the profile with `is_active: true`; if that update fails, delete the new user. A duplicate email returns 400 with `อีเมลนี้มีบัญชีอยู่แล้ว` and changes nothing. Mark `listUsers({ perPage: 1000 })` with a `shortcut:` comment.
- [x] **Step 3:** Tests pass. The function is not executed locally (no Deno on this machine); say so in the report.

### Task 3: Migration 081

**Files:** Create `supabase/migrations/081_profiles_lockdown.sql`, `supabase/tests/081_profiles_lockdown_checks.sql`; Modify `tests/permissionsSql.test.js`

**Interfaces:** In one transaction: raise unless an admin write policy exists on `profiles`; drop policy `profiles_allow_all`; `revoke all on public.profiles from anon`; then `notify pgrst, 'reload schema'`. Confirm the policy name against the live audit, find the admin policy by its expression (`get_my_role() = 'admin'`), and raise if any ALL, INSERT or UPDATE policy on `profiles` is still `true` after the drop.

There is no rollback file: undoing this would reopen the hole, and the admin and read policies stay in place.

- [x] **Step 1:** Add assertions: the migration has `begin;`, `commit;`, drops `profiles_allow_all`, has no `using (true)`; the check script ends with `raise exception 'OK: all 081 checks passed (test data rolled back)'` and never commits. Run; expected FAIL.
- [x] **Step 2:** Write both files. The check script borrows one profile and acts as it: as `management`, updating its own `role` changes 0 rows and inserting a profile is denied; as `store`, other names are still readable; as `admin`, an update works; as `anon`, selecting is denied.
- [ ] **Step 3:** Tests pass. The user runs the migration, then the check script. Expected: the `OK:` message.

### Task 4: HR tab

**Files:** Create `src/lib/userAccounts.js`, `src/pages/hr/UserAccounts.jsx`, `src/pages/hr/hrTable.jsx`, `tests/userAccounts.test.js`; Modify `src/pages/hr/HRDashboard.jsx`, `tests/permissionGates.test.js`

**Interfaces:**
- `callAdminUsers(client, action, input): Promise<data>`: calls `client.functions.invoke('admin-users', { body: { ...input, action } })`. Throws `Error` with the function's `error` text (read from `error.context.json()`), or, when the body has no `error` string: `กรุณาเข้าสู่ระบบใหม่` for status 401, otherwise `ยังเรียกฟังก์ชัน admin-users ไม่ได้ (อาจยังไม่ได้ deploy)`. The client is a parameter, so the test passes a fake.
- `hrTable.jsx` exports `DataTable`, `th`, `td`, `rowCls`, moved unchanged out of `HRDashboard.jsx`.
- `UserAccounts({ accounts, error, reload, callerId, callerRole })`.

- [x] **Step 1:** Write `tests/userAccounts.test.js` for the wrapper (success returns `data`; error body message is thrown; missing body gives the deploy message), and assert in `permissionGates.test.js` that the HR accounts card is limited to `canEdit`. Run; expected FAIL.
- [x] **Step 2:** Implement. The sixth card `บัญชีผู้ใช้` shows only when `canEdit`; the card grid becomes `lg:grid-cols-3 xl:grid-cols-6`. A load failure shows inside this tab only. The table has email, name, department (`ROLE_LABELS`), status, last sign-in and actions. Actions are hidden on admin rows for a manager; disable and role change are hidden on the caller's own row; disabling asks `confirmDanger`. The temporary password field is a text input so HR can read what they hand over, and it is cleared after saving.
- [x] **Step 3:** Tests and build pass.

### Task 5: Deploy and verify

- [ ] **Step 1:** User deploys `admin-users` from both files (`rules.js` must be added as a second file; with the CLI use `--project-ref uvtwigedoqnjevamcvre`), keeps JWT verification on, runs `081` and its check, and turns off "Allow new users to sign up".
- [ ] **Step 2:** With the user logged in, check in the browser: the list loads; create a `[QA-TEST]` account per department; edit one; reset a password; disable one.
- [ ] **Step 3:** The user signs in with the new accounts for the per-department check that the permissions plan still has open (Task 9, step 4).
- [ ] **Step 4:** Report per CLAUDE.md §7.
