// The one reader of a WHT tax_records row: screen, certificate, RD file and tax report all use it.
import { normalizeTaxId } from './companyProfile.js'

const pick = (...values) => values.map((v) => String(v ?? '').trim()).find(Boolean) || ''

export function resolveWhtRow(row, contact = null) {
  const c = contact || {}
  const name = pick(row.recipient_name, c.company_name, c.name, c.vendor_name, row.party_name)
  // '-' or all zeros are placeholders: take the first candidate that is a real tax id
  const taxIds = [row.recipient_tax_id, c.tax_id].map((v) => normalizeTaxId(v ?? ''))
  const valid = (id) => id.length === 13 && !/^0+$/.test(id)
  const taxId = taxIds.find(valid) || taxIds.find(Boolean) || ''
  const address = pick(row.recipient_address, [c.address, c.postal_code].filter(Boolean).join(' '))
  const missing = [!name && 'ชื่อ', !valid(taxId) && 'เลขผู้เสียภาษี', !address && 'ที่อยู่'].filter(Boolean)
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

// the lines of one certificate: same document and payee
export const whtDocKey = (r) => `${r.documentNo}|${r.taxId || r.name}`

// page rows ({ id, status, payee }) that must change status together with `row`
export function siblingIds(rows, row) {
  const key = whtDocKey(row.payee)
  return rows.filter((r) => r.status === row.status && whtDocKey(r.payee) === key).map((r) => r.id)
}
