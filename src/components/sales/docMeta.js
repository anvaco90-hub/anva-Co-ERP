// Per-doc-type config shared by the sales document list and detail pages.
export const DOC_META = {
  BL: { title: 'ใบวางบิล (BL)', table: 'sales_invoices', noKey: 'invoice_no', base: '/accounting/billing', placeholder: 'ค้นหาเลขที่ใบวางบิล...' },
  INV: { title: 'ใบกำกับภาษี/ใบเสร็จ (INV)', table: 'tax_receipts', noKey: 'receipt_no', base: '/accounting/tax-invoices', placeholder: 'ค้นหาเลขที่ใบกำกับภาษี/ใบเสร็จ...' },
  CN: { title: 'ใบลดหนี้ (CN)', table: 'credit_notes', noKey: 'cn_no', base: '/accounting/credit-notes', placeholder: 'ค้นหาเลขที่ใบลดหนี้...' },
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
