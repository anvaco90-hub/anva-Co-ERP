-- ============================================================================
-- Migration 161: inventory_items.is_active, guarded item delete, project status 'cancelled'
--
--  1. inventory_items.is_active boolean not null default true. "ปิดใช้งาน" in ItemsMaster sets it
--     false through the normal table update (RLS inventory_items_080_write = can_write('shared'),
--     unchanged). Pickers hide inactive items; history and the item master still show them.
--
--  2. delete_inventory_item_cascade(p_item_id): live body = dev_schema.sql L2107 = migration 069
--     (grep "delete_inventory_item_cascade" supabase/migrations: only 020 and 069 define it; 069 is
--     identical to the dump). The live body deleted stock_issue_items, stock_adjustments and
--     stock_lots BEFORE the item, so the 159 guard's link check (rule 3) never fired (see the
--     159 header). New order:
--       a. role check unchanged: store/admin, 'ไม่มีสิทธิ์ลบวัสดุ' errcode 42501 (a real denial).
--       b. refuse FIRST when document_links('ITEM', id) is non-empty:
--          'ลบไม่ได้: มีประวัติรับ/เบิก/ปรับปรุง ให้ปิดใช้งานแทน', default errcode P0001
--          (src/lib/permissions.js errorMessage maps 42501 to "view only", so not 42501).
--       c. null purchase_order_items/quotation_items.item_id: after (b) only lines of cancelled
--          POs/QTs can remain; both FKs are NO ACTION, so the item delete fails without this.
--       d. delete inventory_stock rows, then the item.
--     The stock_issue_items / stock_adjustments / stock_lots deletes are dropped: after (b)
--     there are none, and stock history must never be deleted by this path.
--     Ownership: the item delete still passes the 159 BEFORE DELETE trigger trg_00_delete_guard
--     (rule 2: a 'store' user deletes only items they created; admin/management any).
--     Grants: same as 069 (authenticated, service_role; not public/anon).
--
--     clear_mock_store_data (dev_schema.sql L1214 = migration 069) does NOT call this function:
--     it bulk-deletes issue lines, issues, adjustments, lots and stock, then all items, as admin.
--     It is unaffected by (b) and still passes 159 (links are gone before the item delete).
--     Not changed here.
--
--  3. projects_status_check: live set (dev_schema.sql L6272 = migration 002, the only definer)
--     is planning, in_progress, on_hold, completed. Recreated with 'cancelled' added.
--
--  OPEN OWNER DECISIONS (not changed here):
--    - COVERED (Task 7 fix round 1, controller ruling): document_links('PROJECT') in 158 now
--      also lists the live rows of the ON DELETE SET NULL tables (boqs, sales_invoices,
--      tax_receipts, credit_notes, delivery_notes, purchase_requisitions, purchase_orders,
--      expenses, retention_guarantees, daily_labor sheets, fleet_card_expenses,
--      staff_site_logs), so a project with a live document is not deletable. Not listed:
--      payment_transactions / tax_records (they hang off a listed document); owner may still review.
--    - ON DELETE CASCADE from projects: inventory_stock.project_id and project_budget_items are
--      removed silently with the project.
--    - AdjustStock hides inactive items from its picker, so leftover stock of an inactive item
--      cannot be written off until it is re-activated.
--
-- Idempotent. FILE ONLY: not applied. Apply as one transaction on dev first; reload the
-- PostgREST schema afterwards.
-- ============================================================================
begin;

alter table public.inventory_items add column if not exists is_active boolean not null default true;

alter table public.projects drop constraint if exists projects_status_check;
alter table public.projects add constraint projects_status_check
  check (status in ('planning', 'in_progress', 'on_hold', 'completed', 'cancelled'));

create or replace function public.delete_inventory_item_cascade(p_item_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if get_my_role() is null or get_my_role() not in ('store', 'admin') then
    raise exception 'ไม่มีสิทธิ์ลบวัสดุ' using errcode = '42501';
  end if;

  if exists (select 1 from public.document_links('ITEM', p_item_id)) then
    raise exception 'ลบไม่ได้: มีประวัติรับ/เบิก/ปรับปรุง ให้ปิดใช้งานแทน';  -- P0001, not 42501
  end if;

  -- only lines of cancelled POs/QTs are left (live ones are links above)
  update purchase_order_items set item_id = null where item_id = p_item_id;
  update quotation_items set item_id = null where item_id = p_item_id;

  delete from inventory_stock where item_id = p_item_id;

  delete from inventory_items where id = p_item_id;
end;
$$;

revoke execute on function public.delete_inventory_item_cascade(uuid) from public, anon;
grant execute on function public.delete_inventory_item_cascade(uuid) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';

-- ============================================================================
-- PENDING-OWNER checks (dev uvtwigedoqnjevamcvre only, after applying 157-161).
-- Run each block separately in the SQL Editor. Every block ends in ROLLBACK.
-- Substitute <STORE_UUID> = profiles.id of an active 'store' or 'admin' user.
-- ============================================================================
--
-- -- 1. Item with a lot is refused (expect: ลบไม่ได้: มีประวัติรับ/เบิก/ปรับปรุง ให้ปิดใช้งานแทน).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<STORE_UUID>","role":"authenticated"}', true);
-- select public.delete_inventory_item_cascade((select item_id from public.stock_lots limit 1));
-- rollback;
--
-- -- 2. Unused item deletes (expect: no error, then must_be_0 = 0).
-- --    Inserted by the same user, so 159 rule 2 (ownership) passes.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<STORE_UUID>","role":"authenticated"}', true);
-- insert into public.inventory_items (item_code, item_name, unit) values ('TEST-161', 'test 161 item', 'ชิ้น');
-- select public.delete_inventory_item_cascade((select id from public.inventory_items where item_code = 'TEST-161'));
-- select count(*) as must_be_0 from public.inventory_items where item_code = 'TEST-161';
-- rollback;
--
-- -- 3. Project status 'cancelled' is accepted (expect: UPDATE 1), and an unknown value is not.
-- begin;
-- update public.projects set status = 'cancelled' where id = (select id from public.projects limit 1);
-- rollback;
-- begin;
-- update public.projects set status = 'bogus' where id = (select id from public.projects limit 1);  -- expect check violation
-- rollback;
--
-- -- 4. is_active column present with default true for every existing row (expect 0).
-- select count(*) as must_be_0 from public.inventory_items where is_active is not true;
