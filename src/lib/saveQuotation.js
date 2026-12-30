import { generateTypedQuotationNo, QUOTATION_TYPES } from './tax.js'

const LINK_NAMES = { customer_id: 'ลูกค้า', project_id: 'โครงการ', boq_id: 'BOQ', item_id: 'สินค้าในคลัง (ทุกบรรทัด)' }

/**
 * Saves a quotation header and its items in one transaction (RPC save_quotation_with_items, 213 and 217).
 * items omitted = leave the stored items alone. boqId = convert that BOQ: refused when it already has a live quotation (220). Returns { id, quotation_no, updated_at }, plus `warning` when a link had to be dropped.
 */
export async function saveQuotation(client, { id = null, header, items = null, expectedUpdatedAt = null, expectedStatus = null, boqId = null }) {
  // on an edit the database only compares this status (217); it never writes it
  let head = expectedStatus ? { ...header, status: expectedStatus } : { ...header }
  let rows = items
  const dropped = []
  for (let attempt = 0; attempt < 8; attempt++) {
    const { data, error } = boqId
      ? await client.rpc('convert_boq_to_quotation', { p_boq_id: boqId, p_header: head, p_items: rows })
      : await client.rpc('save_quotation_with_items', { p_id: id, p_header: head, p_items: rows, p_expected_updated_at: expectedUpdatedAt })
    if (!error) {
      if (!dropped.length) return data
      return { ...data, warning: `บันทึกแล้ว แต่ไม่ได้ผูก${dropped.map((k) => LINK_NAMES[k]).join(', ')} เพราะไม่พบข้อมูลในระบบ กรุณาเลือกใหม่แล้วบันทึกอีกครั้ง` }
    }
    const msg = error.message || ''
    if (!id && (msg.includes('duplicate key') || msg.includes('quotation_no_key'))) {
      const type = head.type || (String(head.quotation_no || '').toUpperCase().startsWith('QT-S') ? QUOTATION_TYPES.PRODUCT : QUOTATION_TYPES.PROJECT)
      head = { ...head, quotation_no: generateTypedQuotationNo(type, new Date(), String(Math.floor(10000 + Math.random() * 90000))) }
      continue
    }
    // a link to a record that no longer exists is dropped, so the quotation itself still saves
    const fk = msg.includes('foreign key') && ['customer_id', 'project_id', 'created_by', 'boq_id'].find((k) => msg.includes(k) && head[k])
    if (fk) {
      if (LINK_NAMES[fk]) dropped.push(fk)
      head = { ...head, [fk]: null }
      continue
    }
    if (msg.includes('foreign key') && msg.includes('item_id') && rows?.some((r) => r.item_id)) {
      dropped.push('item_id')
      rows = rows.map((r) => ({ ...r, item_id: null }))
      continue
    }
    throw new Error(msg || 'บันทึกใบเสนอราคาไม่สำเร็จ')
  }
  throw new Error('บันทึกใบเสนอราคาไม่สำเร็จ')
}
