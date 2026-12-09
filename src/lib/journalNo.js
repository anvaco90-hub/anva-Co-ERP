// Journal entry numbers for client-side postings. The DB generator (max + 1 of the month) replaces the old
// PREFIX + YYYYMM + random 4 digits, which collided at ~40% for 100 postings a month (9000 values, unique column).
// shortcut: the DB generator is not atomic (two postings in the same instant can get one number: the unique
// column then rejects the second, it never posts twice); the random number is only the fallback when the RPC fails.
import { supabase as defaultSupabase } from './supabase.js'

export function randomJournalNo(prefix, dateStr, rand = Math.random) {
  const ym = String(dateStr || '').replace(/-/g, '').slice(0, 6)
  return `${prefix}${ym}${Math.floor(1000 + rand() * 9000)}`
}

export async function nextJournalNo(prefix, dateStr, client = defaultSupabase) {
  try {
    const { data, error } = await client.rpc('generate_journal_entry_no', { p_date: dateStr, p_prefix: prefix })
    if (!error && data) return data
  } catch {
    // fall through to the random number
  }
  return randomJournalNo(prefix, dateStr)
}
