-- Checks for migration 235. Run in the SQL Editor after 235. Needs one active admin user.
-- Expected result: ERROR "OK: all 235 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_d date := date '1990-06-15'; -- far from real journals, so the figures below are only ours
  v_a uuid;
  v_b uuid;
  v_jv uuid;
  v_wait uuid;
  v_t jsonb;
  v_pending int;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  if exists (select 1 from public.journal_entries where entry_date <= v_d + 60) then raise exception 'SKIP: journals before 1990-08-15 exist'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  insert into chart_of_accounts (account_code, account_name, account_name_th, account_category, account_type)
    values ('1999-91', 'CHECK 235 A', 'CHECK 235 A', 'Asset', 'asset') returning id into v_a;
  insert into chart_of_accounts (account_code, account_name, account_name_th, account_category, account_type)
    values ('4999-91', 'CHECK 235 B', 'CHECK 235 B', 'Revenue', 'revenue') returning id into v_b;

  -- [opening, debit, credit] of one account
  execute $f$create function pg_temp.tb(p_acc uuid, p_from date, p_to date) returns numeric[] language sql as
    'select array[(r->>''opening'')::numeric, (r->>''debit'')::numeric, (r->>''credit'')::numeric]
       from jsonb_array_elements(public.trial_balance(p_from, p_to)->''rows'') r where r->>''account_id'' = p_acc::text'$f$;

  -- approved: 100 on the day, 40 ten days later; waiting: 7 on the day
  insert into journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
    values ('CHECK-235-1', v_d, 'MANUAL', 'CHECK 235', 'รอดำเนินการ') returning id into v_jv;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit) values (v_jv, v_a, 100, 0), (v_jv, v_b, 0, 100);
  update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_jv;
  insert into journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
    values ('CHECK-235-2', v_d + 10, 'MANUAL', 'CHECK 235', 'รอดำเนินการ') returning id into v_jv;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit) values (v_jv, v_a, 0, 40), (v_jv, v_b, 40, 0);
  update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_jv;
  insert into journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
    values ('CHECK-235-3', v_d, 'MANUAL', 'CHECK 235', 'รอดำเนินการ') returning id into v_wait;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit) values (v_wait, v_a, 7, 0), (v_wait, v_b, 0, 7);

  -- 1: opening, movement, and both ends of the range count
  if pg_temp.tb(v_a, null, v_d + 10) is distinct from array[0, 100, 40]::numeric[]
     or pg_temp.tb(v_a, v_d, v_d) is distinct from array[0, 100, 0]::numeric[]
     or pg_temp.tb(v_a, v_d + 1, v_d + 10) is distinct from array[100, 0, 40]::numeric[]
     or pg_temp.tb(v_b, v_d + 11, v_d + 60) is distinct from array[-60, 0, 0]::numeric[]
     or pg_temp.tb(v_a, null, v_d - 1) is not null then
    raise exception 'FAIL 1: % % %', pg_temp.tb(v_a, null, v_d + 10), pg_temp.tb(v_a, v_d, v_d), pg_temp.tb(v_a, v_d + 1, v_d + 10);
  end if;

  -- 2: a waiting journal is only counted as waiting; a cancelled one not at all
  v_pending := (trial_balance(null, v_d)->>'pending')::int;
  if v_pending <> 1 then raise exception 'FAIL 2: pending %', v_pending; end if;
  update journal_entries set accounting_status = 'ยกเลิก' where id = v_wait;
  v_t := trial_balance(null, v_d + 10);
  if (v_t->>'pending')::int <> 0 or pg_temp.tb(v_a, null, v_d + 10) is distinct from array[0, 100, 40]::numeric[] then
    raise exception 'FAIL 2: a cancelled journal is counted';
  end if;

  -- 3: the old view leaves the cancelled journal out and keeps the caller's RLS
  if (select array[total_debit, total_credit, net_balance] from view_trial_balance where account_id = v_a) is distinct from array[100, 40, 60]::numeric[]
     or not exists (select 1 from pg_class where relname = 'view_trial_balance' and 'security_invoker=true' = any(reloptions)) then
    raise exception 'FAIL 3: view_trial_balance';
  end if;

  -- 4: refused: a range that runs backwards, a user without a role, anon
  begin
    perform trial_balance(v_d, v_d - 1);
    raise exception 'FAIL 4: a backwards range is accepted' using errcode = 'XX000';
  exception when raise_exception then null;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  begin
    perform trial_balance();
    raise exception 'FAIL 4: a user without a role can read it';
  exception when insufficient_privilege then null;
  end;
  if has_function_privilege('anon', 'public.trial_balance(date, date)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.trial_balance(date, date)', 'EXECUTE') then
    raise exception 'FAIL 4: rights on trial_balance';
  end if;

  raise exception 'OK: all 235 checks passed';
end $$;
