import { supabase as defaultSupabase } from './supabase.js'
import {
  fetchUnifiedCustomers,
  ensureLegacyCustomerId,
  ensureContactIdForEntity,
} from './contactsSync.js'
import { normalizeName, normalizeTaxId } from './contactsUtils.js'
import { isCancelledStatus } from './projectFinancials.js'
import { buildSalesInvoicePayload } from './salesFlowUtils.js'
import {
  buildBillingAmounts,
  defaultVatPoint,
  isQuotationBillingLocked,
  quotationBillingTotal,
  validateInstallmentPlan,
} from './salesDocuments.js'

const unwrap = ({ data, error }) => {
  if (error) throw error
  return data
}

/** Match unified customer and ensure valid FKs for both `customer_id` and `contact_id`. */
export async function resolveBillingParties(quotation, client = defaultSupabase) {
  const unifiedCustomers = await fetchUnifiedCustomers({}, client).catch(() => [])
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
      customerId = await ensureLegacyCustomerId(matchedCustomer, client).catch(() => null)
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
    customerId = await ensureLegacyCustomerId(synthetic, client).catch(() => null)
    contactId = await ensureContactIdForEntity(synthetic, 'customer', client).catch(() => null)
  }
  return { customerId, contactId }
}

async function nextBillingNo(issueDate, client) {
  return unwrap(await client.rpc('next_monthly_doc_no', { p_prefix: 'BL', p_date: issueDate }))
}

/**
 * Find the active BL for (quotation, installment seq) or create one.
 * The insert fires a DB trigger that posts the journal; never post from JS.
 */
export async function createBillingForInstallment(
  {
    quotation,
    installment,
    issueDate = new Date().toISOString().split('T')[0],
    dueDays = 30,
    customerPoNo = '',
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

  const activePayload = {
    ...buildSalesInvoicePayload({
      quotation,
      customerId,
      contactId,
      invoiceNo: await nextBillingNo(issueDate, client),
      issueDate,
      dueDays,
      customerPoNo,
    }),
    ...buildBillingAmounts({ quotation, installmentAmount: installment.amount }),
    installment_id: installment.id || null,
    installment_seq: installment.seq,
    vat_point: quotation.vat_point || defaultVatPoint(quotation.type),
    is_legacy: false,
    status: 'รอเก็บเงิน',
    paid_amount: 0,
  }
  activePayload.remaining_amount = activePayload.total_amount

  for (let attempt = 0; attempt < 6; attempt++) {
    const { data: inserted, error: insErr } = await client
      .from('sales_invoices')
      .insert([activePayload])
      .select('*')
      .single()

    if (!insErr && inserted) return { billing: inserted, created: true }

    const msg = insErr?.message || ''
    // someone else created this installment's BL first: return theirs, never a second BL
    if (msg.includes('ux_bl_active_installment')) {
      const winner = await findActive()
      if (winner) return { billing: winner, created: false }
      throw insErr
    }
    if (msg.includes('duplicate key') || msg.includes('invoice_no')) {
      activePayload.invoice_no = await nextBillingNo(issueDate, client)
      continue
    }
    const fk = ['customer_id', 'contact_id', 'project_id'].find(
      (col) => msg.includes(col) && msg.includes('foreign key')
    )
    if (fk) {
      delete activePayload[fk]
      continue
    }
    const colMatch =
      msg.match(/column "(.*?)" of relation "sales_invoices" does not exist/i) ||
      msg.match(/Could not find the '(.*?)' column of 'sales_invoices'/i)
    // never strip columns that decide VAT posting; a missing migration must fail loudly
    const PROTECTED = ['vat_point', 'installment_seq', 'installment_id', 'is_legacy']
    if (colMatch && colMatch[1] && !PROTECTED.includes(colMatch[1])) {
      delete activePayload[colMatch[1]]
      continue
    }
    throw insErr
  }
  throw new Error('ไม่สามารถสร้างใบวางบิล (sales_invoices) ได้')
}

export async function createTaxReceipt(
  { billingId, issueDate, receivedDate, receiveAccountCode, whtRate = 0, slipKeys = [], notes = null },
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
  { search = '', status = '', page = 1, pageSize = 20 } = {},
  client = defaultSupabase
) {
  const { table, noCol } = DOC_LIST[docType] || {}
  if (!table) throw new Error(`ไม่รู้จักประเภทเอกสาร ${docType}`)
  let q = client.from(table).select('*', { count: 'exact' })
  const term = String(search).trim().replace(/[,()%]/g, ' ')
  if (term) q = q.ilike(noCol, `%${term}%`)
  if (status) q = q.eq('status', status)
  const from = (Math.max(1, page) - 1) * pageSize
  const { data, error, count } = await q
    .order('created_at', { ascending: false })
    .range(from, from + pageSize - 1)
  if (error) throw error
  return { rows: data || [], count: count ?? 0 }
}

/** Resolve any doc in the chain to the whole QT → BL → INV → CN chain. */
export async function fetchDocChain(docType, docId, client = defaultSupabase) {
  // QT is the chain root (not a listable doc in DOC_LIST)
  const table = docType === 'QT' ? 'quotations' : DOC_LIST[docType]?.table
  if (!table) throw new Error(`ไม่รู้จักประเภทเอกสาร ${docType}`)
  const [doc] = unwrap(await client.from(table).select('*').eq('id', docId)) || []
  if (!doc) throw new Error('ไม่พบเอกสาร')

  // INV / CN may carry no quotation_id (e.g. legacy BL): reach the BL through its own link
  const blId = docType === 'INV' ? doc.billing_id : docType === 'CN' ? doc.invoice_id : null
  const [ownBl] = blId ? unwrap(await client.from('sales_invoices').select('*').eq('id', blId)) || [] : []
  const quotationId = docType === 'QT' ? doc.id : doc.quotation_id || ownBl?.quotation_id || null
  const billings = quotationId
    ? unwrap(await client.from('sales_invoices').select('*').eq('quotation_id', quotationId).order('installment_seq')) || []
    : docType === 'BL' ? [doc] : ownBl ? [ownBl] : []
  const billingIds = billings.map((b) => b.id)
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
    .select('id, status')
    .eq('quotation_id', quotationId)
  if (billErr) throw billErr
  if (isQuotationBillingLocked(billings || [])) throw new Error('มีใบวางบิลแล้ว แก้แผนงวดไม่ได้')

  const [quotation] = unwrap(await client.from('quotations').select('*').eq('id', quotationId)) || []
  const check = validateInstallmentPlan({ plan, rows, total: quotation ? quotationBillingTotal(quotation) : 0 })
  if (!check.ok) throw new Error(check.errors.join(', '))

  unwrap(await client.from('quotation_installments').delete().eq('quotation_id', quotationId))
  if (plan === 'installments' && rows.length) {
    unwrap(
      await client.from('quotation_installments').insert(
        rows.map((r) => ({
          quotation_id: quotationId,
          seq: r.seq,
          label: r.label,
          amount_type: r.amount_type,
          amount_value: r.amount_value,
        }))
      )
    )
  }
  unwrap(await client.from('quotations').update({ payment_plan: plan, vat_point: vatPoint }).eq('id', quotationId))
}
