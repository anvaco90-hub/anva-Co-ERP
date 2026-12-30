-- ============================================================================
-- Migration 121 (was 102): WHT filed date + lock (ภาษีหัก ณ ที่จ่ายที่ยื่นแล้ว)
--  - tax_records.filed_at / filed_by: stamped by trigger when status -> 'ยื่นภาษีแล้ว'
--  - filed WHT rows are locked: no edits, no cancel, no delete.
--    Unlock = set status back to 'รอยื่นภาษี' (clears filed_at); other columns must stay unchanged.
--  - Same rule as 078 (void pay-prep refuses filed WHT), now enforced for every writer.
-- Idempotent. Apply as one transaction; reload the PostgREST schema afterwards.
-- ============================================================================
begin;

alter table public.tax_records
  add column if not exists filed_at timestamptz,
  add column if not exists filed_by uuid;

-- backfill: rows already filed get their last update time (best known filing time)
update public.tax_records
set filed_at = coalesce(updated_at, created_at, now())
where tax_type like 'WHT%' and status = 'ยื่นภาษีแล้ว' and filed_at is null;

create index if not exists idx_tax_records_wht_filed_at
  on public.tax_records (filed_at) where tax_type like 'WHT%';

create or replace function public.tax_records_wht_filed_guard()
returns trigger
language plpgsql
as $$
declare
  -- columns that may change on a filed row; everything else is locked
  v_free text[] := array['status', 'filed_at', 'filed_by', 'updated_at', 'include_e_signature'];
begin
  if tg_op = 'DELETE' then
    if old.tax_type like 'WHT%' and old.status = 'ยื่นภาษีแล้ว' then
      raise exception 'ภาษีหัก ณ ที่จ่าย % ยื่นแล้ว ลบไม่ได้ (รีเซ็ตเป็น "รอยื่นภาษี" ก่อน)', old.document_no;
    end if;
    return old;
  end if;

  if new.tax_type not like 'WHT%' and old.tax_type not like 'WHT%' then
    return new;
  end if;

  if old.status = 'ยื่นภาษีแล้ว' then
    if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
      raise exception 'ภาษีหัก ณ ที่จ่าย % ยื่นแล้ว แก้ไขไม่ได้ (รีเซ็ตเป็น "รอยื่นภาษี" ก่อน)', old.document_no;
    end if;
    if new.status = 'ยื่นภาษีแล้ว' then
      new.filed_at := coalesce(new.filed_at, old.filed_at, now());
    elsif new.status = 'รอยื่นภาษี' then
      new.filed_at := null;
      new.filed_by := null;
    else
      raise exception 'ภาษีหัก ณ ที่จ่าย % ยื่นแล้ว เปลี่ยนเป็น "%" ไม่ได้ (รีเซ็ตเป็น "รอยื่นภาษี" ก่อน)', old.document_no, new.status;
    end if;
  elsif new.status = 'ยื่นภาษีแล้ว' then
    new.filed_at := coalesce(new.filed_at, now());
    new.filed_by := coalesce(new.filed_by, auth.uid());
  else
    new.filed_at := null;
    new.filed_by := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_tax_records_wht_filed_guard on public.tax_records;
create trigger trg_tax_records_wht_filed_guard
  before update or delete on public.tax_records
  for each row execute function public.tax_records_wht_filed_guard();

-- rows inserted already filed (e.g. imports) also get a filing time
create or replace function public.tax_records_wht_filed_stamp()
returns trigger
language plpgsql
as $$
begin
  if new.tax_type like 'WHT%' and new.status = 'ยื่นภาษีแล้ว' then
    new.filed_at := coalesce(new.filed_at, now());
    new.filed_by := coalesce(new.filed_by, auth.uid());
  end if;
  return new;
end;
$$;

drop trigger if exists trg_tax_records_wht_filed_stamp on public.tax_records;
create trigger trg_tax_records_wht_filed_stamp
  before insert on public.tax_records
  for each row execute function public.tax_records_wht_filed_stamp();

commit;
