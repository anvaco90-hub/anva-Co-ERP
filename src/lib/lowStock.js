// At or below its reorder point. A deactivated item is not bought again, so it never asks for a reorder.
export const needsReorder = (item) =>
  item?.is_active !== false && Number(item?.reorder_point) > 0 && Number(item?.qty_on_hand) <= Number(item?.reorder_point)
