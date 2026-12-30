// Editing a WHT document: what changed, and the rows to upsert. The journal entry is never touched.
import { formatBaht } from './accounting.js'
import { round2 } from './tax.js'
import { WHT_FORMS } from './whtUtils.js'

export const BOOKS_NOTE = 'บัญชีไม่เปลี่ยนตาม'

// the columns the form writes; an upsert needs the same keys on every row
const COLUMNS = [
  'id', 'journal_entry_id', 'tax_type', 'tax_month', 'tax_year', 'document_date', 'document_no', 'source_doc_no', 'vendor_tax_invoice_no',
  'contact_id', 'project_id', 'status', 'income_description', 'include_e_signature', 'recipient_name', 'recipient_tax_id',
  'recipient_branch', 'recipient_address', 'wht_condition', 'income_type', 'wht_rate', 'base_amount', 'vat_amount',
  'wht_amount', 'edit_note',
]

/** A page record ({ ...tax_records row, payee }) as the values the user sees, in table columns. */
export function toEditRow(record) {
  const p = record.payee
  const shown = {
    ...record,
    recipient_name: p.name,
    recipient_tax_id: p.taxId,
    recipient_branch: p.branchCode,
    recipient_address: p.address,
    wht_condition: p.condition,
    income_type: p.incomeType,
    include_e_signature: p.includeSignature,
  }
  return Object.fromEntries(COLUMNS.map((c) => [c, shown[c] ?? null]))
}

const text = (v) => String(v ?? '').trim()
const total = (rows, key) => round2(rows.reduce((s, r) => s + Number(r[key] || 0), 0))
const formLabel = (id) => WHT_FORMS.find((f) => f.id === id)?.label || id

/** Human readable changes between the stored rows and the edited ones; `books` is true when money or date moved. */
export function describeWhtChanges(original, edited) {
  const before = original[0]
  const after = edited[0]
  const changes = []
  const field = (label, key, show = text) => {
    if (text(before[key]) !== text(after[key])) changes.push(`${label}: ${show(before[key]) || '-'} → ${show(after[key]) || '-'}`)
  }
  const amount = (label, key) => {
    const [a, b] = [total(original, key), total(edited, key)]
    if (a !== b) changes.push(`${label}: ${formatBaht(a, false)} → ${formatBaht(b, false)}`)
    return a !== b
  }
  field('เลขที่เอกสาร', 'document_no')
  field('วันที่', 'document_date')
  field('แบบฟอร์ม', 'tax_type', formLabel)
  field('ผู้รับเงิน', 'recipient_name')
  field('เลขผู้เสียภาษี', 'recipient_tax_id')
  field('สาขา', 'recipient_branch')
  field('ที่อยู่', 'recipient_address')
  field('เงื่อนไขการหัก', 'wht_condition')
  field('เลขที่อ้างอิง', 'vendor_tax_invoice_no')
  field('หมายเหตุ', 'income_description')
  if (text(before.project_id) !== text(after.project_id)) changes.push('โครงการ')
  if (before.include_e_signature !== after.include_e_signature) changes.push('ลายเซ็น/ตราประทับ')
  const money = [amount('เงินที่จ่าย', 'base_amount'), amount('ภาษีมูลค่าเพิ่ม', 'vat_amount'), amount('ภาษีหัก', 'wht_amount')].some(Boolean)
  const lines = (rows) => rows.map((r) => `${text(r.income_type)} ${Number(r.wht_rate)}% ${Number(r.base_amount)}`).sort().join('|')
  if (lines(original) !== lines(edited)) changes.push('รายการเงินได้')
  return { changes, books: money || text(before.document_date) !== text(after.document_date) }
}

/**
 * Rows for one upsert: edited lines keep their id and journal link, new lines get one,
 * removed lines stay as 'ยกเลิก' so nothing is deleted.
 */
export function mergeEditedRows(original, edited, note, newId = () => crypto.randomUUID()) {
  const kept = new Set(edited.map((r) => r.id).filter(Boolean))
  const { journal_entry_id, source_doc_no, status, edit_note } = original[0]
  const history = [edit_note, note].filter(Boolean).join('\n')
  const lines = edited.map((r) => ({ ...r, id: r.id || newId(), journal_entry_id, source_doc_no, status }))
  const removed = original.filter((r) => !kept.has(r.id)).map((r) => ({ ...r, status: 'ยกเลิก' }))
  return [...lines, ...removed].map((r) => Object.fromEntries(COLUMNS.map((c) => [c, (c === 'edit_note' ? history : r[c]) ?? null])))
}
