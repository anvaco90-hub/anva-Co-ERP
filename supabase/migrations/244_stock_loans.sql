-- 244: borrowing and lending stock. A notebook of who owes what to whom that also moves the stock. No journals.
-- Spec: docs/superpowers/specs/2026-12-29-stock-borrow-return-design.md
-- What: stock_loans (document), stock_loan_items (lines), stock_loan_returns (returned or lost, one row per line) and
-- stock_loan_lots (append-only: what each entry did to which lot). Every line and every return has a target effect on stock.
-- _stock_loan_apply brings the applied effect to that target, so creating, editing and cancelling are the same operation.
-- * Borrowed goods get lots of the new type 'borrow'. 'receipt' would change the last purchase price (225).
-- * A new entry is refused when stock is short. A correction is saved: stock stops at 0 and the missing quantity is kept as an
--   is_shortage row, so a later edit does not cut it from goods that came in after it.
-- * Without journals the lot value differs from account 1140-01 while goods are out or in. The stock report shows the amount.
-- * document_links (158) also lists loans, so a project or an item with loans gets the linked-documents window, not a raw FK error.
-- Needs 158, 222, 225 and 226. Run it before the frontend that reads these tables. Re-running is safe.
-- Rollback: only while there are no loans, because the stock they moved stays moved: drop the eight functions, then the four
--   tables, then put stock_lots_lot_type_check back without 'borrow'.
begin;

do $do$
declare
  def text;
begin
  if to_regprocedure('public.document_links(text, uuid)') is null or to_regprocedure('public.branch_code()') is null or to_regclass('public.stock_lot_moves') is null
     or not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'inventory_items' and column_name = 'last_unit_cost') then
    raise exception 'ต้องรัน migration 158, 222, 225 และ 226 ก่อน 244 (ยังไม่ได้เปลี่ยนอะไร)';
  end if;
  select pg_get_constraintdef(oid) into def from pg_constraint
   where conrelid = 'public.stock_lots'::regclass and conname = 'stock_lots_lot_type_check';
  if def is null then
    raise notice 'stock_lots_lot_type_check not found, nothing to widen';
  elsif position('''borrow''' in def) = 0 then
    if position('ARRAY[' in def) = 0 then
      raise exception 'stock_lots_lot_type_check has an unexpected form, nothing was changed: %', def;
    end if;
    alter table public.stock_lots drop constraint stock_lots_lot_type_check;
    execute 'alter table public.stock_lots add constraint stock_lots_lot_type_check ' || replace(def, 'ARRAY[', 'ARRAY[''borrow''::text, ');
  end if;
end $do$;

create table if not exists public.stock_loans (
  id uuid primary key default gen_random_uuid(),
  loan_no text not null unique,
  direction text not null check (direction in ('in', 'out')), -- in = we borrow, out = we lend
  party_type text not null check (party_type in ('branch', 'contact', 'other')),
  contact_id uuid references public.contacts(id),
  party_name text not null,
  loan_date date not null,
  due_date date,
  fee numeric(15,2) check (fee >= 0),
  project_id uuid references public.projects(id) on delete set null, -- document_links below refuses the delete while a loan is live
  notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles(id),
  cancel_reason text
);
-- a line that was removed while editing stays with quantity 0, because its stock history points at it
create table if not exists public.stock_loan_items (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.stock_loans(id),
  loan_no text not null,
  item_id uuid not null references public.inventory_items(id),
  quantity numeric(12,2) not null check (quantity >= 0),
  unit_cost numeric(15,2) not null default 0,
  unique (loan_id, item_id)
);
create table if not exists public.stock_loan_returns (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.stock_loans(id),
  loan_no text not null,
  loan_item_id uuid not null references public.stock_loan_items(id),
  kind text not null check (kind in ('return', 'lost')),
  quantity numeric(12,2) not null check (quantity > 0),
  return_date date not null,
  notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles(id),
  cancel_reason text
);
-- no foreign key on lot_id: cancelling a purchase deletes its lots, and the history must stay (same as stock_lot_moves)
create table if not exists public.stock_loan_lots (
  id bigint generated always as identity primary key,
  loan_id uuid not null references public.stock_loans(id),
  loan_item_id uuid not null references public.stock_loan_items(id),
  return_id uuid references public.stock_loan_returns(id), -- null = the loan itself
  item_id uuid not null,
  lot_id uuid,
  is_shortage boolean not null default false,
  qty numeric(12,2) not null,   -- + into stock, - out of stock
  value numeric(15,2) not null default 0,
  move_date date not null default current_date,
  created_at timestamptz not null default now()
);
create index if not exists stock_loan_returns_loan_idx on public.stock_loan_returns (loan_id);
create index if not exists stock_loan_returns_item_idx on public.stock_loan_returns (loan_item_id);
create index if not exists stock_loan_items_item_idx on public.stock_loan_items (item_id);
create index if not exists stock_loan_lots_item_idx on public.stock_loan_lots (loan_item_id);
create index if not exists stock_loan_lots_loan_idx on public.stock_loan_lots (loan_id);
create index if not exists stock_loan_lots_date_idx on public.stock_loan_lots (move_date);

