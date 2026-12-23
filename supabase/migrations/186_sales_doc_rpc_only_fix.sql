-- 186: fix sales_doc_rpc_only (185) on tax_receipts.
-- Tested on preview 2026-12-22: a direct update of a tax receipt failed with 42703 'record "old" has no field
-- "is_legacy"' instead of the 185 message. PL/pgSQL does not short-circuit the tg_table_name test, so it read
-- is_legacy on a table without that column. The write was refused either way and RPCs never reach that line
-- (they return at the current_user check). Now the is_legacy test runs only for sales_invoices.
-- Re-running is safe. Run in the SQL Editor as one script.

begin;

create or replace function public.sales_doc_rpc_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user <> 'authenticated' then
    return coalesce(new, old);
  end if;
  if tg_table_name = 'sales_invoices' then
    -- legacy BLs (AR aging opening balance / old invoices) stay writable, and may not be turned into or out of legacy
    if tg_op = 'INSERT' and coalesce(new.is_legacy, false) then
      return new;
    elsif tg_op = 'UPDATE' and coalesce(old.is_legacy, false) and coalesce(new.is_legacy, false) then
      return new;
    elsif tg_op = 'DELETE' and coalesce(old.is_legacy, false) then
      return old;
    end if;
  end if;
  raise exception 'แก้ไขเอกสารนี้ตรงไม่ได้ ใช้คำสั่งในหน้าเอกสาร (สร้าง ยกเลิก รับชำระ) เท่านั้น' using errcode = '42501';
end;
$$;

revoke execute on function public.sales_doc_rpc_only() from public, anon;

commit;
