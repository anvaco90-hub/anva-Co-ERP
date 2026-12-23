import { supabase as defaultSupabase } from './supabase.js'
import { isCancelledStatus } from './projectFinancials.js'
import {
  buildQuotationPoQuerySpecs,
  buildQuotationPrQuerySpecs,
  buildQuotationIssueQuerySpecs,
} from './salesFlowUtils.js'
import { createBillingForInstallment, fetchDocChain } from './salesDocumentsApi.js'
import { installmentStatus, quotationBillingTotal, resolveInstallments } from './salesDocuments.js'
import { localToday } from './dates.js'

/**
 * Whole-QT billing kept for existing callers: delegates to the single full installment BL.
 * The BL insert fires the DB trigger that posts the journal.
 */
export async function ensureSalesInvoiceForQuotation(
  { quotation, issueDate = localToday(), dueDays = 30, customerPoNo = '' },
  client = defaultSupabase
) {
  if (!quotation?.id) {
    throw new Error('ไม่พบรหัสอ้างอิงใบเสนอราคาสำหรับออกใบแจ้งหนี้')
  }
  const [installment] = resolveInstallments({ plan: 'single', total: quotationBillingTotal(quotation) })
  const { billing, created } = await createBillingForInstallment(
    { quotation, installment, issueDate, dueDays, customerPoNo },
    client
  )
  return { invoice: billing, created }
}

/** Installments of a QT with status and active BL, plus the receipts/BLs they derive from. */
export async function loadQuotationInstallments(quotation, client = defaultSupabase) {
  const [{ data: dbRows, error }, chain] = await Promise.all([
    client.from('quotation_installments').select('*').eq('quotation_id', quotation.id).order('seq'),
    fetchDocChain('QT', quotation.id, client),
  ])
  if (error) throw error
  const installments = resolveInstallments({
    plan: quotation.payment_plan || 'single',
    rows: dbRows || [],
    total: quotationBillingTotal(quotation),
  }).map((inst) => ({
    ...inst,
    id: (dbRows || []).find((r) => r.seq === inst.seq)?.id || null,
    status: installmentStatus(inst, chain.billings, chain.receipts),
    billing: chain.billings.find(
      (b) =>
        !isCancelledStatus(b.status) &&
        (b.installment_seq === inst.seq || (inst.seq === 1 && (b.installment_seq == null || b.is_legacy)))
    ),
  }))
  return { installments, ...chain }
}

/** Create the BL for the first installment that has none yet. */
export async function createNextInstallmentBilling(quotation, opts = {}, client = defaultSupabase) {
  const { installments } = await loadQuotationInstallments(quotation, client)
  const next = installments.find((i) => i.status === 'ยังไม่วางบิล')
  if (!next) throw new Error('ทุกงวดออกใบวางบิลครบแล้ว')
  return createBillingForInstallment({ quotation, installment: next, ...opts }, client)
}

/**
 * Fetch linked Purchasing (PR/PO), Store Issues (`stock_issues`), and AR Billing (`sales_invoices`) records for a quotation.
 */
