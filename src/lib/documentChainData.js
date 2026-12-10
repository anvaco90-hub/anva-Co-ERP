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

// The stock list is the biggest read of the chain and is the same for every PR/PO opened close together.
// shortcut: 20 s cache of the whole list per page session; a reload caused by a status change passes fresh: true, so a
// receipt is never judged against stale stock. Upgrade to a server-side stock check if the list grows large.
const INVENTORY_TTL_MS = 20000
let inventoryCache = null

const loadInventory = (client, fresh) => {
  const run = () => fetchAll(() => client.from('inventory_items').select('id, item_code, item_name, unit, qty_on_hand, avg_unit_cost'))
  if (client !== defaultSupabase) return run()
  if (!fresh && inventoryCache && Date.now() - inventoryCache.at < INVENTORY_TTL_MS) return inventoryCache.promise
  const promise = run()
  inventoryCache = { at: Date.now(), promise }
  // a failed read must not be served again
  promise.then((res) => { if (res?.error && inventoryCache?.promise === promise) inventoryCache = null }, () => { if (inventoryCache?.promise === promise) inventoryCache = null })
  return promise
}

/** Everything buildDocumentChain needs on the PR and PO pages. */
export async function loadDocumentChain({ pr, po, knownPos = null, fresh = false }, client = defaultSupabase) {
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
    loadInventory(client, fresh),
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
