// The one reader of a WHT tax_records row: screen, certificate, RD file and tax report all use it.
import { normalizeTaxId } from './companyProfile.js'

const pick = (...values) => values.map((v) => String(v ?? '').trim()).find(Boolean) || ''

// '-' or all zeros are placeholders, not tax ids
export const isValidTaxId = (id) => /^\d{13}$/.test(id) && !/^0+$/.test(id)

export function resolveWhtRow(row, contact = null) {
  const c = contact || {}
  const name = pick(row.recipient_name, c.company_name, c.name, c.vendor_name, row.party_name)
  // take the first candidate that is a real tax id
  const taxIds = [row.recipient_tax_id, c.tax_id].map((v) => normalizeTaxId(v ?? ''))
  const taxId = taxIds.find(isValidTaxId) || taxIds.find(Boolean) || ''
  const street = pick(c.address)
  // some addresses were saved with the postal code already on the end
  const postal = street && !/\d{5}$/.test(street) ? c.postal_code : ''
  const address = pick(row.recipient_address, [street, postal].filter(Boolean).join(' '))
  const missing = [!name && 'ชื่อ', !isValidTaxId(taxId) && 'เลขผู้เสียภาษี', !address && 'ที่อยู่'].filter(Boolean)
  return {
    id: row.id,
    documentNo: row.document_no || '',
    date: row.document_date || '',
    form: row.tax_type,
    name,
    taxId,
    branchCode: pick(row.recipient_branch, c.branch_code, c.branch_no) || '00000',
    address,
    incomeType: row.income_type || 'ค่าบริการ / ค่าจ้างทำของ',
    base: Number(row.base_amount) || 0,
    rate: Number(row.wht_rate) || 0,
    wht: Number(row.wht_amount) || 0,
    condition: Number(row.wht_condition) || 1,
    status: row.status || '',
    payerSnapshot: row.payer_snapshot || null,
    refNo: row.vendor_tax_invoice_no || '',
    includeSignature: row.include_e_signature !== false,
    missing,
  }
}

export const whtRowsForOutput = (rows = []) => rows.filter((r) => r.status !== 'ยกเลิก')

// the lines of one certificate: same document, payment date and payee
// (a labor round name, and so its document number, can repeat in another month)
export const whtDocKey = (r) => `${r.documentNo}|${r.date}|${r.taxId || r.name}`

// page rows ({ id, status, payee }) that must change status together with `row`
export function siblingIds(rows, row) {
  const key = whtDocKey(row.payee)
  return rows.filter((r) => r.status === row.status && whtDocKey(r.payee) === key).map((r) => r.id)
}
