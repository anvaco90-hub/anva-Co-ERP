-- Sales billing documents (QT -> BL -> INV -> CN): schema. Idempotent.

-- quotations
alter table public.quotations
  add column if not exists payment_plan text not null default 'single';
-- spec §6.1 default by type (project 'inv', product 'bl'); backfill only when the column is first
-- added so a re-run never overrides a user's later choice
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'quotations' and column_name = 'vat_point') then
    alter table public.quotations add column vat_point text not null default 'inv';
    update public.quotations q set vat_point = 'bl'
      where q.type = 'product'
        and not exists (select 1 from public.sales_invoices b where b.quotation_id = q.id and b.status <> 'ยกเลิก');
  end if;
end $$;
alter table public.quotations drop constraint if exists quotations_payment_plan_check;
alter table public.quotations add constraint quotations_payment_plan_check check (payment_plan in ('single','installments'));
alter table public.quotations drop constraint if exists quotations_vat_point_check;
alter table public.quotations add constraint quotations_vat_point_check check (vat_point in ('bl','inv'));

-- quotation_installments

-- sales_invoices (= BL)
alter table public.sales_invoices
  add column if not exists installment_id uuid references public.quotation_installments(id) on delete set null,
  add column if not exists installment_seq int,
  add column if not exists vat_point text,
  add column if not exists is_legacy boolean default false,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancel_reason text;
alter table public.sales_invoices drop constraint if exists sales_invoices_vat_point_check;
alter table public.sales_invoices add constraint sales_invoices_vat_point_check check (vat_point is null or vat_point in ('bl','inv'));

-- existing rows predate installments; new code always sets installment_seq
update public.sales_invoices set is_legacy = true
  where installment_seq is null and is_legacy is distinct from true;

create unique index if not exists ux_bl_active_installment
  on public.sales_invoices (quotation_id, installment_seq)
  where status <> 'ยกเลิก' and installment_seq is not null;

-- tax_receipts (= INV)
create unique index if not exists ux_inv_active_billing
  on public.tax_receipts (billing_id) where status <> 'ยกเลิก';
create index if not exists idx_tax_receipts_issue_date on public.tax_receipts (issue_date desc);

-- credit_notes
alter table public.credit_notes
  add column if not exists tax_receipt_id uuid references public.tax_receipts(id) on delete set null,
  add column if not exists status text not null default 'ออกแล้ว',
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancel_reason text;

-- undue output VAT account
insert into public.chart_of_accounts (account_code, account_name_th, account_name_en, account_category, is_system_default, is_active)
values ('2130-02', 'ภาษีขายยังไม่ถึงกำหนด', 'Undue Output VAT', 'Liability', true, true)
on conflict (account_code) do nothing;

-- monthly doc numbers: BL2026120001

create or replace function public.next_monthly_doc_no(p_prefix text, p_date date) returns text as $$
declare
  v_ym text := to_char(p_date, 'YYYYMM');
  v_no int;
begin
  insert into public.doc_sequences_monthly (prefix, ym, last_no)
  values (p_prefix, v_ym, 1)
  on conflict (prefix, ym)
  do update set last_no = doc_sequences_monthly.last_no + 1
  returning last_no into v_no;
  return p_prefix || v_ym || lpad(v_no::text, 4, '0');
end;
$$ language plpgsql security definer set search_path = public;
revoke all on function public.next_monthly_doc_no(text, date) from public, anon;
grant execute on function public.next_monthly_doc_no(text, date) to authenticated;

-- RLS
alter table public.quotation_installments enable row level security;
drop policy if exists quotation_installments_role_policy on public.quotation_installments;
create policy quotation_installments_role_policy on public.quotation_installments
  for all to authenticated
  using (public.get_my_role() in ('admin', 'management', 'accounting', 'purchasing', 'store'))
  with check (public.get_my_role() in ('admin', 'management', 'accounting', 'purchasing', 'store'));

alter table public.tax_receipts enable row level security;
drop policy if exists tax_receipts_role_policy on public.tax_receipts;
create policy tax_receipts_role_policy on public.tax_receipts
  for all to authenticated
  using (public.get_my_role() in ('admin', 'accounting', 'management'))
  with check (public.get_my_role() in ('admin', 'accounting', 'management'));

alter table public.doc_sequences_monthly enable row level security; -- no policy: only security-definer fn writes

grant all on table public.quotation_installments, public.tax_receipts to authenticated, service_role;

