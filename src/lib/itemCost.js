// The average cost of an item with stock is its inventory value in the books (1140-01): editing it by hand
// changes the value without a journal. Migration 211 refuses it in the database too.
export const costLocked = (item) => Number(item?.qty_on_hand) > 0

// sent only when edited: a goods receipt may have moved the average while the form was open
export const costPatch = (item, cost) => (costLocked(item) || cost === Number(item?.avg_unit_cost || 0) ? {} : { avg_unit_cost: cost })
