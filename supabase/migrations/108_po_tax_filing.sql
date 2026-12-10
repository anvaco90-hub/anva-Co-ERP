-- 108: input-VAT filing month on purchase orders.
--   purchase_orders.tax_filing_month ('YYYY-MM'), tax_filed_at, tax_filed_by.
--   set_po_tax_filing(ids, month): accounting/management mark (month) or unmark (null) POs.
--   Only the three filing columns change; PO status and amounts are untouched.
begin;

alter table public.purchase_orders add column if not exists tax_filing_month text;
alter table public.purchase_orders add column if not exists tax_filed_at timestamptz;
alter table public.purchase_orders add column if not exists tax_filed_by uuid;
alter table public.purchase_orders drop constraint if exists purchase_orders_tax_filing_month_check;
alter table public.purchase_orders add constraint purchase_orders_tax_filing_month_check
  check (tax_filing_month is null or tax_filing_month ~ '^\d{4}-(0[1-9]|1[0-2])$');
create index if not exists ix_purchase_orders_tax_filing_month on public.purchase_orders (tax_filing_month);

create or replace function public.set_po_tax_filing(p_ids uuid[], p_month text)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare v_n int;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์บันทึกการยื่นภาษี' using errcode = '42501';
  end if;
  if p_month is not null and p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'เดือนที่ยื่นภาษีไม่ถูกต้อง: %', p_month;
  end if;
  update public.purchase_orders
     set tax_filing_month = p_month,
         tax_filed_at = case when p_month is null then null else now() end,
         tax_filed_by = case when p_month is null then null else auth.uid() end
   where id = any(p_ids);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

revoke all on function public.set_po_tax_filing(uuid[], text) from public;
grant execute on function public.set_po_tax_filing(uuid[], text) to authenticated;

commit;
