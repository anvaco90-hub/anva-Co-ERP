-- Leave days and leave quotas are whole days. The form already sends integers; this makes the columns match.
-- Stops without changing anything when a half day is stored: rounding it would change someone's leave balance.
begin;

do $$
declare
  v_leaves int;
  v_quotas int;
begin
  select count(*) into v_leaves from public.leave_requests where days <> trunc(days);
  select count(*) into v_quotas from public.employees
   where annual_leave_quota <> trunc(annual_leave_quota)
      or sick_leave_quota <> trunc(sick_leave_quota)
      or personal_leave_quota <> trunc(personal_leave_quota);
  if v_leaves + v_quotas > 0 then
    raise exception 'มีวันลาที่ไม่เต็มวัน: ใบลา % ใบ, โควตาพนักงาน % คน แก้เป็นจำนวนเต็มก่อนแล้วรันใหม่', v_leaves, v_quotas;
  end if;
end $$;

alter table public.leave_requests
  alter column days type integer using days::integer;

alter table public.employees
  alter column annual_leave_quota type integer using annual_leave_quota::integer,
  alter column sick_leave_quota type integer using sick_leave_quota::integer,
  alter column personal_leave_quota type integer using personal_leave_quota::integer;

commit;

notify pgrst, 'reload schema';
