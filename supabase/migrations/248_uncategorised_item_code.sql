-- 248: an item the system adds by itself gets the category "ไม่มีหมวด" and its next running code (NC-003, NC-004, ...).
-- Before: a purchase receipt or a borrowed line with a typed name that is not in the register made an item without a category
--   and with a random code (MAT-26 + 5 random digits). The code said nothing about the category, did not run in order, and a
--   receipt failed when the random number was already taken.
-- What: _uncategorised_category() finds the category by the name, then by the prefix NC, and creates it when neither exists.
--   _next_uncategorised_code() = highest number of that prefix + 1, the same rule as src/lib/nextItemCode.js.
-- confirm_goods_receipt and save_stock_loan are patched in place, marker item-code-248.
-- Existing items keep their code and category. Items added on the item pages are not affected.
-- Needs 247. Re-running is safe. Independent of the frontend. Do not run 246 or 247 again after it (they bring back the random code).
-- After this file the step "2" of 246_checks.sql fails, because it expects a MAT- code. Use 248_checks.sql.
-- Rollback: in both functions replace the new texts below by the old ones, then drop the two helper functions.
begin;

do $do$
begin
  -- 247 run after this file would bring the random code back
  if not exists (select 1 from pg_proc where oid = to_regprocedure('public.save_stock_loan(uuid, jsonb, jsonb)') and prosrc like '%v_code%' and prosrc like '%v_rate%') then
    raise exception 'ต้องรัน migration 247 (stock_loan_daily_rate) ก่อน 248 (ยังไม่ได้เปลี่ยนอะไร)';
  end if;
end $do$;

create or replace function public._uncategorised_category()
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  -- held until the end of the transaction: two receipts at the same time must not take the same number
  perform pg_advisory_xact_lock(hashtext('uncategorised_item_code'));
  select id into v_id from item_categories
   where upper(btrim(code_prefix)) = 'NC' or btrim(name) = 'ไม่มีหมวด'
   order by (btrim(name) = 'ไม่มีหมวด') desc limit 1;
  if v_id is null then
    insert into item_categories (name, code_prefix, sort_order)
    values ('ไม่มีหมวด', 'NC', (select coalesce(max(sort_order), 0) + 1 from item_categories)) returning id into v_id;
  end if;
  return v_id;
end $$;

create or replace function public._next_uncategorised_code()
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_cat uuid := public._uncategorised_category(); -- takes the lock before the codes are read
  v_prefix text;
  v_next text;
begin
  select coalesce(nullif(btrim(code_prefix), ''), 'NC') into v_prefix from item_categories where id = v_cat;
  select (coalesce(max(ltrim(substr(item_code, length(v_prefix) + 1), '-_')::int), 0) + 1)::text into v_next
    from inventory_items
   where upper(left(item_code, length(v_prefix))) = upper(v_prefix)
     and substr(item_code, length(v_prefix) + 1) ~ '^[-_]?[0-9]{1,9}$';
  return v_prefix || '-' || lpad(v_next, greatest(3, length(v_next)), '0');
end $$;

revoke all on function public._uncategorised_category() from public, anon, authenticated;
revoke all on function public._next_uncategorised_code() from public, anon, authenticated;

create function pg_temp.patch_248(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $fn$
declare
  def text := pg_get_functiondef(p_fn);
  cnt int;
begin
  if position('item-code-248' in def) > 0 then
    raise notice '%: already patched (248), skipped', p_fn;
    return;
  end if;
  for i in 1 .. array_length(p_pairs, 1) loop
    cnt := (length(def) - length(replace(def, p_pairs[i][1], ''))) / length(p_pairs[i][1]);
    if cnt <> 1 then
      raise exception '%: anchor "%" found % times, expected 1, nothing was changed', p_fn, p_pairs[i][1], cnt;
    end if;
    def := replace(def, p_pairs[i][1], p_pairs[i][2]);
  end loop;
  execute def;
end $fn$;

select pg_temp.patch_248('public.confirm_goods_receipt(uuid, jsonb)', array[
  ['v_item_code := ''MAT-'' || to_char(current_date, ''YY'') || lpad(floor(random()*90000 + 10000)::text, 5, ''0'');',
   'v_item_code := public._next_uncategorised_code(); /* item-code-248 */'],
  ['insert into public.inventory_items (item_code, item_name,',
   'insert into public.inventory_items (item_code, category_id, item_name,'],
  ['values (v_item_code, coalesce(v_item_name,',
   'values (v_item_code, public._uncategorised_category(), coalesce(v_item_name,']
]);

select pg_temp.patch_248('public.save_stock_loan(uuid, jsonb, jsonb)', array[
  ['v_code := ''MAT-'' || to_char(current_date, ''YY'') || lpad(floor(random() * 90000 + 10000)::text, 5, ''0'');',
   'v_code := public._next_uncategorised_code(); /* item-code-248 */'],
  ['insert into inventory_items (item_code, item_name,',
   'insert into inventory_items (item_code, category_id, item_name,'],
  ['values (v_code, v_name,',
   'values (v_code, public._uncategorised_category(), v_name,']
]);

drop function pg_temp.patch_248(regprocedure, text[]);

-- create the category now, so that it is there to see
do $do$
declare
  v_cat item_categories%rowtype;
begin
  select * into v_cat from public.item_categories where id = public._uncategorised_category();
  raise notice 'new items go to category "%" (prefix %), next code %', v_cat.name, v_cat.code_prefix, public._next_uncategorised_code();
end $do$;

commit;
