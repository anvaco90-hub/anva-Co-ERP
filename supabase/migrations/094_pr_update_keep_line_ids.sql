-- 094: editing a PR keeps the ids of its lines.
-- 093 deleted and re-inserted every line and set purchase_order_items.pr_item_id to null, so the PO form could only
-- match by name: correcting an item name offered the whole quantity for ordering again.
-- Now a line sent with its id is updated in place. Only removed lines are unlinked and deleted.
-- shortcut: a kept id means the same item; overwriting a row with another item inherits its ordered quantity,
-- block renames of ordered lines if that happens in practice.
-- Role check: can_write('purchasing') as 080 patched it in; 093 had overwritten it and locked out accounting and management.
-- Check with supabase/tests/094_pr_update_keep_line_ids_checks.sql (always rolls back)

begin;

create or replace function update_purchase_requisition(p_pr_id uuid, p_project_id uuid, p_notes text, p_items jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_pr purchase_requisitions%rowtype; v_old jsonb; v_item jsonb; v_id uuid; v_keep uuid[] := '{}';
begin
  if not public.can_write('purchasing') /* can-write-080 */ then raise exception 'ไม่มีสิทธิ์แก้ไขใบขอซื้อ'; end if;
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

  for v_item in select * from jsonb_array_elements(p_items) loop
    if coalesce(trim(v_item->>'item_name'), '') = '' then raise exception 'ชื่อรายการห้ามว่าง'; end if;
    v_id := nullif(v_item->>'id', '')::uuid;
    if v_id is not null then
      update purchase_requisition_items
      set item_name = trim(v_item->>'item_name'), quantity = (v_item->>'quantity')::numeric,
          unit = nullif(trim(coalesce(v_item->>'unit','')), ''), estimated_price = coalesce((v_item->>'estimated_price')::numeric, 0)
      where id = v_id and pr_id = p_pr_id and not (id = any(v_keep));
      -- an id of another PR, a deleted line or a repeat is saved as a new line
      if not found then v_id := null; end if;
    end if;
    if v_id is null then
      insert into purchase_requisition_items (pr_id, item_name, quantity, unit, estimated_price)
      values (p_pr_id, trim(v_item->>'item_name'), (v_item->>'quantity')::numeric,
              nullif(trim(coalesce(v_item->>'unit','')), ''), coalesce((v_item->>'estimated_price')::numeric, 0))
      returning id into v_id;
    end if;
    v_keep := v_keep || v_id;
  end loop;

  update purchase_order_items set pr_item_id = null
    where pr_item_id in (select id from purchase_requisition_items where pr_id = p_pr_id and not (id = any(v_keep)));
  delete from purchase_requisition_items where pr_id = p_pr_id and not (id = any(v_keep));

  insert into purchase_audit_log (doc_type, doc_id, doc_no, action, old_data, new_data)
  values ('PR', p_pr_id, v_pr.pr_no, 'update', v_old, _pr_snapshot(p_pr_id));
end $$;

commit;
