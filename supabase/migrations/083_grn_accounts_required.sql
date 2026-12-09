-- Goods receipt: a missing chart account now stops the receipt with an error instead of skipping the journal.
-- confirm_goods_receipt calls this function without an exception handler, so stock, accounts payable and
-- input VAT are rolled back too. A journal that is already approved is not rewritten, so it raises nothing.
-- The function is patched in place to keep the role check that 080 put into it. Safe to run again.
begin;

do $$
declare
  def text;
  anchor constant text := 'if v_jv_id is null and v_inv_acc_id is not null and v_ap_acc_id is not null then';
  guard constant text := $new$/* accounts-required-083 */
  if (v_jv_id is null or v_jv_status = 'รอดำเนินการ')
     and (v_inv_acc_id is null or v_ap_acc_id is null or (v_vat > 0 and v_vat_acc_id is null)) then
    raise exception 'ไม่พบรหัสบัญชี % ในผังบัญชี กรุณาเพิ่มบัญชีก่อน แล้วรับของอีกครั้ง',
      concat_ws(', ',
        case when v_inv_acc_id is null then '1140-01' end,
        case when v_vat > 0 and v_vat_acc_id is null then '1150-01' end,
        case when v_ap_acc_id is null then '2110-01' end);
  end if;

  $new$;
begin
  def := pg_get_functiondef('public.post_goods_receipt_accounting_and_ap(uuid)'::regprocedure);
  if position('accounts-required-083' in def) = 0 then
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception 'journal condition not found exactly once, nothing was changed';
    end if;
    execute replace(def, anchor, guard || anchor);
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
