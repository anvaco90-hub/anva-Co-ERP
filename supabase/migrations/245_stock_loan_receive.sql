-- 245: borrowed goods enter the stock when they arrive, not when the loan is written down.
-- Spec: docs/superpowers/specs/2026-12-29-stock-borrow-return-design.md
-- What: stock_loans.received_date. A borrowed loan without it waits for its goods and has no effect on stock.
-- * receive_stock_loan(id, date) receives the whole loan. A different quantity is corrected on the loan first.
-- * save_stock_loan reads received_date: a date = arrived, empty = not arrived yet (also undoes a receipt entered by mistake).
--   Without the key it works as in 244, so the frontend of 244 keeps working.
-- * The price of borrowed goods is taken when they arrive: the last purchase price of that day, not of the day the loan was written.
-- * Goods that have not arrived can not be returned, and not before the day they arrived. Lent goods are unchanged.
-- Needs 244. Run it before the frontend that has the receive button. Re-running is safe. Do not run 244 again after it.
-- Rollback: only while no loan waits for its goods: run the three functions of 244 again, drop receive_stock_loan, drop the column.
begin;

do $do$
begin
  if to_regprocedure('public._stock_loan_lock(uuid, jsonb)') is null then
    raise exception 'ต้องรัน migration 244 ก่อน 245 (ยังไม่ได้เปลี่ยนอะไร)';
  end if;
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'stock_loans' and column_name = 'received_date') then
    alter table public.stock_loans add column received_date date;
    -- 244 put borrowed goods into stock on saving
    update public.stock_loans set received_date = loan_date where direction = 'in';
  end if;
end $do$;

create or replace function public.save_stock_loan(p_id uuid, p_data jsonb, p_items jsonb)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_loan stock_loans%rowtype := public._stock_loan_lock(p_id, p_items);
  v_id uuid := p_id;
  v_dir text := coalesce(v_loan.direction, p_data->>'direction');
  v_type text := p_data->>'party_type';
  v_party text := case when v_type = 'branch' then 'สาขาหาดใหญ่' else nullif(btrim(p_data->>'party_name'), '') end;
  v_date date := nullif(p_data->>'loan_date', '')::date;
  v_due date := nullif(p_data->>'due_date', '')::date;
  v_fee numeric := round(nullif(p_data->>'fee', '')::numeric, 2);
  v_li stock_loan_items%rowtype;
  v_item inventory_items%rowtype;
  v_qty numeric;
  v_back numeric;
  v_cost numeric;
  v_new boolean;
  v_recv date; -- null = borrowed goods that have not arrived, always null for lent goods
  r record;
