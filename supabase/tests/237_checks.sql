-- Checks for migration 237. Run in the SQL Editor after 237. Needs one active admin user and account 3210-01.
-- Expected result: ERROR "OK: all 237 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_cash uuid;
  v_inc uuid;
  v_cost uuid;
  v_jv uuid;
  v_ok boolean;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  if exists (select 1 from public.journal_entries where entry_date < '1993-01-01') then raise exception 'SKIP: journals before 1993 exist'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  insert into chart_of_accounts (account_code, account_name, account_name_th, account_category, account_type)
    values ('1999-91', 'CHECK 237 A', 'CHECK 237 A', 'Asset', 'asset') returning id into v_cash;
  insert into chart_of_accounts (account_code, account_name, account_name_th, account_category, account_type)
    values ('4999-91', 'CHECK 237 B', 'CHECK 237 B', 'Revenue', 'revenue') returning id into v_inc;
  insert into chart_of_accounts (account_code, account_name, account_name_th, account_category, account_type)
    values ('5999-91', 'CHECK 237 C', 'CHECK 237 C', 'expenses', null) returning id into v_cost;

  execute $f$create function pg_temp.jv(p_no text, p_date date, p_dr uuid, p_cr uuid, p_amt numeric, p_approve boolean) returns uuid language plpgsql as
  'declare v uuid; begin
     insert into public.journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
       values (p_no, p_date, ''MANUAL'', ''CHECK 237'', ''รอดำเนินการ'') returning id into v;
     insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit) values (v, p_dr, p_amt, 0), (v, p_cr, 0, p_amt);
     if p_approve then update public.journal_entries set accounting_status = ''อนุมัติแล้ว'' where id = v; end if;
     return v; end'$f$;
  -- "code=amount" of every row in the range, joined
  execute $f$create function pg_temp.pl(p_from date, p_to date) returns text language sql as
    'select coalesce(string_agg((r->>''account_code'') || ''='' || (r->>''amount'')::numeric::int, '','' order by r->>''account_code''), '''')
       from jsonb_array_elements(public.income_statement(p_from, p_to)->''rows'') r'$f$;

  perform pg_temp.jv('CHECK-237-1', '1990-03-01', v_cash, v_inc, 1000, true);
  perform pg_temp.jv('CHECK-237-2', '1990-12-31', v_cost, v_cash, 300, true);
  v_jv := pg_temp.jv('CHECK-237-3', '1990-06-01', v_cost, v_cash, 9, false);

  -- 1: income and cost only, both ends of the range count, a waiting journal is only counted as waiting
  if pg_temp.pl('1990-01-01', '1990-12-31') <> '4999-91=1000,5999-91=-300' or pg_temp.pl('1990-03-01', '1990-03-01') <> '4999-91=1000'
     or pg_temp.pl('1990-03-02', '1990-12-30') <> '' or pg_temp.pl(null, '1990-12-31') <> '4999-91=1000,5999-91=-300' then
    raise exception 'FAIL 1: %', pg_temp.pl('1990-01-01', '1990-12-31');
  end if;
  if (income_statement('1990-06-01', '1990-06-01')->>'pending')::int <> 1 or (income_statement('1990-06-02', '1990-12-31')->>'pending')::int <> 0 then
    raise exception 'FAIL 1: pending';
  end if;
  update journal_entries set accounting_status = 'ยกเลิก' where id = v_jv;

  -- 2: the same figures after the closing, after reopening it, and after closing again
  perform close_fiscal_year(1990);
  if pg_temp.pl('1990-01-01', '1990-12-31') <> '4999-91=1000,5999-91=-300' then raise exception 'FAIL 2: closed %', pg_temp.pl('1990-01-01', '1990-12-31'); end if;
  perform reopen_fiscal_year(1990, 'check');
  if pg_temp.pl('1990-01-01', '1990-12-31') <> '4999-91=1000,5999-91=-300' then raise exception 'FAIL 2: reopened %', pg_temp.pl('1990-01-01', '1990-12-31'); end if;
  perform close_fiscal_year(1990);
  if pg_temp.pl('1990-01-01', '1990-12-31') <> '4999-91=1000,5999-91=-300' then raise exception 'FAIL 2: closed again %', pg_temp.pl('1990-01-01', '1990-12-31'); end if;

  -- 3: an ordinary reversal counts
  v_jv := pg_temp.jv('CHECK-237-4', '1991-02-01', v_cost, v_cash, 50, true);
  perform pg_temp.jv('CHECK-237-5', '1991-03-01', v_cash, v_cost, 50, false);
  update journal_entries set source_key = 'REV:' || v_jv, accounting_status = 'อนุมัติแล้ว' where entry_no = 'CHECK-237-5';
  if pg_temp.pl('1991-01-01', '1991-02-28') <> '5999-91=-50' or pg_temp.pl('1991-03-01', '1991-12-31') <> '5999-91=50' or pg_temp.pl('1991-01-01', '1991-12-31') <> '' then
    raise exception 'FAIL 3: %', pg_temp.pl('1991-01-01', '1991-12-31');
  end if;

  -- 4: refused: a range that runs backwards, a user without a role, anon
  v_ok := false;
  begin perform income_statement('1990-02-01', '1990-01-01'); v_ok := true; exception when others then null; end;
  if v_ok then raise exception 'FAIL 4: a backwards range is accepted'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  begin perform income_statement(); v_ok := true; exception when insufficient_privilege then null; end;
  if v_ok then raise exception 'FAIL 4: a user without a role can read it'; end if;
  if has_function_privilege('anon', 'public.income_statement(date, date)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.income_statement(date, date)', 'EXECUTE') then
    raise exception 'FAIL 4: grants';
  end if;

  raise exception 'OK: all 237 checks passed';
end $$;
