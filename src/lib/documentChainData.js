import { supabase as defaultSupabase, fetchAll } from './supabase.js'
import { fetchQuotationLinkedDocs } from './salesBilling.js'
import { extractPrSourceQuotation } from './salesFlowUtils.js'
import { computeQuotationShortfall } from './quotationStockCheck.js'

const unwrap = ({ data, error }) => {
  if (error) throw error
  return data
}

// the page's own row is fresher than the matched copy, which keeps its line items
const withCurrent = (list = [], current) => {
  if (!current) return list
  const found = list.find((d) => d.id === current.id)
  return found ? list.map((d) => (d === found ? { ...found, ...current } : d)) : [current, ...list]
}

async function findSourceQuotation(pr, po, client) {
  const own = extractPrSourceQuotation(po)
  const parent = extractPrSourceQuotation(pr)
  const id = own.quotationId || parent.quotationId
  const no = own.quotationNo || parent.quotationNo
  if (!id && !no) return null
  const query = client.from('quotations').select('*')
  return unwrap(await (id ? query.eq('id', id) : query.eq('quotation_no', no)).maybeSingle())
}

// The stock list is the biggest read of the chain. The chain loads twice when a page opens (refreshKey changes), so loads
// that overlap share one read. The read is dropped as soon as it settles: stock moves on other pages (receipt, issue,
// adjust, item edit), so a later load must never be served an old list.
const inventoryInFlight = new Map()

export const loadInventory = (client) => {
  if (inventoryInFlight.has(client)) return inventoryInFlight.get(client)
  const promise = fetchAll(() => client.from('inventory_items').select('id, item_code, item_name, unit, qty_on_hand, avg_unit_cost'))
  inventoryInFlight.set(client, promise)
  const done = () => { if (inventoryInFlight.get(client) === promise) inventoryInFlight.delete(client) }
  promise.then(done, done)
  return promise
}

/** Everything buildDocumentChain needs on the PR and PO pages. */
export async function loadDocumentChain({ pr, po, knownPos = null }, client = defaultSupabase) {
  const quotation = await findSourceQuotation(pr, po, client)

  if (!quotation) {
    // PRDetail already holds the PR's POs: pass them as knownPos to skip the query
    let pos = knownPos || []
    if (pr && !knownPos) {
      pos = unwrap(await client.from('purchase_orders').select('id, po_no, pr_id, status').eq('pr_id', pr.id)) || []
    }
    return { quotation: null, prs: pr ? [pr] : [], pos: withCurrent(pos, po) }
  }

  const [itemsRes, linkedDocs, invRes] = await Promise.all([
    client.from('quotation_items').select('*').eq('quotation_id', quotation.id),
    fetchQuotationLinkedDocs(quotation, client),
    loadInventory(client),
  ])
  const items = unwrap(itemsRes) || []
  const docs = { ...linkedDocs, prs: withCurrent(linkedDocs.prs, pr), pos: withCurrent(linkedDocs.pos, po) }
  const { stockRows, stockSummary, prCoverage } = computeQuotationShortfall({
    quotation,
    items,
    inventoryItems: unwrap(invRes) || [],
    linkedDocs: docs,
  })

  return {
    quotation,
    items,
    prs: docs.prs,
    pos: docs.pos,
    invoices: docs.invoices,
    issues: docs.issues,
    stockRows,
    stockSummary,
    uncoveredCount: prCoverage.uncoveredCount,
  }
}
