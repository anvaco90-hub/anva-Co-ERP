// Journal entry numbers for client-side postings. The DB generator replaces the old
// PREFIX + YYYYMM + random 4 digits, which collided at ~40% for 100 postings a month (9000 values, unique column).
// The DB generator is atomic since migration 129 (counter row per prefix + month). A failed RPC is an error, never a
// random number: a random number breaks the running sequence auditors check (audit A3/G10). randomJournalNo stays for receivePayment.js.
import { supabase as defaultSupabase } from './supabase.js'

export function randomJournalNo(prefix, dateStr, rand = Math.random) {
  const ym = String(dateStr || '').replace(/-/g, '').slice(0, 6)
  return `${prefix}${ym}${Math.floor(1000 + rand() * 9000)}`
}

export async function nextJournalNo(prefix, dateStr, client = defaultSupabase) {
  const { data, error } = await client.rpc('generate_journal_entry_no', { p_date: dateStr, p_prefix: prefix })
  if (error || !data) throw new Error(`ออกเลขที่เอกสารไม่สำเร็จ จึงยังไม่บันทึก: ${error?.message || 'ไม่ได้รับเลขที่'}`)
  return data
}
