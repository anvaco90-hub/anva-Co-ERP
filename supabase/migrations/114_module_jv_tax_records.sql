-- Migration 114: module JVs (113) also write tax_records, so their VAT/WHT reach the tax reports.
--   tax_records.party_name: name shown when there is no contact (e.g. a contractor typed by name).
--   post_module_jvs: each entry may carry tax: [{ tax_type, base, vat, wht_rate, wht, doc_no, party_name }],
--     inserted with the entry's date/project and linked to its JV.
--   unpost_module_jvs: refuses when a linked tax record is already filed ('ยื่นภาษีแล้ว'),
--     else deletes the linked tax records with the JVs.
-- Needs 113 applied first.
begin;

alter table public.tax_records add column if not exists party_name text;

create or replace function public.unpost_module_jvs(p_prefix text)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare v_n int;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์ลงบัญชี' using errcode = '42501';
  end if;
  if coalesce(p_prefix, '') !~ '^[A-Z_]+:.+' then
    raise exception 'source prefix ไม่ถูกต้อง: %', p_prefix;
  end if;
  if exists (
    select 1 from public.tax_records t join public.journal_entries j on j.id = t.journal_entry_id
     where j.source_key like p_prefix || '%' and t.status = 'ยื่นภาษีแล้ว'
  ) then
    raise exception 'มีรายการภาษีที่ยื่นแล้ว ยกเลิกหรือลงบัญชีใหม่ไม่ได้';
  end if;
  delete from public.tax_records t using public.journal_entries j
   where j.id = t.journal_entry_id and j.source_key like p_prefix || '%';
  delete from public.journal_entries where source_key like p_prefix || '%';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace function public.post_module_jvs(p_prefix text, p_entries jsonb)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  e jsonb;
  l jsonb;
  t jsonb;
  v_jv uuid;
  v_acc uuid;
  v_dr numeric;
  v_cr numeric;
  v_date date;
  v_n int := 0;
begin
  perform public.unpost_module_jvs(p_prefix); -- also checks permission, prefix and filed tax
  for e in select * from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) loop
    if left(e->>'key', length(p_prefix)) <> p_prefix then
      raise exception 'key % ไม่ขึ้นต้นด้วย %', e->>'key', p_prefix;
    end if;
    select coalesce(sum(round((x->>'debit')::numeric, 2)), 0), coalesce(sum(round((x->>'credit')::numeric, 2)), 0)
      into v_dr, v_cr from jsonb_array_elements(e->'lines') x;
    if v_dr <= 0 or v_dr <> v_cr then
      raise exception 'สมุดรายวัน % ไม่สมดุล (เดบิต % / เครดิต %)', e->>'key', v_dr, v_cr;
    end if;
    v_date := (e->>'date')::date;

    insert into public.journal_entries (entry_no, entry_date, reference_type, project_id, description, accounting_status, source_key)
    values (generate_journal_entry_no(v_date, 'JV'), v_date, 'MANUAL',
            nullif(e->>'project_id', '')::uuid, e->>'description', 'อนุมัติแล้ว', e->>'key')
    returning id into v_jv;

    for l in select * from jsonb_array_elements(e->'lines') loop
      select id into v_acc from public.chart_of_accounts where account_code = l->>'code';
      if v_acc is null then
        raise exception 'ไม่พบผังบัญชี %', l->>'code';
      end if;
      insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
      values (v_jv, v_acc, round(coalesce((l->>'debit')::numeric, 0), 2), round(coalesce((l->>'credit')::numeric, 0), 2), l->>'desc');
    end loop;

    for t in select * from jsonb_array_elements(coalesce(e->'tax', '[]'::jsonb)) loop
      if t->>'tax_type' not in ('INPUT_VAT', 'WHT_3', 'WHT_53') then
        raise exception 'tax_type ไม่ถูกต้อง: %', t->>'tax_type';
      end if;
      insert into public.tax_records (
        tax_type, tax_month, tax_year, document_date, document_no, project_id, party_name,
        base_amount, vat_amount, wht_rate, wht_amount, status, journal_entry_id
      ) values (
        t->>'tax_type', extract(month from v_date)::int, extract(year from v_date)::int, v_date, t->>'doc_no',
        nullif(e->>'project_id', '')::uuid, t->>'party_name',
        round(coalesce((t->>'base')::numeric, 0), 2), round(coalesce((t->>'vat')::numeric, 0), 2),
        coalesce((t->>'wht_rate')::numeric, 0), round(coalesce((t->>'wht')::numeric, 0), 2), 'รอยื่นภาษี', v_jv
      );
    end loop;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke all on function public.post_module_jvs(text, jsonb), public.unpost_module_jvs(text) from public, anon;
grant execute on function public.post_module_jvs(text, jsonb), public.unpost_module_jvs(text) to authenticated;

commit;
