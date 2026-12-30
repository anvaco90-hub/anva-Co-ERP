// Per-doc-type config shared by the sales document list and detail pages.
export const DOC_META = {
  BL: { title: 'ใบวางบิล (BL)', subtitle: 'แจ้งยอดเก็บเงินและติดตามการชำระ', table: 'sales_invoices', noKey: 'invoice_no', base: '/sales/billing', createLabel: 'สร้างใบวางบิล', placeholder: 'ค้นหาเลขที่ใบวางบิล...' },
  INV: { title: 'ใบกำกับภาษี/ใบเสร็จ (INV)', subtitle: 'ออกใบกำกับภาษีและใบเสร็จรับเงินให้ลูกค้า', table: 'tax_receipts', noKey: 'receipt_no', base: '/sales/receipts', createLabel: 'สร้างใบเสร็จ/ใบกำกับภาษี', placeholder: 'ค้นหาเลขที่ใบกำกับภาษี/ใบเสร็จ...' },
  CN: { title: 'ใบลดหนี้ (CN)', subtitle: 'ลดยอดจากใบกำกับภาษีที่ออกไปแล้ว', table: 'credit_notes', noKey: 'cn_no', base: '/sales/credit-notes', createLabel: 'สร้างใบลดหนี้', placeholder: 'ค้นหาเลขที่ใบลดหนี้...' },
}

export const STATUS_OPTIONS = {
  BL: ['รอเก็บเงิน', 'เก็บเงินแล้ว', 'ยกเลิก'],
  INV: ['ออกแล้ว', 'ยกเลิก'],
  CN: ['ออกแล้ว', 'ยกเลิก'],
}

export const statusGroup = (s) =>
  s === 'ยกเลิก' ? 'danger' : s === 'เก็บเงินแล้ว' || s === 'ออกแล้ว' ? 'success' : 'warning'

// CN rows from before migration 050 may have no status column value; treat as issued.
export const docStatus = (row) => row.status || 'ออกแล้ว'
export const docNo = (docType, row) => row[DOC_META[docType].noKey]
export const docDate = (row) => row.issue_date

/** Customer shown on a doc: its own snapshot (053), else the source INV (CN), else the QT. */
export function partyOf(docType, doc, chain) {
  if (doc.customer_name) return doc
  if (docType === 'CN') {
    const inv = chain.receipts.find((r) => r.id === doc.tax_receipt_id)
    if (inv?.customer_name) return inv
  }
  const bl = chain.billings.find((b) => b.id === (docType === 'BL' ? doc.id : doc.billing_id || doc.invoice_id))
  if (bl?.customer_name) return bl
  return chain.quotation || {}
}
