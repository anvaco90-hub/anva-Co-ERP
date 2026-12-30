-- Migration 113: post journal entries for the new accounting modules
-- (daily labor, fleet card, office cost and salary allocation).
--   journal_entries.source_key: '<MODULE>:<doc or month>:<project|none>' marks a JV made by a module.
--   post_module_jvs(prefix, entries): atomically replaces every JV whose source_key starts with prefix.
--     entries = [{ key, date, project_id, description, lines: [{ code, debit, credit, desc }] }]
--     Each entry must balance and every code must exist in chart_of_accounts, or nothing is written.
--   unpost_module_jvs(prefix): deletes those JVs (lines cascade).
--   Seeds 5150-01 (office cost allocated to projects) if missing.
-- Both functions need can_write('accounting').
begin;

alter table public.journal_entries add column if not exists source_key text;
create unique index if not exists ux_journal_entries_source_key on public.journal_entries (source_key) where source_key is not null;

insert into public.chart_of_accounts (account_code, account_name_th, account_name_en, account_category, is_system_default, is_active)
values ('5150-01', 'ค่าใช้จ่ายออฟฟิศปันส่วนเข้าโครงการ', 'Office Overhead Allocated to Projects', 'Expense', true, true)
on conflict (account_code) do nothing;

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
  v_jv uuid;
  v_acc uuid;
  v_dr numeric;
  v_cr numeric;
  v_n int := 0;
begin
  perform public.unpost_module_jvs(p_prefix); -- also checks permission and prefix
  for e in select * from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) loop
    if left(e->>'key', length(p_prefix)) <> p_prefix then
      raise exception 'key % ไม่ขึ้นต้นด้วย %', e->>'key', p_prefix;
    end if;
    select coalesce(sum(round((x->>'debit')::numeric, 2)), 0), coalesce(sum(round((x->>'credit')::numeric, 2)), 0)
      into v_dr, v_cr from jsonb_array_elements(e->'lines') x;
    if v_dr <= 0 or v_dr <> v_cr then
      raise exception 'สมุดรายวัน % ไม่สมดุล (เดบิต % / เครดิต %)', e->>'key', v_dr, v_cr;
    end if;

    insert into public.journal_entries (entry_no, entry_date, reference_type, project_id, description, accounting_status, source_key)
    values (generate_journal_entry_no((e->>'date')::date, 'JV'), (e->>'date')::date, 'MANUAL',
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
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke all on function public.post_module_jvs(text, jsonb), public.unpost_module_jvs(text) from public, anon;
grant execute on function public.post_module_jvs(text, jsonb), public.unpost_module_jvs(text) to authenticated;

commit;
