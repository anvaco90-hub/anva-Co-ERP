-- 177: direct stock-in (no PO) posts its journal in the same transaction (audit P7).
-- Bug: ReceiptsList.jsx handleDirectStockIn wrote stock_lots then inventory_items from the browser, in two
-- requests, with no journal. Issuing that stock later credits 1140-01 that was never debited, so the GL
-- inventory goes below the store value. The two writes were also not atomic (a failed second write left a lot
-- without stock, cleaned up by a best-effort delete).
-- Owner decisions 2026-12-22:
--   * the credit side is the cash or bank account the goods were paid from (company_payment_accounts);
--   * the project field stays and the receipt is that project's cost at once, like a project PO. The lot keeps
--     source_project_id, so (175/P10) the project's own issues from it are not costed again and another project
--     using it credits this project back.
--
-- public.receive_stock_direct(p_item_id, p_qty, p_unit_cost, p_received_date, p_project_id, p_pay_account_code,
--   p_note) returns jsonb {lot_id, journal_entry_id, entry_no}:
--   * role: can_write('purchasing'), the same gate as the page (can(role, 'purchasing')).
--   * checks: qty > 0, unit cost >= 0, item exists, project exists when given; when the value is > 0 the pay
--     account must be an active company_payment_accounts row (its COA code) and 1140-01 must exist (no silent
--     skip, unlike adjust_stock / P8).
--   * stock: inventory_items row locked FOR UPDATE; qty += p_qty; moving average
--     round((q*a + n*c)/(q+n), 2), or c when q <= 0 (same as cancel_stock_issue 162 / adjust_stock).
--   * lot: lot_type 'receipt', grn_item_id NULL, source_project_id = p_project_id, received_date = p_received_date.
--   * journal (value > 0): dated p_received_date (period lock 165 applies), reference_type 'STK-IN',
--     reference_id = the lot id, project_id = p_project_id; Dr 1140-01 / Cr pay account; inserted pending,
--     lines added, then approved (same order as ISS/ADJ so the balance trigger runs). Number from
--     generate_journal_entry_no: if it fails the whole receipt fails (no random number, audit A3).
--     The app reads project direct-receipt cost from these journals (reference_type 'STK-IN').
--   * value 0 (free goods): stock and lot only, no journal.
--   * journal_entries_reference_type_check is widened with 'STK-IN' (read from the live constraint, other values
--     kept).
-- Not done: no cancel RPC for a direct receipt (same as before); correct with adjust_stock.
--
-- Run in the SQL Editor as one script. Re-running is safe. Reload the PostgREST schema afterwards.

begin;

-- journal_entries_reference_type_check (052) lists the allowed types: add 'STK-IN' to the live list, keep the rest
do $do$
declare
  def text;
begin
  select pg_get_constraintdef(oid) into def from pg_constraint
   where conrelid = 'public.journal_entries'::regclass and conname = 'journal_entries_reference_type_check';
  if def is null then
    raise notice 'journal_entries_reference_type_check not found, nothing to widen';
  elsif position('STK-IN' in def) > 0 then
    raise notice 'journal_entries_reference_type_check already allows STK-IN, skipped';
  elsif position('ARRAY[' in def) = 0 then
    raise exception 'journal_entries_reference_type_check has an unexpected form, nothing was changed: %', def;
  else
    execute 'alter table public.journal_entries drop constraint journal_entries_reference_type_check';
    execute 'alter table public.journal_entries add constraint journal_entries_reference_type_check '
            || replace(def, 'ARRAY[', 'ARRAY[''STK-IN''::text, ');
  end if;
end $do$;

