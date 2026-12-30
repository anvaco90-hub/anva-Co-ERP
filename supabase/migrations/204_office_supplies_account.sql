-- 204: office stock issues (issue_target 'office') were booked to 5230-01, the utilities account, by literal code.
-- They now use the account role 'office_supplies_expense': 5270-01 to start with, changed any time in the accounting
-- settings page (บัญชีและภาษี > ตั้งค่าบัญชี). New approvals only; journals already posted are not moved.
-- If 5270-01 is missing or inactive the role is not created and an office issue is refused until accounting sets one
-- (before, it fell back silently to 5110-01, project material cost). Project issues are unchanged.
-- _finalize_stock_issue_posting is patched in place (174, 175 and 180 patched it too), marker office-account-204.
-- Re-running is safe and keeps an account chosen in the settings page.
-- Rollback: replace the marked statement by
--   SELECT id INTO v_cost_acc_id FROM public.chart_of_accounts WHERE account_code = '5230-01' LIMIT 1;
begin;

insert into public.accounting_account_roles (role_key, label, account_id, required_category)
select 'office_supplies_expense', 'วัสดุใช้สำนักงาน (เบิกจากสโตร์)', a.id, 'Expense'
from public.chart_of_accounts a
where a.account_code = '5270-01' and a.account_category = 'Expense' and coalesce(a.is_active, true)
on conflict (role_key) do nothing;

do $do$
declare
  def text := pg_get_functiondef('public._finalize_stock_issue_posting(uuid)'::regprocedure);
  anchor constant text := 'SELECT id INTO v_cost_acc_id FROM public.chart_of_accounts WHERE account_code = ''5230-01'' LIMIT 1;';
  cnt int;
begin
  if position('office-account-204' in def) > 0 then
    raise notice '_finalize_stock_issue_posting already patched (204), skipped';
    return;
  end if;
  cnt := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  if cnt <> 1 then
    raise exception '_finalize_stock_issue_posting: anchor found % times, expected 1, nothing was changed', cnt;
  end if;
  execute replace(def, anchor, $new$/* office-account-204 */ SELECT account_id INTO v_cost_acc_id FROM public.accounting_account_roles WHERE role_key = 'office_supplies_expense';
      IF v_cost_acc_id IS NULL THEN
        RAISE EXCEPTION 'ยังไม่ได้ตั้งบัญชีวัสดุใช้สำนักงาน ยังไม่ได้อนุมัติเบิก ให้ฝ่ายบัญชีตั้งที่หน้าตั้งค่าบัญชีก่อน';
      END IF;$new$);
end $do$;

commit;

notify pgrst, 'reload schema';
