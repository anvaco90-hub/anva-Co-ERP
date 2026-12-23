-- 181: stock issue approval rules (audit P9 / X7).
-- Bug: any store/purchasing/admin user could call confirm_stock_issue(p_require_approval := false) and cut stock
-- at once for any target, skipping approval; and approve_stock_issue let the requester approve their own issue.
-- Owner decisions 2026-12-22:
--   * skipping approval stays only for customer deliveries (issue_target 'customer'): the quotation delivery
--     flows (QuotationDetail, PODetail receive-and-deliver, CustomerPoModal via executeQuotationDirectStockIssue)
--     keep working as before. Project / office / site issues must go through approval.
--   * a requester cannot approve their own issue, except admin (a one-person setup still works).
--
-- 1. confirm_stock_issue (live body: dump L1399): before INSERT INTO public.stock_issues, raise when
--    p_require_approval is false and the target is not 'customer'. Nothing is written (the issue number taken
--    just before is rolled back with the transaction).
--    shortcut: 'customer' is not tied to a quotation id (the RPC gets none; the app writes [QT: ...] in notes);
--    upgrade by passing the quotation id and checking it.
-- 2. approve_stock_issue (live body: dump L363): before PERFORM public._finalize_stock_issue_posting, raise when
--    the caller is the issue's requested_by and is not admin (service_role is exempt, like the role guard).
--    reject_stock_issue is unchanged: a requester may still withdraw (reject) their own pending issue.
-- Patched in place with pg_get_functiondef + an exact anchor per function, markers p9-181-confirm and
-- p9-181-approve; each raises and changes nothing if its anchor is not found exactly once. Re-running is safe.
--
-- Run in the SQL Editor as one script. Reload the PostgREST schema afterwards.

begin;

do $do$
declare
  def text;
  anchor text;
  cnt int;
  fn regprocedure;
begin
  -- 1. skipping approval: customer deliveries only
  fn := 'public.confirm_stock_issue(uuid, jsonb, text, text, text, text, boolean)'::regprocedure;
  def := pg_get_functiondef(fn);
  anchor := 'INSERT INTO public.stock_issues (';
  if position('p9-181-confirm' in def) > 0 then
    raise notice 'confirm_stock_issue already patched (181), skipped';
  else
    cnt := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    if cnt <> 1 then
      raise exception 'confirm_stock_issue: anchor found % times, expected 1, nothing was changed', cnt;
    end if;
    execute replace(def, anchor,
      '/* p9-181-confirm */ IF NOT coalesce(p_require_approval, true) AND v_target <> ''customer'' THEN RAISE EXCEPTION ''เบิกโดยไม่ผ่านการอนุมัติได้เฉพาะการส่งมอบลูกค้า ใบเบิกเข้าโครงการ ออฟฟิศ หรือหน้างานต้องส่งขออนุมัติ''; END IF;
  ' || anchor);
  end if;

  -- 2. no self-approval except admin
  fn := 'public.approve_stock_issue(uuid)'::regprocedure;
  def := pg_get_functiondef(fn);
  anchor := 'PERFORM public._finalize_stock_issue_posting(p_issue_id);';
  if position('p9-181-approve' in def) > 0 then
    raise notice 'approve_stock_issue already patched (181), skipped';
  else
    cnt := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    if cnt <> 1 then
      raise exception 'approve_stock_issue: anchor found % times, expected 1, nothing was changed', cnt;
    end if;
    execute replace(def, anchor,
      '/* p9-181-approve */ IF coalesce(auth.role(), '''') <> ''service_role'' AND coalesce(public.get_my_role(), '''') <> ''admin''
     AND EXISTS (SELECT 1 FROM public.stock_issues WHERE id = p_issue_id AND requested_by = auth.uid()) THEN
    RAISE EXCEPTION ''ผู้ขอเบิกอนุมัติใบเบิกของตัวเองไม่ได้ ให้ผู้มีอำนาจคนอื่นอนุมัติ'';
  END IF;
  ' || anchor);
  end if;
end $do$;

commit;

notify pgrst, 'reload schema';
