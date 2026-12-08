-- 098: create_expense keeps a typed document number (header key expense_no). Blank = automatic, as before.
-- Patches the live body of the RPC and changes nothing else. Safe to run twice.
-- Check with supabase/tests/098_expense_typed_doc_no_checks.sql (always rolls back)
-- Rollback: remove the block marked manual-no-098 from create_expense.

begin;

do $do$
declare
  def text := pg_get_functiondef('public.create_expense(jsonb, jsonb)'::regprocedure);
  anchor text := $a$v_no := next_monthly_doc_no('EXP', v_date);$a$;
  -- placed inside the numbering loop: a typed number leaves it at once and uses no automatic number
  patch text := $new$-- manual-no-098
    if nullif(btrim(h->>'expense_no'), '') is not null then
      v_no := btrim(h->>'expense_no');
      if length(v_no) > 40 then raise exception 'เลขที่เอกสารยาวเกิน 40 ตัวอักษร'; end if;
      if exists (select 1 from expenses where expense_no = v_no) then
        raise exception 'เลขที่เอกสาร % ถูกใช้แล้ว', v_no;
      end if;
      exit;
    end if;
    $new$;
begin
  if position('manual-no-098' in def) = 0 then
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception 'anchor not found exactly once, nothing was changed';
    end if;
    execute replace(def, anchor, patch || anchor);
  end if;
end $do$;

commit;
