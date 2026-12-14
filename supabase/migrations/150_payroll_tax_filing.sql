-- ============================================================
-- Migration 150: ภ.ง.ด.1 / 1ก from payroll
-- employees.address, a read of paid payroll tax lines, and the filed status of each return.
-- Salaries are not copied into tax_records, which every role can read.
-- Safe to run again.
-- ============================================================

begin;

alter table public.employees add column if not exists address text;

-- accounting cannot read payroll_entries or employees (090, 080), so this returns only what the return needs
create or replace function public.payroll_tax_rows(p_year int)
returns table (emp_id uuid, emp_name text, id_card_no text, address text, pay_date date, gross_pay numeric, wht_amount numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(public.can_write('accounting') or public.can_write('hr'), false) then
    raise exception 'ไม่มีสิทธิ์ดูข้อมูลภาษีเงินเดือน' using errcode = '42501';
  end if;
  return query
    select p.emp_id, coalesce(e.full_name, p.emp_name)::text, e.id_card_no::text, e.address::text,
           p.pay_date, p.gross_pay, p.wht_amount
    from public.payroll_entries p
    left join public.employees e on e.id = p.emp_id
    where p.status = 'paid'
      and p.pay_date >= make_date(p_year, 1, 1) and p.pay_date < make_date(p_year + 1, 1, 1)
    order by p.pay_date;
end $$;

revoke all on function public.payroll_tax_rows(int) from public, anon;
grant execute on function public.payroll_tax_rows(int) to authenticated, service_role;

create table if not exists public.tax_filings (
  form     text not null check (form in ('WHT_1', 'WHT_1K')),
  year     int  not null,
  month    int  not null check (month between 0 and 12), -- 0 = annual
  filed_at timestamptz not null default now(),
  filed_by uuid default auth.uid(),
  primary key (form, year, month),
  check ((form = 'WHT_1K') = (month = 0))
);

alter table public.tax_filings enable row level security;
revoke all on public.tax_filings from anon;
grant select, insert, delete on public.tax_filings to authenticated, service_role;

drop policy if exists tax_filings_read on public.tax_filings;
create policy tax_filings_read on public.tax_filings for select to authenticated
  using ((select public.can_write('accounting')) or (select public.can_write('hr')));
drop policy if exists tax_filings_insert on public.tax_filings;
create policy tax_filings_insert on public.tax_filings for insert to authenticated
  with check ((select public.can_write('accounting')));
drop policy if exists tax_filings_delete on public.tax_filings;
create policy tax_filings_delete on public.tax_filings for delete to authenticated
  using ((select public.can_write('accounting')));

commit;

notify pgrst, 'reload schema';
