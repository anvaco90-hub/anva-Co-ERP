-- Checks for migration 098 (typed expense number).
-- Run the whole file in the Supabase SQL editor after 098.
-- It runs in ONE statement that always ends by raising an exception, so every test row is rolled back.
-- Success = the error message "OK: all 098 checks passed (test data rolled back)".

do $$
declare
  items jsonb := '[{"item_name":"TEST-098","quantity":1,"unit_price":1000}]';
  v_e expenses%rowtype;
  v_msg text := '';
begin
  -- check1: a typed number is kept (trimmed)
  v_e := create_expense('{"expense_no":"  TEST-098-A "}', items);
  if v_e.expense_no <> 'TEST-098-A' then raise exception 'check1: got %', v_e.expense_no; end if;

  -- check2: a number already in use is refused
  begin
    perform create_expense('{"expense_no":"TEST-098-A"}', items);
  exception when others then
    v_msg := sqlerrm;
  end;
  if v_msg not like '%ถูกใช้แล้ว%' then raise exception 'check2: got [%]', v_msg; end if;

  -- check3: blank still numbers automatically
  v_e := create_expense('{"expense_no":""}', items);
  if v_e.expense_no not like 'EXP%' then raise exception 'check3: got %', v_e.expense_no; end if;

  raise exception 'OK: all 098 checks passed (test data rolled back)';
end $$;
