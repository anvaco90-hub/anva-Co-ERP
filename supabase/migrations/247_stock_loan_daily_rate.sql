-- 247: rent per day on borrowed and lent goods. Was 246 on branch fix-project-date; renumbered because 246_stock_loan_new_items
--   was already on dev.
-- Spec: docs/superpowers/specs/2026-12-29-stock-borrow-return-design.md ("Daily rent")
-- What: stock_loan_items.daily_rate = baht per unit per day. The rent is calculated on the page from the rate, the quantities and
--   the return dates, so it is not stored. Existing loans get 0. No journals, no effect on stock.
-- * save_stock_loan is the function of 246 plus the rate. Without the key daily_rate the saved rate is kept.
-- Needs 246. Run it before the frontend that reads daily_rate. Re-running is safe. Do not run 244, 245 or 246 again after it.
-- Rollback: run save_stock_loan of 246 again, then drop the column (the rates are lost).
begin;

do $do$
begin
  if not exists (select 1 from pg_proc where oid = to_regprocedure('public.save_stock_loan(uuid, jsonb, jsonb)') and prosrc like '%v_code%') then
    raise exception 'ต้องรัน migration 246 (stock_loan_new_items) ก่อน 247 (ยังไม่ได้เปลี่ยนอะไร)';
  end if;
end $do$;

alter table public.stock_loan_items add column if not exists daily_rate numeric(15,2) not null default 0 check (daily_rate >= 0);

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
  v_rate numeric; -- null = the caller sent no rate, keep the saved one
  v_new boolean;
  v_recv date; -- null = borrowed goods that have not arrived, always null for lent goods
  v_name text;
  v_code text;
  r record;
begin
  if v_dir is null or v_dir not in ('in', 'out') then raise exception 'กรุณาเลือกว่ายืมเข้าหรือให้ยืม'; end if;
  if v_type is null or v_type not in ('branch', 'contact', 'other') or v_party is null then raise exception 'กรุณาระบุว่ายืมกับใคร'; end if;
  if v_type = 'contact' and nullif(p_data->>'contact_id', '') is null then raise exception 'กรุณาเลือกรายชื่อจากทะเบียน'; end if;
  if v_date is null then raise exception 'กรุณาระบุวันที่ยืม'; end if;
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

  -- borrowed goods that are not in the item register yet: add them, the same way a goods receipt does
  for r in select e, n from jsonb_array_elements(p_items) with ordinality t(e, n) where nullif(e->>'item_id', '') is null order by n loop
    v_name := nullif(btrim(r.e->>'item_name'), '');
    if v_name is null then raise exception 'กรุณาเลือกวัสดุให้ครบทุกแถว'; end if;
    if v_dir <> 'in' then raise exception 'ให้ยืมได้เฉพาะวัสดุที่มีในทะเบียน'; end if;
    if exists (select 1 from inventory_items where lower(btrim(item_name)) = lower(v_name)) then
      raise exception 'มีวัสดุชื่อ % ในทะเบียนแล้ว กรุณาเลือกจากรายการ (ถ้าปิดใช้งานอยู่ ให้เปิดใช้งานก่อน)', v_name;
    end if;
    loop
      v_code := 'MAT-' || to_char(current_date, 'YY') || lpad(floor(random() * 90000 + 10000)::text, 5, '0');
      exit when not exists (select 1 from inventory_items where item_code = v_code);
    end loop;
    insert into inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost)
    values (v_code, v_name, coalesce(nullif(btrim(r.e->>'unit'), ''), 'ชิ้น'), 0, 0) returning * into v_item;
    p_items := jsonb_set(p_items, array[(r.n - 1)::text, 'item_id'], to_jsonb(v_item.id::text));
  end loop;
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
    select coalesce(f.item_id, o.item_id) as item_id, f.quantity, f.unit_cost, f.daily_rate, f.item_id is null as removed
      from (select (e->>'item_id')::uuid as item_id, e->>'quantity' as quantity, e->>'unit_cost' as unit_cost,
                   case when e ? 'daily_rate' then coalesce(round(nullif(e->>'daily_rate', '')::numeric, 2), 0) end as daily_rate
              from jsonb_array_elements(p_items) e) f
      full join (select item_id from stock_loan_items where loan_id = v_id and quantity > 0) o on o.item_id = f.item_id
     order by 1
  loop
    v_qty := case when r.removed then 0 else _stock_loan_qty(r.quantity) end;
    select * into v_item from inventory_items where id = r.item_id for update;
    if not found then raise exception 'ไม่พบวัสดุ'; end if;
    v_rate := r.daily_rate;
    if v_rate < 0 then raise exception 'ค่าเช่าต่อวันติดลบไม่ได้'; end if;
    select * into v_li from stock_loan_items where loan_id = v_id and item_id = r.item_id;
    v_new := not found or v_li.quantity = 0;
    select coalesce(sum(quantity), 0) into v_back from stock_loan_returns where loan_item_id = v_li.id and cancelled_at is null;
    if v_qty < v_back then
      raise exception '% คืนหรือปิดยอดไปแล้ว % ต้องแก้รายการคืนก่อน', v_item.item_name, trim_scale(v_back);
    end if;
    if v_li.id is null then
      v_cost := coalesce(nullif(v_item.last_unit_cost, 0), nullif(v_item.avg_unit_cost, 0), round(nullif(r.unit_cost, '')::numeric, 2), 0);
      if v_dir = 'in' and v_cost <= 0 then raise exception '% ยังไม่เคยมีราคา กรุณาใส่ราคาต่อหน่วยโดยประมาณ', v_item.item_name; end if;
      insert into stock_loan_items (loan_id, loan_no, item_id, quantity, unit_cost, daily_rate)
      values (v_id, v_loan.loan_no, r.item_id, v_qty, v_cost, coalesce(v_rate, 0)) returning * into v_li;
    else
      update stock_loan_items set quantity = v_qty, daily_rate = coalesce(v_rate, daily_rate)
       where id = v_li.id and (quantity <> v_qty or daily_rate <> coalesce(v_rate, daily_rate));
    end if;
    perform _stock_loan_apply(v_li.id, null, case when v_dir = 'out' then -v_qty when v_recv is null then 0 else v_qty end, v_new);
  end loop;
  return v_id;
end $$;

commit;

notify pgrst, 'reload schema';
