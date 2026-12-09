-- Accounting account roles (which COA account each posting role uses) + company cash/bank payment accounts.
-- Insert-only for COA rows: existing accounts are never changed.
insert into public.chart_of_accounts (account_code, account_name_th, account_name_en, account_category, is_system_default, is_active)
values
  ('1170-01', 'เงินจ่ายล่วงหน้า/มัดจำผู้ขาย', 'Advance Payment & Deposits to Vendors', 'Asset', true, true),
  ('2165-01', 'เงินสำรองจ่ายพนักงานรอคืน', 'Employee Advances Payable', 'Liability', true, true),
  ('5270-01', 'ค่าใช้จ่ายอื่น ๆ', 'Other Expenses', 'Expense', true, true)
on conflict (account_code) do nothing;

create table if not exists public.accounting_account_roles (
  role_key text primary key,
  label text not null,
  account_id uuid not null references public.chart_of_accounts(id),
  required_category text not null check (required_category in ('Asset', 'Liability', 'Equity', 'Revenue', 'Expense')),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table if not exists public.company_payment_accounts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.chart_of_accounts(id),
  kind text not null check (kind in ('cash', 'bank')),
  display_name text not null,
  bank_name text,
  account_no text,
  is_active boolean not null default true,
  sort_order int not null default 0
);

insert into public.accounting_account_roles (role_key, label, account_id, required_category)
select r.role_key, r.label, a.id, r.cat
from (values
  ('ap_trade', 'เจ้าหนี้การค้า', '2110-01', 'Liability'),
  ('input_vat', 'ภาษีซื้อ', '1150-01', 'Asset'),
  ('wht_payable_pnd3', 'ภาษีหัก ณ ที่จ่ายค้างจ่าย (ภ.ง.ด.3)', '2120-01', 'Liability'),
  ('wht_payable_pnd53', 'ภาษีหัก ณ ที่จ่ายค้างจ่าย (ภ.ง.ด.53)', '2120-02', 'Liability'),
  ('advance_deposit', 'เงินจ่ายล่วงหน้า/มัดจำ', '1170-01', 'Asset'),
  ('employee_advance_payable', 'เงินสำรองจ่ายพนักงานรอคืน', '2165-01', 'Liability'),
  ('retention_payable', 'เงินประกันผลงานค้างจ่าย', '2140-01', 'Liability'),
  ('default_expense', 'บัญชีค่าใช้จ่ายเริ่มต้น', '5270-01', 'Expense')
) as r(role_key, label, code, cat)
join public.chart_of_accounts a on a.account_code = r.code
  and a.account_category = r.cat and coalesce(a.is_active, true)
on conflict (role_key) do nothing;

insert into public.company_payment_accounts (account_id, kind, display_name, bank_name, account_no, sort_order)
select a.id, p.kind, p.display_name, p.bank_name, null, p.ord
from (values
  ('1110-01', 'cash', 'เงินสดในมือ (Cash on Hand - 1110-01)', null, 1),
  ('1120-01', 'cash', 'เงินสดย่อยสโตร์/สำนักงาน (Petty Cash - 1120-01)', null, 2),
  ('1110-02', 'bank', 'ธนาคารกสิกรไทย (KBANK)', 'ธนาคารกสิกรไทย (KBANK)', 3),
  ('1110-03', 'bank', 'ธนาคารไทยพาณิชย์ (SCB)', 'ธนาคารไทยพาณิชย์ (SCB)', 4)
) as p(code, kind, display_name, bank_name, ord)
join public.chart_of_accounts a on a.account_code = p.code
  and a.account_category = 'Asset' and coalesce(a.is_active, true)
where not exists (select 1 from public.company_payment_accounts c where c.account_id = a.id);

-- role account must be active and of the required category
create or replace function public.trg_account_role_validate() returns trigger
language plpgsql as $$
declare v_acc public.chart_of_accounts%rowtype;
begin
  select * into v_acc from public.chart_of_accounts where id = new.account_id;
  if not found or coalesce(v_acc.is_active, true) = false then
    raise exception 'บัญชีที่เลือกถูกปิดใช้งาน หรือไม่พบบัญชี (%)', new.role_key;
  end if;
  if v_acc.account_category is distinct from new.required_category then
    raise exception 'บัญชี % ต้องอยู่ในหมวด % (%)', v_acc.account_code, new.required_category, new.role_key;
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end $$;

