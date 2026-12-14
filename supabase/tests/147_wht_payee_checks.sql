-- Run after 147 in the SQL Editor. Ends with raise exception 'RESULT: ...' so nothing is saved.
do $$
declare
  v_out text := '';
  v_c uuid;
  r public.tax_records;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  insert into contacts (contact_code, company_name, tax_id, address)
  values ('ZZ-147-A', 'ZZ147 ผู้รับ', '1-2345-67890-12-3', '1 ถนนทดสอบ') returning id into v_c;

  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, contact_id, base_amount, wht_amount)
  values ('WHT_3', 1, 2031, '2031-01-05', 'ZZ147-1', v_c, 100, 3) returning * into r;
  v_out := v_out || format(E'\n1 filled from contact: %s', case when r.recipient_tax_id = '1234567890123' and r.recipient_name = 'ZZ147 ผู้รับ' and r.recipient_address = '1 ถนนทดสอบ' and r.recipient_branch = '00000' then 'ok' else 'FAIL' end);

  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, party_name, base_amount, wht_amount)
  values ('WHT_3', 1, 2031, '2031-01-05', 'ZZ147-2', 'ZZ147 ผู้รับ', 100, 3) returning * into r;
  v_out := v_out || format(E'\n2 matched by unique name: %s', case when r.contact_id = v_c and r.recipient_tax_id = '1234567890123' then 'ok' else 'FAIL' end);

  insert into contacts (contact_code, company_name, tax_id) values ('ZZ-147-B', 'ZZ147 ผู้รับ', '9999999999999');
  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, party_name, base_amount, wht_amount)
  values ('WHT_3', 1, 2031, '2031-01-05', 'ZZ147-3', 'ZZ147 ผู้รับ', 100, 3) returning * into r;
  v_out := v_out || format(E'\n3 duplicate name fills no tax id: %s', case when r.contact_id is null and r.recipient_tax_id is null and r.recipient_name = 'ZZ147 ผู้รับ' then 'ok' else 'FAIL' end);

  update tax_records set status = 'ยื่นภาษีแล้ว' where document_no = 'ZZ147-1' returning * into r;
  v_out := v_out || format(E'\n4 filing stores the payer: %s', case when r.payer_snapshot is not null then 'ok' else 'FAIL' end);

  raise exception 'RESULT:%', v_out;
end $$;
