# Production deploy runbook (anva-Co-ERP)

Target: Supabase `kfvsncpylebtmmdqidty` (production) plus the Cloudflare Pages production site.
Written 2026-12-15 from the preview rebuild that was done the same day. Preview = `nlcqwnarugheqhlbipfr`, dev = `uvtwigedoqnjevamcvre`.

Status of this runbook: the preview steps were run for real. Production steps are the same recipe, NOT yet run. Items marked (unverified) were not checked.

Rules that apply to every step:
- The user runs every production write. Claude only prepares files and commands.
- psql asks for the DB password. Never paste it in chat or in a file.
- Name the target project before each command. A wrong project gives RPC 404 or writes to the wrong DB.

## 0. Gate: do not start until all are true

1. Anon-access fix is written, tested on dev, then preview (memory `predeploy-anon-access-open`). It is mandatory before real data. Scope: revoke `anon` on tables and functions in `public` (and default privileges), drop `profiles_allow_all`, add a check script. Storage permissions and 5 `security definer` helpers without a role check are not audited yet.
2. Everything that should ship is committed and pushed (`feat/payment`, HEAD at least `26369b7`). `CLAUDE.md` edit, `load_schema.sql`, `preview_schema.sql`, `prod_schema.sql`, `seed.sql` are the owner's scratch files and stay uncommitted.
3. On the last commit: `node --test tests/*.test.js` passes and `npx vite build` passes.
4. Preview browser test of the release is done and the findings are fixed.
5. Decide the open items: `next_doc_no` uses server `current_date` (candidate migration 154), and the unrun diagnostic `supabase/tests/diagnose_po_receipt_stock.sql`.

## 1. Back up production first

Production holds an old schema (about migration 007, 21 of 74 tables). The user said no database holds data worth keeping, but back up anyway because the next step drops the schema.

```
docker run --rm -it -v "%cd%:/work" -w /work postgres:17.11 pg_dump "postgresql://postgres.kfvsncpylebtmmdqidty@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres" --schema=public --schema=auth -f /work/prod_backup_YYYYMMDD.sql
```

Check the file size is more than zero. Keep it outside git. (The pooler host for prod is assumed to be the same region as preview: unverified. Copy the exact connection string from Supabase dashboard, Connect.)

## 2. Build the schema file from a fresh dev dump

Do this right before deploy so dev, preview and prod match.

1. Dump dev (`uvtwigedoqnjevamcvre`) to `dev_schema.sql` with the same Docker `pg_dump` pattern, schema only plus `public`.
2. Make `load_schema.sql` from it: remove every line containing `pg_attver`. Preview rejected them: `unrecognized parameter "pg_attver"`.
3. Dev already has migrations 152 and 153, so a fresh dump contains them. Do not apply them again on top. If the dump predates them, apply 152 then 153 after the load. Confirm with: `select prosrc like '%exp-jv-approve-153%' from pg_proc where proname='pay_expense';` must be `true`, and the `daily_labor_sheets_wht_rate_check` constraint must allow 0..15.
4. `seed.sql` is the reference data dump (chart of accounts, account roles, and so on). It was `COPY 35/15/0/7/0/1` on preview. It does NOT include `company_payment_accounts` (step 6).

## 3. Load production (one transaction)

Run only after the backup. This destroys everything in `public`.

```
docker run --rm -it -v "%cd%:/work" -w /work postgres:17.11 psql "postgresql://postgres.kfvsncpylebtmmdqidty@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres" -v ON_ERROR_STOP=1 --single-transaction -c "drop schema public cascade; create schema public;" -f load_schema.sql -f seed.sql
```

- If 152 or 153 are run in the same command, their own `begin;/commit;` give nested-transaction WARNINGs and the first `commit` commits everything before it. That was harmless on preview but the all-or-nothing guarantee is lost. Prefer a dump that already includes them.
- Expect `COMMIT` and no `ERROR`. Any error means roll back by re-running from the backup.

## 4. Auth and admin (Supabase SQL Editor, project kfvs)

`drop schema public cascade` removes the trigger on `auth.users` and the profiles. Run:

```
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

insert into public.profiles (id, email, role, is_active)
select id, email, 'admin', true from auth.users
on conflict (id) do nothing;
```

(The exact column list of `profiles` must match the schema: check with `\d public.profiles` first. unverified.)

Then confirm at least one admin exists and set roles for the other users. Check Auth settings: signups off (migration 081 turned them off on dev; confirm on prod), and Site URL and redirect URLs point to the production domain.

Finish with `notify pgrst, 'reload schema';`.

## 5. Edge function

`admin-users` lives in `supabase/functions/admin-users`. Deploy it to the production project (not the linked preview):

```
supabase functions deploy admin-users --project-ref kfvsncpylebtmmdqidty
```

The CLI is linked to preview, so always pass `--project-ref`. Deploy needs `--yes` where prompted, and the user runs it. Check its secrets in the dashboard (unverified which secrets it needs; read `supabase/functions/admin-users/index.ts`).

## 6. Cloudflare Pages (production)

The user said env and R2 were already connected for preview and production. Verify, do not assume.

- Build: `npx vite build`, output `dist`.
- Variables for the Vite build: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (production project values), `VITE_UPLOAD_WORKER_URL`.
- Variables for the Pages functions in `functions/api/files`: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` (and optional `R2_HOST`). They must point to the production Supabase, not preview. A mismatch makes uploads fail the `get_my_role` check.
- Redeploy after changing variables. A build made before the change keeps the old values.

## 7. First-run setup in the app

1. Log in as the admin.
2. Settings, Account settings: roles should read 15 / 15. Add cash and bank accounts under the cash/bank tab. Without a row in `company_payment_accounts`, every payment dropdown is empty. Each account needs a GL code from the chart of accounts, a real display name, bank name and account number. (Preview has a test row "ธนาคารทดสอบ KBANK" linked to `1110-02`; do not copy it.)
3. Company profile, tax id, document signature and stamp.
4. Create the real users and roles.

## 8. Smoke test on production (use a clearly marked test document, then cancel it)

Ask before each write. Check, in order:
1. Login, dashboard loads, no console errors.
2. Create a PO and open it, vendor tax id accepts 13 digits only.
3. Create an expense, pay part of it. Status must read "ชำระบางส่วน" and its GL status "อนุมัติแล้ว".
4. Daily labor sheet with WHT 2.5% saves.
5. Upload a file (tests the R2 and Pages functions path).
6. Print the stock report in the browser and confirm it is not blank (never tested through the print dialog).
7. Cancel the test documents.

## 9. Rollback

- Before the schema drop: nothing to roll back.
- After a failed load: re-run the restore from `prod_backup_YYYYMMDD.sql` (psql `-f`), then `notify pgrst, 'reload schema';`.
- App rollback: redeploy the previous Cloudflare Pages build. The old frontend will not match the new schema, so treat DB and frontend as one unit.

## 10. After deploy

- Tell the user to reload the PostgREST schema if any RPC returns 404.
- Record the deploy date and the commit hash here.
- Known leftovers: year rollover (1 Jan 2027) never tested; BL/INV print column picker tested on dev only; dev still holds cancelled test expense `EXP2026120006` and soft-deleted contact `CUST-466471`.
