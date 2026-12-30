-- 173: post_credit_note stamps approved_by in its own UPDATE, after the approval.
-- Bug: on preview the CN journal posted by post_credit_note (170 / 172) is approved with approved_at set but
-- approved_by NULL (JV-CN2026120001..3), while 171's reversal approval, written the same way, keeps the user.
-- Checked on preview (2026-12-22): no trigger function on journal_entries / journal_entry_lines /
-- credit_notes / tax_records mentions approved_by, and no trigger there is deferrable. 172 (auth.uid() inline
-- instead of a DECLARE variable) did not change it. Root cause still unknown.
-- Fix that holds whatever the cause: after the approve UPDATE, a second UPDATE fills approved_by only when it
-- is still NULL, with auth.uid(), else the CN creator (this RPC creates and approves in one call, so the
-- creator is the approver). It does not touch accounting_status / source_key, so the status triggers
-- (balance check, 164 approved-header guard) do not fire for it.
--
-- 1. patch post_credit_note in place (pg_get_functiondef + anchor, marker approved-by-173)
-- 2. backfill CN journals since 2026-12-22 still approved with approved_by NULL (same rule as 172)
--
-- Run in the SQL Editor as one script. Re-running is safe: the patch is skipped once the marker is present.

begin;

do $do$
declare
  def text;
  anchor constant text := 'where id = v_jv_id;';
  cnt int;
begin
  def := pg_get_functiondef('public.post_credit_note(jsonb, jsonb, jsonb, text)'::regprocedure);
  if position('approved-by-173' in def) > 0 then
    raise notice 'post_credit_note already patched (173), skipped';
    return;
  end if;
  cnt := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  if cnt <> 1 then
    raise exception 'post_credit_note: anchor found % times, expected 1, nothing was changed', cnt;
  end if;
  execute replace(def, anchor, anchor || $new$

  /* approved-by-173: approved_by came out NULL after the approve UPDATE on preview; fill it separately */
  update journal_entries
     set approved_by = coalesce(auth.uid(), v_cn.created_by)
   where id = v_jv_id and approved_by is null;$new$);
end $do$;

update journal_entries j
   set approved_by = j.created_by
  from credit_notes c
 where c.journal_entry_id = j.id
   and c.created_at >= '2026-12-22'
   and j.accounting_status = 'อนุมัติแล้ว'
   and j.approved_by is null
   and j.created_by is not null;

commit;

notify pgrst, 'reload schema';
