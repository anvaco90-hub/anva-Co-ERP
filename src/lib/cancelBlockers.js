// Which documents must be handled before a cancel can go through, with a link to each one.
// The database stays the judge: this only explains a refusal, so a failed lookup shows the database's own message.
import { supabase as defaultSupabase } from './supabase.js'
import { confirmDialog } from './confirmDialog.js'
import { DOC_TYPE_LABEL } from './docTypeLabels.js'
import { documentPath, formatLinkLine } from './documentLinks.js'

const FILED = 'ยื่นภาษีแล้ว'
const query = (params) => new URLSearchParams(params).toString()
const rowsOf = ({ data, error }) => {
  if (error) throw error
  return data || []
}
const linksOf = async (client, type, id) => rowsOf(await client.rpc('document_links', { p_type: type, p_id: id }))
// PO, PR and PV keep English codes in the database
const STATUS_LABEL = { active: 'จ่ายแล้ว', open: 'รอรับของ', partial: 'รับบางส่วน', received: 'รับครบแล้ว' }
const toItem = (link, parent) => ({
  text: formatLinkLine({ ...link, status: STATUS_LABEL[link.status] ?? link.status }),
  to: documentPath(link, parent),
})

async function filedWht(client, payments) {
  const journals = payments.map((p) => p.journal_entry_id).filter(Boolean)
  if (!journals.length) return []
  const rows = rowsOf(await client.from('tax_records').select('document_no, tax_month, tax_year')
    .in('journal_entry_id', journals).like('tax_type', 'WHT%').eq('status', FILED))
  return [...new Map(rows.map((r) => [r.document_no, r])).values()].map((r) => ({
    text: `หัก ณ ที่จ่าย ${r.document_no} (${FILED}) ให้ปลดล็อกเป็น "รอยื่นภาษี" ก่อน`,
    to: `/expenses/withholding-tax?${query({ year: r.tax_year, month: r.tax_month, q: r.document_no })}`,
  }))
}

const livePayments = (client) => client.from('payment_transactions').select('slip_reference_no, journal_entry_id').or('status.is.null,status.neq.cancelled')

const FINDERS = {
  async PR(client, id) {
    return (await linksOf(client, 'PR', id)).filter((l) => l.doc_type === 'PO' && l.status !== 'cancelled').map((l) => toItem(l))
  },
  async PO(client, id) {
    const [links, [po]] = await Promise.all([
      linksOf(client, 'PO', id),
      client.from('purchase_orders').select('po_no, tax_filing_month').eq('id', id).then(rowsOf),
    ])
    const items = links.filter((l) => l.doc_type === 'PV').map((l) => toItem(l, { type: 'PO', id }))
    if (po?.tax_filing_month) {
      items.push({
        text: `ภาษีซื้อของ ${po.po_no} ยื่นเดือน ${po.tax_filing_month} แล้ว ให้ยกเลิกการยื่นก่อน`,
        to: `/accounting/po-tax-filing?${query({ view: 'all', q: po.po_no })}`,
      })
    }
    return items
  },
  async EXP(client, id, message) {
    const [links, [exp], payments] = await Promise.all([
      linksOf(client, 'EXP', id),
      client.from('expenses').select('po_id, purchase_orders(po_no, status)').eq('id', id).then(rowsOf),
      livePayments(client).eq('document_type', 'EXP').eq('document_id', id).then(rowsOf),
    ])
    // its money is handled on the PO
    if (exp?.po_id) return [toItem({ doc_type: 'PO', doc_id: exp.po_id, doc_no: exp.purchase_orders?.po_no, status: exp.purchase_orders?.status })]
    // an asset blocks only when it was depreciated or disposed of; the refusal names it
    const assets = links.filter((l) => l.doc_type === 'ASSET' && message.includes(l.doc_no))
    const run = message.match(/\(งวด ([^)]+)\)/)?.[1]
    return [
      ...(await filedWht(client, payments)),
      ...links.filter((l) => l.doc_type === 'PAY').map((l) => toItem(l)),
      ...assets.map((l) => (run
        ? { text: `ค่าเสื่อมราคางวด ${run} ของสินทรัพย์ ${l.doc_no}`, to: '/expenses/assets?tab=depreciation' }
        : toItem(l))),
    ]
  },
  async PAY(client, id) {
    const [prep] = rowsOf(await client.from('payment_preparations').select('pay_no, payment_preparation_items(expense_id)').eq('id', id))
    if (!prep) return []
    const bills = (prep.payment_preparation_items || []).map((i) => i.expense_id).filter(Boolean)
    return filedWht(client, rowsOf(await livePayments(client).eq('slip_reference_no', prep.pay_no).in('document_id', [id, ...bills])))
  },
  // one payment of an expense, a purchase order or a payable
  async PAYMENT(client, id) {
    const payments = rowsOf(await livePayments(client).eq('id', id))
    const payNo = payments[0]?.slip_reference_no
    const preps = payNo
      ? rowsOf(await client.from('payment_preparations').select('id, pay_no, status').eq('pay_no', payNo).neq('status', 'ยกเลิก'))
      : []
    return [
      ...(await filedWht(client, payments)),
      ...preps.map((p) => toItem({ doc_type: 'PAY', doc_no: p.pay_no, status: p.status })),
    ]
  },
}

/** @returns {Promise<{text: string, to: string|null}[]>} in the order to handle them; [] = nothing found or the lookup failed. */
export async function findCancelBlockers({ type, id, error }, client = defaultSupabase) {
  try {
    return await FINDERS[type](client, id, String(error?.message || ''))
  } catch (e) {
    console.warn('findCancelBlockers', type, e)
    return []
  }
}

/** The "cannot cancel yet" window. `items` as from findCancelBlockers. */
export const showBlockers = ({ subject, items, title = 'ยังยกเลิกไม่ได้' }) =>
  confirmDialog(`{subject} ต้องจัดการเอกสารเหล่านี้ก่อน${items.length > 1 ? ' (เรียงจากบนลงล่าง)' : ''} กดเลขที่เพื่อเปิดในแท็บใหม่ เสร็จแล้วกลับมากดยกเลิกอีกครั้ง`,
    { title, subject, alertOnly: true, details: items })

/** Shows the window when something blocks the cancel. @returns {Promise<boolean>} true = blocked and shown. */
export async function showCancelBlockers({ type, id, docNo, error }, client = defaultSupabase) {
  const items = await findCancelBlockers({ type, id, error }, client)
  if (!items.length) return false
  await showBlockers({ subject: docNo || DOC_TYPE_LABEL[type] || 'รายการจ่ายเงิน', items })
  return true
}
