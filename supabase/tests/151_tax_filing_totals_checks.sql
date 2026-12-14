-- Run after 151 in the SQL Editor. Ends with raise exception 'RESULT: ...' so nothing is saved.
do $$
declare
  v_out text := '';
  r public.tax_filings;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

  insert into tax_filings (form, year, month, total_gross, total_wht) values ('WHT_1', 2031, 1, 39000, 250.50) returning * into r;
  v_out := v_out || format(E'\n1 totals saved with the filing: %s', case when r.total_gross = 39000 and r.total_wht = 250.50 then 'ok' else 'FAIL' end);

  insert into tax_filings (form, year, month) values ('WHT_1', 2031, 2) returning * into r;
  v_out := v_out || format(E'\n2 totals may stay empty: %s', case when r.total_gross is null and r.total_wht is null then 'ok' else 'FAIL' end);

  raise exception 'RESULT:%', v_out;
end $$;
