-- 220: data that is already closed cannot be changed around the pages, and four smaller fixes from the 2026-12-24 audit.
-- 1. A user with the accounting right could, straight through the API: add lines to an approved journal, change its date,
--    change the amounts of an expense, delete a paid payment preparation, delete VAT records. Same technique as 215: only
--    direct writes (current_user = authenticated/anon) are refused; SECURITY DEFINER functions are not affected.
--    Still allowed, because the pages do it: a new pending journal with its lines; approving or cancelling a pending
--    journal; the reminder, payee and asset flag columns of an expense; a new pending payment preparation with its lines, and
--    deleting it while pending; WHT records (they have their own filed guard).
--    A new SECURITY INVOKER function that writes one of these tables will be refused: make it SECURITY DEFINER.
-- 2. An expense whose asset already has posted depreciation cannot be cancelled: the cost would go back to 0 while the
--    depreciation stays. Cancel the depreciation run first. Same rule as company_assets_posted_figures_guard (208).
-- 3. replace_expense_schedule / replace_retention_payments: delete and insert in one transaction, so a lost connection
--    cannot leave the rows deleted. SECURITY INVOKER: the RLS of the tables decides who may do it.
-- 4. convert_boq_to_quotation: two people converting the same BOQ at the same time got two quotations. Copying a
--    quotation keeps its BOQ link on purpose, so there is no unique index on boq_id.
-- 5. save_quotation_with_items: the creator is always the signed-in user, not a name sent by the page.
-- Needs 104, 208, 217. Run before the new frontend is deployed; the old one keeps working. Re-running is safe.
-- Rollback: drop function public.closed_data_guard() cascade; drop the three new functions; run the
--   dispose_assets_of_cancelled_expense and save_quotation_with_items definitions of 206 and 217 again.
begin;

create or replace function public.closed_data_guard()
returns trigger
language plpgsql set search_path = public as $$
declare
  v_free text[] := array['is_asset', 'pay_reminder', 'contractor_trade', 'payee_bank_name', 'payee_bank_account_no', 'billing_date', 'updated_at'];
  v_approved text[] := array['approved', 'อนุมัติแล้ว', 'posted']; -- same set as the 164 guards
  v_status text;
begin
  if current_user not in ('authenticated', 'anon') then
    return coalesce(new, old);
  end if;

  if tg_table_name = 'journal_entries' then
    if tg_op = 'INSERT' and new.accounting_status = any (v_approved) then
      raise exception 'สร้างสมุดรายวันที่อนุมัติแล้วโดยตรงไม่ได้ ต้องบันทึกเป็นรอดำเนินการก่อน';
    elsif tg_op = 'UPDATE' and old.accounting_status = any (v_approved) then
      raise exception 'JV ที่อนุมัติแล้วแก้ไข/ลบไม่ได้ ให้ใช้กลับรายการ';
    end if;
    return new;
  elsif tg_table_name = 'journal_entry_lines' then
    select accounting_status into v_status from journal_entries where id = new.journal_entry_id;
    if v_status = any (v_approved) then
      raise exception 'JV ที่อนุมัติแล้วเพิ่มบรรทัดไม่ได้ ให้ใช้กลับรายการ';
    end if;
    return new;
  elsif tg_table_name = 'expenses' then
    if tg_op = 'UPDATE' and (to_jsonb(new) - v_free) = (to_jsonb(old) - v_free) then return new; end if;
  elsif tg_table_name = 'payment_preparations' then
    if tg_op = 'INSERT' and new.status = 'รอดำเนินการ' then return new; end if;
    if tg_op = 'DELETE' and old.status = 'รอดำเนินการ' then return old; end if;
  elsif tg_table_name = 'payment_preparation_items' then
    if tg_op <> 'UPDATE' then
      select status into v_status from payment_preparations where id = coalesce(new.payment_preparation_id, old.payment_preparation_id);
      if v_status = 'รอดำเนินการ' then return coalesce(new, old); end if;
    end if;
  elsif tg_table_name = 'tax_records' then
    if coalesce(new.tax_type, 'WHT') like 'WHT%' and coalesce(old.tax_type, 'WHT') like 'WHT%' then
      return coalesce(new, old);
    end if;
  end if;

  raise exception 'แก้ไขข้อมูล % โดยตรงไม่ได้ ต้องทำผ่านหน้าจอของระบบ', tg_table_name using errcode = '42501';
end $$;

drop trigger if exists trg_closed_data_guard on public.journal_entries;
create trigger trg_closed_data_guard before insert or update on public.journal_entries
  for each row execute function public.closed_data_guard();
drop trigger if exists trg_closed_data_guard on public.journal_entry_lines;
create trigger trg_closed_data_guard before insert on public.journal_entry_lines
  for each row execute function public.closed_data_guard();
-- deleting an expense keeps its own rule (enforce_delete_policy)
drop trigger if exists trg_closed_data_guard on public.expenses;
create trigger trg_closed_data_guard before insert or update on public.expenses
  for each row execute function public.closed_data_guard();
drop trigger if exists trg_closed_data_guard on public.expense_items;
create trigger trg_closed_data_guard before insert or update or delete on public.expense_items
  for each row execute function public.closed_data_guard();
drop trigger if exists trg_closed_data_guard on public.payment_preparations;
create trigger trg_closed_data_guard before insert or update or delete on public.payment_preparations
  for each row execute function public.closed_data_guard();
