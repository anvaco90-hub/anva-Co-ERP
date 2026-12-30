-- 129: generate_journal_entry_no is atomic (known-bugs M2).
-- Before: max(entry_no) + 1 read from journal_entries, so two callers in the same instant got the same number
-- (the unique entry_no then rejected the second insert). Client callers (journalNo.js) call the RPC in one request
-- and insert in another, so an advisory lock would not help them.
-- Now: a per-(prefix, month) counter row is bumped with one upsert (row lock). The counter never goes below the
-- highest number already in journal_entries, so old rows and the old random fallback numbers stay safe.
-- A rolled-back transaction gives its number back; a client that asks and never inserts leaves a gap (harmless).
-- Idempotent: safe to run twice.

begin;

create table if not exists public.journal_no_sequences (
  prefix text not null,
  ym text not null,
  last_no int not null default 0,
  primary key (prefix, ym)
);

-- only the SECURITY DEFINER function below touches it
alter table public.journal_no_sequences enable row level security;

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
  where entry_no ~ ('^' || p_prefix || v_ym || '[0-9]+$');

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
