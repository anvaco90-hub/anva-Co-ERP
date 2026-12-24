-- 205: disposing of a fixed asset posts its journal. Before, only the status changed: cost and accumulated depreciation
-- stayed in the ledger for ever and no gain or loss was booked.
--   dispose_asset: one approved journal (reference_type 'ADJ', reference_id = the asset) and the status, together:
--     Dr depreciation expense  / Cr accumulated depreciation   not yet posted, up to the disposal date
--     Dr accumulated depreciation, Dr money received, Dr loss (or Cr gain) / Cr asset cost
--   The money, gain and loss accounts are chosen by the user on every disposal.
--   The two depreciation amounts come from the page (the straight-line rule lives in assetManagementUtils.js, as for the
--   monthly posting). The function refuses them when the postings or the cost changed after the page was loaded.
--   cancel_asset_disposal: reverses that journal (as 163 does) and puts the asset back in use.
-- Guards: API sessions cannot set 'disposed' or the disposal columns directly, nor change status, cost or accounts of an
-- asset with a disposal journal; such an asset cannot be deleted; a depreciation period used by a disposal cannot be
-- cancelled first. Assets disposed before 205 have no journal: they can still be put back in use and disposed again.
-- shortcut: output VAT on the sale is not booked here (it needs a tax invoice and a tax record); issue it from the sales
--   module or by manual journal.
-- shortcut: cancelling the purchase expense of an asset that was disposed with a journal does not cancel the disposal;
--   cancel the disposal first.
-- Run in the SQL Editor as one script, before deploying the page. Re-running is safe.
-- Rollback: drop the two triggers and four functions below; the columns can stay.
begin;

alter table public.company_assets
  add column if not exists disposal_date date,
  add column if not exists disposal_journal_entry_id uuid references public.journal_entries(id);

