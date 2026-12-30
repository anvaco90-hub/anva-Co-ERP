-- 207: figures of an asset that already has posted depreciation cannot be edited.
-- Postings keep one total for all assets, so a disposal (205) works out this asset's posted share from its cost, salvage,
-- life, dates and opening amount. Editing any of them after a posting (the HR form did not lock the cost, the accounting
-- form locked only cost and start date) made the disposal journal write off the wrong amounts, silently. The account
-- codes are locked for the same reason: the write-off must hit the accounts the depreciation was posted to.
-- To correct a figure: cancel the depreciation periods, edit, post again. Name, category, holder, status, notes, image
-- stay editable. Only API sessions are checked, as in 205. Assets edited after a posting before 207 are not repaired.
-- Run in the SQL Editor as one script, after 205. Re-running is safe.
-- Rollback: drop trigger trg_company_assets_posted_figures on public.company_assets;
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
  -- same rule as assetPostings() in assetManagementUtils.js, also with the new start date
  select posting_no into v_no from asset_depreciation_postings
   where status is distinct from 'cancelled' and created_at >= old.created_at
     and period_end >= coalesce(least(old.start_use_date, new.start_use_date, old.purchase_date, new.purchase_date), period_end)
   order by period_end desc limit 1;
  if v_no is not null then
    raise exception 'สินทรัพย์ % ลงค่าเสื่อมราคาแล้ว (งวด %) แก้ราคาทุน มูลค่าซาก อายุใช้งาน วันเริ่มใช้ ยอดยกมา หรือบัญชีไม่ได้ ให้ยกเลิกงวดค่าเสื่อมก่อน', old.asset_code, v_no;
  end if;
  return new;
end $$;
revoke all on function public.company_assets_posted_figures_guard() from public, anon;

drop trigger if exists trg_company_assets_posted_figures on public.company_assets;
create trigger trg_company_assets_posted_figures before update on public.company_assets
  for each row execute function public.company_assets_posted_figures_guard();

commit;

notify pgrst, 'reload schema';