drop trigger if exists trg_closed_data_guard on public.payment_preparation_items;
create trigger trg_closed_data_guard before insert or update or delete on public.payment_preparation_items
  for each row execute function public.closed_data_guard();
drop trigger if exists trg_closed_data_guard on public.tax_records;
create trigger trg_closed_data_guard before insert or update or delete on public.tax_records
  for each row execute function public.closed_data_guard();

create or replace function public.replace_expense_schedule(p_expense_id uuid, p_rows jsonb)
returns void
language plpgsql security invoker set search_path = public as $$
begin
  if not public.can_write('expenses') then
    raise exception 'ไม่มีสิทธิ์บันทึกงวดจ่าย' using errcode = '42501';
  end if;
  delete from expense_payment_schedules where expense_id = p_expense_id;
  insert into expense_payment_schedules (expense_id, seq, due_date, amount, note)
  select p_expense_id, r.ord, (r.val->>'due_date')::date, (r.val->>'amount')::numeric, nullif(r.val->>'note', '')
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) with ordinality as r(val, ord);
end $$;

create or replace function public.replace_retention_payments(p_retention_id uuid, p_rows jsonb)
returns void
language plpgsql security invoker set search_path = public as $$
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์บันทึกค่าประกันงาน' using errcode = '42501';
  end if;
  delete from retention_payments where retention_id = p_retention_id;
  insert into retention_payments (retention_id, kind, pay_date, amount, note)
  select p_retention_id, coalesce(r->>'kind', 'work'), (r->>'pay_date')::date, (r->>'amount')::numeric, nullif(btrim(r->>'note'), '')
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as r;
end $$;

create or replace function public.convert_boq_to_quotation(p_boq_id uuid, p_header jsonb, p_items jsonb)
returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  v_boq_no text;
  v_quotation_no text;
begin
  if not public.can_write('quotations') then
    raise exception 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' using errcode = '42501';
  end if;
  -- the second person waits here until the first quotation is saved; not a row lock, because that would need the right to edit BOQs
  perform pg_advisory_xact_lock(hashtextextended('convert_boq:' || p_boq_id, 0));
  select boq_no into v_boq_no from boqs where id = p_boq_id;
  if not found then raise exception 'ไม่พบ BOQ นี้'; end if;
  -- same rule as findLiveBoqQuotation / isCancelledStatus in the frontend
  select quotation_no into v_quotation_no from quotations
   where (boq_id = p_boq_id or ref_no = v_boq_no)
     and lower(btrim(coalesce(status, ''))) not in ('ยกเลิก', 'cancelled', 'canceled', 'rejected')
   limit 1;
  if v_quotation_no is not null then
    raise exception 'BOQ % มีใบเสนอราคา % อยู่แล้ว กรุณาโหลดหน้าใหม่', v_boq_no, v_quotation_no;
  end if;
  return public.save_quotation_with_items(null, p_header || jsonb_build_object('boq_id', p_boq_id), p_items, null);
end $$;

revoke all on function public.replace_expense_schedule(uuid, jsonb) from public, anon;
revoke all on function public.replace_retention_payments(uuid, jsonb) from public, anon;
revoke all on function public.convert_boq_to_quotation(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.replace_expense_schedule(uuid, jsonb) to authenticated;
grant execute on function public.replace_retention_payments(uuid, jsonb) to authenticated;
grant execute on function public.convert_boq_to_quotation(uuid, jsonb, jsonb) to authenticated;

do $do$
declare
  r record;
  def text;
  cnt int;
begin
  for r in select * from (values
    ('public.dispose_assets_of_cancelled_expense()',
     $q$  update company_assets set status = 'disposed'$q$,
     $q$  /* closed-data-220 */ select a.asset_code || ' (งวด ' || p.posting_no || ')' into v_code
    from company_assets a join asset_depreciation_postings p
      on p.status is distinct from 'cancelled' and p.created_at >= a.created_at
     and p.period_end >= coalesce(a.start_use_date, a.purchase_date, p.period_end)
   where a.source_expense_id = new.id and coalesce(a.depreciate_enabled, true)
   order by p.period_end desc limit 1;
  if v_code is not null then
    raise exception 'ยกเลิกค่าใช้จ่าย % ไม่ได้ เพราะสินทรัพย์ % ลงค่าเสื่อมราคาแล้ว ให้ยกเลิกงวดค่าเสื่อมก่อน', new.expense_no, v_code;
  end if;
  update company_assets set status = 'disposed'$q$),
    ('public.save_quotation_with_items(uuid, jsonb, jsonb, timestamptz)',
     $q$coalesce(nullif(p_header->>'created_by', '')::uuid, auth.uid())$q$,
     $q$/* closed-data-220 */ coalesce(auth.uid(), nullif(p_header->>'created_by', '')::uuid)$q$)
  ) as t(fn, anchor, patched)
  loop
    def := pg_get_functiondef(r.fn::regprocedure);
    if position('closed-data-220' in def) > 0 then
      raise notice '% already patched (220), skipped', r.fn;
      continue;
    end if;
    cnt := (length(def) - length(replace(def, r.anchor, ''))) / length(r.anchor);
    if cnt <> 1 then
      raise exception '%: anchor found % times, expected 1, nothing was changed', r.fn, cnt;
    end if;
    execute replace(def, r.anchor, r.patched);
  end loop;
end $do$;

commit;

notify pgrst, 'reload schema';
