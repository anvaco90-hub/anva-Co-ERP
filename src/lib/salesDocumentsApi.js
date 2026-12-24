import { supabase as defaultSupabase, fetchAll } from './supabase.js'
import {
  fetchUnifiedCustomers,
  ensureLegacyCustomerId,
  ensureContactIdForEntity,
} from './contactsSync.js'
import { normalizeName, normalizeTaxId } from './contactsUtils.js'
import { isCancelledStatus } from './projectFinancials.js'
import { buildSalesInvoicePayload } from './salesFlowUtils.js'
import { inferQuotationTaxType } from './tax.js'
import {
  buildBillingAmounts,
  canBillQuotation,
  defaultVatPoint,
  billedInstallmentSeqs,
  QT_NOT_BILLABLE,
  quotationBillingTotal,
  validateInstallmentPlan,
} from './salesDocuments.js'
import { localToday } from './dates.js'

const unwrap = ({ data, error }) => {
  if (error) throw error
  return data
}

/** Match unified customer and ensure valid FKs for both `customer_id` and `contact_id`. */
export async function resolveBillingParties(quotation, client = defaultSupabase) {
  // a failed lookup stops here: read as "no customer" the bill would be posted with nobody to collect from
  const unifiedCustomers = await fetchUnifiedCustomers({}, client)
  const normCustName = normalizeName(quotation.customer_name)
  const normTax = normalizeTaxId(quotation.customer_tax_id)

  const matchedCustomer =
    unifiedCustomers.find((c) => normTax.length >= 10 && normalizeTaxId(c.tax_id) === normTax) ||
    unifiedCustomers.find((c) => normCustName && normalizeName(c.customer_name || c.name) === normCustName) ||
    (quotation.customer_id
      ? unifiedCustomers.find(
          (c) => c.id === quotation.customer_id || c.legacyCustomerId === quotation.customer_id
        )
      : null)

  let customerId = quotation.customer_id || null
  let contactId = matchedCustomer?.contactId || null

  if (matchedCustomer) {
    if (!customerId) {
      customerId = await ensureLegacyCustomerId(matchedCustomer, client)
    }
    if (!contactId) {
      contactId = await ensureContactIdForEntity(matchedCustomer, 'customer', client).catch(() => null)
    }
  } else if (quotation.customer_name) {
    const synthetic = {
      customer_name: quotation.customer_name,
      tax_id: quotation.customer_tax_id || null,
      address: quotation.customer_address || null,
      postal_code: quotation.customer_postal_code || null,
    }
    customerId = await ensureLegacyCustomerId(synthetic, client)
    contactId = await ensureContactIdForEntity(synthetic, 'customer', client).catch(() => null)
  }
  return { customerId, contactId }
}

/**
 * Find the active BL for (quotation, installment seq) or create one.
 * The insert fires a DB trigger that posts the journal; never post from JS.
 */
