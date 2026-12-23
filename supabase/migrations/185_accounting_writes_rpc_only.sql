-- 185: close direct writes to the ledger, AP and sales documents (audit S4 / X6).
-- 1. journal_entries, journal_entry_lines, accounts_payable, tax_records, contact_bank_accounts: 080 left them under
--    'shared' (writable by purchasing and store too) because goods receipt, stock issue and payments posted journals
--    from the web app. Those postings are RPCs now: every DB function that writes these tables is SECURITY DEFINER
--    (dev dump 2026-12-22, plus 168-181), and the web app writes them only from accounting pages (journals, assets,
--    opening balances, AP aging, WHT payee). So the 080 write policy now checks can_write('accounting'); the read
--    policy is unchanged. contact_bank_accounts is not written by the web app at all.
-- 2. sales_invoices (BL) and tax_receipts (INV): RLS let accounting change amounts directly, so a document could stop
--    matching its JV. A trigger now refuses insert/update/delete made straight through the API (current_user is
--    'authenticated') on a BL that is not legacy, and on any tax receipt. The RPCs run as the function owner, so they
--    pass. Legacy BLs (is_legacy, from the AR aging opening-balance and old-invoice forms) stay writable as before.
--
-- Rollback: recreate the five policies with can_write('shared') and drop the two triggers.
-- Re-running is safe. Run in the SQL Editor as one script. Reload the PostgREST schema afterwards.

begin;

do $do$
declare
  t text;
begin
  foreach t in array array['journal_entries', 'journal_entry_lines', 'accounts_payable', 'tax_records', 'contact_bank_accounts'] loop
    execute format('drop policy if exists %I on public.%I', t || '_080_write', t);
    execute format('create policy %I on public.%I for all to authenticated using ((select public.can_write(''accounting''))) with check ((select public.can_write(''accounting'')))',
      t || '_080_write', t);
  end loop;
end $do$;

create or replace function public.sales_doc_rpc_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user <> 'authenticated' then
    return coalesce(new, old);
  end if;
  if tg_table_name = 'sales_invoices'
     and coalesce((case when tg_op = 'DELETE' then old.is_legacy else new.is_legacy end), false)
     and (tg_op = 'INSERT' or coalesce(old.is_legacy, false)) then
    return coalesce(new, old);
  end if;
  raise exception 'แก้ไขเอกสารนี้ตรงไม่ได้ ใช้คำสั่งในหน้าเอกสาร (สร้าง ยกเลิก รับชำระ) เท่านั้น' using errcode = '42501';
end;
$$;

revoke execute on function public.sales_doc_rpc_only() from public, anon;

drop trigger if exists trg_sales_invoices_rpc_only on public.sales_invoices;
create trigger trg_sales_invoices_rpc_only
  before insert or update or delete on public.sales_invoices
  for each row execute function public.sales_doc_rpc_only();

drop trigger if exists trg_tax_receipts_rpc_only on public.tax_receipts;
create trigger trg_tax_receipts_rpc_only
  before insert or update or delete on public.tax_receipts
  for each row execute function public.sales_doc_rpc_only();

commit;

notify pgrst, 'reload schema';