export async function fetchQuotationLinkedDocs(quotation, client = defaultSupabase) {
  if (!quotation?.id) {
    return { prs: [], pos: [], invoices: [], issues: [], taxReceipts: [], loadErrors: [] }
  }

  // reads that failed: the caller must not treat their empty lists as "none exist" (e.g. the direct-issue flow)
  const loadErrors = []
  const noteError = (table, error) => loadErrors.push({ table, message: error?.message || String(error || 'error') })

  const prSpecs = buildQuotationPrQuerySpecs(quotation)
  const issueSpecs = buildQuotationIssueQuerySpecs(quotation)

  const runFilteredQuery = async ({ table, select, orFilter, orderBy }) => {
    if (!orFilter) return { error: null, data: [] }
    return client.from(table).select(select).or(orFilter).order(orderBy, { ascending: false })
  }

  const safePrQuery = async () => {
    const res = await runFilteredQuery({
      table: 'purchase_requisitions',
      select: prSpecs.primarySelect,
      orFilter: prSpecs.primaryOr,
      orderBy: 'request_date',
    })
    if (!res.error) return res.data || []

    const fb = await runFilteredQuery({
      table: 'purchase_requisitions',
      select: prSpecs.fallbackSelect,
      orFilter: prSpecs.fallbackOr,
      orderBy: 'request_date',
    })
    if (fb.error) noteError('purchase_requisitions', fb.error)
    return fb.error ? [] : fb.data || []
  }

  const safeIssueQuery = async () => {
    if (!issueSpecs.orFilter) return []
    try {
      const res = await runFilteredQuery({
        table: 'stock_issues',
        select: issueSpecs.select,
        orFilter: issueSpecs.orFilter,
        orderBy: 'created_at',
      })
      if (res.error) {
        noteError('stock_issues', res.error)
        return []
      }
      return res.data || []
    } catch (err) {
      noteError('stock_issues', err)
      return []
    }
  }

  const [invRes, prsList, issuesList] = await Promise.all([
    client
      .from('sales_invoices')
      .select('*')
      .eq('quotation_id', quotation.id)
      .order('created_at', { ascending: false }),
    safePrQuery(),
    safeIssueQuery(),
  ])

  const matchedPrIds = (prsList || []).map((p) => p?.id).filter(Boolean)
  const poSpecs = buildQuotationPoQuerySpecs(quotation, matchedPrIds)

  const safePoQuery = async () => {
    const res = await runFilteredQuery({
      table: 'purchase_orders',
      select: poSpecs.primarySelect,
      orFilter: poSpecs.primaryOr,
      orderBy: 'order_date',
    })
    if (!res.error) return res.data || []

    // Fallback if quotation_id / sales_quotation_no not yet migrated
    const fb = await runFilteredQuery({
      table: 'purchase_orders',
      select: poSpecs.fallbackSelect,
      orFilter: poSpecs.fallbackOr,
      orderBy: 'order_date',
    })
    if (fb.error) noteError('purchase_orders', fb.error)
    return fb.error ? [] : fb.data || []
  }

  const groupBy = (rows, key) => {
    const map = new Map()
    for (const row of rows) {
      const list = map.get(row[key]) || []
      list.push(row)
      map.set(row[key], list)
    }
    return map
  }

  // the four follow-up reads do not depend on each other: run them together
  const loadPrs = async () => {
    if (matchedPrIds.length === 0) return prsList
    try {
      const prItemsRes = await client
        .from('purchase_requisition_items')
        .select('id, pr_id, item_name, quantity, unit, estimated_price')
        .in('pr_id', matchedPrIds)
      if (!prItemsRes.error && Array.isArray(prItemsRes.data)) {
        const itemsByPr = groupBy(prItemsRes.data, 'pr_id')
        return prsList.map((pr) => ({ ...pr, purchase_requisition_items: itemsByPr.get(pr.id) || [] }))
      }
    } catch {
      // keep prsList without item breakdown if query is unavailable
    }
    return prsList
  }

  const loadPos = async () => {
    const posList = await safePoQuery()
    if (posList.length === 0) return posList
    try {
      const poIds = posList.map((po) => po.id).filter(Boolean)
      if (poIds.length > 0) {
        const itemsRes = await client
          .from('purchase_order_items')
          .select('id, po_id, pr_item_id, item_name, unit, quantity, qty_received, unit_price')
          .in('po_id', poIds)
        if (!itemsRes.error && Array.isArray(itemsRes.data)) {
          const itemsByPo = groupBy(itemsRes.data, 'po_id')
          return posList.map((po) => ({ ...po, purchase_order_items: itemsByPo.get(po.id) || [] }))
        }
      }
    } catch {
      // keep posList without item breakdown if query is unavailable
    }
    return posList
  }

  const loadIssues = async () => {
    if (!issuesList || issuesList.length === 0) return issuesList
    try {
      const issueIds = issuesList.map((iss) => iss.id).filter(Boolean)
      if (issueIds.length > 0) {
        const { data: issueItems } = await client
          .from('stock_issue_items')
          .select('id, issue_id, item_id, quantity, unit_cost')
          .in('issue_id', issueIds)
        if (issueItems && Array.isArray(issueItems)) {
          const itemsByIssue = groupBy(issueItems, 'issue_id')
          return issuesList.map((iss) => ({ ...iss, stock_issue_items: itemsByIssue.get(iss.id) || [] }))
        }
      }
    } catch {
      // keep safe issuesList
    }
    return issuesList
  }

  if (invRes.error) noteError('sales_invoices', invRes.error)
  const invoices = invRes.error ? [] : invRes.data || []
  const loadTaxReceipts = async () => {
    if (invoices.length === 0) return []
    const rcRes = await client
      .from('tax_receipts')
      .select('*')
      .in('billing_id', invoices.map((b) => b.id))
      .order('created_at', { ascending: false })
    if (rcRes.error) noteError('tax_receipts', rcRes.error)
    return rcRes.error ? [] : rcRes.data || []
  }

  const [enrichedPrs, posList, enrichedIssues, taxReceipts] = await Promise.all([
    loadPrs(),
    loadPos(),
    loadIssues(),
    loadTaxReceipts(),
  ])

  return {
    invoices,
    taxReceipts,
    pos: posList,
    prs: enrichedPrs,
    issues: enrichedIssues,
    loadErrors,
  }
}
