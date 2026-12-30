-- Run after 148 in the SQL Editor. Ends with raise exception 'RESULT: ...' so nothing is saved.
do $$
declare
  v_out text := '';
  v_c uuid;
  r public.tax_records;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  insert into contacts (contact_code, company_name, tax_id, address, postal_code)
  values ('ZZ-148-A', 'ZZ148 ผู้รับ', '1-2345-67890-12-3', '1 ถนนทดสอบ', '10110') returning id into v_c;

  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, contact_id, recipient_tax_id, base_amount, wht_amount)
  values ('WHT_3', 1, 2031, '2031-01-05', 'ZZ148-1', v_c, '0000000000000', 100, 3) returning * into r;
  v_out := v_out || format(E'\n1 postal code appended: %s', case when r.recipient_address = '1 ถนนทดสอบ 10110' then 'ok' else 'FAIL' end);
  v_out := v_out || format(E'\n2 placeholder gives way to the contact: %s', case when r.recipient_tax_id = '1234567890123' then 'ok' else 'FAIL' end);

  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, contact_id, recipient_tax_id, base_amount, wht_amount)
  values ('WHT_3', 1, 2031, '2031-01-05', 'ZZ148-3', v_c, '9-8765-43210-98-7', 100, 3) returning * into r;
  v_out := v_out || format(E'\n3 dashed row tax id kept as digits: %s', case when r.recipient_tax_id = '9876543210987' then 'ok' else 'FAIL' end);

  update contacts set tax_id = '0000000000000', address = '1 ถนนทดสอบ 10110' where id = v_c;
  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, contact_id, base_amount, wht_amount)
  values ('WHT_3', 1, 2031, '2031-01-05', 'ZZ148-2', v_c, 100, 3) returning * into r;
  v_out := v_out || format(E'\n4 postal code not doubled: %s', case when r.recipient_address = '1 ถนนทดสอบ 10110' then 'ok' else 'FAIL' end);
  v_out := v_out || format(E'\n5 zero tax id not copied: %s', case when r.recipient_tax_id is null then 'ok' else 'FAIL' end);

  raise exception 'RESULT:%', v_out;
end $$;