create or replace function public.receive_stock_direct(
  p_item_id uuid,
  p_qty numeric,
  p_unit_cost numeric,
  p_received_date date,
  p_project_id uuid,
  p_pay_account_code text,
  p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item inventory_items%rowtype;
  v_q numeric(12,2);
  v_a numeric(15,2);
  v_qty numeric(12,2) := round(coalesce(p_qty, 0), 2);
  v_cost numeric(15,2) := round(coalesce(p_unit_cost, -1), 2);
  v_date date := coalesce(p_received_date, current_date);
  v_val numeric(15,2);
  v_lot_id uuid;
  v_inv_acc uuid;
  v_pay_acc uuid;
  v_jv_id uuid;
  v_jv_no text;
  v_desc text;
begin
  if not public.can_write('purchasing') then
    raise exception 'ไม่มีสิทธิ์รับวัสดุเข้าสโตร์' using errcode = '42501';
  end if;
  if v_qty <= 0 then raise exception 'จำนวนต้องมากกว่า 0'; end if;
  if v_cost < 0 then raise exception 'ราคาต่อหน่วยไม่ถูกต้อง'; end if;
  if p_project_id is not null and not exists (select 1 from projects where id = p_project_id) then
    raise exception 'ไม่พบโครงการ';
  end if;

  select * into v_item from inventory_items where id = p_item_id for update;
  if not found then raise exception 'ไม่พบวัสดุ'; end if;

  v_val := round(v_qty * v_cost, 2);
  if v_val > 0 then
    select id into v_inv_acc from chart_of_accounts where account_code = '1140-01' limit 1;
    if v_inv_acc is null then raise exception 'ไม่พบบัญชี 1140-01 ในผังบัญชี — ยังไม่ได้รับเข้า'; end if;
    select c.account_id into v_pay_acc
      from company_payment_accounts c join chart_of_accounts a on a.id = c.account_id
     where a.account_code = p_pay_account_code and c.is_active
     limit 1;
    if v_pay_acc is null then raise exception 'กรุณาเลือกบัญชีที่จ่ายเงิน (เงินสด/ธนาคาร) — ยังไม่ได้รับเข้า'; end if;
  end if;

  v_q := coalesce(v_item.qty_on_hand, 0);
  v_a := coalesce(v_item.avg_unit_cost, 0);
  update inventory_items
     set qty_on_hand = v_q + v_qty,
         avg_unit_cost = case when v_q > 0 then round((v_q * v_a + v_qty * v_cost) / (v_q + v_qty), 2) else v_cost end,
         updated_at = now()
   where id = p_item_id;

  insert into stock_lots (item_id, source_project_id, lot_type, received_date, qty_received, qty_remaining, unit_cost, created_by, created_at)
  values (p_item_id, p_project_id, 'receipt', v_date, v_qty, v_qty, v_cost, auth.uid(), now())
  returning id into v_lot_id;

  if v_val > 0 then
    v_jv_no := public.generate_journal_entry_no(v_date, 'JV');
    v_desc := 'รับวัสดุเข้าสโตร์ตรง ' || v_item.item_name || ' ' || v_qty || ' ' || coalesce(v_item.unit, '')
              || ' @' || v_cost || coalesce(' — ' || nullif(trim(p_note), ''), '');
    insert into journal_entries (entry_no, entry_date, reference_type, reference_id, project_id, description, accounting_status, created_by)
    values (v_jv_no, v_date, 'STK-IN', v_lot_id, p_project_id, v_desc, 'รอดำเนินการ', auth.uid())
    returning id into v_jv_id;
    insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description) values
      (v_jv_id, v_inv_acc, v_val, 0, 'รับวัสดุเข้าสต็อก - ' || v_item.item_name),
      (v_jv_id, v_pay_acc, 0, v_val, 'จ่ายค่าวัสดุซื้อตรง - ' || v_item.item_name);
    update journal_entries
       set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now()
     where id = v_jv_id;
  end if;

  return jsonb_build_object('lot_id', v_lot_id, 'journal_entry_id', v_jv_id, 'entry_no', v_jv_no);
end $$;

revoke all on function public.receive_stock_direct(uuid, numeric, numeric, date, uuid, text, text) from public, anon;
grant execute on function public.receive_stock_direct(uuid, numeric, numeric, date, uuid, text, text) to authenticated;

commit;

notify pgrst, 'reload schema';
