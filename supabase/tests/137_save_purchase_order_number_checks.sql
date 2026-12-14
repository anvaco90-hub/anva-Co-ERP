-- save_purchase_order PO number check (migration 137). Run in the SQL Editor of project uvtwigedoqnjevamcvre. Rolls back (ends with raise exception RESULT).
-- A direct PO must get a number from the PO series (PO2026-0001 style), never a random one. Needs at least one vendor.
do $$
declare
  v_out text := '';
  v_vendor uuid;
  v_po uuid;
  v_no text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  select id into v_vendor from vendors limit 1;
  begin
    v_po := (public.save_purchase_order(null, null, null, v_vendor, '[{"item_name":"ZZ a","quantity":1,"unit":"ชิ้น","unit_price":10}]'::jsonb, '{}'::jsonb)->>'id')::uuid;
    select po_no into v_no from purchase_orders where id = v_po;
    v_out := v_out || format(E'\n1 direct PO number: %s %s', v_no, case when v_no ~ '^PO[0-9]{4}-[0-9]{4}$' then 'ok' else 'FAIL' end);
  exception when others then v_out := v_out || E'\n1 direct PO number: FAIL(' || sqlerrm || ')'; end;
  raise exception 'RESULT:%', v_out;
end $$;
