-- 211: the average cost of an item with stock cannot be edited directly (audit H6).
-- Bug: both item edit forms (and any API call) wrote inventory_items.avg_unit_cost while stock was on hand, so
-- the store value changed, account 1140-01 did not, and later issues used the wrong cost.
-- Same technique as 186: only direct writes (current_user = 'authenticated') are refused. Receipts, issues,
-- cancellations and adjustments run in security definer functions and are not affected.
-- Not done: quantity and lots can still be written directly (audit H9).
-- Re-running is safe. Run in the SQL Editor as one script.

begin;

create or replace function public.lock_stocked_item_cost()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user = 'authenticated' and old.qty_on_hand > 0
     and new.avg_unit_cost is distinct from old.avg_unit_cost then
    raise exception 'แก้ต้นทุนเฉลี่ยของวัสดุที่มีของคงเหลือไม่ได้ เพราะมูลค่าในบัญชีจะไม่ตรง' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.lock_stocked_item_cost() from public, anon;

drop trigger if exists trg_lock_stocked_item_cost on public.inventory_items;
create trigger trg_lock_stocked_item_cost
  before update of avg_unit_cost on public.inventory_items
  for each row execute function public.lock_stocked_item_cost();

commit;
