-- VAT-included PO: the receipt journal, input VAT and accounts payable now start from the PO price instead of
-- cost x qty x 1.07, where the cost was already rounded to 2 decimals (300 x 2 posted as 599.99).
-- A unit cost that no longer matches the PO price (edited receipt) is grossed up as before.
-- Same rule as computeGrnFinancials in src/lib/goodsReceiptUtils.js.
-- Existing rows are not recalculated. The function is patched in place to keep the guards that 080 and 083
-- put into it. Safe to run again.
begin;

do $$
declare
  def text;
  batch_anchor constant text := 'v_net := round(v_subtotal + v_vat, 2);';
  ap_anchor constant text := 'v_ap_total_debt := greatest(0, round(v_cum_pre_vat + v_cum_vat - v_cum_wht, 2));';
  batch_patch constant text := $new$
  /* satang-092 */
  if v_eff_tax_type = 'vat_included' and v_eff_vat_rate > 0 then
    select round(coalesce(sum(gri.qty_received * case
             when poi.unit_price > 0
              and round(poi.unit_price * 100.0 / (100.0 + v_eff_vat_rate), 2) = gri.unit_cost then poi.unit_price
             else coalesce(gri.unit_cost, 0) * (100.0 + v_eff_vat_rate) / 100.0
           end), 0), 2)
    into v_net
    from public.goods_receipt_items gri
    left join public.purchase_order_items poi on poi.id = gri.po_item_id
    where gri.grn_id = p_grn_id;

    v_vat := round(v_net * v_eff_vat_rate / (100.0 + v_eff_vat_rate), 2);
    v_subtotal := v_net - v_vat;
  end if;
$new$;
  ap_patch constant text := $new$if v_eff_tax_type = 'vat_included' and v_eff_vat_rate > 0 then
      select round(coalesce(sum(gri.qty_received * case
               when poi.unit_price > 0
                and round(poi.unit_price * 100.0 / (100.0 + v_eff_vat_rate), 2) = gri.unit_cost then poi.unit_price
               else coalesce(gri.unit_cost, 0) * (100.0 + v_eff_vat_rate) / 100.0
             end), 0), 2)
      into v_ap_total_debt
      from public.goods_receipt_items gri
      join public.goods_receipts gr on gr.id = gri.grn_id
      left join public.purchase_order_items poi on poi.id = gri.po_item_id
      where gr.po_id = v_gr.po_id;

      v_cum_vat := round(v_ap_total_debt * v_eff_vat_rate / (100.0 + v_eff_vat_rate), 2);
      v_cum_pre_vat := v_ap_total_debt - v_cum_vat;
      v_cum_wht := case when v_wht_rate > 0 then round(v_cum_pre_vat * (v_wht_rate / 100.0), 2) else 0 end;
    end if;

    $new$;
begin
  def := pg_get_functiondef('public.post_goods_receipt_accounting_and_ap(uuid)'::regprocedure);
  if position('satang-092' in def) = 0 then
    if (length(def) - length(replace(def, batch_anchor, ''))) / length(batch_anchor) <> 1
       or (length(def) - length(replace(def, ap_anchor, ''))) / length(ap_anchor) <> 1 then
      raise exception 'anchor line not found exactly once, nothing was changed';
    end if;
    def := replace(def, batch_anchor, batch_anchor || batch_patch);
    execute replace(def, ap_anchor, ap_patch || ap_anchor);
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
