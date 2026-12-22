// RPC wrappers for migration 113 (post_module_jvs / unpost_module_jvs).
import { supabase } from './supabase'
import { toast } from './toast'
import { confirmDialog } from './confirmDialog'
import { errorMessage } from './permissions'
import { isRpcMissing } from './rpcErrors'
import { baht } from './projects'
import { entriesTotal } from './moduleJournal'

/** Source keys already posted that start with like (e.g. 'LABOR:'). Empty set when 113 is not applied. */
export async function postedKeys(like) {
  const { data } = await supabase.from('journal_entries').select('source_key').like('source_key', `${like}%`)
  return new Set((data || []).map((r) => r.source_key))
}

/** Confirms, then replaces every JV under prefix with entries. Returns true on success. */
export async function postModuleJvs(prefix, entries, what) {
  if (!entries.length) { toast('ไม่มียอดให้ลงบัญชี', 'error'); return false }
  const ok = await confirmDialog(`ลงบัญชี${what} ${entries.length} รายการ ยอดรวม ${baht(entriesTotal(entries))}? (ถ้าเคยลงแล้วจะแทนที่ของเดิม)`)
  if (!ok) return false
  const { error } = await supabase.rpc('post_module_jvs', { p_prefix: prefix, p_entries: entries })
  if (error) { toast(`ลงบัญชีไม่สำเร็จ${isRpcMissing(error) ? ' (รัน migration 113 แล้วหรือยัง)' : ''}: ${errorMessage(error)}`, 'error'); return false }
  toast('ลงบัญชีแล้ว', 'success')
  return true
}

export async function unpostModuleJvs(prefix, what) {
  if (!(await confirmDialog(`ยกเลิกการลงบัญชี${what}? สมุดรายวันที่สร้างไว้จะถูกลบ`, { danger: true }))) return false
  const { error } = await supabase.rpc('unpost_module_jvs', { p_prefix: prefix })
  if (error) { toast(errorMessage(error), 'error'); return false }
  toast('ยกเลิกการลงบัญชีแล้ว', 'success')
  return true
}