export async function createBillingForInstallment(
  {
    quotation,
    installment,
    issueDate = localToday(),
    dueDays = 30,
    customerPoNo = '',
    notes = null,
  },
  client = defaultSupabase
) {
  if (!quotation?.id) throw new Error('ไม่พบรหัสอ้างอิงใบเสนอราคาสำหรับออกใบวางบิล')

  // fresh status: the passed quotation may be stale
  const [fresh] = unwrap(await client.from('quotations').select('id, status').eq('id', quotation.id)) || []
  if ((fresh?.status ?? quotation.status) === 'cancelled') {
    throw new Error('ใบเสนอราคาถูกยกเลิกแล้ว ออกใบวางบิลไม่ได้')
  }

  const findActive = async () => {
    const { data: existingList } = await client
      .from('sales_invoices')
      .select('*')
      .eq('quotation_id', quotation.id)
      .order('created_at', { ascending: false })
    // seq 1 also adopts an active legacy BL (installment_seq null) so legacy QTs are not double-billed
    return (existingList || []).find(
      (b) =>
        !isCancelledStatus(b.status) &&
        (b.installment_seq === installment.seq ||
          (installment.seq === 1 && (b.installment_seq == null || b.is_legacy)))
    )
  }
  const activeExisting = await findActive()
  if (activeExisting) return { billing: activeExisting, created: false }

  const { customerId, contactId } = await resolveBillingParties(quotation, client)

  const payload = buildSalesInvoicePayload({ quotation, customerId, contactId, invoiceNo: null, issueDate, dueDays, customerPoNo })
  const amounts = buildBillingAmounts({ quotation, installmentAmount: installment.amount })
  // create_billing_note checks only that the parts add up (128) and the quotation cap (184), not this installment's share: never send a BL whose parts do not add up
  if (!(amounts.total_amount > 0) || Math.abs(amounts.subtotal + amounts.vat_amount - amounts.total_amount) > 0.01) {
    throw new Error('ยอดใบวางบิลไม่ถูกต้อง (ยอดก่อนภาษี + ภาษี ไม่เท่ากับยอดรวม) ยังไม่ได้ออกใบวางบิล')
  }
  const header = {
    quotation_id: quotation.id,
    installment_id: installment.id || null,
    installment_seq: installment.seq,
    customer_id: payload.customer_id,
    contact_id: payload.contact_id,
    project_id: payload.project_id,
    issue_date: payload.issue_date,
    due_date: payload.due_date,
    customer_name: quotation.customer_name || null,
    customer_tax_id: quotation.customer_tax_id || null,
    // sales_invoices has no postal column: keep it in the address, as the QT print shows it
    customer_address: [quotation.customer_address, quotation.customer_postal_code].filter(Boolean).join(' ') || null,
    customer_branch: quotation.customer_branch || null,
    tax_type: inferQuotationTaxType(quotation),
    sale_type: SALE_TYPES.includes(quotation.type) ? quotation.type : null,
    vat_point: quotation.vat_point || defaultVatPoint(quotation.type),
    discount_amount: payload.discount_amount,
    notes: notes || payload.notes,
    ...amounts,
  }
  // one descriptive line; the BL amounts come from the header (installment split of the QT total)
  const items = [{
    item_name: `งวดที่ ${installment.seq}${installment.label ? ` (${installment.label})` : ''} ตามใบเสนอราคา ${quotation.quotation_no || ''}`.trim(),
    quantity: 1,
    unit_price: amounts.subtotal,
    discount_percent: 0,
  }]

  const { data, error } = await client.rpc('create_billing_note', { p_header: header, p_items: items })
  if (!error && data) return { billing: data, created: true }
  // someone else created this installment's BL first: return theirs, never a second BL
  if (String(error?.message || '').includes('ux_bl_active_installment')) {
    const winner = await findActive()
    if (winner) return { billing: winner, created: false }
  }
  throw error || new Error('ไม่สามารถสร้างใบวางบิลได้')
}

const SALE_TYPES = ['project', 'product']

/** Unreferenced BL (or any BL): header + items, amounts recomputed server-side when there is no QT. */
export async function createBillingNote(header, items, client = defaultSupabase) {
  return unwrap(await client.rpc('create_billing_note', { p_header: header, p_items: items }))
}

/** Cash sale INV without a BL. */
export async function createCashTaxReceipt({ header, items, receiveAccountCode, whtRate = 0, slipKeys = [] }, client = defaultSupabase) {
  return unwrap(
    await client.rpc('create_cash_tax_receipt', {
      p_header: header,
      p_items: items,
      p_receive_account_code: receiveAccountCode,
      p_wht_rate: whtRate,
      p_slip_keys: slipKeys,
    })
  )
}

export async function createTaxReceipt(
  { billingId, issueDate, receivedDate, receiveAccountCode, whtRate = 0, slipKeys = [], notes = null, amount = null },
  client = defaultSupabase
) {
  return unwrap(
    await client.rpc('create_tax_receipt', {
      p_billing_id: billingId,
      p_issue_date: issueDate,
      p_received_date: receivedDate,
      p_receive_account_code: receiveAccountCode,
      p_wht_rate: whtRate,
      p_slip_keys: slipKeys,
      p_notes: notes,
      // 103 adds p_amount; omitted for a full receipt so the pre-103 function still matches
      ...(amount == null ? {} : { p_amount: amount }),
    })
  )
}

