-- ============================================================================
-- Migration 157: audit log (append-only) + row triggers + audit_log_all view
--  - Table audit_log: one row per INSERT/UPDATE/DELETE on 25 document/master tables
--    (written by trigger audit_row_change, so API calls are logged too), plus
--    CANCEL/REVERSE rows that RPCs write through audit_note(...).
--  - Append-only: RLS on, NO insert/update/delete policy; writes only via the SECURITY DEFINER
--    functions below. Read (final fix C): roles admin, accounting, management only (rows hold
--    to_jsonb of payroll/expense rows, and the page is in every role's menu); rows of
--    payroll_entries also need can_write('hr') (= admin, management; same check as the
--    payroll_entries_080_read policy). Other roles see an empty page.
--  - View audit_log_all (security_invoker) = audit_log UNION ALL the old
--    purchase_audit_log (PR/PO RPC log), with a source column 'trigger' | 'rpc'. The audit_log
--    branch inherits audit_log_read; the purchase_audit_log branch gets the same role filter in
--    its WHERE (its table keeps its allow_all policy: still readable directly, anon-fix list).
--    PR/PO are logged by both on purpose: the old log misses header money fields and creates.
--  - purchase_audit_log and its policies are NOT changed here (its allow_all policy
--    belongs with the anon-access fix).
--  - Tables: all 25 verified in dev_schema.sql (dump 2026-12-15); none skipped.
--    daily_labor_sheets has no number column: doc_no = title.
--    The DO block still skips (with a NOTICE) any table missing on the target DB.
-- Idempotent. Apply as one transaction; reload the PostgREST schema afterwards.
-- ============================================================================
begin;

create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  user_id uuid,            -- no FK: the log must never block or cascade on a profile delete
  user_role text,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE', 'CANCEL', 'REVERSE')),
  table_name text not null,
  record_id uuid,
  doc_no text,
  old_row jsonb,
  new_row jsonb,
  note text
);

create index if not exists audit_log_at_idx on public.audit_log (at desc);
create index if not exists audit_log_record_idx on public.audit_log (table_name, record_id, at desc);
create index if not exists audit_log_doc_no_idx on public.audit_log (doc_no);

alter table public.audit_log enable row level security;

drop policy if exists audit_log_read on public.audit_log;
create policy audit_log_read on public.audit_log
  for select to authenticated
  using ((select public.get_my_role()) in ('admin', 'accounting', 'management')
         and (table_name <> 'payroll_entries' or (select public.can_write('hr'))));

revoke all on public.audit_log from public, anon, authenticated;
grant select on public.audit_log to authenticated;

-- Row trigger: TG_ARGV[0] = the table's document-number column (explicit per table, no guessing).
create or replace function public.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  -- no-op updates (status recompute RPCs, qty churn) would flood the log
  if tg_op = 'UPDATE' and v_old = v_new then
    return null;
  end if;

  insert into audit_log (user_id, user_role, action, table_name, record_id, doc_no, old_row, new_row)
  values (
    auth.uid(),
    get_my_role(),
    tg_op,
    tg_table_name,
    (coalesce(v_new, v_old) ->> 'id')::uuid,
    coalesce(v_new ->> tg_argv[0], v_old ->> tg_argv[0]),
    v_old,
    v_new
  );
  return null;
end $$;

