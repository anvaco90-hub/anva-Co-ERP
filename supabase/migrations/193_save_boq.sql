-- 193: save_boq(p_boq_id, p_header, p_items) saves a BOQ and its items in ONE transaction.
-- BOQForm saved the header, deleted every item, then inserted the new ones as three calls. A failure after the delete
-- left the BOQ with no items. Now all of it rolls back together on any error.
-- p_boq_id null = new BOQ. Amounts come from the page unchanged (no recalculation here), status is never touched.
-- An empty p_items array is allowed, as before. No new table or column.
-- SECURITY INVOKER: the caller's own RLS (080, can_write('quotations')) still applies to both tables.
-- The page must switch to this RPC only after 193 is run on that project. Re-running is safe.
-- Rollback: drop function public.save_boq(uuid, jsonb, jsonb);  (after the page is back on the old calls)
begin;

create or replace function public.save_boq(p_boq_id uuid, p_header jsonb, p_items jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  h jsonb := coalesce(p_header, '{}'::jsonb);
  v_id uuid := p_boq_id;
begin
  if not public.can_write('quotations') then
    raise exception 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' using errcode = '42501';
  end if;
  if coalesce(btrim(h->>'boq_no'), '') = '' then raise exception 'กรุณาระบุเลขที่ BOQ'; end if;
  if coalesce(btrim(h->>'title'), '') = '' then raise exception 'กรุณาระบุชื่องาน'; end if;
  -- a missing list must not be read as "delete every item"
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'รูปแบบรายการ BOQ ไม่ถูกต้อง'; end if;

  if v_id is null then
    insert into boqs (boq_no, title, project_id, customer_name, system_size_kwp, markup_percent, markup_amount,
                      total_material_cost, total_labor_cost, total_cost, grand_total, notes, updated_at)
    values (btrim(h->>'boq_no'), btrim(h->>'title'), nullif(h->>'project_id', '')::uuid, nullif(btrim(h->>'customer_name'), ''),
            (h->>'system_size_kwp')::numeric, (h->>'markup_percent')::numeric, (h->>'markup_amount')::numeric,
            (h->>'total_material_cost')::numeric, (h->>'total_labor_cost')::numeric, (h->>'total_cost')::numeric,
            (h->>'grand_total')::numeric, nullif(btrim(h->>'notes'), ''), now())
    returning id into v_id;
  else
    -- the update locks the row, so two saves of the same BOQ run one after the other
    update boqs set
      boq_no = btrim(h->>'boq_no'),
      title = btrim(h->>'title'),
      project_id = nullif(h->>'project_id', '')::uuid,
      customer_name = nullif(btrim(h->>'customer_name'), ''),
      system_size_kwp = (h->>'system_size_kwp')::numeric,
      markup_percent = (h->>'markup_percent')::numeric,
      markup_amount = (h->>'markup_amount')::numeric,
      total_material_cost = (h->>'total_material_cost')::numeric,
      total_labor_cost = (h->>'total_labor_cost')::numeric,
      total_cost = (h->>'total_cost')::numeric,
      grand_total = (h->>'grand_total')::numeric,
      notes = nullif(btrim(h->>'notes'), ''),
      updated_at = now()
    where id = v_id;
    if not found then raise exception 'ไม่พบ BOQ นี้'; end if;
    delete from boq_items where boq_id = v_id;
  end if;

  insert into boq_items (boq_id, category, item_code, item_name, description, quantity, unit, material_unit_cost,
                         labor_unit_cost, total_material_cost, total_labor_cost, total_amount, sort_order)
  select v_id, r.category, r.item_code, r.item_name, r.description, r.quantity, r.unit, r.material_unit_cost,
         r.labor_unit_cost, r.total_material_cost, r.total_labor_cost, r.total_amount, r.sort_order
  from jsonb_to_recordset(p_items) as r(
    category text, item_code text, item_name text, description text, quantity numeric, unit text, material_unit_cost numeric,
    labor_unit_cost numeric, total_material_cost numeric, total_labor_cost numeric, total_amount numeric, sort_order int);

  return v_id;
end;
$$;

revoke execute on function public.save_boq(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_boq(uuid, jsonb, jsonb) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
