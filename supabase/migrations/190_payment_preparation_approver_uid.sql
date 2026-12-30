-- 190: the approver of a payment preparation is the signed-in user, not a typed name (audit A5).
-- approved_by_list holds names printed on the document; ApprovePreparationModal and PayPreparationModal let anyone type
-- any name, so an approval could be recorded as someone else.
-- 1. approve_payment_preparation(p_id): can_write('accounting'), locks the row, only from 'รอดำเนินการ', appends the
--    caller's profiles.full_name (email if the name is empty) and sets status 'อนุมัติแล้ว'.
-- 2. pay_payment_preparation: when a user is signed in, the name is taken from the profile and p_approver is ignored.
--    Patched in place (pg_get_functiondef + anchor, marker /* approver-uid-190 */), stops with nothing changed if the
--    anchor is not found exactly once. Service-role or SQL Editor calls (no auth.uid()) keep using p_approver.
-- shortcut: approved_by_list stays a list of names (no uid column), so two users with the same full_name look the same.
-- Idempotent. Run in the SQL Editor as one script. Reload the PostgREST schema afterwards.
begin;

create or replace function public.approve_payment_preparation(p_id uuid)
returns public.payment_preparations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p payment_preparations%rowtype;
  v_name text;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์อนุมัติใบเตรียมจ่าย' using errcode = '42501';
  end if;
  select coalesce(nullif(btrim(pr.full_name), ''), (select u.email from auth.users u where u.id = auth.uid()))
  into v_name from profiles pr where pr.id = auth.uid();
  if coalesce(btrim(v_name), '') = '' then raise exception 'ไม่พบชื่อผู้อนุมัติของบัญชีนี้'; end if;
  select * into v_p from payment_preparations where id = p_id for update;
  if not found then raise exception 'ไม่พบใบเตรียมจ่าย'; end if;
  if v_p.status <> 'รอดำเนินการ' then
    raise exception 'ใบเตรียมจ่าย % อยู่สถานะ % อนุมัติไม่ได้', v_p.pay_no, v_p.status;
  end if;
  update payment_preparations set
    status = 'อนุมัติแล้ว',
    approved_by_list = case when coalesce(approved_by_list, '[]'::jsonb) @> to_jsonb(v_name)
                            then coalesce(approved_by_list, '[]'::jsonb)
                            else coalesce(approved_by_list, '[]'::jsonb) || to_jsonb(v_name) end,
    updated_at = now()
  where id = p_id
  returning * into v_p;
  return v_p;
end;
$$;

revoke execute on function public.approve_payment_preparation(uuid) from public, anon;
grant execute on function public.approve_payment_preparation(uuid) to authenticated, service_role;

do $do$
declare
  def text;
  anchor constant text := 'v_approved := coalesce(v_p.approved_by_list, ''[]''::jsonb);';
  patch constant text := $new$
  /* approver-uid-190 */
  if auth.uid() is not null then
    p_approver := coalesce(
      (select coalesce(nullif(btrim(pr.full_name), ''), (select u.email from auth.users u where u.id = auth.uid()))
         from profiles pr where pr.id = auth.uid()),
      p_approver);
  end if;$new$;
begin
  def := pg_get_functiondef('public.pay_payment_preparation(uuid, date, uuid, text, jsonb, text)'::regprocedure);
  if position('approver-uid-190' in def) = 0 then
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception 'pay_payment_preparation: anchor not found exactly once, nothing was changed';
    end if;
    execute replace(def, anchor, anchor || patch);
  end if;
end $do$;

commit;

notify pgrst, 'reload schema';