-- For RPCs (all SECURITY DEFINER) to log a cancel/reversal with its reason.
create or replace function public.audit_note(p_table text, p_id uuid, p_action text, p_doc_no text, p_note text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(p_action, '') not in ('CANCEL', 'REVERSE') then
    raise exception 'audit_note: action % is not allowed (CANCEL or REVERSE only)', p_action;
  end if;

  insert into audit_log (user_id, user_role, action, table_name, record_id, doc_no, note)
  values (auth.uid(), get_my_role(), p_action, p_table, p_id, p_doc_no, p_note);
end $$;

-- Not callable through the API: a client could otherwise forge log rows.
revoke all on function public.audit_row_change() from public, anon, authenticated;
revoke all on function public.audit_note(text, uuid, text, text, text) from public, anon, authenticated;

do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('projects', 'project_code'),
      ('boqs', 'boq_no'),
      ('quotations', 'quotation_no'),
      ('sales_invoices', 'invoice_no'),
      ('tax_receipts', 'receipt_no'),
      ('credit_notes', 'cn_no'),
      ('delivery_notes', 'dn_no'),
      ('purchase_requisitions', 'pr_no'),
      ('purchase_orders', 'po_no'),
      ('goods_receipts', 'grn_no'),
      ('expenses', 'expense_no'),
      ('payment_transactions', 'transaction_no'),
      ('payment_preparations', 'pay_no'),
      ('stock_issues', 'issue_no'),
      ('stock_adjustments', 'adj_no'),
      ('inventory_items', 'item_code'),
      ('journal_entries', 'entry_no'),
      ('tax_records', 'document_no'),
      ('company_assets', 'asset_code'),
      ('retention_guarantees', 'retention_no'),
      ('daily_labor_sheets', 'title'),
      ('fleet_card_expenses', 'slip_no'),
      ('payroll_entries', 'run_code'),
      ('contacts', 'contact_code'),
      ('chart_of_accounts', 'account_code')
    ) as t(tbl, doc_col)
  loop
    if to_regclass('public.' || r.tbl) is null then
      raise notice 'audit_log: table % not found, trigger skipped', r.tbl;
      continue;
    end if;
    execute format('drop trigger if exists trg_audit_row_change on public.%I', r.tbl);
    execute format(
      'create trigger trg_audit_row_change after insert or update or delete on public.%I '
      'for each row execute function public.audit_row_change(%L)',
      r.tbl, r.doc_col
    );
  end loop;
end $$;

create or replace view public.audit_log_all with (security_invoker = true) as
select
  a.id, a.at, a.user_id, a.user_role, a.action, a.table_name, a.record_id, a.doc_no,
  a.old_row, a.new_row, a.note,
  case when a.action in ('INSERT', 'UPDATE', 'DELETE') then 'trigger' else 'rpc' end as source
from public.audit_log a
union all
select
  p.id, p.changed_at, p.changed_by, null::text, upper(p.action),
  case p.doc_type when 'PR' then 'purchase_requisitions' when 'PO' then 'purchase_orders' end,
  p.doc_id, p.doc_no, p.old_data, p.new_data, p.reason,
  'rpc'
from public.purchase_audit_log p
-- same roles as audit_log_read: purchase_audit_log's own allow_all policy does not limit this branch
where (select public.get_my_role()) in ('admin', 'accounting', 'management');

revoke all on public.audit_log_all from public, anon, authenticated;
grant select on public.audit_log_all to authenticated;

commit;

