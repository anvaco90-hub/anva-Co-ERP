import { supabase } from './supabase.js'

/**
 * Is `date` ('YYYY-MM-DD', or a timestamp string: its date part is used) inside an active lock?
 * Inclusive range; cleared locks are ignored. Display only: the journal_entries trigger
 * (migration 165) is the enforcement.
 */
export function isDateLocked(date, locks) {
  if (!date) return false
  const d = String(date).slice(0, 10)
  return (locks ?? []).some((l) => !l.cleared_at && l.start_date <= d && d <= l.end_date)
}

/** Every lock, active and cleared (history), newest first. */
export async function fetchPeriodLocks() {
  const { data, error } = await supabase
    .from('accounting_period_locks')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) throw error
  return data ?? []
}