create or replace function public.dispose_asset(
  p_asset_id uuid,
  p_date date,
  p_cost numeric,
  p_accumulated numeric,
  p_depreciation numeric,
  p_posting_count integer,
  p_proceeds numeric default 0,
  p_proceeds_account_id uuid default null,
  p_result_account_id uuid default null
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_asset company_assets%rowtype;
  v_cost numeric(15,2);
  v_acc numeric(15,2) := round(coalesce(p_accumulated, 0), 2);
  v_dep numeric(15,2) := round(coalesce(p_depreciation, 0), 2);
  v_proceeds numeric(15,2) := round(coalesce(p_proceeds, 0), 2);
  v_result numeric(15,2);
  v_asset_acc uuid;
  v_dep_acc uuid;
  v_accum_acc uuid;
  v_last_end date;
  v_count int;
  v_jv uuid;
  v_no text;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์ลงบัญชี' using errcode = '42501';
  end if;

  select * into v_asset from company_assets where id = p_asset_id for update;
  if not found then raise exception 'ไม่พบสินทรัพย์'; end if;
  if v_asset.status = 'disposed' then raise exception 'สินทรัพย์ % จำหน่ายไปแล้ว', v_asset.asset_code; end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Bangkok')::date then
    raise exception 'วันที่จำหน่ายต้องไม่เกินวันนี้';
  end if;
  if p_date < coalesce(v_asset.start_use_date, v_asset.purchase_date, p_date)
     or p_date < coalesce(v_asset.brought_forward_date, p_date) then
    raise exception 'วันที่จำหน่ายอยู่ก่อนวันเริ่มใช้งานหรือวันที่ยกยอดค่าเสื่อม';
  end if;

  -- no posting may slip in between this check and the journal
  lock table asset_depreciation_postings in share mode;
  select count(*), max(period_end) into v_count, v_last_end
    from asset_depreciation_postings where status is distinct from 'cancelled';
  v_cost := round(coalesce(v_asset.purchase_cost, 0), 2);
  if v_count is distinct from p_posting_count or v_cost is distinct from round(p_cost, 2) then
    raise exception 'ข้อมูลสินทรัพย์หรืองวดค่าเสื่อมเปลี่ยนไปแล้ว ยังไม่ได้บันทึก กรุณาโหลดหน้านี้ใหม่';
  end if;
  if v_last_end is not null and p_date < v_last_end then
    raise exception 'บันทึกค่าเสื่อมราคาถึง % แล้ว เลือกวันที่จำหน่ายตั้งแต่วันนั้น หรือยกเลิกงวดค่าเสื่อมก่อน', to_char(v_last_end, 'DD/MM/YYYY');
  end if;
  if v_cost <= 0 then raise exception 'สินทรัพย์ % ไม่มีราคาทุน', v_asset.asset_code; end if;
  if v_acc < 0 or v_dep < 0 or v_proceeds < 0 or v_acc + v_dep > v_cost then
    raise exception 'ยอดค่าเสื่อมสะสมหรือราคาขายไม่ถูกต้อง';
  end if;

  select id into v_asset_acc from chart_of_accounts where account_code = coalesce(v_asset.asset_account_code, '1520-01') and coalesce(is_active, true);
  select id into v_dep_acc from chart_of_accounts where account_code = coalesce(v_asset.depreciation_account_code, '5240-01') and coalesce(is_active, true);
  select id into v_accum_acc from chart_of_accounts where account_code = coalesce(v_asset.accum_depr_account_code, '1590-01') and coalesce(is_active, true);
  if v_asset_acc is null or v_dep_acc is null or v_accum_acc is null then
    raise exception 'ไม่พบบัญชีของสินทรัพย์ (% / % / %) ในผังบัญชี', v_asset.asset_account_code, v_asset.depreciation_account_code, v_asset.accum_depr_account_code;
  end if;
  if v_proceeds > 0 and not exists (select 1 from chart_of_accounts
       where id = p_proceeds_account_id and account_category = 'Asset' and coalesce(is_active, true)) then
    raise exception 'กรุณาเลือกบัญชีรับเงิน (หมวดสินทรัพย์)';
  end if;
  v_result := v_proceeds - (v_cost - v_acc - v_dep);
  if v_result <> 0 and not exists (select 1 from chart_of_accounts
       where id = p_result_account_id and coalesce(is_active, true)
         and account_category = case when v_result > 0 then 'Revenue' else 'Expense' end) then
    raise exception 'กรุณาเลือกบัญชี%', case when v_result > 0 then 'กำไรจากการจำหน่าย (หมวดรายได้)' else 'ขาดทุนจากการจำหน่าย (หมวดค่าใช้จ่าย)' end;
  end if;

  v_no := generate_journal_entry_no(p_date, 'JV');
  insert into journal_entries (entry_no, entry_date, source_module, reference_type, reference_id, description, accounting_status, created_by)
  values (v_no, p_date, 'manual', 'ADJ', p_asset_id, 'จำหน่ายสินทรัพย์ ' || v_asset.asset_code || ' ' || v_asset.asset_name, 'รอดำเนินการ', auth.uid())
  returning id into v_jv;

  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
  select v_jv, l.account_id, l.debit, l.credit, l.note || ' - ' || v_asset.asset_code
  from (values
    (1, v_dep_acc, v_dep, 0::numeric, 'ค่าเสื่อมราคาถึงวันจำหน่าย'),
    (2, v_accum_acc, 0, v_dep, 'ค่าเสื่อมราคาสะสมถึงวันจำหน่าย'),
    (3, v_accum_acc, v_acc + v_dep, 0, 'ตัดค่าเสื่อมราคาสะสม'),
    (4, p_proceeds_account_id, v_proceeds, 0, 'เงินรับจากการจำหน่าย'),
    (5, p_result_account_id, greatest(-v_result, 0), 0, 'ขาดทุนจากการจำหน่าย'),
    (6, p_result_account_id, 0, greatest(v_result, 0), 'กำไรจากการจำหน่าย'),
    (7, v_asset_acc, 0, v_cost, 'ตัดราคาทุนสินทรัพย์')
  ) as l(ord, account_id, debit, credit, note)
  where l.debit > 0 or l.credit > 0
  order by l.ord;

  update journal_entries set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now() where id = v_jv;
  update company_assets set status = 'disposed', disposal_date = p_date, disposal_journal_entry_id = v_jv where id = p_asset_id;
  return v_no;
end $$;

create or replace function public.cancel_asset_disposal(p_asset_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_asset company_assets%rowtype;
  v_orig journal_entries%rowtype;
  v_rev uuid;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์ลงบัญชี' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลการยกเลิก'; end if;

  select * into v_asset from company_assets where id = p_asset_id for update;
  if not found then raise exception 'ไม่พบสินทรัพย์'; end if;
  if v_asset.disposal_journal_entry_id is null then
    raise exception 'สินทรัพย์ % ไม่มีรายการบัญชีการจำหน่ายให้ยกเลิก', v_asset.asset_code;
  end if;
  select * into v_orig from journal_entries where id = v_asset.disposal_journal_entry_id for update;

  -- a period posted after the disposal left this asset out: putting it back would lose that depreciation
  if exists (select 1 from asset_depreciation_postings
              where status is distinct from 'cancelled' and created_at > v_orig.created_at) then
    raise exception 'มีการบันทึกค่าเสื่อมราคาหลังการจำหน่ายนี้ ให้ยกเลิกงวดค่าเสื่อมนั้นก่อน';
  end if;

  perform sales_billing_void_journal(v_orig.id, null);
  select id into v_rev from journal_entries
   where reference_type = v_orig.reference_type and reference_id = p_asset_id
     and accounting_status = 'รอดำเนินการ' and description = 'กลับรายการ ' || v_orig.description
   order by created_at desc, entry_no desc limit 1;
  if v_rev is null then raise exception 'ยกเลิกการจำหน่ายไม่สำเร็จ: ไม่พบรายการกลับบัญชีของ %', v_orig.entry_no; end if;
  update journal_entries
     set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now(), source_key = 'REV:' || v_orig.id
   where id = v_rev;

  update company_assets set status = 'in_use', disposal_date = null, disposal_journal_entry_id = null where id = p_asset_id;
  perform public.audit_note('company_assets', p_asset_id, 'CANCEL', v_asset.asset_code, trim(p_reason));
end $$;

create or replace function public.company_assets_disposal_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    if old.disposal_journal_entry_id is not null then
      raise exception 'สินทรัพย์ % มีรายการบัญชีการจำหน่ายแล้ว ลบไม่ได้ ให้ยกเลิกการจำหน่ายก่อน', old.asset_code;
    end if;
    return old;
  end if;
  if current_user <> 'authenticated' then return new; end if; -- the functions above, and 096 on expense cancel
  if tg_op = 'INSERT' then
    if new.disposal_journal_entry_id is not null or new.disposal_date is not null then
      raise exception 'บันทึกการจำหน่ายได้จากปุ่มจำหน่ายสินทรัพย์เท่านั้น';
    end if;
    return new;
  end if;
  if (new.disposal_date, new.disposal_journal_entry_id) is distinct from (old.disposal_date, old.disposal_journal_entry_id)
     or (new.status = 'disposed' and old.status is distinct from 'disposed') then
    raise exception 'บันทึกการจำหน่ายได้จากปุ่มจำหน่ายสินทรัพย์เท่านั้น';
  end if;
  if old.disposal_journal_entry_id is not null
     and (new.status, new.purchase_cost, new.asset_account_code, new.depreciation_account_code, new.accum_depr_account_code)
         is distinct from
         (old.status, old.purchase_cost, old.asset_account_code, old.depreciation_account_code, old.accum_depr_account_code) then
    raise exception 'สินทรัพย์ % จำหน่ายและลงบัญชีแล้ว ให้ยกเลิกการจำหน่ายก่อนแก้สถานะ ราคาทุน หรือบัญชี', old.asset_code;
  end if;
  return new;
end $$;

drop trigger if exists trg_company_assets_disposal_guard on public.company_assets;
create trigger trg_company_assets_disposal_guard before insert or update or delete on public.company_assets
  for each row execute function public.company_assets_disposal_guard();

create or replace function public.depreciation_cancel_disposal_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
begin
  select a.asset_code into v_code
    from company_assets a join journal_entries j on j.id = a.disposal_journal_entry_id
   where j.created_at > old.created_at and a.created_at <= old.created_at
   limit 1;
  if v_code is not null then
    raise exception 'ยกเลิกงวดค่าเสื่อมไม่ได้ เพราะใช้คำนวณการจำหน่ายสินทรัพย์ % แล้ว ให้ยกเลิกการจำหน่ายก่อน', v_code;
  end if;
  return new;
end $$;

drop trigger if exists trg_depreciation_cancel_disposal_guard on public.asset_depreciation_postings;
create trigger trg_depreciation_cancel_disposal_guard before update of status on public.asset_depreciation_postings
  for each row when (new.status = 'cancelled' and old.status is distinct from 'cancelled')
  execute function public.depreciation_cancel_disposal_guard();

revoke all on function public.dispose_asset(uuid, date, numeric, numeric, numeric, integer, numeric, uuid, uuid) from public, anon;
revoke all on function public.cancel_asset_disposal(uuid, text) from public, anon;
revoke all on function public.company_assets_disposal_guard() from public, anon;
revoke all on function public.depreciation_cancel_disposal_guard() from public, anon;
grant execute on function public.dispose_asset(uuid, date, numeric, numeric, numeric, integer, numeric, uuid, uuid) to authenticated, service_role;
grant execute on function public.cancel_asset_disposal(uuid, text) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