-- ============================================================================
-- PENDING-OWNER checks (dev uvtwigedoqnjevamcvre only, after applying 157).
-- Run each block separately in the SQL Editor; every block ends in ROLLBACK.
-- Replace <USER_UUID> with an active admin, accounting or management profile id
-- (select id, role from profiles where is_active limit 5); <STORE_UUID> with an active 'store'
-- or 'purchasing' profile id; <ACCT_UUID> with an active 'accounting' profile id.
-- ============================================================================
--
-- -- 0. Structure: expect 25 triggers; grants: audit_log/audit_log_all SELECT to authenticated only (no anon rows).
-- select count(*) from pg_trigger where tgname = 'trg_audit_row_change' and not tgisinternal;
-- select table_name, grantee, privilege_type from information_schema.role_table_grants
--  where table_name in ('audit_log', 'audit_log_all') and grantee in ('anon', 'authenticated') order by 1, 2, 3;
-- select polname, polcmd from pg_policy where polrelid = 'public.audit_log'::regclass;  -- only audit_log_read / r
--
-- -- 1. Edit a contact as an authenticated user: row appears with user id and old/new values.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<USER_UUID>","role":"authenticated"}', true);
-- update public.contacts set phone = 'audit-check' where id = (select id from public.contacts order by created_at limit 1);
-- select user_id, user_role, action, doc_no, old_row->>'phone' as old_phone, new_row->>'phone' as new_phone
--   from public.audit_log_all where table_name = 'contacts' order by at desc limit 1;
-- rollback;
--
-- -- 2. Edit only the VAT rate of a draft PO (no receipt, else trg_po_lock_terms_after_receipt refuses):
-- --    the new trigger row shows vat_rate old/new; the old purchase_audit_log gets nothing for it.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<USER_UUID>","role":"authenticated"}', true);
-- update public.purchase_orders set vat_rate = case when vat_rate = 7 then 0 else 7 end
--  where id = (select id from public.purchase_orders where status = 'draft' order by created_at desc limit 1)
--  returning id, po_no, vat_rate;
-- select source, action, doc_no, old_row->>'vat_rate' as old_vat, new_row->>'vat_rate' as new_vat
--   from public.audit_log_all where table_name = 'purchase_orders' order by at desc limit 3;
-- rollback;
--
-- -- 3. Append-only: each statement must fail with "permission denied for table audit_log".
-- begin; set local role authenticated; delete from public.audit_log; rollback;
-- begin; set local role authenticated; update public.audit_log set note = 'x'; rollback;
-- begin; set local role authenticated; insert into public.audit_log (action, table_name) values ('INSERT', 'x'); rollback;
--
-- -- 4. audit_note is not callable by API roles: expect "permission denied for function audit_note".
-- begin; set local role authenticated;
-- select public.audit_note('contacts', gen_random_uuid(), 'CANCEL', 'X', 'forged'); rollback;
-- begin; set local role anon;
-- select public.audit_note('contacts', gen_random_uuid(), 'CANCEL', 'X', 'forged'); rollback;
--
-- -- 5. anon cannot read the view or the table: expect "permission denied for view audit_log_all" / "... table audit_log".
-- begin; set local role anon; select count(*) from public.audit_log_all; rollback;
-- begin; set local role anon; select count(*) from public.audit_log; rollback;
--
-- -- 6. audit_note as owner (how SECURITY DEFINER RPCs call it): writes a CANCEL row with source 'rpc'; bad action refused.
-- begin;
-- select public.audit_note('contacts', gen_random_uuid(), 'CANCEL', 'CHK-1', 'check reason');
-- select source, action, doc_no, note from public.audit_log_all where doc_no = 'CHK-1';
-- select public.audit_note('contacts', gen_random_uuid(), 'DELETE', 'CHK-2', 'x');  -- expect: action DELETE is not allowed
-- rollback;
--
-- -- 7. DELETE keeps a snapshot: delete a just-inserted contact, old_row holds the row.
-- begin;
-- insert into public.contacts (contact_code, company_name) values ('AUDIT-CHK', 'audit check') returning id;
-- delete from public.contacts where contact_code = 'AUDIT-CHK';
-- select action, doc_no, old_row->>'company_name' from public.audit_log where doc_no = 'AUDIT-CHK' order by at;
-- rollback;
--
-- -- 8. (final fix C) a store/purchasing user reads nothing (expect 0 and 0).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<STORE_UUID>","role":"authenticated"}', true);
-- select count(*) as must_be_0 from public.audit_log;
-- select count(*) as must_be_0 from public.audit_log_all;
-- rollback;
--
-- -- 9. (final fix C) an accounting user reads no payroll_entries rows (expect 0) but does read
-- --    other rows (expect > 0 when the log is not empty).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACCT_UUID>","role":"authenticated"}', true);
-- select count(*) as must_be_0 from public.audit_log_all where table_name = 'payroll_entries';
-- select count(*) as other_rows from public.audit_log_all;
-- rollback;