export async function previewCancel(docType, docId, client = defaultSupabase) {
  return (
    unwrap(
      await client.rpc('cancel_sales_document', {
        p_doc_type: docType,
        p_doc_id: docId,
        p_reason: null,
        p_preview: true,
      })
    ) || []
  )
}

export async function cancelDocument(docType, docId, reason, client = defaultSupabase) {
  unwrap(
    await client.rpc('cancel_sales_document', {
      p_doc_type: docType,
      p_doc_id: docId,
      p_reason: reason,
      p_preview: false,
    })
  )
}

const DOC_LIST = {
  BL: { table: 'sales_invoices', noCol: 'invoice_no' },
  INV: { table: 'tax_receipts', noCol: 'receipt_no' },
  CN: { table: 'credit_notes', noCol: 'cn_no' },
}

export async function fetchSalesDocs(
  docType,
  { search = '', status = '', dateFrom = '', dateTo = '', page = 1, pageSize = 20 } = {},
  client = defaultSupabase
) {
  const { table, noCol } = DOC_LIST[docType] || {}
  if (!table) throw new Error(`ไม่รู้จักประเภทเอกสาร ${docType}`)
  const term = String(search).trim().replace(/[,()%]/g, ' ')
  const filtered = (q) => {
    if (term) q = q.ilike(noCol, `%${term}%`)
    if (dateFrom) q = q.gte('issue_date', dateFrom)
    if (dateTo) q = q.lte('issue_date', dateTo)
    return q
  }
  let list = filtered(client.from(table).select('*', { count: 'exact' }))
  if (status) list = list.eq('status', status)
  const from = (Math.max(1, page) - 1) * pageSize
  // summary ignores the status filter: the metric cards are the status filter.
  // Aggregated in the DB (055 sales_doc_summary): fetching rows would stop at PostgREST's 1000-row cap.
  const [listRes, sumRes] = await Promise.all([
    list.order('created_at', { ascending: false }).range(from, from + pageSize - 1),
    client.rpc('sales_doc_summary', {
      p_doc_type: docType,
      p_search: term || null,
      p_date_from: dateFrom || null,
      p_date_to: dateTo || null,
    }),
  ])
  if (listRes.error) throw listRes.error
  if (sumRes.error) throw sumRes.error
  const summary = {}
  for (const r of sumRes.data || []) {
    summary[r.status || 'ออกแล้ว'] = { count: Number(r.doc_count) || 0, total: Number(r.total) || 0 }
  }
  return { rows: listRes.data || [], count: listRes.count ?? 0, summary }
}

/** Docs a new doc of docType can reference: BL -> approved QT, INV -> unpaid BL without INV, CN -> issued INV. */
// paged: a candidate list past 1000 rows must not drop docs from the picker (audit G8)
export async function fetchReferenceCandidates(docType, client = defaultSupabase) {
  if (docType === 'BL') {
    // same rule as the QT page's billing panel (canBillQuotation): any issued QT
    const rows = unwrap(
      await fetchAll(() => client
        .from('quotations')
        .select('*')
        .not('status', 'in', `(${QT_NOT_BILLABLE.join(',')})`)
        .order('created_at', { ascending: false }))
    ) || []
    return rows.filter(canBillQuotation)
  }
  if (docType === 'INV') {
    const bls = unwrap(
      await fetchAll(() => client.from('sales_invoices').select('*').eq('status', 'รอเก็บเงิน').order('created_at', { ascending: false }))
    ) || []
    if (!bls.length) return []
    // 103: a BL stays รอเก็บเงิน until fully paid, so partly-paid BLs can take another receipt
    // joined on the BL status, not .in(ids): hundreds of open BLs would overflow the request URL
    const invs = unwrap(
      await fetchAll(() => client.from('tax_receipts').select('billing_id, status, total_amount, sales_invoices!inner(status)').eq('sales_invoices.status', 'รอเก็บเงิน').neq('status', 'ยกเลิก'))
    ) || []
    const paidBy = new Map()
    for (const r of invs) paidBy.set(r.billing_id, (paidBy.get(r.billing_id) || 0) + Number(r.total_amount ?? Infinity))
    return bls.filter((b) => (paidBy.get(b.id) || 0) < (b.total_amount == null ? Infinity : Number(b.total_amount) - 0.005))
  }
  if (docType === 'CN') {
    return unwrap(
      await fetchAll(() => client.from('tax_receipts').select('*').eq('status', 'ออกแล้ว').order('created_at', { ascending: false }))
    ) || []
  }
  throw new Error(`ไม่รู้จักประเภทเอกสาร ${docType}`)
}

