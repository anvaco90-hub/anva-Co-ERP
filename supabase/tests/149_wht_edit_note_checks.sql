-- Run after 149 in the SQL Editor. Ends with raise exception 'RESULT: ...' so nothing is saved.
do $$
declare
  v_out text := '';
  r public.tax_records;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, base_amount, wht_amount, status)
  values ('WHT_1K', 1, 2031, '2031-01-05', 'ZZ149-1', 100, 3, 'รอยื่นภาษี') returning * into r;
  v_out := v_out || format(E'\n1 annual form type saved: %s', case when r.tax_type = 'WHT_1K' then 'ok' else 'FAIL' end);

  -- the page saves an edit as one upsert
  insert into tax_records (id, tax_type, tax_month, tax_year, document_date, document_no, base_amount, wht_amount, status, edit_note)
  values (r.id, 'WHT_2K', 1, 2031, '2031-01-05', 'ZZ149-1', 200, 6, 'รอยื่นภาษี', 'แก้')
  on conflict (id) do update set tax_type = excluded.tax_type, base_amount = excluded.base_amount, wht_amount = excluded.wht_amount, edit_note = excluded.edit_note
  returning * into r;
  v_out := v_out || format(E'\n2 upsert edits the row and keeps the note: %s', case when r.tax_type = 'WHT_2K' and r.wht_amount = 6 and r.edit_note = 'แก้' then 'ok' else 'FAIL' end);

  update tax_records set status = 'ยื่นภาษีแล้ว' where id = r.id;
  begin
    update tax_records set wht_amount = 9 where id = r.id;
    v_out := v_out || E'\n3 filed row stays locked: FAIL';
  exception when others then
    v_out := v_out || E'\n3 filed row stays locked: ok';
  end;

  raise exception 'RESULT:%', v_out;
end $$;
