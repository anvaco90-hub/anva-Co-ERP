-- 128: create_billing_note checks header amounts at the database (M5).
-- With quotation_id the BL amounts come from the client header (053). The client refuses an inconsistent BL
-- (createBillingForInstallment), the database did not, so another caller could post a BL whose subtotal + VAT is not its total
-- (and its AR journal from the 053 trigger).
-- Now refused: a negative subtotal or VAT, or subtotal + VAT differing from the total by more than 0.01.
-- Same tolerance as the client. 053's body is unchanged apart from the inserted check (marker /* bl-amount-check-128 */);
-- the check is added by pg_get_functiondef + anchor, idempotent, and stops with nothing changed
-- if the anchor is not found exactly once.
begin;

do $do$
declare
  def text;
  anchor constant text := 'v_wht := round(coalesce((h->>''wht_amount'')::numeric, 0), 2);';
  patch constant text := $new$
    /* bl-amount-check-128 */
    if v_sub < 0 or v_vat < 0 or abs(v_sub + v_vat - v_total) > 0.01 then
      raise exception 'ยอดใบวางบิลไม่ถูกต้อง (ยอดก่อนภาษี % + ภาษี % ไม่เท่ากับยอดรวม %)', v_sub, v_vat, v_total;
    end if;$new$;
begin
  def := pg_get_functiondef('public.create_billing_note(jsonb, jsonb)'::regprocedure);
  if position('bl-amount-check-128' in def) = 0 then
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception 'create_billing_note: anchor not found exactly once, nothing was changed';
    end if;
    execute replace(def, anchor, anchor || patch);
  end if;
end $do$;

commit;

notify pgrst, 'reload schema';