const ITEM_TABLE = {
  BL: { table: 'sales_invoice_items', fk: 'billing_id' },
  INV: { table: 'tax_receipt_items', fk: 'tax_receipt_id' },
}

/** Line items of a doc; docs without stored items (pre-053 rows, CN) get one line from their amounts. */
export async function fetchDocItems(docType, doc, client = defaultSupabase) {
  const src = ITEM_TABLE[docType]
  if (src) {
    const rows = unwrap(await client.from(src.table).select('*').eq(src.fk, doc.id).order('seq')) || []
    if (rows.length) return rows
  }
  // INV from an itemized BL stores no items of its own: show the BL's
  if (docType === 'INV' && doc.billing_id) {
    const rows = unwrap(await client.from('sales_invoice_items').select('*').eq('billing_id', doc.billing_id).order('seq')) || []
    if (rows.length) return rows
  }
  const no = doc[DOC_LIST[docType]?.noCol] || ''
  const amount = Number(doc.subtotal || 0)
  return [{ seq: 1, item_name: `ตามเอกสาร ${no}`.trim(), quantity: 1, unit: '', unit_price: amount, discount_percent: 0, total_amount: amount }]
}

/** Resolve any doc in the chain to the whole QT → BL → INV → CN chain. */
export async function fetchDocChain(docType, docId, client = defaultSupabase) {
  // QT is the chain root (not a listable doc in DOC_LIST)
  const table = docType === 'QT' ? 'quotations' : DOC_LIST[docType]?.table
  if (!table) throw new Error(`ไม่รู้จักประเภทเอกสาร ${docType}`)
  const [doc] = unwrap(await client.from(table).select('*').eq('id', docId)) || []
  if (!doc) throw new Error('ไม่พบเอกสาร')
  // CN of a cash INV links only through tax_receipt_id: its chain is the INV's
  if (docType === 'CN' && !doc.invoice_id && !doc.quotation_id && doc.tax_receipt_id) {
    return fetchDocChain('INV', doc.tax_receipt_id, client)
  }

  // INV / CN may carry no quotation_id (e.g. legacy BL): reach the BL through its own link
  const blId = docType === 'INV' ? doc.billing_id : docType === 'CN' ? doc.invoice_id : null
  const [ownBl] = blId ? unwrap(await client.from('sales_invoices').select('*').eq('id', blId)) || [] : []
  let quotationId = docType === 'QT' ? doc.id : doc.quotation_id || ownBl?.quotation_id || null
  if (!quotationId) {
    const noteText = `${doc?.notes || ''} ${ownBl?.notes || ''}`
    const qtNoMatch = noteText.match(/\bQT-[A-Z0-9-]+\b/i)
    if (qtNoMatch) {
      const [matchedQt] = unwrap(await client.from('quotations').select('id').eq('quotation_no', qtNoMatch[0])) || []
      if (matchedQt?.id) quotationId = matchedQt.id
    }
  }
  const billings = quotationId
    ? unwrap(await client.from('sales_invoices').select('*').eq('quotation_id', quotationId).order('installment_seq')) || []
    : docType === 'BL' ? [doc] : ownBl ? [ownBl] : []
  const billingIds = billings.map((b) => b.id)
  // cash INV: no BL and no QT, its chain is itself + its CNs
  if (docType === 'INV' && !doc.billing_id && !quotationId) {
    const cns = unwrap(await client.from('credit_notes').select('*').eq('tax_receipt_id', doc.id).order('created_at')) || []
    return { quotation: null, billings: [], receipts: [doc], creditNotes: cns }
  }
  const [receipts, creditNotes, quotation] = await Promise.all([
    billingIds.length
      ? client.from('tax_receipts').select('*').in('billing_id', billingIds).order('created_at')
      : { data: [] },
    billingIds.length
      ? client.from('credit_notes').select('*').in('invoice_id', billingIds).order('created_at')
      : { data: [] },
    docType === 'QT' ? { data: [doc] } : quotationId ? client.from('quotations').select('*').eq('id', quotationId) : { data: [] },
  ])
  return {
    quotation: unwrap(quotation)?.[0] || null,
    billings,
    receipts: unwrap(receipts) || [],
    creditNotes: unwrap(creditNotes) || [],
  }
}

