-- 127: confirm_goods_receipt checks the PO at the database (M4).
--   * locks the PO row, so two receipts of the same PO run one after the other
--   * refuses a cancelled PO
--   * refuses a line that is not on this PO
--   * refuses a line whose received-so-far + this receipt is above the ordered quantity
-- Before this the checks lived only in the client (goodsReceiptAccounting.js); another caller could over-receive.
-- The live function was patched by 070/071/080/083, so it is rewritten through pg_get_functiondef and only a block
-- is inserted before its first statement (marker /* gr-guard-127 */). Idempotent: skips when the marker is there,
-- and stops with nothing changed when the anchor is not found exactly once.
begin;

do $do$
declare
  def text;
  anchor constant text := 'perform set_config(''anva.skip_gri_trigger'', ''on'', true);';
  patch constant text := $new$/* gr-guard-127 */
  declare
    v_g_po purchase_orders%rowtype;
    v_g_line record;
    v_g_poi purchase_order_items%rowtype;
  begin
    select * into v_g_po from purchase_orders where id = p_po_id for update;
    if not found then
      raise exception 'ไม่พบใบสั่งซื้อ';
    end if;
    if v_g_po.status = 'cancelled' then
      raise exception 'ใบสั่งซื้อ % ถูกยกเลิกแล้ว รับของไม่ได้', v_g_po.po_no;
    end if;
    for v_g_line in
      select (e->>'po_item_id')::uuid as poi_id, sum(coalesce((e->>'qty_received')::numeric, 0)) as q
      from jsonb_array_elements(p_items) e
      where coalesce((e->>'qty_received')::numeric, 0) > 0
      group by 1
    loop
      select * into v_g_poi from purchase_order_items where id = v_g_line.poi_id and po_id = p_po_id for update;
      if not found then
        raise exception 'มีรายการที่ไม่อยู่ในใบสั่งซื้อ %', v_g_po.po_no;
      end if;
      if coalesce(v_g_poi.qty_received, 0) + v_g_line.q > v_g_poi.quantity + 0.005 then
        raise exception 'รับของ "%" เกินจำนวนที่สั่ง (สั่ง %, รับแล้ว %, รับครั้งนี้ %)',
          v_g_poi.item_name, v_g_poi.quantity, coalesce(v_g_poi.qty_received, 0), v_g_line.q;
      end if;
    end loop;
  end;

  $new$;
begin
  def := pg_get_functiondef('public.confirm_goods_receipt(uuid, jsonb)'::regprocedure);
  if position('gr-guard-127' in def) = 0 then
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception 'confirm_goods_receipt: anchor not found exactly once, nothing was changed';
    end if;
    execute replace(def, anchor, patch || anchor);
  end if;
end $do$;

commit;

notify pgrst, 'reload schema';
