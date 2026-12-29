-- Checks for migration 236. Run in the SQL Editor after 236. Needs one active admin user and account 3210-01.
-- Expected result: ERROR "OK: all 236 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_eq uuid := (select id from public.chart_of_accounts where account_code = '3210-01');
  v_cash uuid;
  v_inc uuid;
  v_cost uuid;
  v_wait uuid;
  v_s jsonb;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  if exists (select 1 from public.journal_entries where entry_date < '1993-01-01') then raise exception 'SKIP: journals before 1993 exist'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  insert into chart_of_accounts (account_code, account_name, account_name_th, account_category, account_type)
    values ('1999-91', 'CHECK 236 A', 'CHECK 236 A', 'Asset', 'asset') returning id into v_cash;
  insert into chart_of_accounts (account_code, account_name, account_name_th, account_category, account_type)
    values ('4999-91', 'CHECK 236 B', 'CHECK 236 B', 'Revenue', 'revenue') returning id into v_inc;
  insert into chart_of_accounts (account_code, account_name, account_name_th, account_category, account_type)
    values ('5999-91', 'CHECK 236 C', 'CHECK 236 C', 'expenses', null) -- a hand-made account with another spelling
    returning id into v_cost;

  execute $f$create function pg_temp.jv(p_no text, p_date date, p_dr uuid, p_cr uuid, p_amt numeric, p_approve boolean) returns uuid language plpgsql as
  'declare v uuid; begin
     insert into public.journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
       values (p_no, p_date, ''MANUAL'', ''CHECK 236'', ''รอดำเนินการ'') returning id into v;
     insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit) values (v, p_dr, p_amt, 0), (v, p_cr, 0, p_amt);
     if p_approve then update public.journal_entries set accounting_status = ''อนุมัติแล้ว'' where id = v; end if;
     return v; end'$f$;
  -- closing balance (debit - credit) of an account
  execute $f$create function pg_temp.bal(p_acc uuid, p_to date) returns numeric language sql as
    'select coalesce(sum((r->>''opening'')::numeric + (r->>''debit'')::numeric - (r->>''credit'')::numeric), 0)
       from jsonb_array_elements(public.trial_balance(null, p_to)->''rows'') r where r->>''account_id'' = p_acc::text'$f$;
  -- message of a refused call, null when it went through
  execute $f$create function pg_temp.refused(p_sql text) returns text language plpgsql as
    'begin execute p_sql; return null; exception when others then return sqlerrm; end'$f$;

  -- 1990: income 1000, cost 300, one journal waiting. 1991: cost 50 only (a loss)
  perform pg_temp.jv('CHECK-236-1', '1990-03-01', v_cash, v_inc, 1000, true);
  perform pg_temp.jv('CHECK-236-2', '1990-12-31', v_cost, v_cash, 300, true);
  v_wait := pg_temp.jv('CHECK-236-3', '1990-06-01', v_cost, v_cash, 9, false);
  perform pg_temp.jv('CHECK-236-4', '1991-02-01', v_cost, v_cash, 50, true);

  -- 1: refusals: waiting journal, earlier year open, a year that still runs
  if coalesce(pg_temp.refused('select public.close_fiscal_year(1990)'), '') not like '%รออนุมัติ 1 ใบ%' then raise exception 'FAIL 1: a waiting journal'; end if;
  update journal_entries set accounting_status = 'ยกเลิก' where id = v_wait;
  if coalesce(pg_temp.refused('select public.close_fiscal_year(1991)'), '') not like '%ปิดปีเก่าก่อน%' then raise exception 'FAIL 1: earlier year open'; end if;
  if pg_temp.refused('select public.close_fiscal_year(extract(year from now() at time zone ''Asia/Bangkok'')::int)') is null then raise exception 'FAIL 1: the running year'; end if;

  -- 2: a profit goes to 3210-01, income and cost end at 0, cash is untouched
  perform close_fiscal_year(1990);
  if pg_temp.bal(v_inc, '1990-12-31') <> 0 or pg_temp.bal(v_cost, '1990-12-31') <> 0
     or pg_temp.bal(v_eq, '1990-12-31') <> -700 or pg_temp.bal(v_cash, '1990-12-31') <> 700 then
    raise exception 'FAIL 2: % % % %', pg_temp.bal(v_inc, '1990-12-31'), pg_temp.bal(v_cost, '1990-12-31'), pg_temp.bal(v_eq, '1990-12-31'), pg_temp.bal(v_cash, '1990-12-31');
  end if;
  if coalesce(pg_temp.refused('select public.close_fiscal_year(1990)'), '') not like '%แล้ว%' then raise exception 'FAIL 2: closed twice'; end if;
  -- the ordinary reversal is dated today, so it must not touch a closing journal
  if pg_temp.refused(format('select public.reverse_journal_entry(%L, ''x'')', (select id from journal_entries where source_key = 'CLOSE:1990:1'))) is null then
    raise exception 'FAIL 2: ordinary reversal of a closing journal';
  end if;

  -- 3: a loss the next year; the status keeps the year's own figures
  perform close_fiscal_year(1991);
  if pg_temp.bal(v_eq, '1991-12-31') <> -650 then raise exception 'FAIL 3: %', pg_temp.bal(v_eq, '1991-12-31'); end if;
  select r into v_s from jsonb_array_elements(fiscal_year_status()) r where (r->>'year')::int = 1990;
  if (v_s->>'income')::numeric <> 1000 or (v_s->>'cost')::numeric <> 300 or (v_s->>'leftover')::numeric <> 0 or v_s->'closing'->>'entry_no' is null then
    raise exception 'FAIL 3: %', v_s;
  end if;

  -- 4: reopen, latest year first, then correct and close again
  if coalesce(pg_temp.refused('select public.reopen_fiscal_year(1990, ''x'')'), '') not like '%ปีหลัง%' then raise exception 'FAIL 4: order'; end if;
  if pg_temp.refused('select public.reopen_fiscal_year(1991, '' '')') is null then raise exception 'FAIL 4: no reason'; end if;
  perform reopen_fiscal_year(1991, 'check');
  perform reopen_fiscal_year(1990, 'check');
  if pg_temp.bal(v_inc, '1990-12-31') <> -1000 or pg_temp.bal(v_eq, '1991-12-31') <> 0 then raise exception 'FAIL 4: reopen'; end if;
  perform pg_temp.jv('CHECK-236-5', '1990-07-01', v_cost, v_cash, 100, true);
  perform close_fiscal_year(1990);
  if pg_temp.bal(v_eq, '1990-12-31') <> -600 or pg_temp.bal(v_cost, '1990-12-31') <> 0 then raise exception 'FAIL 4: closing again'; end if;

  -- 5: a journal added after the closing shows as leftover; a locked December refuses
  perform pg_temp.jv('CHECK-236-6', '1990-08-01', v_cost, v_cash, 5, true);
  select r into v_s from jsonb_array_elements(fiscal_year_status()) r where (r->>'year')::int = 1990;
  if (v_s->>'leftover')::numeric <> -5 then raise exception 'FAIL 5: %', v_s; end if;
  perform set_period_lock('1990-12-01', '1990-12-31', 'check');
  if coalesce(pg_temp.refused('select public.reopen_fiscal_year(1990, ''x'')'), '') not like '%ถูกล็อก%' then raise exception 'FAIL 5: locked period'; end if;

  -- 6: rights: accounting may, purchasing may not (the role change is rolled back)
  update profiles set role = 'purchasing' where id = v_uid;
  if coalesce(pg_temp.refused('select public.close_fiscal_year(1991)'), '') not like '%ไม่มีสิทธิ์%'
     or coalesce(pg_temp.refused('select public.reopen_fiscal_year(1990, ''x'')'), '') not like '%ไม่มีสิทธิ์%' then
    raise exception 'FAIL 6: purchasing can close or reopen';
  end if;
  update profiles set role = 'accounting' where id = v_uid;
  if coalesce(pg_temp.refused('select public.close_fiscal_year(1990)'), '') like '%ไม่มีสิทธิ์%' then raise exception 'FAIL 6: accounting is refused'; end if;
  if has_function_privilege('anon', 'public.close_fiscal_year(int)', 'EXECUTE') or has_function_privilege('anon', 'public.reopen_fiscal_year(int, text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.fiscal_year_status()', 'EXECUTE') or has_function_privilege('authenticated', 'public._closing_journals()', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.close_fiscal_year(int)', 'EXECUTE') then
    raise exception 'FAIL 6: grants';
  end if;

  raise exception 'OK: all 236 checks passed';
end $$;
