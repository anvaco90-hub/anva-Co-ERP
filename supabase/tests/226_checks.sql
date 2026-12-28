-- Checks for migration 226. Run in the SQL Editor after 226. Needs one active admin user.
-- Expected result: ERROR "OK: all 226 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_no text;
  v_no2 text;
  v_src text;
  v_manual text;
  v_id uuid;
  v_n int;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  -- 1: no WHT row is left with an old number, and none lost its source
  select count(*) into v_n from tax_records where tax_type like 'WHT%' and document_no !~ '^WT-YL-\d{10,}$';
  if v_n > 0 then raise exception 'FAIL 1: % WHT rows without a WT-YL number', v_n; end if;
  if (select tgenabled from pg_trigger where tgname = 'trg_tax_records_wht_filed_guard') <> 'O' then raise exception 'FAIL 1: the filed lock is off'; end if;

  -- 2: a row from a payment gets a number and keeps its source
  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, party_name, base_amount, wht_rate, wht_amount)
  values ('WHT_53', 1, 2020, '2020-01-15', 'CHECK-226 (PV1)', 'CHECK 226 A', 100, 3, 3) returning document_no, source_doc_no into v_no, v_src;
  if v_no !~ '^WT-YL-202001\d{4,}$' or v_src <> 'CHECK-226 (PV1)' then raise exception 'FAIL 2: % / %', v_no, v_src; end if;

  -- 3: a second line of the same certificate shares it; another payee does not
  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, party_name, base_amount, wht_rate, wht_amount)
  values ('WHT_53', 1, 2020, '2020-01-15', 'CHECK-226 (PV1)', 'CHECK 226 A', 50, 3, 1.5) returning document_no into v_no2;
  if v_no2 <> v_no then raise exception 'FAIL 3: same certificate got % and %', v_no, v_no2; end if;
  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, party_name, base_amount, wht_rate, wht_amount)
  values ('WHT_53', 1, 2020, '2020-01-15', 'CHECK-226 (PV1)', 'CHECK 226 B', 50, 3, 1.5) returning document_no into v_no2;
  if v_no2 = v_no then raise exception 'FAIL 3: two payees share %', v_no; end if;

  -- 4: the manual form takes its number first and keeps it; a number nobody issued is replaced
  v_manual := next_wht_doc_no('2020-01-20');
  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, party_name)
  values ('WHT_3', 1, 2020, '2020-01-20', v_manual, 'CHECK 226 A') returning document_no, source_doc_no into v_no, v_src;
  if v_no <> v_manual or v_src is not null then raise exception 'FAIL 4: % became % / %', v_manual, v_no, v_src; end if;
  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, party_name)
  values ('WHT_3', 1, 2020, '2020-01-20', 'WT-YL-2020019999', 'CHECK 226 C') returning document_no into v_no;
  if v_no = 'WT-YL-2020019999' then raise exception 'FAIL 4: a made-up number was accepted'; end if;

  -- 5: VAT rows are left alone
  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, party_name)
  values ('OUTPUT_VAT', 1, 2020, '2020-01-20', 'CHECK-226-VAT', 'CHECK 226') returning document_no, source_doc_no into v_no, v_src;
  if v_no <> 'CHECK-226-VAT' or v_src is not null then raise exception 'FAIL 5: VAT row changed to %', v_no; end if;

  -- 6: a filed document is still locked
  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, party_name, status)
  values ('WHT_3', 1, 2020, '2020-01-20', 'CHECK-226-FILED', 'CHECK 226', 'ยื่นภาษีแล้ว') returning id into v_id;
  begin
    update tax_records set document_no = 'X' where id = v_id;
    raise exception 'FAIL 6: a filed document could be changed';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;

  raise exception 'OK: all 226 checks passed';
end $$;