export async function saveInstallmentPlan(quotationId, { plan, rows = [], vatPoint }, client = defaultSupabase) {
  const { data: billings, error: billErr } = await client
    .from('sales_invoices')
    .select('id, status, installment_seq, is_legacy')
    .eq('quotation_id', quotationId)
  if (billErr) throw billErr
  const billed = billedInstallmentSeqs(billings || [])

  const [quotation] = unwrap(await client.from('quotations').select('*').eq('id', quotationId)) || []

  // billed installments are frozen: same plan, same VAT point, same billed rows; only unbilled rows change
  if (billed.size) {
    if (plan !== 'installments' || (quotation && quotation.payment_plan !== 'installments'))
      throw new Error('มีใบวางบิลแล้ว เปลี่ยนเป็นชำระก้อนเดียวไม่ได้')
    if (quotation && (quotation.vat_point || vatPoint) !== vatPoint) throw new Error('มีใบวางบิลแล้ว เปลี่ยนจุดออกใบกำกับภาษีไม่ได้')
    const stored = unwrap(
      await client.from('quotation_installments').select('seq, label, amount_type, amount_value').eq('quotation_id', quotationId)
    ) || []
    for (const seq of billed) {
      const a = stored.find((r) => Number(r.seq) === seq)
      const b = rows.find((r) => Number(r.seq) === seq)
      if (a && (!b || a.amount_type !== b.amount_type || Number(a.amount_value) !== Number(b.amount_value) || (a.label || '') !== (b.label || '')))
        throw new Error(`งวดที่ ${seq} วางบิลแล้ว แก้ไขหรือลบไม่ได้`)
    }
  }

  const check = validateInstallmentPlan({ plan, rows, total: quotation ? quotationBillingTotal(quotation) : 0 })
  if (!check.ok) throw new Error(check.errors.join(', '))

  // delete then insert is not atomic: keep the old rows so a failed insert can put them back
  const { data: oldRows } = await client.from('quotation_installments').select('*').eq('quotation_id', quotationId)
  // billed rows stay in place: sales_invoices.installment_id points at them
  const del = client.from('quotation_installments').delete().eq('quotation_id', quotationId)
  unwrap(await (billed.size ? del.not('seq', 'in', `(${[...billed].join(',')})`) : del))
  const fresh = plan === 'installments' ? rows.filter((r) => !billed.has(Number(r.seq))) : []
  if (fresh.length) {
    try {
      unwrap(
        await client.from('quotation_installments').insert(
          fresh.map((r) => ({
            quotation_id: quotationId,
            seq: r.seq,
            label: r.label,
            amount_type: r.amount_type,
            amount_value: r.amount_value,
          }))
        )
      )
    } catch (err) {
      const gone = (oldRows || []).filter((r) => !billed.has(Number(r.seq)))
      if (gone.length) {
        const { error: restoreErr } = await client.from('quotation_installments').insert(gone)
        if (restoreErr) throw new Error(`บันทึกงวดไม่สำเร็จ (${err?.message || err}) และกู้งวดเดิมไม่สำเร็จ: ${restoreErr.message}`)
      }
      throw err
    }
  }
  unwrap(await client.from('quotations').update({ payment_plan: plan, vat_point: vatPoint }).eq('id', quotationId))
}

/** True when a doc's stored lines are only the single placeholder installment/doc summary row. */
export function isSummaryInstallmentLine(items = []) {
  if (!Array.isArray(items) || items.length !== 1) return false
  const name = String(items[0]?.item_name || '').trim()
  return /^(งวดที่\s*\d+|ตามเอกสาร(?:\s|$))/.test(name)
}