do $do$
declare
  t text;
begin
  foreach t in array array['stock_loans', 'stock_loan_items', 'stock_loan_returns', 'stock_loan_lots'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.get_my_role()) is not null)', t || '_read', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    if t <> 'stock_loan_lots' then
      execute format('drop trigger if exists trg_audit_row_change on public.%I', t);
      execute format('create trigger trg_audit_row_change after insert or update or delete on public.%I '
                     'for each row execute function public.audit_row_change(''loan_no'')', t);
    end if;
  end loop;
end $do$;

-- items: any status, because the foreign key blocks the delete. Projects: live loans only, like the other set-null links
do $do$
declare
  def text := replace(pg_get_functiondef('public.document_links(text, uuid)'::regprocedure), chr(13), '');
  v_status constant text := 'case when ln.cancelled_at is not null then ''ยกเลิก'' when ln.direction = ''in'' then ''ยืมเข้า'' else ''ให้ยืม'' end';
  v_item constant text := 'select ''ADJ'', a.id, a.adj_no, null::text, ''stock''';
  v_project constant text := 'select ''ADJ'', a.id, a.adj_no, null::text, ''project''';
begin
  if position('''LOAN''' in def) > 0 then return; end if;
  if (length(def) - length(replace(def, v_item, ''))) <> length(v_item)
     or (length(def) - length(replace(def, v_project, ''))) <> length(v_project) then
    raise exception 'document_links is not the version of 158, nothing was changed';
  end if;
  def := replace(def, v_item, 'select ''LOAN'', ln.id, ln.loan_no, ' || v_status || ', ''stock''
        from stock_loan_items lni join stock_loans ln on ln.id = lni.loan_id where lni.item_id = p_id
      union all
      ' || v_item);
  def := replace(def, v_project, 'select ''LOAN'', ln.id, ln.loan_no, ' || v_status || ', ''project''
        from stock_loans ln where ln.project_id = p_id and ln.cancelled_at is null
      union all
      ' || v_project);
  execute def;
end $do$;

-- internal: bring the stock effect of one line (p_return_id null) or one return to p_target (+ into stock, - out of stock)
create or replace function public._stock_loan_apply(p_loan_item_id uuid, p_return_id uuid, p_target numeric, p_strict boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_li stock_loan_items%rowtype;
  v_dir text;
  v_item inventory_items%rowtype;
  v_need numeric;
  v_moved numeric := 0;
  v_take numeric;
  v_val numeric;
  v_cost numeric;
  v_lot uuid;
  r record;
begin
  select * into v_li from stock_loan_items where id = p_loan_item_id;
  select direction into v_dir from stock_loans where id = v_li.loan_id;
  select p_target - coalesce(sum(qty), 0) into v_need from stock_loan_lots
   where loan_item_id = p_loan_item_id and return_id is not distinct from p_return_id;
  if v_need = 0 then return; end if;
  select * into v_item from inventory_items where id = v_li.item_id for update;

  if v_need > 0 then
    -- what an earlier correction could not take out never left the stock
    select least(v_need, -coalesce(sum(qty), 0)) into v_take from stock_loan_lots
     where loan_item_id = p_loan_item_id and return_id is not distinct from p_return_id and is_shortage;
    if v_take > 0 then
      insert into stock_loan_lots (loan_id, loan_item_id, return_id, item_id, is_shortage, qty)
      values (v_li.loan_id, v_li.id, p_return_id, v_li.item_id, true, v_take);
      v_need := v_need - v_take;
    end if;

    -- back into the lots it came from. Lent goods: whatever the loan still holds of a lot, its returns counted, so a lot never
    -- gets more than it gave. Borrowed goods: only what this entry took, because other entries took goods of our own.
    for r in
      select lot_id, -sum(qty) as qty, -sum(value) as value from stock_loan_lots
       where loan_item_id = p_loan_item_id and not is_shortage and (v_dir = 'out' or return_id is not distinct from p_return_id)
       group by lot_id having sum(qty) < 0 order by max(id) desc
    loop
      exit when v_need <= 0;
      v_take := least(v_need, r.qty);
      v_val := case when v_take = r.qty then r.value else round(r.value * v_take / r.qty, 2) end;
      v_lot := r.lot_id;
      update stock_lots set qty_remaining = qty_remaining + v_take, value_remaining = value_remaining + v_val where id = v_lot;
      if not found then
        insert into stock_lots (item_id, lot_type, received_date, qty_received, qty_remaining, unit_cost, value_remaining, created_by, created_at)
        values (v_li.item_id, 'adjustment', current_date, v_take, v_take, round(v_val / v_take, 2), v_val, auth.uid(), now())
        returning id into v_lot;
      end if;
      insert into stock_loan_lots (loan_id, loan_item_id, return_id, item_id, lot_id, qty, value)
      values (v_li.loan_id, v_li.id, p_return_id, v_li.item_id, v_lot, v_take, v_val);
      v_need := v_need - v_take;
      v_moved := v_moved + v_take;
    end loop;

    -- the rest is new to this stock: borrowed goods, or lent goods that a correction could not cut from a lot
    if v_need > 0 then
      v_cost := coalesce(nullif(v_li.unit_cost, 0), v_item.last_unit_cost, v_item.avg_unit_cost, 0);
      insert into stock_lots (item_id, lot_type, received_date, qty_received, qty_remaining, unit_cost, created_by, created_at)
      values (v_li.item_id, case when v_dir = 'in' then 'borrow' else 'adjustment' end, current_date, v_need, v_need, v_cost, auth.uid(), now())
      returning id, value_remaining into v_lot, v_val;
      insert into stock_loan_lots (loan_id, loan_item_id, return_id, item_id, lot_id, qty, value)
      values (v_li.loan_id, v_li.id, p_return_id, v_li.item_id, v_lot, v_need, v_val);
      v_moved := v_moved + v_need;
    end if;
    update inventory_items set qty_on_hand = coalesce(qty_on_hand, 0) + v_moved, updated_at = now() where id = v_li.item_id;
    return;
  end if;

  v_need := -v_need;
  if p_strict and coalesce(v_item.qty_on_hand, 0) < v_need then
    raise exception '% คงเหลือไม่พอ (มี % ต้องใช้ %)', v_item.item_name, trim_scale(coalesce(v_item.qty_on_hand, 0)), trim_scale(v_need);
  end if;
  v_moved := least(v_need, greatest(coalesce(v_item.qty_on_hand, 0), 0)); -- still to take from lots
  v_need := v_need - v_moved;                                              -- missing
  -- the lots this entry or this loan put in come first, then the oldest
  for r in
    select sl.id, sl.qty_remaining, sl.value_remaining
      from stock_lots sl
      left join (select lot_id, sum(qty) as net, sum(qty) filter (where return_id is not distinct from p_return_id) as own
                   from stock_loan_lots where loan_item_id = p_loan_item_id and not is_shortage group by lot_id) m on m.lot_id = sl.id
     where sl.item_id = v_li.item_id and sl.qty_remaining > 0
     order by (coalesce(m.own, 0) > 0) desc, (coalesce(m.net, 0) > 0) desc, sl.received_date, sl.created_at, sl.id
     for update of sl
  loop
    exit when v_moved <= 0;
    v_take := least(v_moved, r.qty_remaining);
    update stock_lots set qty_remaining = qty_remaining - v_take where id = r.id returning value_remaining into v_val;
    insert into stock_loan_lots (loan_id, loan_item_id, return_id, item_id, lot_id, qty, value)
    values (v_li.loan_id, v_li.id, p_return_id, v_li.item_id, r.id, -v_take, v_val - r.value_remaining);
    update inventory_items set qty_on_hand = qty_on_hand - v_take, updated_at = now() where id = v_li.item_id;
    v_moved := v_moved - v_take;
  end loop;
  v_need := v_need + v_moved;
  if v_need > 0 then
    if p_strict then
      raise exception 'จำนวนในล็อตของ % ไม่พอ (ขาด %) ต้องตรวจสอบสต็อกก่อน', v_item.item_name, trim_scale(v_need);
    end if;
    insert into stock_loan_lots (loan_id, loan_item_id, return_id, item_id, is_shortage, qty)
    values (v_li.loan_id, v_li.id, p_return_id, v_li.item_id, true, -v_need);
  end if;
end $$;

-- internal: right to record, and the loan locked and still open for changes. p_items = the lines about to be saved
create or replace function public._stock_loan_lock(p_id uuid, p_items jsonb default null)
returns public.stock_loans
language plpgsql security definer set search_path = public as $$
declare
  v_loan stock_loans%rowtype;
begin
  if not public.can_write('stock_issue') then
    raise exception 'ไม่มีสิทธิ์บันทึกยืม-คืน' using errcode = '42501';
  end if;
  if p_id is not null then
    select * into v_loan from stock_loans where id = p_id for update;
    if not found then raise exception 'ไม่พบใบยืม'; end if;
    if v_loan.cancelled_at is not null then raise exception 'ใบยืม % ถูกยกเลิกแล้ว', v_loan.loan_no; end if;
  end if;
  -- old and new items in one pass and one order, so two loan saves can not wait for each other
  perform 1 from inventory_items
   where id in (select item_id from stock_loan_items where loan_id = p_id
                union select nullif(e->>'item_id', '')::uuid
                  from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) e)
   order by id for update;
  return v_loan;
end $$;

create or replace function public._stock_loan_qty(p_value text)
returns numeric
language plpgsql immutable set search_path = public as $$
declare
  v numeric := nullif(btrim(coalesce(p_value, '')), '')::numeric;
begin
  if v is null or v <= 0 or v <> trunc(v) then raise exception 'จำนวนต้องเป็นจำนวนเต็มมากกว่า 0'; end if;
  return v;
end $$;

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
  r record;
begin
  if v_dir is null or v_dir not in ('in', 'out') then raise exception 'กรุณาเลือกว่ายืมเข้าหรือให้ยืม'; end if;
  if v_type is null or v_type not in ('branch', 'contact', 'other') or v_party is null then raise exception 'กรุณาระบุว่ายืมกับใคร'; end if;
  if v_type = 'contact' and nullif(p_data->>'contact_id', '') is null then raise exception 'กรุณาเลือกรายชื่อจากทะเบียน'; end if;
  if v_date is null then raise exception 'กรุณาระบุวันที่ยืม'; end if;
  if v_date > current_date then raise exception 'วันที่ยืมเป็นวันในอนาคตไม่ได้'; end if;
  if v_due < v_date then raise exception 'กำหนดคืนต้องไม่ก่อนวันที่ยืม'; end if;
  if v_fee < 0 then raise exception 'ค่ายืมติดลบไม่ได้'; end if;
  if p_id is not null and exists (select 1 from stock_loan_returns where loan_id = p_id and cancelled_at is null and return_date < v_date) then
    raise exception 'วันที่ยืมต้องไม่หลังวันที่คืน';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'กรุณาใส่วัสดุอย่างน้อย 1 รายการ'; end if;
  if (select count(*) <> count(distinct e->>'item_id') from jsonb_array_elements(p_items) e) then
    raise exception 'วัสดุซ้ำหรือยังไม่ได้เลือกวัสดุ';
  end if;

  if p_id is null then
    insert into stock_loans (loan_no, direction, party_type, contact_id, party_name, loan_date, due_date, fee, project_id, notes, created_by)
    values (next_monthly_doc_no('BR-' || branch_code() || '-', v_date), v_dir, v_type,
            case when v_type = 'contact' then (p_data->>'contact_id')::uuid end, v_party, v_date, v_due, v_fee,
            nullif(p_data->>'project_id', '')::uuid, nullif(btrim(p_data->>'notes'), ''), auth.uid())
    returning * into v_loan;
    v_id := v_loan.id;
  else
    update stock_loans
       set party_type = v_type, contact_id = case when v_type = 'contact' then (p_data->>'contact_id')::uuid end, party_name = v_party,
           loan_date = v_date, due_date = v_due, fee = v_fee, project_id = nullif(p_data->>'project_id', '')::uuid,
           notes = nullif(btrim(p_data->>'notes'), ''), updated_at = now()
     where id = p_id;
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
    perform _stock_loan_apply(v_li.id, null, case when v_dir = 'in' then v_qty else -v_qty end, v_new);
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
  if p_kind is null or p_kind not in ('return', 'lost') then raise exception 'ประเภทการคืนไม่ถูกต้อง'; end if;
  if p_kind = 'lost' and v_loan.direction <> 'out' then raise exception 'ปิดยอดแบบไม่ได้คืนใช้ได้เฉพาะของที่ให้ยืม'; end if;
  if p_kind = 'lost' and nullif(btrim(p_notes), '') is null then raise exception 'กรุณาระบุเหตุผลที่ไม่ได้ของคืน'; end if;
  if p_date is null or p_date < v_loan.loan_date or p_date > current_date then
    raise exception 'วันที่คืนต้องอยู่ระหว่างวันที่ยืมกับวันนี้';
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
  if p_date is null or p_date < v_loan.loan_date or p_date > current_date then
    raise exception 'วันที่คืนต้องอยู่ระหว่างวันที่ยืมกับวันนี้';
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

create or replace function public.cancel_stock_loan_return(p_return_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_loan stock_loans%rowtype := public._stock_loan_lock((select loan_id from stock_loan_returns where id = p_return_id));
  v_ret stock_loan_returns%rowtype;
begin
  if nullif(btrim(p_reason), '') is null then raise exception 'กรุณาระบุเหตุผล'; end if;
  select * into v_ret from stock_loan_returns where id = p_return_id;
  if not found or v_ret.cancelled_at is not null then raise exception 'ไม่พบรายการคืน หรือถูกยกเลิกแล้ว'; end if;
  update stock_loan_returns set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = btrim(p_reason) where id = p_return_id;
  perform _stock_loan_apply(v_ret.loan_item_id, p_return_id, 0, false);
  perform audit_note('stock_loan_returns', p_return_id, 'CANCEL', v_loan.loan_no, btrim(p_reason));
end $$;

create or replace function public.cancel_stock_loan(p_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_loan stock_loans%rowtype := public._stock_loan_lock(p_id);
  r record;
begin
  if v_loan.id is null then raise exception 'ไม่พบใบยืม'; end if;
  if nullif(btrim(p_reason), '') is null then raise exception 'กรุณาระบุเหตุผล'; end if;
  if exists (select 1 from stock_loan_returns where loan_id = p_id and cancelled_at is null) then
    raise exception 'ใบยืม % มีรายการคืนแล้ว ต้องยกเลิกรายการคืนก่อน', v_loan.loan_no;
  end if;
  for r in select id from stock_loan_items where loan_id = p_id order by item_id loop
    perform _stock_loan_apply(r.id, null, 0, false);
  end loop;
  update stock_loans set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = btrim(p_reason), updated_at = now() where id = p_id;
  perform audit_note('stock_loans', p_id, 'CANCEL', v_loan.loan_no, btrim(p_reason));
end $$;

revoke all on function public._stock_loan_apply(uuid, uuid, numeric, boolean), public._stock_loan_lock(uuid, jsonb), public._stock_loan_qty(text),
  public.save_stock_loan(uuid, jsonb, jsonb), public.save_stock_loan_return(uuid, text, date, text, jsonb),
  public.update_stock_loan_return(uuid, numeric, date, text), public.cancel_stock_loan_return(uuid, text), public.cancel_stock_loan(uuid, text)
  from public, anon, authenticated;
grant execute on function public.save_stock_loan(uuid, jsonb, jsonb), public.save_stock_loan_return(uuid, text, date, text, jsonb),
  public.update_stock_loan_return(uuid, numeric, date, text), public.cancel_stock_loan_return(uuid, text), public.cancel_stock_loan(uuid, text)
  to authenticated;

commit;

notify pgrst, 'reload schema';
