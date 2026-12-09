-- EXP documents (FlowAccount style): header columns, line items, payment status view, create/update/cancel RPCs.
-- Spec: docs/superpowers/specs/2026-12-03-expense-module-design.md ("who owns the cost", decisions 1-8).
-- Needs 050 (next_monthly_doc_no), 051 (sales_billing_void_journal), 053/055 (sales_doc_totals,
-- sales_doc_check_items, sales_doc_line_total), 057 (acct_role, acct_role_code). Idempotent.
--
-- Accounting rule:
--   EXP without PO owns the cost: one JV 'EXP' at create: Dr expense accounts (subtotal split by line account),
--     Dr acct_role('input_vat') vat / Cr acct_role('ap_trade') total; INPUT_VAT tax_records row when vat > 0.
--     WHT is not posted here (it is posted per payment by pay_expense, migration 059).
--   EXP with PO: PO/GRN own the cost, so no JV and no tax_records here.
--
-- Findings for the plan's open items (read from migrations + src, no DB access):
--   * PO total: purchase_orders.total_amount is the raw item sum (POForm.jsx writes total_amount = subtotal,
--     i.e. pre-VAT for vat_excluded POs); grand_total is the total incl. VAT. EXP total_amount includes VAT,
--     so the lock compares against coalesce(nullif(grand_total, 0), total_amount), the same rule as
--     projectFinancials.js. Comparing to total_amount would reject every vat_excluded PO.
--   * tax_records.tax_type: 015 dropped tax_records_tax_type_check and no later migration re-adds it;
--     'INPUT_VAT' is the value used by 003, 042 (GRN) and TaxReportsPage, so it is used here.
--   * payment_transactions.payment_method already exists (013/014/039); add column if not exists is a no-op.
--   * journal_entry_lines has a one-side-positive check, so zero-amount lines are never inserted.
--   * The old trigger on_expense_accounting (003) fires on status 'อนุมัติแล้ว' only; RPC docs are created as
--     'รอดำเนินการ' and the trigger also skips docs that already have an 'EXP' JV.

-- ------------------------------------------------------------------------------
-- Header columns
-- ------------------------------------------------------------------------------
alter table public.expenses
  add column if not exists po_id uuid references public.purchase_orders(id) on delete set null,
  add column if not exists quotation_id uuid,
  add column if not exists reference_no text,
  add column if not exists tax_type text default 'vat_excluded',
  add column if not exists discount_amount numeric(15,2) default 0,
  add column if not exists wht_form text,
  add column if not exists attachment_keys jsonb default '[]'::jsonb,
  add column if not exists evidence_keys jsonb default '[]'::jsonb,
  add column if not exists internal_note text,
  add column if not exists expense_kind text default 'general',
  add column if not exists journal_entry_id uuid references public.journal_entries(id) on delete set null,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancel_reason text;

-- rows that exist before this migration are legacy; added without a default first so a re-run never
-- marks rows created later as legacy
alter table public.expenses add column if not exists is_legacy boolean;
update public.expenses set is_legacy = true where is_legacy is null;
alter table public.expenses alter column is_legacy set default false;
alter table public.expenses alter column is_legacy set not null;

alter table public.expenses drop constraint if exists expenses_tax_type_check;
alter table public.expenses add constraint expenses_tax_type_check
  check (tax_type is null or tax_type in ('vat_included', 'vat_excluded', 'vat_exempt'));
alter table public.expenses drop constraint if exists expenses_wht_form_check;
alter table public.expenses add constraint expenses_wht_form_check
  check (wht_form is null or wht_form in ('WHT_3', 'WHT_53'));
alter table public.expenses drop constraint if exists expenses_expense_kind_check;
alter table public.expenses add constraint expenses_expense_kind_check
  check (expense_kind is null or expense_kind in ('general', 'internal'));

-- one non-cancelled EXP per PO
create unique index if not exists ux_expense_active_po on public.expenses (po_id)
  where po_id is not null and status <> 'ยกเลิก';

-- ------------------------------------------------------------------------------
-- Line items (+ one line per legacy EXP, amount = subtotal, no posting)
-- ------------------------------------------------------------------------------
create table if not exists public.expense_items (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.expenses(id) on delete cascade,
  line_no int not null,
  item_name text not null,
  quantity numeric(12,2) not null default 1 check (quantity > 0),
  unit text,
  unit_price numeric(15,2) not null default 0 check (unit_price >= 0),
  discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  line_total numeric(15,2) not null default 0,
  account_code text,
  created_at timestamptz default now()
);
alter table public.expense_items
  add column if not exists line_no int not null default 1,
  add column if not exists item_name text not null default '',
  add column if not exists quantity numeric(12,2) not null default 1,
  add column if not exists unit text,
  add column if not exists unit_price numeric(15,2) not null default 0,
  add column if not exists discount_percent numeric(5,2) not null default 0,
  add column if not exists line_total numeric(15,2) not null default 0,
  add column if not exists account_code text,
  add column if not exists created_at timestamptz default now();
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'expense_items' and column_name = 'description'
  ) then
    execute 'alter table public.expense_items alter column description drop not null';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'expense_items' and column_name = 'seq'
  ) then
    execute 'alter table public.expense_items alter column seq drop not null';
  end if;
