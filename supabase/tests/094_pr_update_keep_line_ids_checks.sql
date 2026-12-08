-- Checks for migration 094 (update_purchase_requisition keeps line ids).
-- Run the whole file in the Supabase SQL editor after 094.
-- It runs in ONE statement that always ends by raising an exception, so every change is rolled back.
-- Success = the error message "OK: all 094 checks passed (changes rolled back)".

do $$
declare
  v_admin uuid;
  v_pr purchase_requisitions%rowtype;
  v_line uuid;
  v_poi uuid;
  v_items jsonb;
  v_ids uuid[];
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  select r.* into v_pr from purchase_requisitions r
  where r.status <> 'cancelled' and exists (select 1 from purchase_requisition_items i where i.pr_id = r.id) limit 1;
  select id into v_poi from purchase_order_items limit 1;
  if v_admin is null or v_pr.id is null or v_poi is null then
    raise exception 'setup: need an admin, a PR with lines and a PO line';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);

  select id into v_line from purchase_requisition_items where pr_id = v_pr.id limit 1;
  update purchase_order_items set pr_item_id = v_line where id = v_poi;
  select array_agg(id order by id),
         jsonb_agg(jsonb_build_object('id', id, 'item_name', item_name || ' (แก้ชื่อ)', 'quantity', quantity,
                                      'unit', unit, 'estimated_price', estimated_price))
  into v_ids, v_items from purchase_requisition_items where pr_id = v_pr.id;

  -- check1: renaming keeps every line id and the PO link
  perform update_purchase_requisition(v_pr.id, v_pr.project_id, v_pr.notes, v_items);
  if (select array_agg(id order by id) from purchase_requisition_items where pr_id = v_pr.id) <> v_ids then
    raise exception 'check1: line ids changed';
  end if;
  if (select pr_item_id from purchase_order_items where id = v_poi) is distinct from v_line then
    raise exception 'check1: PO link lost';
  end if;

  -- check2: replacing all lines removes the old ones and unlinks the PO line
  perform update_purchase_requisition(v_pr.id, v_pr.project_id, v_pr.notes,
    '[{"item_name":"TEST-094","quantity":1,"unit":"ชิ้น","estimated_price":1}]'::jsonb);
  if exists (select 1 from purchase_requisition_items where id = any(v_ids)) then
    raise exception 'check2: removed lines still exist';
  end if;
  if (select pr_item_id from purchase_order_items where id = v_poi) is not null then
    raise exception 'check2: PO line still linked to a removed line';
  end if;

  raise exception 'OK: all 094 checks passed (changes rolled back)';
end $$;
