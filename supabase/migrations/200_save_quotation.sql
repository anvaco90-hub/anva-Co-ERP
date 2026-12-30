-- 200: save_quotation(p_quotation_id, p_header, p_items, p_expected_status) saves a quotation and its items in ONE transaction.
-- QuotationForm saved the header, deleted every item, then inserted the new ones as three calls. A failure after the
-- delete left the quotation with no items. It also re-sent the status it loaded, so saving an old tab undid an approval.
-- p_quotation_id null = new quotation, always created as 'draft'.
-- Edit: refused when the status is no longer p_expected_status. status and created_by are never written on edit.
-- p_items null = keep the stored items (edit only: the form sends it when billing notes lock the lines).
-- p_header must carry every header column of the form: a missing key is saved as null. Not for partial updates.
-- Amounts come from the page unchanged. payment_plan, vat_point, customer_po_* and accounting_status are not touched.
-- SECURITY INVOKER: the caller's own RLS (080, can_write('quotations')) still applies to both tables.
-- Needs 156 (category, sort_order, print_hidden). Run 200 on a project BEFORE deploying the page that calls it.
-- No new table or column. Re-running is safe.
-- Rollback: drop function public.save_quotation(uuid, jsonb, jsonb, text);  (after the page is back on the old calls)
begin;

create or replace function public.save_quotation(p_quotation_id uuid, p_header jsonb, p_items jsonb, p_expected_status text default null)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  h quotations := jsonb_populate_record(null::quotations, coalesce(p_header, '{}'::jsonb));
  v_id uuid := p_quotation_id;
  v_status text;
  v_keep_items boolean := p_quotation_id is not null and (p_items is null or jsonb_typeof(p_items) = 'null');
begin
  if not public.can_write('quotations') then
    raise exception 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' using errcode = '42501';
  end if;
  if coalesce(btrim(h.quotation_no), '') = '' then raise exception 'กรุณาระบุเลขที่ใบเสนอราคา'; end if;
  if coalesce(btrim(h.customer_name), '') = '' then raise exception 'กรุณาระบุชื่อลูกค้า'; end if;
  -- a missing or empty list must not be read as "delete every item"
  if not v_keep_items then
    if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'รูปแบบรายการใบเสนอราคาไม่ถูกต้อง'; end if;
    if jsonb_array_length(p_items) = 0 then raise exception 'กรุณาระบุรายการอย่างน้อย 1 รายการ'; end if;
  end if;

  if v_id is null then
    insert into quotations (
      quotation_no, type, issue_date, quotation_date, validity_days, expiry_date, valid_until, sales_person, currency,
      customer_id, customer_name, customer_address, customer_postal_code, customer_tax_id, customer_branch,
      project_id, boq_id, ref_no, warehouse_name, markup_percent, discount_mode, header_discount_type, header_discount_value,
      total_cost, subtotal, discount_amount, after_discount, tax_type, vat_rate, vat_amount, wht_rate, wht_amount,
      grand_total, total_amount, customer_notes, notes, internal_notes, signature_url, attachment_url,
      issued_by, issued_by_name, issued_at, created_by, status, updated_at)
    values (
      h.quotation_no, h.type, h.issue_date, h.quotation_date, h.validity_days, h.expiry_date, h.valid_until, h.sales_person, h.currency,
      h.customer_id, h.customer_name, h.customer_address, h.customer_postal_code, h.customer_tax_id, h.customer_branch,
      h.project_id, h.boq_id, h.ref_no, h.warehouse_name, h.markup_percent, h.discount_mode, h.header_discount_type, h.header_discount_value,
      h.total_cost, h.subtotal, h.discount_amount, h.after_discount, h.tax_type, h.vat_rate, h.vat_amount, h.wht_rate, h.wht_amount,
      h.grand_total, h.total_amount, h.customer_notes, h.notes, h.internal_notes, h.signature_url, h.attachment_url,
      h.issued_by, h.issued_by_name, h.issued_at, coalesce(h.created_by, auth.uid()), 'draft', now())
    returning id into v_id;
  else
    -- the lock makes an approval and a save of the same quotation run one after the other
    select coalesce(status, 'draft') into v_status from quotations where id = v_id for update;
    if not found then raise exception 'ไม่พบใบเสนอราคานี้'; end if;
    if v_status is distinct from coalesce(p_expected_status, 'draft') then
      raise exception 'สถานะใบเสนอราคาเปลี่ยนไปแล้วระหว่างที่เปิดหน้านี้ จึงยังไม่บันทึก กรุณาโหลดหน้านี้ใหม่แล้วแก้ไขอีกครั้ง';
    end if;
    update quotations set
      quotation_no = h.quotation_no, type = h.type, issue_date = h.issue_date, quotation_date = h.quotation_date,
      validity_days = h.validity_days, expiry_date = h.expiry_date, valid_until = h.valid_until,
      sales_person = h.sales_person, currency = h.currency,
      customer_id = h.customer_id, customer_name = h.customer_name, customer_address = h.customer_address,
      customer_postal_code = h.customer_postal_code, customer_tax_id = h.customer_tax_id, customer_branch = h.customer_branch,
      project_id = h.project_id, boq_id = h.boq_id, ref_no = h.ref_no, warehouse_name = h.warehouse_name,
      markup_percent = h.markup_percent, discount_mode = h.discount_mode,
      header_discount_type = h.header_discount_type, header_discount_value = h.header_discount_value,
      total_cost = h.total_cost, subtotal = h.subtotal, discount_amount = h.discount_amount, after_discount = h.after_discount,
      tax_type = h.tax_type, vat_rate = h.vat_rate, vat_amount = h.vat_amount, wht_rate = h.wht_rate, wht_amount = h.wht_amount,
      grand_total = h.grand_total, total_amount = h.total_amount,
      customer_notes = h.customer_notes, notes = h.notes, internal_notes = h.internal_notes,
      signature_url = h.signature_url, attachment_url = h.attachment_url,
      issued_by = h.issued_by, issued_by_name = h.issued_by_name, issued_at = h.issued_at,
      updated_at = now()
    where id = v_id;
    if not v_keep_items then delete from quotation_items where quotation_id = v_id; end if;
  end if;

  if not v_keep_items then
    insert into quotation_items (quotation_id, item_id, item_code, item_name, description, quantity, unit, base_cost,
                                 unit_price, discount_percent, total_amount, category, sort_order, print_hidden)
    select v_id, r.item_id, r.item_code, r.item_name, r.description, r.quantity, r.unit, r.base_cost,
           r.unit_price, r.discount_percent, r.total_amount, r.category, r.sort_order, r.print_hidden
    from jsonb_to_recordset(p_items) as r(
      item_id uuid, item_code text, item_name text, description text, quantity numeric, unit text, base_cost numeric,
      unit_price numeric, discount_percent numeric, total_amount numeric, category text, sort_order int, print_hidden boolean);
  end if;

  return v_id;
end;
$$;

revoke execute on function public.save_quotation(uuid, jsonb, jsonb, text) from public, anon;
grant execute on function public.save_quotation(uuid, jsonb, jsonb, text) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
