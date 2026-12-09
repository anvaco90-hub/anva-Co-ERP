# Employee account management in the HR module: design

Status: awaiting approval

## Intent

The manager, who also does HR work, creates and manages employee login accounts inside the HR page. Today this needs the Supabase Dashboard to create the user and SQL to set the role.

Follow-up of `2026-12-07-role-permissions-design.md`, which listed this screen as the next project.

## Goals

- List accounts with email, name, department (role), active state and last sign-in.
- Create an account with email, name, department and a temporary password that HR hands to the employee.
- Edit name and department.
- Set a new temporary password.
- Disable and re-enable an account.
- Stop signed-in or anonymous callers from changing `profiles` directly.

## Non-goals

- Email invitations and "forgot password" by email.
- Employees changing their own password, or a forced change at first sign-in.
- Deleting accounts. Documents point at `profiles` (who issued, approved, changed), so accounts are disabled instead.
- Linking an account to a row in `employees`.
- The rest of the pre-deploy anonymous access fix.

## Anti-goals

- The service role key reaching the browser, the repository or a local file.
- A manager being able to create or take over an `admin` account.
- The last administrator locking everyone out.

## Rules

| Who calls | May do |
|---|---|
| `admin` | everything, on every account |
| `management` | list; create, edit, reset password and disable accounts that are not `admin`; never assign `admin` |
| any other role, inactive account, no token | nothing |

- Nobody can disable their own account or change their own role.
- Assignable roles: `management`, `accounting`, `purchasing`, `store`, plus `admin` for an admin caller. `hr` is retired.
- A password has at least 8 characters.
- Email is not editable.
- Disabling sets `profiles.is_active = false`. `get_my_role()` then returns null, so tables guarded by that function (all of migration 080) refuse the account at once, even with a session still open. Tables that still have `true` policies stay reachable until the deferred pre-deploy fix.

## Approaches considered

- **Supabase Edge Function (chosen by the user).** Supabase supplies the service role key to the function. The same function serves `localhost` and production. The user must deploy it, and the project then has server code in two places.
- **Cloudflare Pages Function.** Same place as the file upload code, but `npm run dev` does not run it, and the key must be stored locally and in Cloudflare.
- **SQL function writing `auth.users`.** No deployment, but it depends on Supabase internal tables.

## Structure

1. `supabase/functions/admin-users/`: one function with the actions `list`, `create`, `update` (name, role, active) and `reset_password`.
   - It reads the caller from the request token and takes the role from `get_my_role()`, never from the request body.
   - The permission rules are a pure module with no Deno or Supabase imports, so `node --test` covers them.
   - `create` makes the auth user with the email already confirmed, then upserts the profile row with name, role and active state. It does not rely on the `handle_new_user` trigger, which the live database does not have. If that write fails, it deletes the new auth user.
2. `src/pages/hr/UserAccounts.jsx` and a small wrapper in `src/lib/` that calls the function. HR gets one more summary card and tab, shown only when `can(role, 'hr')`. Accounting, who may open HR for payroll, does not see it.
3. Migration `081`: drop the policy `profiles_allow_all` and revoke `anon` on `profiles`. The remaining policies already let an admin write, and let signed-in staff read names, which the stock issue list and the audit panel need. A check script that rolls itself back proves a non-admin cannot change a role.

## What the user does by hand

1. Deploy the function (paste into the Supabase Dashboard, project `uvtwigedoqnjevamcvre`).
2. Run `081` and its check script in the SQL Editor.
3. Turn off "Allow new users to sign up" in the Authentication settings. Accounts created by the function do not need it, and while it is on anyone with the public key can register.

## Left to the builder

Toast and validation wording, table layout within the existing HR components, internal names.
