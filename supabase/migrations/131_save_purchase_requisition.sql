-- 131: one RPC saves a PR together with its quotation link and customer / vendor fields (known-bugs D1).
-- Before: PRForm called create/update_purchase_requisition, then a second UPDATE for quotation_id,
-- sales_quotation_no, customer_name, custom_project_name and suggested_vendor. If the second step failed the PR
-- existed without its link.
-- Now: save_purchase_requisition does both in one transaction. create_ / update_purchase_requisition are called
-- as they are (their role check, audit log and line handling stay in one place); p_extra carries the five fields.
-- p_extra always overwrites those fields (a missing or empty key clears it), same as the old UPDATE.
-- Idempotent: create or replace. After running: reload the PostgREST schema (the notify below does it).

begin;

create or replace function public.save_purchase_requisition(
  p_pr_id uuid,
  p_project_id uuid,
  p_notes text,
  p_items jsonb,
  p_extra jsonb default '{}'::jsonb
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not public.can_write('purchasing') then
    raise exception 'ไม่มีสิทธิ์บันทึกใบขอซื้อ';
  end if;

  if p_pr_id is null then
    v_id := public.create_purchase_requisition(p_project_id, p_notes, p_items);
  else
    perform public.update_purchase_requisition(p_pr_id, p_project_id, p_notes, p_items);
    v_id := p_pr_id;
  end if;

  update public.purchase_requisitions set
    customer_name = nullif(btrim(coalesce(p_extra->>'customer_name', '')), ''),
    custom_project_name = nullif(btrim(coalesce(p_extra->>'custom_project_name', '')), ''),
    suggested_vendor = nullif(btrim(coalesce(p_extra->>'suggested_vendor', '')), ''),
    quotation_id = nullif(btrim(coalesce(p_extra->>'quotation_id', '')), '')::uuid,
    sales_quotation_no = nullif(btrim(coalesce(p_extra->>'sales_quotation_no', '')), '')
  where id = v_id;

  return v_id;
end $$;

revoke all on function public.save_purchase_requisition(uuid, uuid, text, jsonb, jsonb) from public, anon;
grant execute on function public.save_purchase_requisition(uuid, uuid, text, jsonb, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
