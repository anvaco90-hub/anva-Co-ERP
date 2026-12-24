-- 208: two corrections to the posted-figures guard of 207.
-- 1. It compared the period with the purchase date when that is older than the start date, so an asset bought in December and
--    used from January was locked by the December posting, which has nothing for it. The page (assetPostings) uses the start
--    date, and the purchase date only when there is no start date. Now both do.
-- 2. An asset disposed with a journal but never part of a posting could still get a new life, salvage, start date or opening
--    amount (205 locks only status, cost and accounts). The journal kept the old amounts, the report showed new ones.
-- Run in the SQL Editor as one script, after 207. Re-running is safe.
-- Rollback: run 207 again.
begin;

create or replace function public.company_assets_posted_figures_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_no text;
begin
  if current_user <> 'authenticated' then return new; end if;
  if (coalesce(new.purchase_cost, 0), coalesce(new.salvage_value, 1), coalesce(new.useful_life_years, 5),
      coalesce(new.depreciate_enabled, true), coalesce(new.start_use_date, new.purchase_date),
      coalesce(new.brought_forward_depreciation, 0),
      case when new.brought_forward_depreciation > 0 then new.brought_forward_date end,
      coalesce(new.asset_account_code, '1520-01'), coalesce(new.depreciation_account_code, '5240-01'),
      coalesce(new.accum_depr_account_code, '1590-01'))
     is not distinct from
     (coalesce(old.purchase_cost, 0), coalesce(old.salvage_value, 1), coalesce(old.useful_life_years, 5),
      coalesce(old.depreciate_enabled, true), coalesce(old.start_use_date, old.purchase_date),
      coalesce(old.brought_forward_depreciation, 0),
      case when old.brought_forward_depreciation > 0 then old.brought_forward_date end,
      coalesce(old.asset_account_code, '1520-01'), coalesce(old.depreciation_account_code, '5240-01'),
      coalesce(old.accum_depr_account_code, '1590-01')) then
    return new;
  end if;
  if old.disposal_journal_entry_id is not null then
    raise exception 'สินทรัพย์ % จำหน่ายและลงบัญชีแล้ว ให้ยกเลิกการจำหน่ายก่อนแก้ตัวเลขที่ใช้คิดค่าเสื่อม', old.asset_code;
  end if;
  -- same rule as assetPostings() in assetManagementUtils.js, also with the new start date
  select posting_no into v_no from asset_depreciation_postings
   where status is distinct from 'cancelled' and created_at >= old.created_at
     and period_end >= coalesce(least(coalesce(old.start_use_date, old.purchase_date), coalesce(new.start_use_date, new.purchase_date)), period_end)
   order by period_end desc limit 1;
  if v_no is not null then
    raise exception 'สินทรัพย์ % ลงค่าเสื่อมราคาแล้ว (งวด %) แก้ราคาทุน มูลค่าซาก อายุใช้งาน วันเริ่มใช้ ยอดยกมา หรือบัญชีไม่ได้ ให้ยกเลิกงวดค่าเสื่อมก่อน', old.asset_code, v_no;
  end if;
  return new;
end $$;
revoke all on function public.company_assets_posted_figures_guard() from public, anon;

commit;

notify pgrst, 'reload schema';
