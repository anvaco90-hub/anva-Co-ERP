// RPC wrappers for migration 113 (post_module_jvs / unpost_module_jvs).
import { supabase, fetchAll } from './supabase'
import { toast } from './toast'
import { confirmDialog } from './confirmDialog'
import { errorMessage } from './permissions'
import { isRpcMissing } from './rpcErrors'
import { baht } from './projects'
import { entriesTotal } from './moduleJournal'
import { confirmWhtEntries } from './whtDuplicateCheck'

// paged and checked: a failed or cut-short read must not look like "not posted yet" (audit G5)
async function readPostedKeys(like) {
  const { data, error } = await fetchAll(() => supabase.from('journal_entries').select('source_key').like('source_key', `${like}%`))
  return { keys: new Set((data || []).map((r) => r.source_key)), error }
}

/** Source keys already posted that start with like (e.g. 'LABOR:'). On a failed read: a toast, then an empty set. */
export async function postedKeys(like) {
  const { keys, error } = await readPostedKeys(like)
  if (error) toast(`โหลดสถานะการลงบัญชีไม่สำเร็จ: ${errorMessage(error)}`, 'error')
  return keys
}

export const POSTED_EDIT_BLOCKED = 'รายการนี้ลงบัญชีแล้ว กรุณายกเลิกการลงบัญชีก่อนแก้ไข แล้วลงบัญชีใหม่'

/**
 * Throws when prefix has JVs, or when that cannot be read: saving would leave the journal and tax at the old figures.
 * shortcut: checked here, not in the database; move into the save RPC if two people edit and post at the same time.
 */
export async function assertNotPosted(prefix) {
  const { keys, error } = await readPostedKeys(prefix)
  if (error) throw error
  if (keys.size) throw new Error(POSTED_EDIT_BLOCKED)
}

/** Confirms, then replaces every JV under prefix with entries. Returns true on success. */
export async function postModuleJvs(prefix, entries, what) {
  if (!entries.length) { toast('ไม่มียอดให้ลงบัญชี', 'error'); return false }
  // re-read here, not from the page state: posting replaces every JV under prefix
  const { keys, error: readError } = await readPostedKeys(prefix)
  if (readError) { toast(`ตรวจสถานะการลงบัญชีไม่สำเร็จ จึงยังไม่ลงบัญชี: ${errorMessage(readError)}`, 'error'); return false }
  try {
    if (!(await confirmWhtEntries(entries))) return false
  } catch (e) { toast(errorMessage(e), 'error'); return false }
  const replaced = keys.size ? ` สมุดรายวันเดิม ${keys.size} รายการจะถูกแทนที่` : ''
  const ok = await confirmDialog(`ลงบัญชี${what} ${entries.length} รายการ ยอดรวม ${baht(entriesTotal(entries))}?${replaced || ' (ถ้าเคยลงแล้วจะแทนที่ของเดิม)'}`, { danger: Boolean(keys.size) })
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
