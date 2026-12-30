# Production deploy runbook (anva-Co-ERP)

Target: Supabase `kfvsncpylebtmmdqidty` (production) plus the Cloudflare Pages production site.
Written 2026-12-15 from the preview rebuild that was done the same day. Preview = `nlcqwnarugheqhlbipfr`, dev = `uvtwigedoqnjevamcvre`.

Updated 2026-12-30 for a trial by real users on production: sections 0, 2, 3, 4, 7 to 11.

Status of this runbook: the preview steps were run for real on 2026-12-15 with the older recipe. The updated steps have NOT been run on any Supabase project. Rehearse sections 1 to 6 on preview first. Items marked (unverified) were not checked.

Rules that apply to every step:
- The user runs every production write. Claude only prepares files and commands.
- psql asks for the DB password. Never paste it in chat or in a file.
- Name the target project before each command. A wrong project gives RPC 404 or writes to the wrong DB.

## 0. Gate: do not start until all are true

1. The owner has decided whether trial documents are thrown away afterwards.
   - Thrown away (assumed below): B2 (nightly backup) and B3 (`YL` in document numbers) in `docs/known-bugs.md` may wait, but both block the first real document. Users must be told: do not send trial tax invoices to customers and do not file tax from trial data. The numbers start again after the wipe, so a sent invoice would share its number with a real one.
   - Possibly kept: B2 and B3 must be done before the trial, and section 11 must not be used.
2. `supabase/tests/migration_status.sql` on dev: every row of section 1 is `true` (the two "199 still needed" rows are `false`), and both rows of section "3 anon" are 0.
3. The release is on the branch that Cloudflare builds for production. On 2026-12-30 `main` was 632 commits behind `feat/item-input-store`, and `origin/fix-project-date` had one commit (`48a3e08`, 47 files) not merged into it. Confirm the production branch in Cloudflare.
4. On the last commit: `node --test tests/*.test.js` and `npx vite build` pass.
5. Sections 1 to 6 were rehearsed on preview, and the main flows were tested there in a browser.

## 1. Back up production first

Production holds an old schema (about migration 007, 21 of 74 tables). The user said no database holds data worth keeping, but back up anyway because the next step drops the schema.

```
docker run --rm -it -v "%cd%:/work" -w /work postgres:17.11 pg_dump "postgresql://postgres.kfvsncpylebtmmdqidty@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres" --schema=public --schema=auth -f /work/prod_backup_YYYYMMDD.sql
```

Check the file size is more than zero. Keep it outside git. (The pooler host for prod is assumed to be the same region as preview: unverified. Copy the exact connection string from Supabase dashboard, Connect.)

## 2. Build the files from dev

Do NOT run the migration files one by one on production: 009, 010, 012, 013, 015, 021, 027 and others insert mock data. A dump of dev already holds every migration that dev has.

Do this right before deploy, on dev (`uvtwigedoqnjevamcvre`). The files in the repo folder date from 2026-12-15 and are too old.

1. Schema, with the Supabase CLI (the format of the existing `dev_schema.sql`). Pass `--db-url`, because the CLI is linked to preview:
   ```
   supabase db dump --db-url "<dev connection string>" -f dev_schema.sql
   ```
2. Make `load_schema.sql` from it: remove every line containing `pg_attver`. Preview rejected them: `unrecognized parameter "pg_attver"`.
3. Reference rows. A schema dump carries no rows, so rows that migrations inserted (accounts of 145, 198, 209; account roles of 204, 209) come only from this file:
   ```
   docker run --rm -it -v "%cd%:/work" -w /work postgres:17.11 pg_dump "<dev connection string>" --data-only --no-owner -t public.chart_of_accounts -t public.accounting_account_roles -t public.asset_categories -t public.hr_departments -t public.internal_expense_categories -t public.item_categories -t public.boq_item_presets -f /work/seed.sql
   ```
   Read `seed.sql` before loading it: remove test categories, departments, accounts and presets. `company_profile`, `company_payment_accounts`, contacts, employees and items are left out on purpose, because dev data is mock. Enter or import the real ones (section 7).

## 3. Load production (one transaction)

Run only after the backup. This destroys everything in `public`.

First, in the SQL Editor of the target project, create the extensions the schema needs (`btree_gist` is new since migration 169):

```
create extension if not exists pg_trgm with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists btree_gist with schema extensions;
```

```
docker run --rm -it -v "%cd%:/work" -w /work postgres:17.11 psql "postgresql://postgres.kfvsncpylebtmmdqidty@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres" -v ON_ERROR_STOP=1 --single-transaction -c "drop schema public cascade; create schema public;" -f load_schema.sql -f seed.sql
```

- Expect `COMMIT` and no `ERROR`. Any error means roll back by re-running from the backup.

## 4. What the dump does not carry (Supabase SQL Editor, target project)

1. The sign-up trigger. `drop schema public cascade` removed it together with every profile:
   ```
   create trigger on_auth_user_created
     after insert on auth.users
     for each row execute function public.handle_new_user();
   ```
2. The first admin. List the accounts, then promote ONLY the owner. Never promote every row of `auth.users`: old accounts would all become admin.
   ```
   select id, email, created_at, last_sign_in_at from auth.users order by created_at;

   insert into public.profiles (id, full_name, role, is_active)
   select id, '<name>', 'admin', true from auth.users where email = '<owner email>'
   on conflict (id) do update set role = 'admin', is_active = true;
   ```
   An account without an active profile cannot read anything. Delete unknown accounts in the Dashboard.
