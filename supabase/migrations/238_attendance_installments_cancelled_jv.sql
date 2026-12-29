-- 238: three gaps from the 2026-12-24 audit (M9, N6, N9).
-- 1. attendance_records: one row per employee and day. The page checked first and inserted after, so two devices at the same
--    moment made two rows and the overtime counted twice. Stops with a list when duplicates exist already; nothing is deleted.
-- 2. replace_quotation_installments(p_quotation_id, p_plan, p_vat_point, p_rows): the instalment rows and the plan of a
--    quotation are saved in one transaction. The page deleted and inserted in separate calls, so a lost connection could leave
--    a quotation without instalments. Rows that have a billing note stay as they are, decided here as well.
--    SECURITY INVOKER: the RLS of the tables decides who may do it, as in 220.
-- 3. closed_data_guard (220): the header of a cancelled journal cannot be approved or changed straight through the API. Only the pages
--    checked it. Patched in place, marker cancelled-jv-238. SECURITY DEFINER functions are not affected.
-- Needs 220. Run it before the frontend that calls replace_quotation_installments; the old one keeps working. Re-running is safe.
-- Rollback: drop index public.attendance_records_emp_day_key; drop function public.replace_quotation_installments(uuid, text, text, jsonb);
--   take the marked branch out of closed_data_guard.
begin;

do $$
declare
  v_list text;
begin
  select string_agg(format('%s %s (%s)', d.name, d.work_date, d.n), ', ') into v_list
  from (select max(emp_name) as name, work_date, count(*) as n from attendance_records
         where emp_id is not null group by emp_id, work_date having count(*) > 1 order by work_date limit 20) d;
  if v_list is not null then
    raise exception 'มีการลงเวลาซ้ำในวันเดียวกัน แก้ก่อนแล้วรันใหม่ (ยังไม่มีอะไรเปลี่ยน): %', v_list;
  end if;
end $$;

create unique index if not exists attendance_records_emp_day_key on public.attendance_records (emp_id, work_date);

create or replace function public.replace_quotation_installments(p_quotation_id uuid, p_plan text, p_vat_point text, p_rows jsonb)
returns void
language plpgsql security invoker set search_path = public as $$
declare
  v_billed int[];
begin
  if not coalesce(public.can_write('quotations'), false) then
    raise exception 'ไม่มีสิทธิ์บันทึกแผนงวด' using errcode = '42501';
  end if;
  perform 1 from quotations where id = p_quotation_id for update;
  if not found then raise exception 'ไม่พบใบเสนอราคา'; end if;

  -- same rule as billedInstallmentSeqs in the frontend: an old billing note is instalment 1
  select coalesce(array_agg(distinct case when is_legacy then 1 else coalesce(installment_seq, 1) end), '{}') into v_billed
    from sales_invoices where quotation_id = p_quotation_id and lower(btrim(coalesce(status, ''))) not in ('ยกเลิก', 'cancelled', 'canceled', 'rejected');
  if p_plan is distinct from 'installments' and cardinality(v_billed) > 0 then
    raise exception 'มีใบวางบิลแล้ว เปลี่ยนเป็นชำระก้อนเดียวไม่ได้';
  end if;

  -- billed rows stay in place: sales_invoices.installment_id points at them
  delete from quotation_installments where quotation_id = p_quotation_id and seq <> all (v_billed);
  if p_plan = 'installments' then
    insert into quotation_installments (quotation_id, seq, label, amount_type, amount_value)
    select p_quotation_id, (r->>'seq')::int, r->>'label', r->>'amount_type', (r->>'amount_value')::numeric
      from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r
     where (r->>'seq')::int <> all (v_billed);
  end if;
  update quotations set payment_plan = p_plan, vat_point = p_vat_point where id = p_quotation_id;
end $$;

revoke all on function public.replace_quotation_installments(uuid, text, text, jsonb) from public, anon;
grant execute on function public.replace_quotation_installments(uuid, text, text, jsonb) to authenticated;

do $do$
declare
  def text := pg_get_functiondef('public.closed_data_guard()'::regprocedure);
  v_old text := 'elsif tg_op = ''UPDATE'' and old.accounting_status = any (v_approved) then';
  v_new text := 'elsif tg_op = ''UPDATE'' and old.accounting_status in (''ยกเลิก'', ''cancelled'') then /* cancelled-jv-238 */
      raise exception ''JV ที่ยกเลิกแล้วอนุมัติหรือแก้ไขไม่ได้ ให้สร้างใบใหม่'';
    ';
  cnt int;
begin
  if position('cancelled-jv-238' in def) > 0 then
    raise notice 'closed_data_guard: already patched (238), skipped';
    return;
  end if;
  cnt := (length(def) - length(replace(def, v_old, ''))) / length(v_old);
  if cnt <> 1 then raise exception 'closed_data_guard: anchor found % times, expected 1, nothing was changed', cnt; end if;
  execute replace(def, v_old, v_new || v_old);
end $do$;

commit;

notify pgrst, 'reload schema';