end $$;
create index if not exists idx_expense_items_expense on public.expense_items (expense_id, line_no);

insert into public.expense_items (expense_id, line_no, item_name, quantity, unit, unit_price, discount_percent, line_total, account_code)
select e.id, 1, coalesce(nullif(btrim(e.description), ''), nullif(btrim(e.expense_category), ''), e.expense_no), 1, null,
       greatest(coalesce(e.subtotal, 0), 0), 0, coalesce(e.subtotal, 0), e.account_code
from public.expenses e
where e.is_legacy
  and not exists (select 1 from public.expense_items i where i.expense_id = e.id);

-- read-only for app users; rows are written only by the security-definer RPCs (same as 055 M7)
alter table public.expense_items enable row level security;
drop policy if exists expense_items_role_policy on public.expense_items;
create policy expense_items_role_policy on public.expense_items
  for select to authenticated
  using (public.get_my_role() in ('admin', 'accounting', 'management'));
revoke all on table public.expense_items from anon;
revoke insert, update, delete, truncate on table public.expense_items from authenticated;
grant select on table public.expense_items to authenticated;
grant all on table public.expense_items to service_role;

-- ------------------------------------------------------------------------------
-- Payment ledger columns (payment_transactions is the single payment ledger for EXP and PO)
-- ------------------------------------------------------------------------------
alter table public.payment_transactions
  add column if not exists slip_keys jsonb default '[]'::jsonb,
  add column if not exists payment_method text,
  add column if not exists status text default 'active',
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancel_reason text;

alter table public.payment_transactions drop constraint if exists payment_transactions_status_check;
alter table public.payment_transactions add constraint payment_transactions_status_check
  check (status is null or status in ('active', 'cancelled'));

-- ------------------------------------------------------------------------------
-- Paid / remaining / pay status, computed from payment_transactions (never stored on expenses).
-- PO-linked EXP also counts the PO's payments. Legacy rows keep their old status meaning.
-- Dropped and recreated: e.* is frozen at creation, so a later column on expenses needs a new view anyway.
-- ------------------------------------------------------------------------------
drop view if exists public.expenses_with_payment;
create view public.expenses_with_payment with (security_invoker = true) as
select e.*,
       p.paid as paid_amount,
       -- legacy 'รอคืนเงินสำรองจ่าย': the employee already paid the vendor; only the reimbursement is open
       (case when e.status = 'ยกเลิก' or (e.is_legacy and e.status in ('จ่ายเงินแล้ว', 'รอคืนเงินสำรองจ่าย')) then 0
             else greatest(coalesce(e.total_amount, 0) - p.paid, 0) end)::numeric(15,2) as remaining_amount,
       case when e.status = 'ยกเลิก' then 'ยกเลิก'
            when e.is_legacy then case when e.status in ('จ่ายเงินแล้ว', 'รอคืนเงินสำรองจ่าย') then 'ชำระเงินแล้ว'
                                       else 'รอชำระเงิน' end
            when p.paid <= 0 then 'รอชำระเงิน'
            when p.paid >= coalesce(e.total_amount, 0) - 0.005 then 'ชำระเงินแล้ว'
            else 'ชำระบางส่วน' end as pay_status
from public.expenses e
cross join lateral (
  select coalesce(sum(coalesce(pt.amount_paid, 0) + coalesce(pt.wht_amount, 0)), 0)::numeric(15,2) as paid
  from public.payment_transactions pt
  where coalesce(pt.status, 'active') <> 'cancelled'
    and ((pt.document_type = 'EXP' and pt.document_id = e.id)
         -- AccountingDashboard pays PO debts with docType 'EXP' + the PO id, so both types count for the PO
         or (e.po_id is not null and pt.document_id = e.po_id and pt.document_type in ('PO', 'EXP')))
) p;

-- purchasing reads PO-linked EXPs only (PO page lookup); the security_invoker view inherits this.
-- Their payment columns stay 0 for purchasing because payment_transactions is not readable by that role (048).
drop policy if exists expenses_purchasing_read on public.expenses;
create policy expenses_purchasing_read on public.expenses
  for select to authenticated
  using (public.get_my_role() = 'purchasing' and po_id is not null);
