-- ==============================================================================
-- 056: Safe backfill for legacy/itemless sales_invoices (BL) documents.
-- Lets authorized users attach itemized lines or link an existing Quotation (QT)
-- to a pre-053 / itemless invoice without altering posted financial totals or JVs.
-- Idempotent. Needs 053.
-- ==============================================================================

create or replace function public.backfill_sales_invoice_items(
  p_billing_id uuid,
  p_items jsonb default '[]'::jsonb,
  p_quotation_id uuid default null
) returns public.sales_invoices
language plpgsql security definer set search_path = public as $$
declare
  v_bl sales_invoices%rowtype;
  v_qt quotations%rowtype;
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
  v_items_count int;
  v_items_sum numeric;
  v_expected_raw numeric;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์แก้ไขรายการเอกสาร';
  end if;

  if p_billing_id is null then
    raise exception 'ไม่พบรหัสเอกสารวางบิล / ใบแจ้งหนี้';
  end if;

  select * into v_bl from sales_invoices where id = p_billing_id for update;
  if not found then
    raise exception 'ไม่พบเอกสารวางบิล / ใบแจ้งหนี้';
  end if;
  if coalesce(v_bl.status, '') = 'ยกเลิก' then
    raise exception 'เอกสารที่ยกเลิกแล้วไม่สามารถแก้ไขรายการได้';
  end if;

  if jsonb_typeof(v_items) <> 'array' then
    raise exception 'รูปแบบรายการสินค้าไม่ถูกต้อง';
  end if;
  v_items_count := jsonb_array_length(v_items);

  if p_quotation_id is null and v_items_count = 0 then
    raise exception 'กรุณาเลือกใบเสนอราคา หรือระบุรายการสินค้าอย่างน้อย 1 รายการ';
  end if;

  if p_quotation_id is not null then
    select * into v_qt from quotations where id = p_quotation_id;
    if not found then
      raise exception 'ไม่พบใบเสนอราคาที่เลือก';
    end if;
    if coalesce(v_qt.status, '') = 'cancelled' then
      raise exception 'ไม่สามารถอ้างอิงใบเสนอราคาที่ยกเลิกแล้ว';
    end if;
    if v_bl.quotation_id is not null and v_bl.quotation_id <> p_quotation_id then
      raise exception 'เอกสารนี้เชื่อมโยงใบเสนอราคาอื่นอยู่แล้ว';
    end if;

    update sales_invoices
    set quotation_id = p_quotation_id,
        project_id = coalesce(project_id, v_qt.project_id),
        sale_type = coalesce(sale_type, v_qt.type),
        updated_at = now()
    where id = p_billing_id
    returning * into v_bl;
  end if;

  if v_items_count > 0 then
    if exists (select 1 from sales_invoice_items where billing_id = p_billing_id) then
      raise exception 'เอกสารนี้มีรายการสินค้าย่อยอยู่แล้ว';
    end if;

    perform sales_doc_check_items(v_items);

    select coalesce(sum(sales_doc_line_total(e.val)), 0)
      into v_items_sum
      from jsonb_array_elements(v_items) as e(val);

    v_expected_raw := case
      when coalesce(v_bl.tax_type, '') = 'vat_included' then round(coalesce(v_bl.total_amount, 0) + coalesce(v_bl.discount_amount, 0), 2)
      else round(coalesce(v_bl.subtotal, 0) + coalesce(v_bl.discount_amount, 0), 2)
    end;

    if abs(v_items_sum - v_expected_raw) > 0.05 then
      raise exception 'ยอดรวมรายการที่ระบุ (%) ไม่ตรงกับยอดเอกสารเดิม (%)',
        to_char(v_items_sum, 'FM999,999,990.00'),
        to_char(v_expected_raw, 'FM999,999,990.00');
    end if;

    insert into sales_invoice_items (
      billing_id, seq, item_id, item_code, item_name, description,
      quantity, unit, unit_price, discount_percent, total_amount
    )
    select
      p_billing_id,
      e.ord::int,
      nullif(e.val->>'item_id', '')::uuid,
      nullif(btrim(coalesce(e.val->>'item_code', '')), ''),
      btrim(e.val->>'item_name'),
      nullif(btrim(coalesce(e.val->>'description', '')), ''),
      round((e.val->>'quantity')::numeric, 2),
      nullif(btrim(coalesce(e.val->>'unit', '')), ''),
      round(coalesce((e.val->>'unit_price')::numeric, 0), 2),
      coalesce((e.val->>'discount_percent')::numeric, 0),
      sales_doc_line_total(e.val)
    from jsonb_array_elements(v_items) with ordinality as e(val, ord);
  end if;

  return v_bl;
end;
$$;

revoke all on function public.backfill_sales_invoice_items(uuid, jsonb, uuid) from public, anon, service_role;
grant execute on function public.backfill_sales_invoice_items(uuid, jsonb, uuid) to authenticated;

notify pgrst, 'reload schema';