/** Backfill itemized lines or link a quotation onto an existing legacy/itemless billing note without changing financial totals. */
export async function backfillBillingItems(
  { billingId, items = [], quotationId = null },
  client = defaultSupabase
) {
  return unwrap(
    await client.rpc('backfill_sales_invoice_items', {
      p_billing_id: billingId,
      p_items: Array.isArray(items) ? items : [],
      p_quotation_id: quotationId || null,
    })
  )
}

/** Load quotation items, installment plan rows, project, and fallback customer/contact metadata for rich BL/INV/CN display. */
export async function fetchQuotationSupplementalDetails(
  { quotation = null, projectId = null, doc = null, chain = null } = {},
  client = defaultSupabase
) {
  const qtId = quotation?.id || null
  const bl = chain?.billings?.find((b) => b.id === doc?.billing_id || b.id === doc?.invoice_id) || chain?.billings?.[0] || null
  const prjId = projectId || quotation?.project_id || doc?.project_id || bl?.project_id || null
  const contactId = doc?.contact_id || bl?.contact_id || null
  const customerId = doc?.customer_id || quotation?.customer_id || bl?.customer_id || null

  if (!qtId && !prjId && !contactId && !customerId) {
    return { quotationItems: [], quotationInstallments: [], project: null, partyRecord: null }
  }

  const [itemsRes, instRes, prjRes, contactRes, custRes] = await Promise.all([
    qtId
      ? client
          .from('quotation_items')
          .select('id, item_id, item_code, item_name, description, quantity, unit, unit_price, discount_percent, total_amount')
          .eq('quotation_id', qtId)
          .order('id', { ascending: true })
          .then((r) => (r.error ? [] : r.data || []))
          .catch(() => [])
      : Promise.resolve([]),
    qtId
      ? client
          .from('quotation_installments')
          .select('id, seq, label, amount_type, amount_value')
          .eq('quotation_id', qtId)
          .order('seq', { ascending: true })
          .then((r) => (r.error ? [] : r.data || []))
          .catch(() => [])
      : Promise.resolve([]),
    prjId
      ? client
          .from('projects')
          .select('id, project_code, project_name, site_address')
          .eq('id', prjId)
          .maybeSingle()
          .then((r) => (r.error ? null : r.data || null))
          .catch(() => null)
      : Promise.resolve(null),
    contactId
      ? client
          .from('contacts')
          .select('id, contact_code, company_name, branch_code, tax_id, contact_person, phone, email, address')
          .eq('id', contactId)
          .maybeSingle()
          .then((r) => (r.error ? null : r.data || null))
          .catch(() => null)
      : Promise.resolve(null),
    customerId
      ? client
          .from('customers')
          .select('id, customer_code, customer_name, company_name, tax_id, branch_no, address, postal_code, contact_person, contact_name, phone, email')
          .eq('id', customerId)
          .maybeSingle()
          .then((r) => (r.error ? null : r.data || null))
          .catch(() => null)
      : Promise.resolve(null),
  ])

  const partyRecord =
    contactRes || custRes
      ? {
          customer_code: custRes?.customer_code || contactRes?.contact_code || '',
          customer_name: contactRes?.company_name || custRes?.customer_name || custRes?.company_name || '',
          customer_tax_id: contactRes?.tax_id || custRes?.tax_id || '',
          customer_branch:
            contactRes?.branch_code && contactRes.branch_code !== '00000'
              ? contactRes.branch_code
              : custRes?.branch_no && custRes.branch_no !== '00000'
                ? custRes.branch_no
                : 'สำนักงานใหญ่',
          customer_address:
            contactRes?.address || [custRes?.address, custRes?.postal_code].filter(Boolean).join(' ') || '',
          contact_person: contactRes?.contact_person || custRes?.contact_person || custRes?.contact_name || '',
          phone: contactRes?.phone || custRes?.phone || '',
          email: contactRes?.email || custRes?.email || '',
        }
      : null

  return {
    quotationItems: itemsRes,
    quotationInstallments: instRes,
    project: prjRes,
    partyRecord,
  }
}
