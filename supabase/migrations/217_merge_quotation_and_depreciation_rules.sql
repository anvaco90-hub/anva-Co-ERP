-- 217: joins the rules of the two branches that were merged on 2026-12-24 (feat/item-input-store and fix-project-date).
-- 1. post_asset_depreciation (214) posted everything to 5240-01 / 1590-01. Each asset has its own accounts, and a disposal
--    (205) writes off the accumulated account of the asset, so the posting must use the same one. It now takes the journal
--    lines and the assets of the page, and refuses when one of those assets was disposed or deleted meanwhile.
--    The old signature is dropped: it could only post to the wrong accounts.
-- 2. save_quotation_with_items (213) keeps the line ids, which delivery notes refer to. Added from save_quotation (200):
--    number and customer are required, an empty item list is refused, a new quotation is always a draft, and an edit never
--    writes status or created_by. A status in p_header on an edit is the status the page loaded: the save is refused when
--    it changed (a cancel cascade changes the status without touching updated_at).
-- save_quotation (200) is no longer called; it stays so that a page not yet redeployed keeps working.
-- Needs 213 and 214. If 213 or 214 is run again, run 217 again after it. Run BEFORE deploying the page. Re-running is safe.
-- Rollback: drop function public.post_asset_depreciation(date, date, jsonb, uuid[]); then run 213 and 214 again.
begin;

do $do$
begin
  if to_regprocedure('public.save_quotation_with_items(uuid, jsonb, jsonb, timestamptz)') is null
     or not exists (select 1 from pg_constraint where conname = 'asset_depreciation_no_overlap') then
    raise exception 'ต้องรัน migration 213 และ 214 ก่อน 217 (ยังไม่ได้เปลี่ยนอะไร)';
  end if;
end $do$;

drop function if exists public.post_asset_depreciation(date, date, numeric, integer);

create or replace function public.post_asset_depreciation(p_start date, p_end date, p_lines jsonb, p_asset_ids uuid[])
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_count integer := coalesce(cardinality(p_asset_ids), 0);
  v_live integer;
  v_dr numeric(15,2);
  v_cr numeric(15,2);
  v_bad boolean;
  v_missing text;
  v_no text;
  v_jv uuid;
begin
  if not coalesce(public.can_write('accounting'), false) then
    raise exception 'ไม่มีสิทธิ์ลงบัญชี' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_start > p_end then raise exception 'ช่วงงวดไม่ถูกต้อง'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'รูปแบบรายการบัญชีไม่ถูกต้อง'; end if;

  select coalesce(sum(round(l.debit, 2)), 0), coalesce(sum(round(l.credit, 2)), 0),
         coalesce(bool_or(l.code is null or l.debit is null or l.credit is null or l.debit < 0 or l.credit < 0), false)
    into v_dr, v_cr, v_bad
    from jsonb_to_recordset(p_lines) as l(code text, debit numeric, credit numeric);
  if v_bad or v_dr <> v_cr then raise exception 'รายการบัญชีค่าเสื่อมราคาไม่ถูกต้องหรือไม่สมดุล'; end if;
  if v_dr <= 0 then raise exception 'ไม่มียอดค่าเสื่อมราคาสำหรับช่วงเวลาที่เลือก'; end if;

  -- the lock makes a disposal of one of these assets wait until this posting is done, or this posting see the disposal
  perform 1 from company_assets where id = any (p_asset_ids) order by id for share;
  select count(*) into v_live from company_assets where id = any (p_asset_ids) and status is distinct from 'disposed';
  if v_count = 0 or v_live <> v_count then
    raise exception 'มีสินทรัพย์ถูกจำหน่ายหรือลบไปแล้ว ยังไม่ได้บันทึก กรุณาตรวจยอดใหม่แล้วบันทึกอีกครั้ง';
  end if;

  select string_agg(distinct l.code, ', ') into v_missing
    from jsonb_to_recordset(p_lines) as l(code text)
   where not exists (select 1 from chart_of_accounts c where c.account_code = l.code);
  if v_missing is not null then
    raise exception 'ไม่พบบัญชี % ในผังบัญชี จึงยังไม่บันทึกค่าเสื่อมราคา กรุณาเพิ่มบัญชี หรือแก้บัญชีในหมวดแล้วบันทึกสินทรัพย์ใหม่', v_missing;
  end if;

  v_no := public.generate_journal_entry_no(p_end, 'DEP');
  insert into journal_entries (entry_no, entry_date, source_module, reference_type, description, accounting_status, created_by)
  values (v_no, p_end, 'manual', 'ADJ', format('บันทึกค่าเสื่อมราคาสินทรัพย์ถาวร งวด %s ถึง %s', p_start, p_end), 'รอดำเนินการ', auth.uid())
  returning id into v_jv;

  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
  select v_jv, c.id, round(l.debit, 2), round(l.credit, 2),
         case when l.debit > 0 then format('ค่าเสื่อมราคาสินทรัพย์ (%s รายการ)', v_count)
              else format('ค่าเสื่อมราคาสะสม (%s - %s)', p_start, p_end) end
    from jsonb_to_recordset(p_lines) as l(code text, debit numeric, credit numeric)
    join chart_of_accounts c on c.account_code = l.code;

  begin
    insert into asset_depreciation_postings (posting_no, period_start, period_end, total_depreciation, asset_count, journal_entry_id, status)
    values (v_no, p_start, p_end, v_dr, v_count, v_jv, 'posted');
  exception when exclusion_violation then
    raise exception 'ช่วงเวลา % ถึง % มีการบันทึกบัญชีค่าเสื่อมราคาไปแล้ว (กรุณายกเลิกงวดเดิมในแท็บประวัติก่อนหากต้องการคำนวณใหม่)', p_start, p_end;
  end;

  update journal_entries set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now() where id = v_jv;
  return v_no;
