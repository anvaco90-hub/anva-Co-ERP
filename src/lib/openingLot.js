import { supabase as defaultSupabase } from './supabase.js'
import { rpcErrorText } from './rpcErrors.js'
import { nextItemCode } from './nextItemCode.js'

// Starting stock typed on the item form needs a lot (reports, quotation stock checks and FIFO issue read
// stock_lots) and a journal. RPC create_item_with_opening (migration 200) writes item, lot and journal together.
export async function createItemWithOpening(item, prefix, client = defaultSupabase) {
  let code = item.item_code
  for (let attempt = 1; ; attempt++) {
    const { data, error } = await client.rpc('create_item_with_opening', {
      p_item_code: code,
      p_item_name: item.item_name,
      p_unit: item.unit,
      p_category_id: item.category_id,
      p_qty: item.qty,
      p_unit_cost: item.unit_cost,
      p_reorder_point: item.reorder_point,
      p_image_url: item.image_url,
      p_date: item.date,
    })
    if (!error) return { itemId: data.item_id, itemCode: code, entryNo: data.entry_no }
    // another item took this code in the meantime: try the next one
    const codeTaken = error.code === '23505' && `${error.message} ${error.details || ''}`.includes('item_code')
    if (!codeTaken || attempt >= 5) throw Object.assign(new Error(rpcErrorText(error)), { code: error.code })
    code = nextItemCode(prefix, [code])
  }
}
