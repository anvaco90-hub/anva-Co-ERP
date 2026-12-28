-- ============================================================
-- Migration 227 (was 221 on branch fix-project-date; the policy names keep 221 so a second run replaces them): payroll pay types (salary / OT / bonus) + "หักกรมรายงาน"
-- Spec: docs/superpowers/specs/2026-12-25-payroll-pay-types-design.md
--
-- * payroll_entries.pay_type ('salary' | 'ot' | 'bonus'); existing rows become 'salary', amounts untouched.
-- * bonus, dept_report_deduction columns (default 0).
-- * payroll_entries_no_overlap (169) now also keys on pay_type: salary and OT of one period may be
--   separate rows on separate pay dates; the same type still cannot be paid twice.
-- * RLS: salary / OT rows stay with can_write('hr'). Bonus rows are written only by management / admin;
--   HR and management / admin read them.
-- * cancel_payroll_run gains p_pay_type (default 'salary') and cancels only that type.
--
-- Idempotent. Reload the PostgREST schema afterwards (notify below).
-- Rollback:
--   alter table public.payroll_entries drop constraint payroll_entries_no_overlap;  -- then re-run 169
--   drop policy payroll_entries_221_write_hr, payroll_entries_221_write_bonus on public.payroll_entries;
--   create policy payroll_entries_080_write on public.payroll_entries for all to authenticated
--     using ((select public.can_write('hr'))) with check ((select public.can_write('hr')));
--   drop policy payroll_entries_080_read ...; re-run 090
--   drop function public.cancel_payroll_run(text, date, text, text); re-run 212
--   alter table public.payroll_entries drop column pay_type, drop column bonus, drop column dept_report_deduction;
-- ============================================================

begin;

alter table public.payroll_entries
  add column if not exists pay_type text not null default 'salary',
  add column if not exists bonus numeric(14,2) not null default 0,
  add column if not exists dept_report_deduction numeric(14,2) not null default 0;

do $do$
begin
  if not exists (select 1 from pg_constraint where conname = 'payroll_entries_pay_type_check') then
    alter table public.payroll_entries
      add constraint payroll_entries_pay_type_check check (pay_type in ('salary', 'ot', 'bonus'));
  end if;
end $do$;

-- per-type overlap guard (replaces 169's definition)
alter table public.payroll_entries drop constraint if exists payroll_entries_no_overlap;
alter table public.payroll_entries
  add constraint payroll_entries_no_overlap
  exclude using gist (
    emp_id with =,
    pay_type with =,
    daterange(pay_period_start, pay_period_end, '[]') with &&
  ) where (status <> 'cancelled' and emp_id is not null);

-- RLS
drop policy if exists payroll_entries_080_write on public.payroll_entries;
drop policy if exists payroll_entries_221_write_hr on public.payroll_entries;
drop policy if exists payroll_entries_221_write_bonus on public.payroll_entries;

create policy payroll_entries_221_write_hr on public.payroll_entries
  for all to authenticated
  using ((select public.can_write('hr')) and pay_type <> 'bonus')
  with check ((select public.can_write('hr')) and pay_type <> 'bonus');

create policy payroll_entries_221_write_bonus on public.payroll_entries
  for all to authenticated
  using ((select public.get_my_role()) in ('management', 'admin') and pay_type = 'bonus')
  with check ((select public.get_my_role()) in ('management', 'admin') and pay_type = 'bonus');

drop policy if exists payroll_entries_080_read on public.payroll_entries;
create policy payroll_entries_080_read on public.payroll_entries
  for select to authenticated
  using ((select public.can_write('hr'))
         or (pay_type = 'bonus' and (select public.get_my_role()) in ('management', 'admin')));

-- cancel by type
drop function if exists public.cancel_payroll_run(text, date, text);

create or replace function public.cancel_payroll_run(p_run_code text, p_pay_date date, p_reason text,
                                                     p_pay_type text default 'salary')
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := nullif(trim(p_reason), '');
  v_type text := coalesce(p_pay_type, 'salary');
  v_count integer;
begin
  if v_type not in ('salary', 'ot', 'bonus') then
    raise exception 'ประเภทการจ่ายไม่ถูกต้อง';
  end if;
  if v_type = 'bonus' then
    if coalesce(auth.role(), '') <> 'service_role'
       and coalesce(public.get_my_role(), '') not in ('management', 'admin') then
      raise exception 'ไม่มีสิทธิ์ยกเลิกโบนัส' using errcode = '42501';
    end if;
  elsif not coalesce(public.can_write('hr'), false) then
    raise exception 'ไม่มีสิทธิ์ยกเลิกเงินเดือน' using errcode = '42501';
  end if;
  if v_reason is null then raise exception 'กรุณาระบุเหตุผลที่ยกเลิก'; end if;

  perform 1 from payroll_entries
    where run_code = p_run_code and pay_date = p_pay_date and pay_type = v_type and status <> 'cancelled' for update;
  if not found then raise exception 'ไม่พบรอบจ่ายนี้ หรือถูกยกเลิกไปแล้ว'; end if;

  if exists (select 1 from tax_filings
              where year = extract(year from p_pay_date)
                and ((form = 'WHT_1' and month = extract(month from p_pay_date)) or form = 'WHT_1K')) then
    raise exception 'ยื่น ภ.ง.ด.1 ของงวดนี้แล้ว ยกเลิกไม่ได้ ให้ยกเลิกสถานะการยื่นก่อน';
  end if;
  if exists (select 1 from payroll_entries p join expenses x on x.id = p.expense_id
              where p.run_code = p_run_code and p.pay_date = p_pay_date and p.pay_type = v_type
                and p.status <> 'cancelled' and x.status <> 'ยกเลิก') then
    raise exception 'รอบนี้ผูกกับค่าใช้จ่ายที่ยังใช้งานอยู่ ให้ยกเลิกค่าใช้จ่ายก่อน';
  end if;
  if exists (select 1 from payroll_entries p join journal_entries j on j.id = p.journal_entry_id
              where p.run_code = p_run_code and p.pay_date = p_pay_date and p.pay_type = v_type
                and p.status <> 'cancelled' and j.accounting_status <> 'ยกเลิก') then
    raise exception 'รอบนี้ผูกกับรายการสมุดรายวันที่ยังใช้งานอยู่ ให้กลับรายการก่อน';
  end if;

  update payroll_entries
     set status = 'cancelled', cancel_reason = v_reason, cancelled_at = now(), cancelled_by = auth.uid()
   where run_code = p_run_code and pay_date = p_pay_date and pay_type = v_type and status <> 'cancelled';
  get diagnostics v_count = row_count;
  return v_count;
end $$;

revoke all on function public.cancel_payroll_run(text, date, text, text) from public, anon;
grant execute on function public.cancel_payroll_run(text, date, text, text) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
