-- MIGRATION 069: ปิดช่องโหว่ RPC ลบข้อมูลสต็อกจาก 020
-- ปัญหา: delete_inventory_item_cascade / clear_mock_store_data เป็น security definer
--        grant ให้ anon + public และไม่ตรวจ role ใครก็เรียกลบข้อมูลสต็อกได้
-- แก้: ตรวจ role ภายในฟังก์ชัน + ตั้ง search_path + revoke จาก anon/public
--   - delete_inventory_item_cascade : store, admin (ตรงกับ canManageStore ใน src/lib/store.js)
--   - clear_mock_store_data         : admin เท่านั้น
-- ทำซ้ำได้ (create or replace / revoke / grant)
-- หลังรัน: reload PostgREST schema (NOTIFY pgrst, 'reload schema')

begin;

create or replace function delete_inventory_item_cascade(p_item_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if get_my_role() is null or get_my_role() not in ('store', 'admin') then
    raise exception 'ไม่มีสิทธิ์ลบวัสดุ' using errcode = '42501';
  end if;

  update purchase_order_items set item_id = null where item_id = p_item_id;
  update quotation_items set item_id = null where item_id = p_item_id;

  delete from stock_issue_items where item_id = p_item_id;
  delete from stock_adjustments where item_id = p_item_id;
  delete from stock_lots where item_id = p_item_id;
  delete from inventory_stock where item_id = p_item_id;

  delete from inventory_items where id = p_item_id;
end;
$$;

create or replace function clear_mock_store_data()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if get_my_role() is distinct from 'admin' then
    raise exception 'เฉพาะผู้ดูแลระบบเท่านั้น' using errcode = '42501';
  end if;

  update purchase_order_items set item_id = null where item_id is not null;
  update quotation_items set item_id = null where item_id is not null;

  delete from stock_issue_items;
  delete from stock_issues;
  delete from stock_adjustments;
  delete from stock_lots;
  delete from inventory_stock;

  delete from inventory_items;
end;
$$;

revoke execute on function delete_inventory_item_cascade(uuid) from public, anon;
revoke execute on function clear_mock_store_data() from public, anon;
grant execute on function delete_inventory_item_cascade(uuid) to authenticated, service_role;
grant execute on function clear_mock_store_data() to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
