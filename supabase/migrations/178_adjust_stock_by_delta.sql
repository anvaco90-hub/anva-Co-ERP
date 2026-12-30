-- 178: stock return / write-off sends the change, not the new total (audit P5).
-- Bug: AdjustStock.jsx computes the new on-hand from the item list it loaded (toIntQty(qty_on_hand) +/- qty) and
-- calls adjust_stock(p_new_qty). adjust_stock (live body: 164) locks the item but then SETS qty_on_hand to that
-- total, so:
--   * an issue, receipt or other adjustment between page load and save is overwritten (stock and lots disagree);
--   * toIntQty rounds the loaded on-hand: 2.5 on hand, write off 1 -> the page sends 2 (should be 1.5).
--
-- public.adjust_stock_by(p_item_id, p_source_project_id, p_delta, p_unit_cost, p_reason) returns uuid:
--   locks the inventory_items row FOR UPDATE, computes new = on-hand + p_delta under that lock, refuses
--   p_delta = 0, a missing item and new < 0, then returns public.adjust_stock(item, project, new, cost, reason).
--   adjust_stock runs unchanged (role check store/admin, ADJ number, stock_adjustments row, lot or FIFO cut,
--   approved ADJ journal); its own FOR UPDATE re-reads the same locked row in the same transaction, so nothing
--   can change the on-hand between the two reads.
--   Same grants as adjust_stock: revoke public/anon, grant authenticated.
-- shortcut: adjust_stock(p_new_qty) stays granted so a page loaded before the deploy keeps working; revoke it
-- once every client calls adjust_stock_by.
--
-- Run in the SQL Editor as one script. Re-running is safe. Reload the PostgREST schema afterwards.

begin;

create or replace function public.adjust_stock_by(
  p_item_id uuid,
  p_source_project_id uuid,
  p_delta numeric,
  p_unit_cost numeric,
  p_reason text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cur numeric(12,2);
  v_new numeric(12,2);
begin
  -- same role rule as adjust_stock (164), checked first so other roles do not lock the row or see the on-hand
  if coalesce(auth.role(), '') <> 'service_role' and coalesce(get_my_role(), '') <> all ('{store,admin}'::text[]) then
    raise exception 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' using errcode = '42501';
  end if;
  if coalesce(p_delta, 0) = 0 then raise exception 'จำนวนที่ปรับต้องไม่เป็น 0'; end if;
  select coalesce(qty_on_hand, 0) into v_cur from inventory_items where id = p_item_id for update;
  if not found then raise exception 'ไม่พบวัสดุ'; end if;
  v_new := v_cur + round(p_delta, 2);
  if v_new < 0 then
    raise exception 'ตัดลดเกินสต็อกที่มี (คงเหลือตอนนี้ %)', v_cur;
  end if;
  return public.adjust_stock(p_item_id, p_source_project_id, v_new, p_unit_cost, p_reason);
end $$;

revoke all on function public.adjust_stock_by(uuid, uuid, numeric, numeric, text) from public, anon;
grant execute on function public.adjust_stock_by(uuid, uuid, numeric, numeric, text) to authenticated;

commit;

notify pgrst, 'reload schema';
