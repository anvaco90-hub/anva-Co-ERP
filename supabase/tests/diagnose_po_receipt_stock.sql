-- READ-ONLY diagnostic: single SELECT, no DDL/DML. Safe to run.
-- Run in the Supabase SQL Editor of the PREVIEW project (nlcqwnarugheqhlbipfr).
-- Edit the pattern in `params` below (ILIKE; keep the % signs), then run.
-- qty_gap = lots_remaining - qty_on_hand (0 means lots and item balance agree).
with params as (select '%ชื่อสินค้า%'::text as pat),
items as (
  select i.id, i.item_code, i.item_name, i.qty_on_hand
  from inventory_items i, params p
  where i.item_name ilike p.pat
),
lots as (
  select item_id, sum(qty_remaining) as lots_remaining
  from stock_lots
  group by item_id
),
-- distinct GRN lines reached through lots, so a GRN line with 2 lots counts once
received as (
  select x.item_id, sum(g.qty_received) as grn_qty_received
  from (select distinct item_id, grn_item_id from stock_lots where grn_item_id is not null) x
  join goods_receipt_items g on g.id = x.grn_item_id
  group by x.item_id
),
adj as (
  select item_id,
         jsonb_agg(jsonb_build_object(
           'adj_no', adj_no, 'qty_before', qty_before,
           'qty_after', qty_after, 'reason', reason
         ) order by created_at) as adjustments
  from stock_adjustments
  group by item_id
),
grns as (
  select poi.item_id, string_agg(distinct gr.grn_no, ', ' order by gr.grn_no) as grn_nos
  from purchase_order_items poi
  join goods_receipts gr on gr.po_id = poi.po_id
  where poi.item_id is not null
  group by poi.item_id
)
select
  it.item_code,
  it.item_name,
  it.qty_on_hand,
  coalesce(l.lots_remaining, 0)                    as lots_remaining,
  coalesce(r.grn_qty_received, 0)                  as grn_qty_received,
  coalesce(l.lots_remaining, 0) - it.qty_on_hand   as qty_gap,
  coalesce(a.adjustments, '[]'::jsonb)             as adjustments,
  g.grn_nos
from items it
left join lots     l on l.item_id = it.id
left join received r on r.item_id = it.id
left join adj      a on a.item_id = it.id
left join grns     g on g.item_id = it.id
order by it.item_name;