begin
  if v_dir is null or v_dir not in ('in', 'out') then raise exception 'กรุณาเลือกว่ายืมเข้าหรือให้ยืม'; end if;
  if v_type is null or v_type not in ('branch', 'contact', 'other') or v_party is null then raise exception 'กรุณาระบุว่ายืมกับใคร'; end if;
  if v_type = 'contact' and nullif(p_data->>'contact_id', '') is null then raise exception 'กรุณาเลือกรายชื่อจากทะเบียน'; end if;
  if v_date is null then raise exception 'กรุณาระบุวันที่ยืม'; end if;
  if v_date > current_date then raise exception 'วันที่ยืมเป็นวันในอนาคตไม่ได้'; end if;
  if v_due < v_date then raise exception 'กำหนดคืนต้องไม่ก่อนวันที่ยืม'; end if;
  if v_dir = 'in' then
    v_recv := case when p_data ? 'received_date' then nullif(p_data->>'received_date', '')::date
                   when p_id is null then v_date else v_loan.received_date end;
    if v_recv < v_date or v_recv > current_date then raise exception 'วันที่รับของต้องอยู่ระหว่างวันที่ยืมกับวันนี้'; end if;
    if v_recv is null and exists (select 1 from stock_loan_returns where loan_id = p_id and cancelled_at is null) then
      raise exception 'มีรายการคืนแล้ว ต้องยกเลิกรายการคืนก่อน จึงเปลี่ยนเป็นยังไม่ได้รับของได้';
    end if;
  end if;
  if v_fee < 0 then raise exception 'ค่ายืมติดลบไม่ได้'; end if;
  if p_id is not null and exists (select 1 from stock_loan_returns where loan_id = p_id and cancelled_at is null and return_date < greatest(v_date, v_recv)) then
    raise exception 'วันที่ยืมและวันที่รับของต้องไม่หลังวันที่คืน';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'กรุณาใส่วัสดุอย่างน้อย 1 รายการ'; end if;
  if (select count(*) <> count(distinct e->>'item_id') from jsonb_array_elements(p_items) e) then
    raise exception 'วัสดุซ้ำหรือยังไม่ได้เลือกวัสดุ';
  end if;

  if p_id is null then
    insert into stock_loans (loan_no, direction, party_type, contact_id, party_name, loan_date, received_date, due_date, fee, project_id, notes, created_by)
    values (next_monthly_doc_no('BR-' || branch_code() || '-', v_date), v_dir, v_type,
            case when v_type = 'contact' then (p_data->>'contact_id')::uuid end, v_party, v_date, v_recv, v_due, v_fee,
            nullif(p_data->>'project_id', '')::uuid, nullif(btrim(p_data->>'notes'), ''), auth.uid())
    returning * into v_loan;
    v_id := v_loan.id;
  else
    update stock_loans
       set party_type = v_type, contact_id = case when v_type = 'contact' then (p_data->>'contact_id')::uuid end, party_name = v_party,
           loan_date = v_date, received_date = v_recv, due_date = v_due, fee = v_fee, project_id = nullif(p_data->>'project_id', '')::uuid,
           notes = nullif(btrim(p_data->>'notes'), ''), updated_at = now()
     where id = p_id;
    if v_loan.received_date is null and v_recv is not null then
      update stock_loan_items li set unit_cost = coalesce(nullif(i.last_unit_cost, 0), nullif(i.avg_unit_cost, 0), li.unit_cost)
        from inventory_items i where li.loan_id = p_id and i.id = li.item_id;
    end if;
  end if;

  -- lines of the form, plus lines that were removed from it (quantity null)
  for r in
    select coalesce(f.item_id, o.item_id) as item_id, f.quantity, f.unit_cost, f.item_id is null as removed
      from (select (e->>'item_id')::uuid as item_id, e->>'quantity' as quantity, e->>'unit_cost' as unit_cost from jsonb_array_elements(p_items) e) f
      full join (select item_id from stock_loan_items where loan_id = v_id and quantity > 0) o on o.item_id = f.item_id
     order by 1
  loop
    v_qty := case when r.removed then 0 else _stock_loan_qty(r.quantity) end;
    select * into v_item from inventory_items where id = r.item_id for update;
    if not found then raise exception 'ไม่พบวัสดุ'; end if;
    select * into v_li from stock_loan_items where loan_id = v_id and item_id = r.item_id;
    v_new := not found or v_li.quantity = 0;
    select coalesce(sum(quantity), 0) into v_back from stock_loan_returns where loan_item_id = v_li.id and cancelled_at is null;
    if v_qty < v_back then
      raise exception '% คืนหรือปิดยอดไปแล้ว % ต้องแก้รายการคืนก่อน', v_item.item_name, trim_scale(v_back);
    end if;
    if v_li.id is null then
      v_cost := coalesce(nullif(v_item.last_unit_cost, 0), nullif(v_item.avg_unit_cost, 0), round(nullif(r.unit_cost, '')::numeric, 2), 0);
      if v_dir = 'in' and v_cost <= 0 then raise exception '% ยังไม่เคยมีราคา กรุณาใส่ราคาต่อหน่วยโดยประมาณ', v_item.item_name; end if;
      insert into stock_loan_items (loan_id, loan_no, item_id, quantity, unit_cost)
      values (v_id, v_loan.loan_no, r.item_id, v_qty, v_cost) returning * into v_li;
    else
      update stock_loan_items set quantity = v_qty where id = v_li.id and quantity <> v_qty;
    end if;
    perform _stock_loan_apply(v_li.id, null, case when v_dir = 'out' then -v_qty when v_recv is null then 0 else v_qty end, v_new);
  end loop;
  return v_id;
end $$;

create or replace function public.save_stock_loan_return(p_loan_id uuid, p_kind text, p_date date, p_notes text, p_items jsonb)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_loan stock_loans%rowtype := public._stock_loan_lock(p_loan_id);
  v_li stock_loan_items%rowtype;
  v_qty numeric;
  v_owed numeric;
  v_ret uuid;
  r record;
