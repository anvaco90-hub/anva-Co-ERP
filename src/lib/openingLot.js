// Starting stock typed on the item form must have a lot too: reports, quotation stock checks
// and FIFO issue read stock_lots, not inventory_items.qty_on_hand.
export function openingLotPayload(itemId, qty, unitCost, receivedDate) {
  const q = Number(qty)
  if (!(q > 0)) return null
  return {
    item_id: itemId,
    source_project_id: null,
    lot_type: 'migration',
    qty_received: q,
    qty_remaining: q,
    unit_cost: Number(unitCost) || 0,
    received_date: receivedDate,
  }
}
