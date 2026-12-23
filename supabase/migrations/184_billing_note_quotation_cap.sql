-- 184: create_billing_note may not bill more than the quotation (audit S3).
-- With quotation_id the BL amounts come from the client header (053; 128 only checks subtotal + VAT = total). A direct
-- RPC call could post any total, and the 053 trigger books that much AR and revenue.
-- Now refused: a BL whose total, added to the quotation's other BLs that are not 'ยกเลิก', is more than the quotation
-- total + 0.01. The quotation row is locked first, so two BLs created at once cannot both pass.
--
-- public.quotation_billing_total(quotations) mirrors quotationBillingTotal in src/lib/salesDocuments.js (with
-- inferQuotationTaxType and calculateTaxBreakdown in src/lib/tax.js): the total the installment plan is split from.
-- Keep the two in step.
-- shortcut: caps the quotation as a whole, not each installment against its share (an over-billed installment
-- leaves less for the last one). Upgrade by porting resolveInstallments if per-installment amounts must be exact.
-- shortcut: a credit note does not free room, so re-billing a credited amount on the same quotation is refused.
-- Cancel and re-issue the BL instead, as the UI does today.
--
-- Before patching, every quotation already on the DB is checked against the same rule; if one fails, the script
-- raises with the quotation numbers and nothing is kept. The patch inserts after the anchor 128 used
-- (marker /* bl-qt-cap-184 */), idempotent, and stops with nothing changed if the anchor is not found exactly once.
-- Re-running is safe. Run in the SQL Editor as one script. Reload the PostgREST schema afterwards.

begin;

create or replace function public.quotation_billing_total(q public.quotations)
returns numeric
language plpgsql
stable
set search_path = public
as $$
declare
  v_tax text;
  v_rate numeric := coalesce(q.vat_rate, 7);
  v_after numeric := coalesce(q.after_discount, greatest(0, coalesce(q.subtotal, 0) - coalesce(q.discount_amount, 0)));
  v_raw numeric;
begin
  -- inferQuotationTaxType
  if q.tax_type = 'vat_exempt' or v_rate = 0 or (q.vat_amount is not null and q.vat_amount = 0) then
    v_tax := 'vat_exempt';
  elsif q.tax_type in ('vat_included', 'vat_excluded') then
    v_tax := q.tax_type;
  elsif coalesce(q.vat_amount, 0) > 0 and v_after > 0
    and abs((v_after - coalesce(q.wht_amount, 0)) - coalesce(q.grand_total, q.total_amount, 0)) <= 0.1 then
    v_tax := 'vat_included';
  else
    v_tax := 'vat_excluded';
  end if;

  -- quotationBillingTotal
  v_after := case when coalesce(q.after_discount, 0) > 0 then q.after_discount
                  else greatest(0, coalesce(q.subtotal, 0) - coalesce(q.discount_amount, 0)) end;
  v_raw := round(case when v_after > 0 then v_after
                      else coalesce(nullif(q.grand_total, 0), nullif(q.total_amount, 0), 0) end, 2);

  -- calculateTaxBreakdown(...).totalWithVat
  if v_tax = 'vat_excluded' and v_rate > 0 then
    return round(v_raw + round(v_raw * v_rate / 100, 2), 2);
  end if;
  return v_raw;
end;
$$;

revoke execute on function public.quotation_billing_total(public.quotations) from public, anon;
grant execute on function public.quotation_billing_total(public.quotations) to authenticated, service_role;

-- existing data must already meet the rule, or the rule (or the data) is wrong
do $do$
declare
  bad text;
begin
  select string_agg(format('%s (วางบิล %s / ใบเสนอราคา %s)', q.quotation_no, b.billed, public.quotation_billing_total(q)), ', ')
  into bad
  from quotations q
  join (select quotation_id, sum(total_amount) as billed from sales_invoices
        where quotation_id is not null and status <> 'ยกเลิก' group by quotation_id) b on b.quotation_id = q.id
  where b.billed > public.quotation_billing_total(q) + 0.01;
  if bad is not null then
    raise exception '184: these quotations are already billed above their total, nothing was changed: %', bad;
  end if;
end $do$;

do $do$
declare
  def text;
  anchor constant text := 'v_wht := round(coalesce((h->>''wht_amount'')::numeric, 0), 2);';
  patch constant text := $new$
    /* bl-qt-cap-184 */
    declare
      v_qt quotations%rowtype;
      v_cap numeric;
      v_billed numeric;
    begin
      select * into v_qt from quotations where id = v_qt_id for update;
      v_cap := public.quotation_billing_total(v_qt);
      select coalesce(sum(total_amount), 0) into v_billed from sales_invoices
      where quotation_id = v_qt_id and status <> 'ยกเลิก';
      if v_billed + v_total > v_cap + 0.01 then
        raise exception 'ยอดวางบิลเกินใบเสนอราคา (วางบิลแล้ว % + ใบนี้ % เกินยอดใบเสนอราคา %)', v_billed, v_total, v_cap;
      end if;
    end;$new$;
begin
  def := pg_get_functiondef('public.create_billing_note(jsonb, jsonb)'::regprocedure);
  if position('bl-qt-cap-184' in def) = 0 then
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception 'create_billing_note: anchor not found exactly once, nothing was changed';
    end if;
    execute replace(def, anchor, anchor || patch);
  end if;
end $do$;

commit;

notify pgrst, 'reload schema';
