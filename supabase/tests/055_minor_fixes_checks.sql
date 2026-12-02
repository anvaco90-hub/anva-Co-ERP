-- Checks for migration 055 (item rounding / numeric errors, sales_doc_summary, read-only item tables).
-- Run the whole file in the Supabase SQL editor after 050-055.
-- All checks run in ONE statement that always ends by raising an exception, so every test row is rolled back.
-- Success = the error message "OK: all 055 checks passed (test data rolled back)".
-- Failure = any other message, naming the check.

create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return '';
exception when others then
  return sqlerrm;
end $$;

do $$
declare
  v_bl sales_invoices%rowtype;
  v_tag text := 'TEST055' || substr(md5(random()::text), 1, 6);
  v_cnt bigint;
  v_tot numeric;
  v_before_cnt bigint;
  v_before_tot numeric;
begin
  -- 1. M3: qty that rounds to 0.00 is refused in Thai, not by the column check
  assert pg_temp.err($q$select create_billing_note('{"customer_name":"X","sale_type":"project"}',
    '[{"item_name":"a","quantity":0.004,"unit_price":10}]')$q$) = 'จำนวนต้องมากกว่า 0', 'check1: qty 0.004';

  -- 2. M3: stored row reconciles: price 33.335 is stored 33.34 and the line total is 3 x 33.34
  v_bl := create_billing_note(
    '{"customer_name":"TEST-055 ลูกค้า","sale_type":"product","vat_point":"bl","tax_type":"vat_exempt"}',
    '[{"item_name":"แผง","quantity":3,"unit_price":33.335}]');
  assert (select unit_price from sales_invoice_items where billing_id = v_bl.id) = 33.34, 'check2: stored price';
  assert (select total_amount from sales_invoice_items where billing_id = v_bl.id) = 100.02, 'check2: line total';
  assert v_bl.total_amount = 100.02, 'check2: header total';

  -- 3. M4: non-numeric values give a Thai error
  assert pg_temp.err($q$select create_billing_note('{"customer_name":"X","sale_type":"project"}',
    '[{"item_name":"a","quantity":"abc","unit_price":10}]')$q$) = 'จำนวนต้องเป็นตัวเลข', 'check3: qty text';
  assert pg_temp.err($q$select create_billing_note('{"customer_name":"X","sale_type":"project"}',
    '[{"item_name":"a","quantity":1,"unit_price":"x"}]')$q$) = 'ราคาต้องเป็นตัวเลข', 'check3: price text';
  assert pg_temp.err($q$select create_billing_note('{"customer_name":"X","sale_type":"project"}',
    '[{"item_name":"a","quantity":1,"unit_price":1,"discount_percent":"y"}]')$q$) = 'ส่วนลดต้องเป็นตัวเลข', 'check3: discount text';

  -- 4. M6: sales_doc_summary counts and sums per status, honouring search and dates
  select doc_count, total into v_before_cnt, v_before_tot
  from sales_doc_summary('BL', null, current_date, current_date) where status = 'รอเก็บเงิน';
  perform create_billing_note(jsonb_build_object('customer_name', v_tag, 'sale_type', 'project', 'tax_type', 'vat_exempt'),
    '[{"item_name":"a","quantity":1,"unit_price":100}]');
  perform create_billing_note(jsonb_build_object('customer_name', v_tag, 'sale_type', 'project', 'tax_type', 'vat_exempt'),
    '[{"item_name":"a","quantity":1,"unit_price":50}]');
  select doc_count, total into v_cnt, v_tot
  from sales_doc_summary('BL', null, current_date, current_date) where status = 'รอเก็บเงิน';
  assert v_cnt = coalesce(v_before_cnt, 0) + 2, 'check4: count';
  assert v_tot = coalesce(v_before_tot, 0) + 150, 'check4: total';
  assert not exists (select 1 from sales_doc_summary('BL', null, current_date + 1, null)), 'check4: date_from filters';
  assert (select doc_count from sales_doc_summary('BL', v_bl.invoice_no, null, null)) = 1, 'check4: search by number';
  assert pg_temp.err($q$select * from sales_doc_summary('XX', null, null, null)$q$) = 'ประเภทเอกสารไม่ถูกต้อง: XX',
    'check4: bad type';

  -- 5. M7: item tables are read-only to app users (writes only through the security-definer RPCs)
  assert has_table_privilege('authenticated', 'public.sales_invoice_items', 'select'), 'check5: BL items readable';
  assert not has_table_privilege('authenticated', 'public.sales_invoice_items', 'update'), 'check5: BL items update';
  assert not has_table_privilege('authenticated', 'public.sales_invoice_items', 'insert'), 'check5: BL items insert';
  assert not has_table_privilege('authenticated', 'public.sales_invoice_items', 'delete'), 'check5: BL items delete';
  assert not has_table_privilege('authenticated', 'public.tax_receipt_items', 'update'), 'check5: INV items update';
  assert not has_table_privilege('authenticated', 'public.tax_receipt_items', 'insert'), 'check5: INV items insert';
  assert not has_table_privilege('authenticated', 'public.tax_receipt_items', 'delete'), 'check5: INV items delete';
  assert has_function_privilege('authenticated', 'public.sales_doc_summary(text, text, date, date)', 'execute'),
    'check5: summary callable';
  assert not has_function_privilege('anon', 'public.sales_doc_summary(text, text, date, date)', 'execute'),
    'check5: summary not for anon';

  raise exception 'OK: all 055 checks passed (test data rolled back)';
end $$;
