import { supabase as defaultSupabase, fetchAll } from './supabase.js'
import { fetchQuotationLinkedDocs } from './salesBilling.js'
import { buildIssuedQtyByItemId, executeQuotationDirectStockIssue } from './quotationStockCheck.js'

const must = ({ data, error }) => {
  if (error) throw new Error(error.message)
  return data
}

// Every read of "what was already issued" must fail loudly: an empty answer would issue the same goods twice.
export async function readIssuedQty(quotationNo, client = defaultSupabase) {
  const rows = must(await client
    .from('stock_issues')
    .select('id, approval_status, stock_issue_items(item_id, quantity)')
    .ilike('notes', `%${quotationNo}%`))
  return buildIssuedQtyByItemId(rows || [])
}

/** Issue to the customer right after a PO receipt. Never throws (the receipt is saved): returns the text to append. */
export async function issueAfterReceipt(quotationId, actor, {
  client = defaultSupabase,
  fetchDocs = fetchQuotationLinkedDocs,
  issueStock = executeQuotationDirectStockIssue,
  readAll = fetchAll,
} = {}) {
  const notIssued = (why) => ` แต่ยังไม่ได้เบิกส่งลูกค้า: ${why} (ของเข้าสโตร์แล้ว ไม่ต้องรับซ้ำ ให้เบิกจากหน้าเบิกของ)`
  try {
    const [qtRes, qiRes, invRes] = await Promise.all([
      client.from('quotations').select('*').eq('id', quotationId).single(),
      client.from('quotation_items').select('*').eq('quotation_id', quotationId),
      readAll(() => client.from('inventory_items').select('id, item_code, item_name, unit, qty_on_hand, avg_unit_cost')),
    ])
    const quotation = must(qtRes)
    const quotationItems = must(qiRes) || []
    const inventoryItems = must(invRes) || []
    const docs = await fetchDocs(quotation)
    if ((docs.loadErrors || []).some((e) => e.table === 'stock_issues')) return notIssued('อ่านรายการเบิกเดิมไม่สำเร็จ')
    const res = await issueStock({
      quotation,
      quotationItems,
      inventoryItems,
      alreadyIssuedQtyByItemId: buildIssuedQtyByItemId(docs.issues || []),
      actor,
    })
    if (res?.reason === 'already_delivered') return ` (${res.message})`
    return res?.ok ? ` และ${res.message}` : notIssued(res?.message || 'ไม่ทราบสาเหตุ')
  } catch (err) {
    return notIssued(err.message)
  }
}
