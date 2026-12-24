// The average cost of an item with stock is its inventory value in the books (1140-01): editing it by hand
// changes the value without a journal. Migration 202 refuses it in the database too.
export const costLocked = (item) => Number(item?.qty_on_hand) > 0

export const costPatch = (item, cost) => (costLocked(item) ? {} : { avg_unit_cost: cost })
