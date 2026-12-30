-- WHT rows carry the same payee fields whoever wrote them (pay_expense, pay_po_ap,
-- pay_payment_preparation, post_module_jvs, manual form). Filled here so no payment RPC changes.
-- Needs 146. Safe to run again.
begin;

alter table public.tax_records add column if not exists recipient_branch text;
alter table public.tax_records add column if not exists wht_condition smallint not null default 1;
alter table public.tax_records drop constraint if exists tax_records_wht_condition_check;
alter table public.tax_records add constraint tax_records_wht_condition_check check (wht_condition in (1, 2, 3));
alter table public.tax_records add column if not exists payer_snapshot jsonb;

create or replace function public.tax_records_wht_payee_fill()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_name text;
  v_tax text;
  v_branch text;
  v_addr text;
begin
  if new.tax_type not like 'WHT%' then
    return new;
  end if;
  -- on update, act only when the row is being marked filed
  if tg_op = 'UPDATE' and not (new.status = 'ยื่นภาษีแล้ว' and old.status is distinct from new.status) then
    return new;
  end if;

  select c.company_name, c.tax_id, c.branch_code, c.address into v_name, v_tax, v_branch, v_addr
    from contacts c where c.id = new.contact_id;
  if not found then
    select v.vendor_name, v.tax_id, null, v.address into v_name, v_tax, v_branch, v_addr
      from vendors v where v.id = new.contact_id;
  end if;
  -- labor and retention rows only carry a name: use it only when exactly one contact has it
  -- shortcut: name matching; add a contact picker to those forms if names collide
  if v_name is null and new.contact_id is null and nullif(btrim(new.party_name), '') is not null
     and (select count(*) from contacts c where btrim(c.company_name) = btrim(new.party_name)) = 1 then
    select c.id, c.company_name, c.tax_id, c.branch_code, c.address into new.contact_id, v_name, v_tax, v_branch, v_addr
      from contacts c where btrim(c.company_name) = btrim(new.party_name);
  end if;

  new.recipient_name := coalesce(nullif(btrim(new.recipient_name), ''), nullif(btrim(v_name), ''), nullif(btrim(new.party_name), ''));
  new.recipient_tax_id := coalesce(nullif(btrim(new.recipient_tax_id), ''), nullif(regexp_replace(coalesce(v_tax, ''), '\D', '', 'g'), ''));
  new.recipient_branch := coalesce(nullif(btrim(new.recipient_branch), ''), nullif(btrim(v_branch), ''));
  new.recipient_address := coalesce(nullif(btrim(new.recipient_address), ''), nullif(btrim(v_addr), ''));

  if tg_op = 'UPDATE' then
    new.payer_snapshot := (select to_jsonb(p) - 'id' - 'updated_at' - 'updated_by' from company_profile p limit 1);
  end if;
  return new;
end $$;

revoke all on function public.tax_records_wht_payee_fill() from public, anon;

drop trigger if exists trg_tax_records_wht_payee_fill on public.tax_records;
create trigger trg_tax_records_wht_payee_fill
  before insert or update on public.tax_records
  for each row execute function public.tax_records_wht_payee_fill();

commit;
