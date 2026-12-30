/**
 * Why a JV cannot be cancelled from the journal page, or '' when it can.
 * A JV posted by a document is cancelled at that document: cancelling only the JV would leave the document
 * (invoice, stock, tax record) active with no accounting behind it.
 */
export function journalCancelBlock(entry) {
  if (entry.accounting_status === 'ยกเลิก') return 'รายการนี้ถูกยกเลิกแล้ว'
  if ((entry.reference_type || 'MANUAL') !== 'MANUAL' || entry.reference_id || entry.source_key) {
    return `${entry.entry_no} สร้างจากเอกสารอื่น กรุณายกเลิกที่เอกสารต้นทาง เพื่อให้เอกสารและบัญชีตรงกัน`
  }
  if (entry.accounting_status === 'อนุมัติแล้ว') {
    return `${entry.entry_no} อนุมัติและล็อกแล้ว ยกเลิกไม่ได้ ให้สร้าง JV กลับรายการ (สลับเดบิตกับเครดิต) แทน`
  }
  return ''
}
