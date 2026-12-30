// Warns before one payment gets two withholding tax documents. Nothing is blocked: the user decides.
import { supabase as defaultSupabase, fetchAll } from './supabase.js'
import { formatThaiDate } from './accounting.js'
import { baht } from './projects.js'
import { confirmDialog } from './confirmDialog.js'
import { findWhtDuplicates, whtRefTokens } from './whtUtils.js'

const COLUMNS = 'id, document_no, source_doc_no, vendor_tax_invoice_no, document_date, tax_month, tax_year, contact_id, recipient_tax_id, recipient_name, party_name, base_amount, wht_amount, status, journal_entry_id'
const CHECK_FAILED = 'ตรวจเอกสารหัก ณ ที่จ่ายซ้ำไม่สำเร็จ ยังไม่ได้บันทึก กรุณาลองใหม่'

// ilike pattern inside a quoted PostgREST or() value
const contains = (ref) => `"%${ref.replace(/[\\%_]/g, '\\$&').replace(/[\\"]/g, '\\$&')}%"`

/** Active documents that may cover the same payment as one of `heads` (see findWhtDuplicates for a head). */
async function loadCandidates(heads, client) {
  const rows = () => client.from('tax_records').select(COLUMNS).like('tax_type', 'WHT%').neq('status', 'ยกเลิก')
  const refs = [...new Set(heads.flatMap((h) => whtRefTokens(h.refs)))]
  const months = [...new Map(heads.map((h) => [`${h.tax_year}-${h.tax_month}`, h])).values()]
  const results = await Promise.all([
    ...months.map((h) => fetchAll(() => rows().eq('tax_year', h.tax_year).eq('tax_month', h.tax_month))),
    ...(refs.length
      ? [fetchAll(() => rows().or(refs.flatMap((r) => [`source_doc_no.ilike.${contains(r)}`, `vendor_tax_invoice_no.ilike.${contains(r)}`]).join(',')))]
      : []),
  ])
  if (results.some((r) => r.error)) throw new Error(CHECK_FAILED)
  return [...new Map(results.flatMap((r) => r.data).map((r) => [r.id, r])).values()]
}

function describe(found) {
  const lines = found.slice(0, 5).map((d) => {
    const origin = !d.manual ? `จาก ${d.source_doc_no || 'การจ่ายเงิน'}` : `สร้างเอง${d.ref ? ` อ้างอิง ${d.ref}` : ''}`
    return `• ${d.document_no} (${origin}) วันที่ ${formatThaiDate(d.document_date)} ฐาน ${baht(d.base)} ภาษี ${baht(d.wht)}`
  })
  if (found.length > 5) lines.push(`และอีก ${found.length - 5} ใบ`)
  return lines.join('\n')
}

/**
 * Before saving a document in the WT form. `before` is the stored document when editing: only duplicates the edit
 * creates are shown. @returns {Promise<boolean>} false = the user stops here
 */
export async function confirmWhtDocument(head, before = null, client = defaultSupabase) {
  const rows = await loadCandidates([head], client)
  // two payments in the system are two real payments, so a paid document is compared with manual ones only
  const origin = before?.journal_entry_id ? 'manual' : 'all'
  const known = new Set(before ? findWhtDuplicates(rows, before, origin).map((d) => d.document_no) : [])
  const found = findWhtDuplicates(rows, head, origin).filter((d) => !known.has(d.document_no))
  if (!found.length) return true
  return confirmDialog(
    `มีเอกสารหัก ณ ที่จ่ายที่อาจเป็นการจ่ายครั้งเดียวกัน:\n${describe(found)}\n\nถ้าเป็นการจ่ายครั้งเดียวกัน ภาษีจะถูกนับซ้ำ`,
    { title: 'เอกสารอาจซ้ำ', confirmLabel: before ? 'บันทึกต่อ' : 'สร้างต่อ', cancelLabel: 'กลับไปตรวจสอบ', danger: true }
  )
}