end $$;

revoke all on function public.post_asset_depreciation(date, date, jsonb, uuid[]) from public, anon;
grant execute on function public.post_asset_depreciation(date, date, jsonb, uuid[]) to authenticated, service_role;

-- body of 213; the added parts are marked 217
create or replace function public.save_quotation_with_items(p_id uuid, p_header jsonb, p_items jsonb, p_expected_updated_at timestamptz default null)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  h jsonb := coalesce(p_header, '{}'::jsonb) - 'id' - 'created_at' - 'updated_at' - 'status' - 'created_by'; -- 217
  v_id uuid := p_id;
  v_stored timestamptz;
  v_status text;
  v_cols text;
  v_old uuid[] := '{}';
  v_row jsonb;
  v_item_id uuid;
  v_no text;
  v_customer text;
  v_at timestamptz;
begin
  if not public.can_write('quotations') then
    raise exception 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' using errcode = '42501';
  end if;
  if p_items is null then
    if v_id is null then raise exception 'กรุณาระบุรายการอย่างน้อย 1 รายการ'; end if; -- 217
  elsif jsonb_typeof(p_items) <> 'array' then
    raise exception 'รูปแบบรายการใบเสนอราคาไม่ถูกต้อง';
  elsif jsonb_array_length(p_items) = 0 then
    raise exception 'กรุณาระบุรายการอย่างน้อย 1 รายการ'; -- 217
  end if;

  if v_id is null then -- 217
    h := h || jsonb_build_object('status', 'draft', 'created_by', coalesce(nullif(p_header->>'created_by', '')::uuid, auth.uid()));
  end if;

  select string_agg(quote_ident(column_name), ', ') into v_cols from information_schema.columns
   where table_schema = 'public' and table_name = 'quotations' and h ? column_name::text;
  if v_cols is null then raise exception 'ไม่มีข้อมูลหัวใบเสนอราคา'; end if;

  if v_id is null then
    execute format('insert into quotations (%1$s) select %1$s from jsonb_populate_record(null::quotations, $1) returning id', v_cols)
      into v_id using h;
  else
    -- locks the row, so two saves of the same quotation run one after the other
    select updated_at, coalesce(status, 'draft') into v_stored, v_status from quotations where id = v_id for update;
    if not found then raise exception 'ไม่พบใบเสนอราคานี้'; end if;
    if p_header->>'status' is not null and v_status is distinct from p_header->>'status' then -- 217
      raise exception 'สถานะใบเสนอราคาเปลี่ยนไปแล้วระหว่างที่เปิดหน้านี้ จึงยังไม่บันทึก กรุณาโหลดหน้านี้ใหม่แล้วแก้ไขอีกครั้ง';
    end if;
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

  select quotation_no, customer_name, updated_at into v_no, v_customer, v_at from quotations where id = v_id;
  if coalesce(btrim(v_no), '') = '' then raise exception 'กรุณาระบุเลขที่ใบเสนอราคา'; end if; -- 217
  if coalesce(btrim(v_customer), '') = '' then raise exception 'กรุณาระบุชื่อลูกค้า'; end if; -- 217
  return jsonb_build_object('id', v_id, 'quotation_no', v_no, 'updated_at', v_at);
end;
$$;

revoke execute on function public.save_quotation_with_items(uuid, jsonb, jsonb, timestamptz) from public, anon;
grant execute on function public.save_quotation_with_items(uuid, jsonb, jsonb, timestamptz) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
