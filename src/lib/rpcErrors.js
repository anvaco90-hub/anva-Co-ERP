/** True only when PostgREST says the function does not exist (schema not migrated / not reloaded). */
export function isRpcMissing(err) {
  return err?.code === 'PGRST202' || /Could not find the function/i.test(err?.message || '')
}

/** Text for a failed RPC: the DB's own (Thai) message, or a "run the migration" hint when the function is missing. */
export const rpcErrorText = (err) =>
  isRpcMissing(err) ? 'ฐานข้อมูลยังไม่มีฟังก์ชันนี้ — รัน migration ก่อน' : (err?.message || 'เกิดข้อผิดพลาด')
