-- 180: stock posting refuses to move stock when its journal accounts are missing (audit P8).
-- Bug: both stock writers look up their accounts by literal code and post the journal only
--   IF v_inv_acc_id IS NOT NULL AND v_cost_acc_id IS NOT NULL THEN ...
-- after the stock has already moved, with no ELSE. If 1140-01 or the cost account (5110-01; 5230-01 for office
-- issues, falling back to 5110-01) is missing or renamed, the issue / adjustment cuts stock and lots and posts
-- nothing, silently: store value and GL 1140-01 drift apart. (164 protects these codes from being renamed, but
-- not deleted or never seeded.)
--   * _finalize_stock_issue_posting (079 body, dump L84; patched by 174 and 175): approval of a stock issue.
--   * adjust_stock (164 body): stock return / write-off (called by adjust_stock_by, 178).
--
-- Fix: right before that IF, raise when either id is null, so the whole approval / adjustment rolls back
-- (stock, lots, usage rows, document) and the user sees which accounts are missing. The IF stays as written
-- (now always true). A zero-value movement still posts no journal and is not affected (the lookup sits inside
-- the value > 0 branch in both functions).
-- Patched in place with pg_get_functiondef + an exact anchor per function, markers acc-required-180-iss and
-- acc-required-180-adj; each raises and changes nothing if its anchor is not found exactly once. Re-running is
-- safe.
--
-- Run in the SQL Editor as one script. Reload the PostgREST schema afterwards.

begin;

do $do$
declare
  def text;
  anchor text;
  cnt int;
begin
  -- 1. stock issue approval
  def := pg_get_functiondef('public._finalize_stock_issue_posting(uuid)'::regprocedure);
  anchor := 'IF v_inv_acc_id IS NOT NULL AND v_cost_acc_id IS NOT NULL THEN';
  if position('acc-required-180-iss' in def) > 0 then
    raise notice '_finalize_stock_issue_posting already patched (180), skipped';
  else
    cnt := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    if cnt <> 1 then
      raise exception '_finalize_stock_issue_posting: anchor found % times, expected 1, nothing was changed', cnt;
    end if;
    execute replace(def, anchor,
      '/* acc-required-180-iss */ IF v_inv_acc_id IS NULL OR v_cost_acc_id IS NULL THEN RAISE EXCEPTION ''ไม่พบบัญชีสินค้าคงเหลือ 1140-01 หรือบัญชีต้นทุนวัสดุ 5110-01 ในผังบัญชี ยังไม่ได้อนุมัติเบิก ให้ฝ่ายบัญชีตั้งค่าก่อน''; END IF; '
      || anchor);
  end if;

  -- 2. stock adjustment
  def := pg_get_functiondef('public.adjust_stock(uuid, uuid, numeric, numeric, text)'::regprocedure);
  anchor := 'if v_inv_acc_id is not null and v_cost_acc_id is not null then';
  if position('acc-required-180-adj' in def) > 0 then
    raise notice 'adjust_stock already patched (180), skipped';
  else
    cnt := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    if cnt <> 1 then
      raise exception 'adjust_stock: anchor found % times, expected 1, nothing was changed', cnt;
    end if;
    execute replace(def, anchor,
      '/* acc-required-180-adj */ if v_inv_acc_id is null or v_cost_acc_id is null then raise exception ''ไม่พบบัญชีสินค้าคงเหลือ 1140-01 หรือบัญชีต้นทุนวัสดุ 5110-01 ในผังบัญชี ยังไม่ได้ปรับสต็อก ให้ฝ่ายบัญชีตั้งค่าก่อน''; end if; '
      || anchor);
  end if;
end $do$;

commit;

notify pgrst, 'reload schema';