drop policy if exists expense_items_purchasing_read on public.expense_items;
create policy expense_items_purchasing_read on public.expense_items
  for select to authenticated
  using (public.get_my_role() = 'purchasing'
         and exists (select 1 from public.expenses e where e.id = expense_id and e.po_id is not null));

revoke all on public.expenses_with_payment from anon;
grant select on public.expenses_with_payment to authenticated;

-- ------------------------------------------------------------------------------
-- Helpers (internal: no execute grant to API roles)
-- ------------------------------------------------------------------------------
-- admin/accounting/management always; purchasing only for a PO-linked EXP (spec decision 10)
create or replace function public.expense_check_role(p_has_po boolean) returns void
language plpgsql stable security definer set search_path = public as $$
declare v_role text;
begin
  if auth.uid() is null then return; end if;
  v_role := coalesce(get_my_role(), '');
  if v_role in ('admin', 'accounting', 'management') or (v_role = 'purchasing' and coalesce(p_has_po, false)) then
    return;
  end if;
  raise exception 'ไม่มีสิทธิ์บันทึกค่าใช้จ่าย';
end;
$$;

create or replace function public.expense_check_header(h jsonb) returns void
language plpgsql immutable as $$
declare
  v_wht numeric := coalesce(nullif(h->>'wht_rate', '')::numeric, 0);
  v_form text := nullif(h->>'wht_form', '');
begin
  if coalesce(nullif(h->>'tax_type', ''), 'vat_excluded') not in ('vat_included', 'vat_excluded', 'vat_exempt') then
    raise exception 'ประเภทภาษีไม่ถูกต้อง';
  end if;
  if coalesce(nullif(h->>'discount_amount', '')::numeric, 0) < 0 then raise exception 'ส่วนลดต้องไม่ติดลบ'; end if;
  if v_wht < 0 or v_wht > 100 then raise exception 'อัตราหัก ณ ที่จ่ายไม่ถูกต้อง'; end if;
  if v_form is not null and v_form not in ('WHT_3', 'WHT_53') then raise exception 'แบบ ภ.ง.ด. ไม่ถูกต้อง'; end if;
  -- pay_expense writes wht_form as tax_records.tax_type, so it must be known when there is WHT
  if v_wht > 0 and v_form is null then raise exception 'กรุณาเลือกแบบ ภ.ง.ด. ของหัก ณ ที่จ่าย'; end if;
  if coalesce(nullif(h->>'expense_kind', ''), 'general') not in ('general', 'internal') then
    raise exception 'ประเภทค่าใช้จ่ายไม่ถูกต้อง';
  end if;
end;
$$;

create or replace function public.expense_has_active_payment(p_expense_id uuid, p_po_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from payment_transactions pt
    where coalesce(pt.status, 'active') <> 'cancelled'
      and ((pt.document_type = 'EXP' and pt.document_id = p_expense_id)
           or (p_po_id is not null and pt.document_id = p_po_id and pt.document_type in ('PO', 'EXP'))));
$$;

