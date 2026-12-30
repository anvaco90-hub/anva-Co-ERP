-- The WHT payee trigger of 147, plus: the contact's postal code goes on the address,
-- and a placeholder tax id ('-', all zeros, not 13 digits) is never copied or preferred.
-- Needs 147. Safe to run again. Rows already stored are not changed.
begin;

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
  v_post text;
  v_row_tax text;
begin
  if new.tax_type not like 'WHT%' then
    return new;
  end if;
  -- on update, act only when the row is being marked filed
  if tg_op = 'UPDATE' and not (new.status = 'ยื่นภาษีแล้ว' and old.status is distinct from new.status) then
    return new;
  end if;

  select c.company_name, c.tax_id, c.branch_code, c.address, c.postal_code into v_name, v_tax, v_branch, v_addr, v_post
    from contacts c where c.id = new.contact_id;
  if not found then
    select v.vendor_name, v.tax_id, null, v.address into v_name, v_tax, v_branch, v_addr
      from vendors v where v.id = new.contact_id;
  end if;
  -- labor and retention rows only carry a name: use it only when exactly one contact has it
  -- shortcut: name matching; add a contact picker to those forms if names collide
  if v_name is null and new.contact_id is null and nullif(btrim(new.party_name), '') is not null
     and (select count(*) from contacts c where btrim(c.company_name) = btrim(new.party_name)) = 1 then
    select c.id, c.company_name, c.tax_id, c.branch_code, c.address, c.postal_code into new.contact_id, v_name, v_tax, v_branch, v_addr, v_post
      from contacts c where btrim(c.company_name) = btrim(new.party_name);
  end if;

  -- the postal code is its own column; skip it when the address already ends with one
  if nullif(btrim(v_addr), '') is not null and nullif(btrim(v_post), '') is not null and btrim(v_addr) !~ '\d{5}$' then
    v_addr := btrim(v_addr) || ' ' || btrim(v_post);
  end if;
  v_tax := regexp_replace(coalesce(v_tax, ''), '\D', '', 'g');
  if v_tax !~ '^\d{13}$' or v_tax ~ '^0+$' then
    v_tax := null;
  end if;

  -- digits only, as resolveWhtRow reads the row
  v_row_tax := regexp_replace(coalesce(new.recipient_tax_id, ''), '\D', '', 'g');
  if v_row_tax !~ '^\d{13}$' or v_row_tax ~ '^0+$' then
    v_row_tax := null;
  end if;

  new.recipient_name := coalesce(nullif(btrim(new.recipient_name), ''), nullif(btrim(v_name), ''), nullif(btrim(new.party_name), ''));
  -- a placeholder on the row ('-', zeros) gives way to the contact's real tax id
  new.recipient_tax_id := coalesce(v_row_tax, v_tax, nullif(btrim(new.recipient_tax_id), ''));
  new.recipient_branch := coalesce(nullif(btrim(new.recipient_branch), ''), nullif(btrim(v_branch), ''));
  new.recipient_address := coalesce(nullif(btrim(new.recipient_address), ''), nullif(btrim(v_addr), ''));

  if tg_op = 'UPDATE' then
    new.payer_snapshot := (select to_jsonb(p) - 'id' - 'updated_at' - 'updated_by' from company_profile p limit 1);
  end if;
  return new;
end $$;

commit;
