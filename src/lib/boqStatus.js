// The quotation is already saved or deleted when these run: a failure is returned as a warning, never thrown.
const failed = (why) => `เปลี่ยนสถานะ BOQ ไม่สำเร็จ: ${why} กรุณาแก้สถานะที่หน้ารายการ BOQ`

export async function setBoqStatus(client, boqId, status) {
  const { data, error } = await client.from('boqs').update({ status }).eq('id', boqId).select('id')
  if (error) return failed(error.message)
  // RLS refuses an update by matching no row, without an error
  return data?.length ? '' : failed('ไม่มีสิทธิ์แก้ หรือไม่พบ BOQ')
}

/** After a quotation is deleted: a converted BOQ goes back to approved when no other quotation refers to it. */
export async function releaseBoq(client, boq) {
  if (!boq?.id || boq.status !== 'converted_to_quotation') return ''
  const { data, error } = await client.from('quotations').select('id').eq('ref_no', boq.boq_no).limit(1)
  if (error) return failed(error.message)
  return data?.length ? '' : setBoqStatus(client, boq.id, 'approved')
}
