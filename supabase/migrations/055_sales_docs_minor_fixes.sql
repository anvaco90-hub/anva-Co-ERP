-- ==============================================================================
-- 055: sales docs minor fixes from the final review.
--   M3: qty / unit price are rounded to 2 dp before checks and line totals (columns are numeric(…,2)),
--       so a stored row always reconciles with its line total and header totals.
--   M4: non-numeric qty / price / discount give a Thai error instead of a cast error.
--   M6: sales_doc_summary aggregates the list's per-status cards in the DB (no 1000-row cap).
--   M7: item tables are read-only to app users; rows are written only by the security-definer RPCs.
-- ==============================================================================

-- text -> numeric, or a Thai error naming the field
create or replace function public.sales_doc_num(p_val text, p_label text) returns numeric
language plpgsql immutable as $$
begin
  return p_val::numeric;
exception when others then
  raise exception '%ต้องเป็นตัวเลข', p_label;
end;
$$;

create or replace function public.sales_doc_line_total(p_item jsonb) returns numeric
language sql immutable as $$
  select round(round(coalesce((p_item->>'quantity')::numeric, 0), 2)
               * round(coalesce((p_item->>'unit_price')::numeric, 0), 2)
               * (1 - coalesce((p_item->>'discount_percent')::numeric, 0) / 100), 2)
$$;

create or replace function public.sales_doc_check_items(p_items jsonb) returns void
language plpgsql immutable as $$
declare
  e jsonb;
  v_qty numeric;
  v_price numeric;
  v_disc numeric;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'ต้องมีรายการอย่างน้อย 1 รายการ';
  end if;
  for e in select * from jsonb_array_elements(p_items) loop
    if coalesce(btrim(e->>'item_name'), '') = '' then raise exception 'กรุณาระบุชื่อรายการ'; end if;
    v_qty := round(coalesce(sales_doc_num(e->>'quantity', 'จำนวน'), 0), 2);
    v_price := coalesce(sales_doc_num(e->>'unit_price', 'ราคา'), 0);
    v_disc := coalesce(sales_doc_num(e->>'discount_percent', 'ส่วนลด'), 0);
    if v_qty <= 0 then raise exception 'จำนวนต้องมากกว่า 0'; end if;
    if v_price < 0 then raise exception 'ราคาต้องไม่ติดลบ'; end if;
    if v_disc not between 0 and 100 then raise exception 'ส่วนลดต้องอยู่ระหว่าง 0-100%%'; end if;
  end loop;
end;
$$;

revoke all on function public.sales_doc_num(text, text) from public, anon;

-- ------------------------------------------------------------------------------
-- M6: per-status count / total for the list page cards (same filters as fetchSalesDocs, minus status).
-- security invoker: the caller's RLS on the doc tables applies.
-- ------------------------------------------------------------------------------
create or replace function public.sales_doc_summary(
  p_doc_type text,
  p_search text default null,
  p_date_from date default null,
  p_date_to date default null
) returns table(status text, doc_count bigint, total numeric)
language plpgsql stable security invoker set search_path = public as $$
declare
  v_like text := case when coalesce(btrim(p_search), '') = '' then null else '%' || btrim(p_search) || '%' end;
begin
  if p_doc_type = 'BL' then
    return query select coalesce(d.status, 'ออกแล้ว')::text, count(*), coalesce(sum(d.total_amount), 0)
      from sales_invoices d
      where (v_like is null or d.invoice_no ilike v_like)
        and (p_date_from is null or d.issue_date >= p_date_from)
        and (p_date_to is null or d.issue_date <= p_date_to)
      group by 1;
  elsif p_doc_type = 'INV' then
    return query select coalesce(d.status, 'ออกแล้ว')::text, count(*), coalesce(sum(d.total_amount), 0)
      from tax_receipts d
      where (v_like is null or d.receipt_no ilike v_like)
        and (p_date_from is null or d.issue_date >= p_date_from)
        and (p_date_to is null or d.issue_date <= p_date_to)
      group by 1;
  elsif p_doc_type = 'CN' then
    return query select coalesce(d.status, 'ออกแล้ว')::text, count(*), coalesce(sum(d.total_amount), 0)
      from credit_notes d
      where (v_like is null or d.cn_no ilike v_like)
        and (p_date_from is null or d.issue_date >= p_date_from)
        and (p_date_to is null or d.issue_date <= p_date_to)
      group by 1;
  else
    raise exception 'ประเภทเอกสารไม่ถูกต้อง: %', p_doc_type;
  end if;
end;
$$;

revoke all on function public.sales_doc_summary(text, text, date, date) from public, anon;
grant execute on function public.sales_doc_summary(text, text, date, date) to authenticated;

-- ------------------------------------------------------------------------------
-- M7: item tables read-only for app users
-- ------------------------------------------------------------------------------
drop policy if exists sales_invoice_items_role_policy on public.sales_invoice_items;
create policy sales_invoice_items_role_policy on public.sales_invoice_items
  for select to authenticated
  using (public.get_my_role() in ('admin', 'accounting', 'management'));

drop policy if exists tax_receipt_items_role_policy on public.tax_receipt_items;
create policy tax_receipt_items_role_policy on public.tax_receipt_items
  for select to authenticated
  using (public.get_my_role() in ('admin', 'accounting', 'management'));

revoke insert, update, delete, truncate on table public.sales_invoice_items, public.tax_receipt_items from authenticated, anon;
grant select on table public.sales_invoice_items, public.tax_receipt_items to authenticated;