3. The database time zone (migration 203). Without it, documents made before 07:00 get yesterday's date:
   ```
   alter database postgres set timezone to 'Asia/Bangkok';
   ```
   Then Settings > General > Restart project.
4. Storage policies (182, part X5). Drop what is left from migrations 006 and 018:
   `select policyname, cmd from pg_policies where schemaname = 'storage' and tablename = 'objects';` Delete the insert, update and delete policies of bucket `item-images` in the Dashboard.
5. Authentication: turn sign-ups off. Site URL and redirect URLs point to the production domain.
6. `notify pgrst, 'reload schema';`
7. Run `supabase/tests/migration_status.sql`. Same expected result as gate 2, plus `203 timezone Bangkok` = `true`. If a "3 anon" row is not 0, stop: re-run `182_security_anon_lockdown.sql` before any data goes in.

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
2. Account settings: every role has an account (17 of 17 on 2026-12-30). Add the cash and bank accounts under the cash/bank tab: without a row in `company_payment_accounts` every payment dropdown is empty. Use real names and numbers.
3. Company profile: name, tax id, address, signature and stamp. The table starts empty.
4. Create one account per user with the right role. No shared accounts, or the audit log says nothing.
5. Real master data: contacts, employees, items. These survive the wipe, so it is worth entering them properly.
6. Opening balances are documents. The wipe removes them, so use test figures or enter them again at go-live.
7. Take the **baseline backup** now (section 1 command, file name `prod_baseline_YYYYMMDD.sql`), before the first trial document.

## 8. Smoke test on production (use a clearly marked test document, then cancel it)

Ask before each write. Check, in order:
1. Login, dashboard loads, no console errors.
2. Create a PO and open it, vendor tax id accepts 13 digits only.
3. Create an expense, pay part of it. Status must read "ชำระบางส่วน" and its GL status "อนุมัติแล้ว".
4. Daily labor sheet with WHT 2.5% saves.
5. Upload a file (tests the R2 and Pages functions path).
6. Print the stock report in the browser and confirm it is not blank (never tested through the print dialog).
7. Log in once with each role and open its main pages.
8. Cancel the test documents, or leave them for the wipe.

## 9. Rollback

- Before the schema drop: nothing to roll back.
- After a failed load: re-run the restore from `prod_backup_YYYYMMDD.sql` (psql `-f`), then `notify pgrst, 'reload schema';`.
- App rollback: redeploy the previous Cloudflare Pages build. The old frontend will not match the new schema, so treat DB and frontend as one unit.

## 10. During the trial

- Every day: Supabase > Organization > Usage. The Free plan gives 5 GB of egress a month, shared by preview and production, so keep preview idle. Write the figure down: it decides whether to upgrade.
- Every evening: run the backup command of section 1 by hand until B2 is built. The Free plan makes no backups.
- 1 January 2027: check the first PO, expense, invoice and journal of the day (year in the number, running number, date). The year change was tested in code only.
- RPC 404: reload the PostgREST schema.
- Record the deploy date and commit hash here.

## 11. After the trial: remove the trial data

Use `supabase/scripts/reset_transactional_data.sql`. It is in `.gitignore`, so it exists only on the owner's computer: keep a copy. It was tested on 2026-12-30 on an in-memory Postgres built from `dev_schema.sql` plus migrations 152 to 251, not on Supabase.

Never run it once real documents exist. It cannot tell a trial document from a real one.

1. All users stop work and log out. Export anything worth keeping.
2. Back up (section 1, file name `prod_trial_end_YYYYMMDD.sql`). Keep the file: it is the only record of the trial.
3. Run the script unchanged on **dev** first. It is a rehearsal: it ends with an error that starts with `ซ้อมผ่าน` and lists what would go. Nothing is deleted.
4. Run it unchanged on production and read the counts.
5. Choose `wipe.hr`: `ลบ` removes payroll, attendance, leave, daily labor and site days; `เก็บ` keeps them but clears their project links. Employees stay either way.
6. Change `wipe.mode` to `ลบจริง` and run it.
7. Check: stock is 0, the dashboard is empty, contacts and items are still there, and the first new document gets number 0001.
8. Files in R2 (optional; leftovers only use space). Only if production has its OWN bucket. If preview shares it, skip this step.
   Trial files are under `payment-slips/`, `delivery-notes/`, `quotations/` and `company-assets/`; with `wipe.hr` = `ลบ` also `attendance-photos/` and `leave-attachments/`. Keep `items/`, `company/`, `hr-avatars/` and `hr-docs/`. Per folder, look first and then delete:
   ```
   rclone delete <remote>:<production bucket>/payment-slips --dry-run
   rclone delete <remote>:<production bucket>/payment-slips
   ```
9. Trial contacts, items or employees are not removed. Delete them in the app after the wipe, when nothing links to them. If the master data is not worth keeping either, restore the baseline of section 7 instead.
10. Before the first real document: B2 (nightly backup, with one test restore) and B3 (`YL` in numbers) are done, and the real opening balances are entered.

A migration that adds a table makes the script stop with `ตารางใหม่ที่ยังไม่ได้ระบุว่าลบหรือเก็บ`. Add the table to one of its two lists.