begin
  if v_loan.id is null then raise exception 'ไม่พบใบยืม'; end if;
  if v_loan.direction = 'in' and v_loan.received_date is null then raise exception 'ใบยืม % ยังไม่ได้รับของ', v_loan.loan_no; end if;
  if p_kind is null or p_kind not in ('return', 'lost') then raise exception 'ประเภทการคืนไม่ถูกต้อง'; end if;
  if p_kind = 'lost' and v_loan.direction <> 'out' then raise exception 'ปิดยอดแบบไม่ได้คืนใช้ได้เฉพาะของที่ให้ยืม'; end if;
  if p_kind = 'lost' and nullif(btrim(p_notes), '') is null then raise exception 'กรุณาระบุเหตุผลที่ไม่ได้ของคืน'; end if;
  if p_date is null or p_date < greatest(v_loan.loan_date, v_loan.received_date) or p_date > current_date then
    raise exception 'วันที่คืนต้องอยู่ระหว่างวันที่ยืมหรือวันที่รับของกับวันนี้';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'กรุณาใส่จำนวนอย่างน้อย 1 รายการ'; end if;

  for r in select (e->>'item_id')::uuid as item_id, e->>'quantity' as quantity from jsonb_array_elements(p_items) e order by 1 loop
    v_qty := _stock_loan_qty(r.quantity);
    select * into v_li from stock_loan_items where loan_id = p_loan_id and item_id = r.item_id;
    if not found then raise exception 'วัสดุนี้ไม่อยู่ในใบยืม'; end if;
    select v_li.quantity - coalesce(sum(quantity), 0) into v_owed from stock_loan_returns where loan_item_id = v_li.id and cancelled_at is null;
    if v_qty > v_owed then raise exception 'จำนวนเกินยอดที่ค้าง (ค้าง %)', trim_scale(v_owed); end if;
    insert into stock_loan_returns (loan_id, loan_no, loan_item_id, kind, quantity, return_date, notes, created_by)
    values (p_loan_id, v_loan.loan_no, v_li.id, p_kind, v_qty, p_date, nullif(btrim(p_notes), ''), auth.uid()) returning id into v_ret;
    if p_kind = 'return' then
      perform _stock_loan_apply(v_li.id, v_ret, case when v_loan.direction = 'in' then -v_qty else v_qty end, true);
    end if;
  end loop;
end $$;

create or replace function public.update_stock_loan_return(p_return_id uuid, p_quantity numeric, p_date date, p_notes text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_loan stock_loans%rowtype := public._stock_loan_lock((select loan_id from stock_loan_returns where id = p_return_id));
  v_ret stock_loan_returns%rowtype;
  v_qty numeric := _stock_loan_qty(p_quantity::text);
  v_owed numeric;
begin
  select * into v_ret from stock_loan_returns where id = p_return_id;
  if not found or v_ret.cancelled_at is not null then raise exception 'ไม่พบรายการคืน หรือถูกยกเลิกแล้ว'; end if;
  if v_ret.kind = 'lost' and nullif(btrim(p_notes), '') is null then raise exception 'กรุณาระบุเหตุผลที่ไม่ได้ของคืน'; end if;
  if p_date is null or p_date < greatest(v_loan.loan_date, v_loan.received_date) or p_date > current_date then
    raise exception 'วันที่คืนต้องอยู่ระหว่างวันที่ยืมหรือวันที่รับของกับวันนี้';
  end if;
  select li.quantity - coalesce((select sum(x.quantity) from stock_loan_returns x
                                  where x.loan_item_id = li.id and x.cancelled_at is null and x.id <> p_return_id), 0)
    into v_owed from stock_loan_items li where li.id = v_ret.loan_item_id;
  if v_qty > v_owed then raise exception 'จำนวนเกินยอดที่ค้าง (ค้าง %)', trim_scale(v_owed); end if;
  update stock_loan_returns set quantity = v_qty, return_date = p_date, notes = nullif(btrim(p_notes), '') where id = p_return_id;
  if v_ret.kind = 'return' then
    perform _stock_loan_apply(v_ret.loan_item_id, p_return_id, case when v_loan.direction = 'in' then -v_qty else v_qty end, false);
  end if;
end $$;

create or replace function public.receive_stock_loan(p_id uuid, p_date date)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_loan stock_loans%rowtype := public._stock_loan_lock(p_id);
  r record;
begin
  if v_loan.id is null then raise exception 'ไม่พบใบยืม'; end if;
  if v_loan.direction <> 'in' then raise exception 'รับของใช้ได้เฉพาะใบยืมเข้า'; end if;
  if v_loan.received_date is not null then raise exception 'ใบยืม % รับของแล้ว', v_loan.loan_no; end if;
  if p_date is null or p_date < v_loan.loan_date or p_date > current_date then
    raise exception 'วันที่รับของต้องอยู่ระหว่างวันที่ยืมกับวันนี้';
  end if;
  update stock_loans set received_date = p_date, updated_at = now() where id = p_id;
  update stock_loan_items li set unit_cost = coalesce(nullif(i.last_unit_cost, 0), nullif(i.avg_unit_cost, 0), li.unit_cost)
    from inventory_items i where li.loan_id = p_id and i.id = li.item_id;
  for r in select id, quantity from stock_loan_items where loan_id = p_id order by item_id loop
    perform _stock_loan_apply(r.id, null, r.quantity, true);
  end loop;
end $$;

revoke all on function public.receive_stock_loan(uuid, date) from public, anon, authenticated;
grant execute on function public.receive_stock_loan(uuid, date) to authenticated;

commit;

notify pgrst, 'reload schema';
