-- 226: every withholding tax document gets its own number, WT-YL-YYYYMMNNNN, whatever created it.
-- Why: rows from a PO, an expense, a payment preparation or labor carried the source number, which is also printed on the
-- 50 ทวิ certificate. Manual ones had a random number made by the page, so it could repeat.
-- What: a BEFORE INSERT trigger on tax_records gives the number; no payment function changes. The number that was sent goes to
-- the new column source_doc_no. Lines of one certificate (same source, date and payee) share one number.
-- Existing WHT rows are renumbered too, filed and cancelled ones included (user decision 2026-12-28).
-- branch_code() is the one place that says which branch this data set is: YL = Yala.
-- Known limit: a labor round that is un-posted and posted again gets new numbers, because its rows are deleted first.
-- Needs 219. Run it before the frontend that reads source_doc_no; the frontend before it keeps working, but prints a new manual
-- certificate with its own old-style number. Re-running is safe: rows that already have a number are skipped.
-- Rollback: drop trigger trg_wht_doc_no on public.tax_records; with trg_tax_records_wht_filed_guard disabled, set document_no =
--   source_doc_no where source_doc_no is not null; drop the functions below, then the column (only with the frontend before it).
begin;

alter table public.tax_records add column if not exists source_doc_no text;

create or replace function public.branch_code()
returns text language sql immutable set search_path = public as $$ select 'YL'::text $$;

create or replace function public.next_wht_doc_no(p_date date)
returns text language sql volatile set search_path = public as $$
  select next_monthly_doc_no('WT-' || branch_code() || '-', p_date)
$$;

create or replace function public._wht_payee_key(r public.tax_records)
returns text language sql immutable set search_path = public as $$
  select concat_ws('|', nullif(regexp_replace(coalesce(r.recipient_tax_id, ''), '\D', '', 'g'), ''),
    coalesce(nullif(btrim(r.recipient_name), ''), nullif(btrim(r.party_name), ''), r.contact_id::text))
$$;

create or replace function public.tax_records_wht_doc_no()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_prefix text := 'WT-' || branch_code() || '-';
  v_no text;
begin
  if new.tax_type not like 'WHT%' then
    return new;
  end if;
  new.document_no := btrim(coalesce(new.document_no, ''));
  -- a number that was really issued stays: a manual document, or a line added while editing one
  if new.document_no ~ ('^' || v_prefix || '\d{10,}$') and exists (
       select 1 from doc_sequences_monthly s
        where s.prefix = v_prefix and s.ym = substr(new.document_no, length(v_prefix) + 1, 6)
          and s.last_no >= substr(new.document_no, length(v_prefix) + 7)::numeric) then
    return new;
  end if;

  new.source_doc_no := coalesce(nullif(new.document_no, ''), new.source_doc_no);
  select t.document_no into v_no from tax_records t
   where t.source_doc_no = new.source_doc_no and t.document_date = new.document_date
     and t.tax_type like 'WHT%' and t.status <> 'ยกเลิก' and _wht_payee_key(t) = _wht_payee_key(new)
   limit 1;
  new.document_no := coalesce(v_no, next_wht_doc_no(new.document_date));
  return new;
end $$;

revoke all on function public.branch_code(), public.next_wht_doc_no(date), public._wht_payee_key(public.tax_records),
  public.tax_records_wht_doc_no() from public, anon;
grant execute on function public.branch_code(), public.next_wht_doc_no(date) to authenticated, service_role;

-- triggers run in name order: this one must see the payee that trg_tax_records_wht_payee_fill (148) fills in
drop trigger if exists trg_wht_doc_no on public.tax_records;
create trigger trg_wht_doc_no before insert on public.tax_records
  for each row execute function public.tax_records_wht_doc_no();

-- existing rows: ordered by the old number within a day, because the ภ.ง.ด. attachment sheet sorts that way
alter table public.tax_records disable trigger trg_tax_records_wht_filed_guard;
do $$
declare
  r record;
  v_no text;
begin
  for r in
    select t.document_date, t.document_no, array_agg(t.id) as ids
      from tax_records t
     where t.tax_type like 'WHT%' and t.document_no !~ ('^WT-' || branch_code() || '-\d{10,}$')
     group by t.document_date, t.document_no, _wht_payee_key(t)
     order by t.document_date, t.document_no, min(t.created_at)
  loop
    v_no := next_wht_doc_no(r.document_date);
    update tax_records set source_doc_no = r.document_no, document_no = v_no where id = any (r.ids);
  end loop;
end $$;
alter table public.tax_records enable trigger trg_tax_records_wht_filed_guard;

notify pgrst, 'reload schema';
commit;