drop trigger if exists account_role_validate on public.accounting_account_roles;
create trigger account_role_validate before insert or update on public.accounting_account_roles
  for each row execute function public.trg_account_role_validate();

-- payment account must be an active Asset account
create or replace function public.trg_payment_account_validate() returns trigger
language plpgsql as $$
declare v_acc public.chart_of_accounts%rowtype;
begin
  select * into v_acc from public.chart_of_accounts where id = new.account_id;
  if not found or coalesce(v_acc.is_active, true) = false then
    raise exception 'บัญชีรับจ่ายเงินถูกปิดใช้งาน หรือไม่พบบัญชี';
  end if;
  if v_acc.account_category <> 'Asset' then
    raise exception 'บัญชี % ต้องอยู่ในหมวด Asset', v_acc.account_code;
  end if;
  return new;
end $$;

drop trigger if exists payment_account_validate on public.company_payment_accounts;
create trigger payment_account_validate before insert or update on public.company_payment_accounts
  for each row when (new.is_active) execute function public.trg_payment_account_validate();

-- refuse deactivating / recategorising an account that a role or an active payment account uses
create or replace function public.trg_coa_protect_role_accounts() returns trigger
language plpgsql as $$
begin
  if coalesce(new.is_active, true) = false and coalesce(old.is_active, true) = true then
    if exists (select 1 from public.accounting_account_roles where account_id = new.id)
       or exists (select 1 from public.company_payment_accounts where account_id = new.id and is_active) then
      raise exception 'ปิดบัญชี % ไม่ได้: ถูกใช้เป็นบัญชีตั้งค่าระบบ (บทบาทบัญชี/บัญชีรับจ่ายเงิน)', new.account_code;
    end if;
  end if;
  if new.account_category is distinct from old.account_category then
    if exists (select 1 from public.accounting_account_roles where account_id = new.id and required_category <> new.account_category)
       or (new.account_category <> 'Asset'
           and exists (select 1 from public.company_payment_accounts where account_id = new.id and is_active)) then
      raise exception 'เปลี่ยนหมวดบัญชี % ไม่ได้: ถูกใช้เป็นบัญชีตั้งค่าระบบ', new.account_code;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists coa_protect_role_accounts on public.chart_of_accounts;
create trigger coa_protect_role_accounts before update of is_active, account_category on public.chart_of_accounts
  for each row execute function public.trg_coa_protect_role_accounts();

create or replace function public.acct_role(p_role text) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v_id uuid;
begin
  select account_id into v_id from accounting_account_roles where role_key = p_role;
  if v_id is null then
    raise exception 'ยังไม่ได้ตั้งค่าบัญชี: %', p_role;
  end if;
  return v_id;
end $$;

create or replace function public.acct_role_code(p_role text) returns text
language sql stable security definer set search_path = public as $$
  select account_code from chart_of_accounts where id = public.acct_role(p_role);
$$;

alter table public.accounting_account_roles enable row level security;
alter table public.company_payment_accounts enable row level security;

drop policy if exists account_roles_read on public.accounting_account_roles;
create policy account_roles_read on public.accounting_account_roles for select to authenticated using (true);
drop policy if exists account_roles_write on public.accounting_account_roles;
create policy account_roles_write on public.accounting_account_roles for all to authenticated
  using (public.get_my_role() in ('admin', 'accounting'))
  with check (public.get_my_role() in ('admin', 'accounting'));

drop policy if exists payment_accounts_read on public.company_payment_accounts;
create policy payment_accounts_read on public.company_payment_accounts for select to authenticated using (true);
drop policy if exists payment_accounts_write on public.company_payment_accounts;
create policy payment_accounts_write on public.company_payment_accounts for all to authenticated
  using (public.get_my_role() in ('admin', 'accounting'))
  with check (public.get_my_role() in ('admin', 'accounting'));

grant select, insert, update on public.accounting_account_roles to authenticated;
grant select, insert, update, delete on public.company_payment_accounts to authenticated;
grant execute on function public.acct_role(text), public.acct_role_code(text) to authenticated;

notify pgrst, 'reload schema';
