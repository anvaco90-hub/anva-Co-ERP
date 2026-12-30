-- daily_labor_sheets wht_rate range (migration 152). Run in the SQL Editor of project uvtwigedoqnjevamcvre. Rolls back (ends with raise exception RESULT).
do $$
declare
  v_out text := '';
begin
  begin -- 1 free rate 7.5 is accepted
    insert into daily_labor_sheets (title, wht_rate) values ('ZZ-WHT-1', 7.5);
    v_out := v_out || E'\n1 rate 7.5: ok (accepted)';
  exception when others then v_out := v_out || E'\n1 rate 7.5: FAIL(' || sqlerrm || ')'; end;

  begin -- 2 the upper edge 15 is accepted
    insert into daily_labor_sheets (title, wht_rate) values ('ZZ-WHT-2', 15);
    v_out := v_out || E'\n2 rate 15: ok (accepted)';
  exception when others then v_out := v_out || E'\n2 rate 15: FAIL(' || sqlerrm || ')'; end;

  begin -- 3 16 is refused
    insert into daily_labor_sheets (title, wht_rate) values ('ZZ-WHT-3', 16);
    v_out := v_out || E'\n3 rate 16: FAIL (accepted)';
  exception when check_violation then v_out := v_out || E'\n3 rate 16: ok (refused)';
            when others then v_out := v_out || E'\n3 rate 16: FAIL(' || sqlerrm || ')'; end;

  begin -- 4 negative is refused
    insert into daily_labor_sheets (title, wht_rate) values ('ZZ-WHT-4', -1);
    v_out := v_out || E'\n4 rate -1: FAIL (accepted)';
  exception when check_violation then v_out := v_out || E'\n4 rate -1: ok (refused)';
            when others then v_out := v_out || E'\n4 rate -1: FAIL(' || sqlerrm || ')'; end;

  raise exception 'RESULT:%', v_out;
end $$;
