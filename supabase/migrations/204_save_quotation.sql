-- 204: save_quotation_with_items(p_id, p_header, p_items, p_expected_updated_at) saves a quotation and its items in ONE
-- transaction (audit H5). The page saved the header, deleted every item, then inserted the new ones: a failure
-- after the delete left totals with no lines, and a second editor silently overwrote the first. BOQ conversion
-- could leave an empty quotation the same way.
-- p_id null = new. p_items null = leave the items alone (locked quotations). p_expected_updated_at = the
-- updated_at the page loaded; a different stored value means someone saved in between.
-- Item ids are kept for lines that already belong to this quotation: delivery notes refer to them.
-- Only keys that are columns of the table are written; amounts come from the page unchanged.
-- SECURITY INVOKER: the caller's own RLS (can_write('quotations')) still applies to both tables.
-- Run BEFORE deploying the page that calls it. Re-running is safe.
-- Rollback: drop function public.save_quotation_with_items(uuid, jsonb, jsonb, timestamptz);  (after the page is back)
begin;

create or replace function public.save_quotation_with_items(p_id uuid, p_header jsonb, p_items jsonb, p_expected_updated_at timestamptz default null)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  h jsonb := coalesce(p_header, '{}'::jsonb) - 'id' - 'created_at' - 'updated_at';
  v_id uuid := p_id;
  v_stored timestamptz;
  v_cols text;
  v_old uuid[] := '{}';
  v_row jsonb;
  v_item_id uuid;
  v_no text;
  v_at timestamptz;
begin
  if not public.can_write('quotations') then
    raise exception 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' using errcode = '42501';
  end if;
  if p_items is not null and jsonb_typeof(p_items) <> 'array' then raise exception 'รูปแบบรายการใบเสนอราคาไม่ถูกต้อง'; end if;

  select string_agg(quote_ident(column_name), ', ') into v_cols from information_schema.columns
   where table_schema = 'public' and table_name = 'quotations' and h ? column_name::text;
  if v_cols is null then raise exception 'ไม่มีข้อมูลหัวใบเสนอราคา'; end if;

  if v_id is null then
    execute format('insert into quotations (%1$s) select %1$s from jsonb_populate_record(null::quotations, $1) returning id', v_cols)
      into v_id using h;
  else
    -- locks the row, so two saves of the same quotation run one after the other
    select updated_at into v_stored from quotations where id = v_id for update;
    if not found then raise exception 'ไม่พบใบเสนอราคานี้'; end if;
    if p_expected_updated_at is not null and v_stored is distinct from p_expected_updated_at then
      raise exception 'ใบเสนอราคานี้ถูกแก้ไขจากที่อื่นแล้ว กรุณาโหลดหน้าใหม่แล้วแก้อีกครั้ง';
    end if;
    execute format('update quotations set (%1$s) = (select %1$s from jsonb_populate_record(null::quotations, $1)), updated_at = clock_timestamp() where id = $2', v_cols)
      using h, v_id;
  end if;

  if p_items is not null then
    select coalesce(array_agg(id), '{}') into v_old from quotation_items where quotation_id = v_id;
    delete from quotation_items where quotation_id = v_id;
    for v_row in select value from jsonb_array_elements(p_items) loop
      v_item_id := nullif(v_row->>'id', '')::uuid;
      if v_item_id is null or not (v_item_id = any (v_old)) then
        v_item_id := gen_random_uuid();
      end if;
      v_old := array_remove(v_old, v_item_id);  -- one line per id
      v_row := v_row || jsonb_build_object('id', v_item_id, 'quotation_id', v_id);
      select string_agg(quote_ident(column_name), ', ') into v_cols from information_schema.columns
       where table_schema = 'public' and table_name = 'quotation_items' and v_row ? column_name::text;
      execute format('insert into quotation_items (%1$s) select %1$s from jsonb_populate_record(null::quotation_items, $1)', v_cols)
        using v_row;
    end loop;
  end if;

  select quotation_no, updated_at into v_no, v_at from quotations where id = v_id;
  return jsonb_build_object('id', v_id, 'quotation_no', v_no, 'updated_at', v_at);
end;
$$;

revoke execute on function public.save_quotation_with_items(uuid, jsonb, jsonb, timestamptz) from public, anon;
grant execute on function public.save_quotation_with_items(uuid, jsonb, jsonb, timestamptz) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
