-- 093: allow editing a central-stock PR (project_id is null).
-- create_purchase_requisition accepts null (017) but update_purchase_requisition (006) still rejected it.
-- The update deletes and re-inserts the PR lines, so PO lines are unlinked first: the PO form then
-- matches them by item name. A link to a deleted line would let the same quantity be ordered again.

begin;

create or replace function update_purchase_requisition(p_pr_id uuid, p_project_id uuid, p_notes text, p_items jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_pr purchase_requisitions%rowtype; v_old jsonb; v_item jsonb;
begin
  if get_my_role() is null or get_my_role() not in ('purchasing','store','admin') then raise exception 'ไม่มีสิทธิ์แก้ไขใบขอซื้อ'; end if;
  select * into v_pr from purchase_requisitions where id = p_pr_id for update;
  if not found then raise exception 'ไม่พบใบขอซื้อ'; end if;
  if v_pr.status = 'cancelled' then raise exception 'ใบขอซื้อที่ยกเลิกแล้วแก้ไขไม่ได้'; end if;
  if v_pr.status = 'ordered' and p_project_id is distinct from v_pr.project_id then
    raise exception 'เปลี่ยนโครงการไม่ได้ เพราะออกใบสั่งซื้อแล้ว';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then raise exception 'ต้องมีรายการอย่างน้อย 1 รายการ'; end if;

  v_old := _pr_snapshot(p_pr_id);
  update purchase_requisitions set project_id = p_project_id, notes = p_notes,
    updated_by = auth.uid(), updated_at = now() where id = p_pr_id;

  update purchase_order_items set pr_item_id = null
    where pr_item_id in (select id from purchase_requisition_items where pr_id = p_pr_id);
  delete from purchase_requisition_items where pr_id = p_pr_id;
  for v_item in select * from jsonb_array_elements(p_items) loop
    if coalesce(trim(v_item->>'item_name'), '') = '' then raise exception 'ชื่อรายการห้ามว่าง'; end if;
    insert into purchase_requisition_items (pr_id, item_name, quantity, unit, estimated_price)
    values (p_pr_id, trim(v_item->>'item_name'), (v_item->>'quantity')::numeric,
            nullif(trim(coalesce(v_item->>'unit','')), ''), coalesce((v_item->>'estimated_price')::numeric, 0));
  end loop;
  insert into purchase_audit_log (doc_type, doc_id, doc_no, action, old_data, new_data)
  values ('PR', p_pr_id, v_pr.pr_no, 'update', v_old, _pr_snapshot(p_pr_id));
end $$;

commit;
