-- 132: generate_journal_entry_no ignores entry_no suffixes longer than 9 digits (code review of 129).
-- 129 cast every numeric suffix to int. A hand-typed or imported entry_no such as JV2026121234567890123 overflowed int4,
-- so generate_journal_entry_no raised for the whole month and every RPC that posts a JV failed with it.
-- Now only suffixes of 1-9 digits count toward the highest number (999999999 fits in int4); longer ones are not ours.
-- Only the regex changes; the counter table and the rest of the body are the same as 129. Idempotent: safe to run twice.

begin;

create or replace function public.generate_journal_entry_no(p_date date default current_date, p_prefix text default 'JV')
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ym text := to_char(p_date, 'YYYYMM');
  v_max int;
  v_seq int;
begin
  select coalesce(max(nullif(regexp_replace(entry_no, '^' || p_prefix || v_ym, ''), '')::int), 0)
  into v_max
  from journal_entries
  where entry_no ~ ('^' || p_prefix || v_ym || '[0-9]{1,9}$');

  insert into journal_no_sequences (prefix, ym, last_no)
  values (p_prefix, v_ym, v_max + 1)
  on conflict (prefix, ym)
  do update set last_no = greatest(journal_no_sequences.last_no, v_max) + 1
  returning last_no into v_seq;

  return p_prefix || v_ym || lpad(v_seq::text, 4, '0');
end;
$$;

grant execute on function public.generate_journal_entry_no(date, text) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