// heads of payments about to be booked: is there a manual document for one of them already?
async function confirmPaymentHeads(heads, client) {
  const rows = await loadCandidates(heads, client)
  const found = [...new Map(heads.flatMap((h) => findWhtDuplicates(rows, h, 'manual')).map((d) => [d.document_no, d])).values()]
  if (!found.length) return true
  return confirmDialog(
    `มีเอกสารหัก ณ ที่จ่ายที่สร้างเองของผู้รับเงินรายนี้หรือเอกสารนี้อยู่แล้ว:\n${describe(found)}\n\nการจ่ายนี้จะออกเอกสารให้อีกใบ ถ้าเป็นการจ่ายครั้งเดียวกัน ภาษีจะถูกนับซ้ำ ให้ยกเลิกใบที่สร้างเองก่อน`,
    { title: 'หัก ณ ที่จ่ายอาจซ้ำ', confirmLabel: 'จ่ายต่อ', cancelLabel: 'กลับไปตรวจสอบ', danger: true }
  )
}

const monthOf = (date) => {
  const [tax_year, tax_month] = String(date).split('-').map(Number)
  return { tax_year, tax_month }
}

/** Before a PO / EXP / PAY payment that withholds tax: is there a manual document for it already? */
export async function confirmWhtPayment(
  { whtAmount, payDate, docNos = [], expenseIds = [], vendorId = null, contactId = null, name = '', taxId = '' },
  client = defaultSupabase
) {
  if (!(Number(whtAmount) > 0)) return true
  let payee = { name, taxId }
  if (vendorId && !(name && taxId)) {
    const { data, error } = await client.from('vendors').select('vendor_name, tax_id').eq('id', vendorId).maybeSingle()
    if (error) throw new Error(CHECK_FAILED)
    payee = { name: name || data?.vendor_name, taxId: taxId || data?.tax_id }
  }
  if (contactId && !(payee.name && payee.taxId)) {
    const { data, error } = await client.from('contacts').select('company_name, tax_id').eq('id', contactId).maybeSingle()
    if (error) throw new Error(CHECK_FAILED)
    payee = { name: payee.name || data?.company_name, taxId: payee.taxId || data?.tax_id }
  }
  let refs = docNos
  if (expenseIds.length) {
    const { data, error } = await client.from('expenses').select('expense_no').in('id', expenseIds)
    if (error) throw new Error(CHECK_FAILED)
    refs = [...docNos, ...data.map((e) => e.expense_no)]
  }
  return confirmPaymentHeads([{ contact_id: contactId, recipient_name: payee.name, recipient_tax_id: payee.taxId, ...monthOf(payDate), refs }], client)
}

/** Same warning for journal entries of post_module_jvs (daily labor, retention). Their tax records carry only a name. */
export async function confirmWhtEntries(entries, client = defaultSupabase) {
  const taxes = entries.flatMap((e) => (e.tax || [])
    .filter((t) => String(t.tax_type).startsWith('WHT') && t.wht > 0)
    .map((t) => ({ ...t, name: String(t.party_name || '').trim(), date: e.date })))
  if (!taxes.length) return true
  // the contact of a name, as trigger 147 picks it: only when exactly one has it
  const names = [...new Set(taxes.map((t) => t.name))]
  const chunks = Array.from({ length: Math.ceil(names.length / 30) }, (_, i) => names.slice(i * 30, (i + 1) * 30))
  const results = await Promise.all(chunks.map((c) => client.from('contacts').select('id, company_name, tax_id').in('company_name', c)))
  if (results.some((r) => r.error)) throw new Error(CHECK_FAILED)
  const contacts = results.flatMap((r) => r.data)
  return confirmPaymentHeads(taxes.map((t) => {
    const same = contacts.filter((c) => c.company_name === t.name)
    const contact = same.length === 1 ? same[0] : null
    // a retention number starts the text (RT-XXXX); a labor sheet has a free title, whose dates are not numbers
    const docNo = String(t.doc_no || '').match(/^[A-Z]+-\S+/)?.[0]
    return { contact_id: contact?.id || null, recipient_name: t.name, recipient_tax_id: contact?.tax_id, ...monthOf(t.date), refs: [docNo] }
  }), client)
}