-- replaces the EXP's lines; a blank account_code takes acct_role('default_expense');
-- every account must exist in the COA and be active. Header account_code = first line's (old readers).
create or replace function public.expense_save_items(p_expense_id uuid, p_items jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_default text;
  v_bad text;
begin
  perform sales_doc_check_items(p_items);
  if exists (select 1 from jsonb_array_elements(p_items) e where coalesce(btrim(e->>'account_code'), '') = '') then
    v_default := acct_role_code('default_expense');
  end if;

  select string_agg(distinct x.code, ', ') into v_bad
  from (select coalesce(nullif(btrim(e->>'account_code'), ''), v_default) as code
        from jsonb_array_elements(p_items) e) x
  left join chart_of_accounts a on a.account_code = x.code
  where a.id is null or a.is_active is false
     -- live COA rows may carry only the old lowercase account_type (same fallback as the 011 report views)
     or coalesce(a.account_category, initcap(a.account_type), '') not in ('Expense', 'Asset');
  if v_bad is not null then
    raise exception 'ไม่พบบัญชี บัญชีถูกปิดใช้งาน หรือไม่ใช่หมวดค่าใช้จ่าย/สินทรัพย์: %', v_bad;
  end if;

  delete from expense_items where expense_id = p_expense_id;
  insert into expense_items (expense_id, line_no, item_name, quantity, unit, unit_price, discount_percent, line_total, account_code)
  select p_expense_id, e.ord::int, btrim(e.val->>'item_name'),
         round((e.val->>'quantity')::numeric, 2), nullif(btrim(e.val->>'unit'), ''),
         round(coalesce((e.val->>'unit_price')::numeric, 0), 2), coalesce((e.val->>'discount_percent')::numeric, 0),
         sales_doc_line_total(e.val), coalesce(nullif(btrim(e.val->>'account_code'), ''), v_default)
  from jsonb_array_elements(p_items) with ordinality as e(val, ord);

  update expenses
  set account_code = (select account_code from expense_items where expense_id = p_expense_id order by line_no limit 1)
  where id = p_expense_id;
end;
$$;

-- AP posting of an EXP without PO (pattern of create_tax_receipt). subtotal is split over the line accounts
-- by line_total share, rounded to 2 dp; the largest account (last in order) takes the rounding remainder.
create or replace function public.expense_post_journal(p_expense_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_exp expenses%rowtype;
  v_ap_id uuid := acct_role('ap_trade');
  v_vat_id uuid;
  v_jv_id uuid;
  v_contact uuid;
  v_sub numeric(15,2);
  v_vat numeric(15,2);
  v_total numeric(15,2);
  v_tax_date date;
  v_base numeric;
  v_n int;
  v_i int := 0;
  v_left numeric;
  v_amt numeric;
  r record;
begin
  select * into v_exp from expenses where id = p_expense_id;
  v_sub := round(coalesce(v_exp.subtotal, 0), 2);
  v_vat := round(coalesce(v_exp.vat_amount, 0), 2);
  v_total := round(coalesce(v_exp.total_amount, 0), 2);
  if v_vat > 0 then
    v_vat_id := acct_role('input_vat');
  end if;
  v_contact := coalesce(v_exp.contact_id, v_exp.vendor_id);
  v_tax_date := coalesce(v_exp.tax_invoice_date, v_exp.expense_date);

  select coalesce(sum(line_total), 0), count(distinct account_code) into v_base, v_n
  from expense_items where expense_id = p_expense_id;
  if v_base <= 0 or v_total <= 0 then
    raise exception 'ยอดค่าใช้จ่ายต้องมากกว่า 0';
  end if;

  insert into journal_entries (
    entry_no, entry_date, reference_type, reference_id, project_id,
    description, accounting_status, created_by
  ) values (
    generate_journal_entry_no(v_exp.expense_date, 'JV'), v_exp.expense_date, 'EXP', v_exp.id, v_exp.project_id,
    'ตั้งเจ้าหนี้ค่าใช้จ่าย ' || v_exp.expense_no || coalesce(': ' || nullif(btrim(v_exp.description), ''), ''),
    'รอดำเนินการ', auth.uid()
  ) returning id into v_jv_id;

  v_left := v_sub;
  for r in
    select account_code, sum(line_total) as amt
    from expense_items where expense_id = p_expense_id
    group by account_code
    order by sum(line_total), account_code
  loop
    v_i := v_i + 1;
    v_amt := case when v_i = v_n then v_left else round(v_sub * r.amt / v_base, 2) end;
    v_left := v_left - v_amt;
    if v_amt < 0 then
      raise exception 'ปันส่วนบัญชีค่าใช้จ่ายไม่ได้ (ยอดติดลบ) %', v_exp.expense_no;
    end if;
    if v_amt > 0 then
      insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
      values (v_jv_id, (select id from chart_of_accounts where account_code = r.account_code), v_contact, v_amt, 0,
              'ค่าใช้จ่าย - ' || v_exp.expense_no);
    end if;
  end loop;

  if v_vat > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_vat_id, v_contact, v_vat, 0, 'ภาษีซื้อ - ' || v_exp.expense_no);

    insert into tax_records (
      tax_type, tax_month, tax_year, document_date, document_no, vendor_tax_invoice_no,
      contact_id, project_id, base_amount, vat_amount, status, journal_entry_id
    ) values (
      'INPUT_VAT', extract(month from v_tax_date)::int, extract(year from v_tax_date)::int,
      v_tax_date, v_exp.expense_no, coalesce(v_exp.vendor_tax_invoice_no, v_exp.expense_no),
      v_contact, v_exp.project_id, v_sub, v_vat, 'รอยื่นภาษี', v_jv_id
    );
  end if;

  insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
  values (v_jv_id, v_ap_id, v_contact, 0, v_total, 'ตั้งเจ้าหนี้ - ' || v_exp.expense_no);

  if (select sum(debit) - sum(credit) from journal_entry_lines where journal_entry_id = v_jv_id) <> 0 then
    raise exception 'สมุดรายวันไม่ดุล: %', v_exp.expense_no;
  end if;

  update expenses set journal_entry_id = v_jv_id, accounting_status = 'รอดำเนินการ' where id = p_expense_id;
  return v_jv_id;
end;
$$;

-- ------------------------------------------------------------------------------
-- create_expense: header + items in one transaction. Amounts are recomputed from p_items.
-- PO-linked: total must equal the PO total (spec decision 5), no JV / tax record.
-- ------------------------------------------------------------------------------
create or replace function public.create_expense(p_header jsonb, p_items jsonb)
returns public.expenses
language plpgsql security definer set search_path = public as $$
declare
  h jsonb := coalesce(p_header, '{}'::jsonb);
  v_exp expenses%rowtype;
  v_po purchase_orders%rowtype;
  v_po_id uuid := nullif(h->>'po_id', '')::uuid;
  v_date date := coalesce(nullif(h->>'expense_date', '')::date, current_date);
  v_tax_type text := coalesce(nullif(h->>'tax_type', ''), 'vat_excluded');
  v_vat_rate numeric := coalesce(nullif(h->>'vat_rate', '')::numeric, 7);
  v_discount numeric := coalesce(nullif(h->>'discount_amount', '')::numeric, 0);
  v_wht_rate numeric := coalesce(nullif(h->>'wht_rate', '')::numeric, 0);
  v_po_total numeric;
  v_no text;
  v_sub numeric; v_vat numeric; v_total numeric; v_wht numeric;
begin
  perform expense_check_role(v_po_id is not null);
  perform expense_check_header(h);
  perform sales_doc_check_items(p_items);

  select t.subtotal, t.vat_amount, t.total_amount, t.wht_amount into v_sub, v_vat, v_total, v_wht
  from sales_doc_totals(p_items, v_tax_type, v_vat_rate, v_discount, v_wht_rate) t;
  if v_total <= 0 then raise exception 'ยอดค่าใช้จ่ายต้องมากกว่า 0'; end if;

  if v_po_id is not null then
    -- lock the PO so two concurrent creates for it are serialised before the duplicate check
    select * into v_po from purchase_orders where id = v_po_id for update;
    if not found then raise exception 'ไม่พบใบสั่งซื้อ (PO)'; end if;
    if v_po.status = 'cancelled' then raise exception 'PO ถูกยกเลิกแล้ว สร้างค่าใช้จ่ายไม่ได้'; end if;
    if exists (select 1 from expenses where po_id = v_po_id and status <> 'ยกเลิก') then
      raise exception 'PO นี้มีใบค่าใช้จ่ายแล้ว';
    end if;
    v_po_total := round(coalesce(nullif(v_po.grand_total, 0), v_po.total_amount, 0), 2);
    if abs(v_total - v_po_total) > 0.01 then
      raise exception 'ยอดรวมค่าใช้จ่าย (%) ต้องเท่ากับยอด PO (%)', v_total, v_po_total;
    end if;
    -- parties come from the PO, never from the client (purchase_orders has no contact_id)
    h := h || jsonb_build_object('vendor_id', v_po.vendor_id, 'contact_id', null,
                                 'project_id', v_po.project_id, 'quotation_id', v_po.quotation_id);
  end if;

  -- old ExpenseFormModal numbers are EXP + YYYYMM + random 4 digits: skip any number already taken
  loop
    v_no := next_monthly_doc_no('EXP', v_date);
    exit when not exists (select 1 from expenses where expense_no = v_no);
  end loop;

  insert into expenses (
    expense_no, expense_date, due_date, vendor_id, contact_id, project_id, quotation_id, po_id, reference_no,
    tax_type, vat_rate, discount_amount, wht_rate, wht_form, vendor_tax_invoice_no, tax_invoice_date,
    expense_category, description, internal_note, attachment_keys, evidence_keys, expense_kind,
    subtotal, vat_amount, wht_amount, total_amount,
    status, accounting_status, is_legacy, created_by
  ) values (
    v_no, v_date, nullif(h->>'due_date', '')::date,
    nullif(h->>'vendor_id', '')::uuid, nullif(h->>'contact_id', '')::uuid, nullif(h->>'project_id', '')::uuid,
    nullif(h->>'quotation_id', '')::uuid, v_po_id, nullif(btrim(h->>'reference_no'), ''),
    v_tax_type, case when v_tax_type = 'vat_exempt' then 0 else v_vat_rate end, v_discount, v_wht_rate,
    nullif(h->>'wht_form', ''), nullif(btrim(h->>'vendor_tax_invoice_no'), ''), nullif(h->>'tax_invoice_date', '')::date,
    coalesce(nullif(btrim(h->>'expense_category'), ''), 'งานก่อสร้างและดำเนินงาน'),
    coalesce(nullif(btrim(h->>'description'), ''), btrim(p_items->0->>'item_name')),
    nullif(h->>'internal_note', ''),
    case when jsonb_typeof(h->'attachment_keys') = 'array' then h->'attachment_keys' else '[]'::jsonb end,
    case when jsonb_typeof(h->'evidence_keys') = 'array' then h->'evidence_keys' else '[]'::jsonb end,
    coalesce(nullif(h->>'expense_kind', ''), 'general'),
    v_sub, v_vat, v_wht, v_total,
    'รอดำเนินการ', 'รอดำเนินการ', false, auth.uid()
  ) returning * into v_exp;

  perform expense_save_items(v_exp.id, p_items);
  if v_po_id is null then
    perform expense_post_journal(v_exp.id);
  end if;

  select * into v_exp from expenses where id = v_exp.id;
  return v_exp;
end;
$$;

-- ------------------------------------------------------------------------------
-- update_expense: only while nothing is paid and the doc is not legacy/cancelled. po_id never changes.
-- The old JV is voided (pending -> 'ยกเลิก', approved -> reversing JV) and a new one is posted.
-- ------------------------------------------------------------------------------
create or replace function public.update_expense(p_id uuid, p_header jsonb, p_items jsonb)
returns public.expenses
language plpgsql security definer set search_path = public as $$
declare
  h jsonb := coalesce(p_header, '{}'::jsonb);
  v_exp expenses%rowtype;
  v_date date;
  v_tax_type text := coalesce(nullif(h->>'tax_type', ''), 'vat_excluded');
  v_vat_rate numeric := coalesce(nullif(h->>'vat_rate', '')::numeric, 7);
  v_discount numeric := coalesce(nullif(h->>'discount_amount', '')::numeric, 0);
  v_wht_rate numeric := coalesce(nullif(h->>'wht_rate', '')::numeric, 0);
  v_po_total numeric;
  v_sub numeric; v_vat numeric; v_total numeric; v_wht numeric;
begin
  select * into v_exp from expenses where id = p_id for update;
  if not found then raise exception 'ไม่พบใบค่าใช้จ่าย'; end if;
  v_date := coalesce(nullif(h->>'expense_date', '')::date, v_exp.expense_date);
  perform expense_check_role(v_exp.po_id is not null);
  if v_exp.status = 'ยกเลิก' then raise exception 'ใบค่าใช้จ่ายถูกยกเลิกแล้ว'; end if;
  if v_exp.is_legacy then raise exception 'เอกสารค่าใช้จ่ายเดิมแก้ไขผ่านหน้านี้ไม่ได้'; end if;
  if h ? 'po_id' and nullif(h->>'po_id', '')::uuid is distinct from v_exp.po_id then
    raise exception 'เปลี่ยน PO ของใบค่าใช้จ่ายไม่ได้';
  end if;
  -- old ExpenseFormModal rows (not legacy, no linked AP JV): their client JV would stay live next to a new one
  if v_exp.po_id is null and v_exp.journal_entry_id is null then
    raise exception 'EXP นี้ยังไม่ได้ตั้งเจ้าหนี้ แก้ไขผ่านหน้านี้ไม่ได้';
  end if;
  if expense_has_active_payment(v_exp.id, v_exp.po_id) then
    raise exception 'มีการชำระเงินแล้ว ต้องยกเลิกการชำระเงินก่อนแก้ไข';
  end if;
  if exists (select 1 from tax_records where journal_entry_id = v_exp.journal_entry_id and status = 'ยื่นภาษีแล้ว') then
    raise exception 'ภาษีซื้อของเอกสารนี้ยื่นแล้ว แก้ไขไม่ได้';
  end if;
  perform expense_check_header(h);
  perform sales_doc_check_items(p_items);

  select t.subtotal, t.vat_amount, t.total_amount, t.wht_amount into v_sub, v_vat, v_total, v_wht
  from sales_doc_totals(p_items, v_tax_type, v_vat_rate, v_discount, v_wht_rate) t;
  if v_total <= 0 then raise exception 'ยอดค่าใช้จ่ายต้องมากกว่า 0'; end if;

  if v_exp.po_id is not null then
    -- PO-linked (spec decision 5): parties, lines and amounts are the PO's; only account / WHT / notes / files change
    if (h ? 'vendor_id' and nullif(h->>'vendor_id', '')::uuid is distinct from v_exp.vendor_id)
       or (h ? 'contact_id' and nullif(h->>'contact_id', '')::uuid is distinct from v_exp.contact_id)
       or (h ? 'project_id' and nullif(h->>'project_id', '')::uuid is distinct from v_exp.project_id)
       or (h ? 'quotation_id' and nullif(h->>'quotation_id', '')::uuid is distinct from v_exp.quotation_id) then
      raise exception 'เปลี่ยนผู้จำหน่าย/โปรเจค/ใบเสนอราคาของ EXP ที่ผูก PO ไม่ได้';
    end if;
    if v_sub <> v_exp.subtotal or v_vat <> v_exp.vat_amount or v_total <> v_exp.total_amount
       or exists (
         select 1
         from (select e.ord::int as line_no, btrim(e.val->>'item_name') as n, round((e.val->>'quantity')::numeric, 2) as q,
                      round(coalesce((e.val->>'unit_price')::numeric, 0), 2) as p,
                      coalesce((e.val->>'discount_percent')::numeric, 0) as d
               from jsonb_array_elements(p_items) with ordinality as e(val, ord)) x
         full join (select line_no, item_name as n, quantity as q, unit_price as p, discount_percent as d
                    from expense_items where expense_id = p_id) y using (line_no)
         where x.n is distinct from y.n or x.q is distinct from y.q or x.p is distinct from y.p or x.d is distinct from y.d) then
      raise exception 'รายการและยอดของ EXP ที่ผูก PO แก้ไม่ได้ (แก้ที่ PO)';
    end if;
    h := h || jsonb_build_object('vendor_id', v_exp.vendor_id, 'contact_id', v_exp.contact_id,
                                 'project_id', v_exp.project_id, 'quotation_id', v_exp.quotation_id);

    select round(coalesce(nullif(grand_total, 0), total_amount, 0), 2) into v_po_total
    from purchase_orders where id = v_exp.po_id;
    if abs(v_total - coalesce(v_po_total, 0)) > 0.01 then
      raise exception 'ยอดรวมค่าใช้จ่าย (%) ต้องเท่ากับยอด PO (%)', v_total, v_po_total;
    end if;
  end if;

  update expenses set
    expense_date = v_date,
    due_date = nullif(h->>'due_date', '')::date,
    vendor_id = nullif(h->>'vendor_id', '')::uuid,
    contact_id = nullif(h->>'contact_id', '')::uuid,
    project_id = nullif(h->>'project_id', '')::uuid,
    quotation_id = nullif(h->>'quotation_id', '')::uuid,
    reference_no = nullif(btrim(h->>'reference_no'), ''),
    tax_type = v_tax_type,
    vat_rate = case when v_tax_type = 'vat_exempt' then 0 else v_vat_rate end,
    discount_amount = v_discount,
    wht_rate = v_wht_rate,
    wht_form = nullif(h->>'wht_form', ''),
    vendor_tax_invoice_no = nullif(btrim(h->>'vendor_tax_invoice_no'), ''),
    tax_invoice_date = nullif(h->>'tax_invoice_date', '')::date,
    expense_category = coalesce(nullif(btrim(h->>'expense_category'), ''), 'งานก่อสร้างและดำเนินงาน'),
    description = coalesce(nullif(btrim(h->>'description'), ''), btrim(p_items->0->>'item_name')),
    internal_note = nullif(h->>'internal_note', ''),
    attachment_keys = case when jsonb_typeof(h->'attachment_keys') = 'array' then h->'attachment_keys' else '[]'::jsonb end,
    evidence_keys = case when jsonb_typeof(h->'evidence_keys') = 'array' then h->'evidence_keys' else '[]'::jsonb end,
    expense_kind = coalesce(nullif(h->>'expense_kind', ''), 'general'),
    subtotal = v_sub, vat_amount = v_vat, wht_amount = v_wht, total_amount = v_total,
    updated_at = now()
  where id = p_id;

  perform expense_save_items(p_id, p_items);

  if v_exp.journal_entry_id is not null then
    perform sales_billing_void_journal(v_exp.journal_entry_id, null);
    update expenses set journal_entry_id = null where id = p_id;
  end if;
  if v_exp.po_id is null then
    perform expense_post_journal(p_id);
  end if;

  select * into v_exp from expenses where id = p_id;
  return v_exp;
end;
$$;

-- ------------------------------------------------------------------------------
-- cancel_expense (spec decision 7). Without PO: every payment must be cancelled first, then the AP JV is
-- voided. With PO: cancelled at once, accounting untouched (payments stay on the PO); a new EXP may then
-- be created from the PO. Legacy rows are refused: their JV was posted by the old client code and is not
-- linked by journal_entry_id, so cancelling here would leave it live.
-- ------------------------------------------------------------------------------
create or replace function public.cancel_expense(p_id uuid, p_reason text)
returns public.expenses
language plpgsql security definer set search_path = public as $$
declare
  v_exp expenses%rowtype;
begin
  if coalesce(btrim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลการยกเลิก'; end if;
  select * into v_exp from expenses where id = p_id for update;
  if not found then raise exception 'ไม่พบใบค่าใช้จ่าย'; end if;
  perform expense_check_role(v_exp.po_id is not null);
  if v_exp.status = 'ยกเลิก' then raise exception 'ใบค่าใช้จ่ายถูกยกเลิกแล้ว'; end if;
  if v_exp.is_legacy then raise exception 'เอกสารค่าใช้จ่ายเดิมยกเลิกผ่านหน้านี้ไม่ได้'; end if;

  if v_exp.po_id is null then
    -- same rule as pay_expense (059): no linked AP JV = old ExpenseFormModal row, its client JV would stay live
    if v_exp.journal_entry_id is null then
      raise exception 'EXP นี้ยังไม่ได้ตั้งเจ้าหนี้ ยกเลิกผ่านหน้านี้ไม่ได้';
    end if;
    if expense_has_active_payment(v_exp.id, null) then
      raise exception 'ต้องยกเลิกการชำระเงินทุกรายการก่อน';
    end if;
    if exists (select 1 from tax_records where journal_entry_id = v_exp.journal_entry_id and status = 'ยื่นภาษีแล้ว') then
      raise exception 'ภาษีซื้อของเอกสารนี้ยื่นแล้ว ยกเลิกไม่ได้';
    end if;
    perform sales_billing_void_journal(v_exp.journal_entry_id, null);
  end if;

  update expenses
  set status = 'ยกเลิก', accounting_status = 'ยกเลิก', cancelled_at = now(), cancel_reason = btrim(p_reason), updated_at = now()
  where id = p_id
  returning * into v_exp;
  return v_exp;
end;
$$;

-- ------------------------------------------------------------------------------
-- Grants: RPCs to authenticated only; helpers to nobody (owner-only)
-- ------------------------------------------------------------------------------
revoke all on function public.expense_check_role(boolean) from public, anon, authenticated, service_role;
revoke all on function public.expense_check_header(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.expense_has_active_payment(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.expense_save_items(uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.expense_post_journal(uuid) from public, anon, authenticated, service_role;
revoke all on function public.create_expense(jsonb, jsonb) from public, anon, service_role;
revoke all on function public.update_expense(uuid, jsonb, jsonb) from public, anon, service_role;
revoke all on function public.cancel_expense(uuid, text) from public, anon, service_role;
grant execute on function public.create_expense(jsonb, jsonb) to authenticated;
grant execute on function public.update_expense(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.cancel_expense(uuid, text) to authenticated;

-- ------------------------------------------------------------------------------
-- Old trigger trg_expense_accounting (003): posts a JV when status becomes 'อนุมัติแล้ว'. A PO-linked EXP must
-- never post (the PO/GRN own the cost). Guarded with a WHEN clause so on_expense_accounting() stays untouched;
-- only recreated where the trigger exists (dev_schema.sql shows neither trigger nor function on the live DB).
-- ------------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_trigger
             where tgname = 'trg_expense_accounting' and tgrelid = 'public.expenses'::regclass and not tgisinternal) then
    drop trigger trg_expense_accounting on public.expenses;
    create trigger trg_expense_accounting
      after insert or update of status on public.expenses
      for each row when (new.po_id is null) execute function public.on_expense_accounting();
  end if;
end $$;

-- ------------------------------------------------------------------------------
-- RLS review (manual, NOT run by this migration).
-- dev_schema.sql shows old permissive policies still live next to the role policies from 048:
--   expenses: read_expenses (FOR SELECT USING (true)), write_expenses (ALL USING (true) WITH CHECK (true));
--   payment_transactions: payment_transactions_allow_all (ALL USING (true)). None has a TO clause, so they apply
--   to every role incl. anon. Policies are OR-ed, so the role policies (048) and expenses_purchasing_read above
--   restrict nothing while these exist. Not dropped here because old pages may rely on them; review first:
--
--   select tablename, policyname, cmd, roles, qual
--   from pg_policies
--   where schemaname = 'public' and tablename in ('expenses', 'expense_items', 'payment_transactions')
--   order by tablename, policyname;
--
-- Recommended once the old pages are checked (as admin/accounting/management/purchasing):
--   drop policy if exists read_expenses on public.expenses;
--   drop policy if exists write_expenses on public.expenses;
--   drop policy if exists payment_transactions_allow_all on public.payment_transactions;
-- ------------------------------------------------------------------------------

notify pgrst, 'reload schema';
