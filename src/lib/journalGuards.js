// Client mirrors of the migration 164 guards. The DB triggers / RPC are the real check; these only hide controls.

// Account codes looked up by literal code inside DB function bodies (adjust_stock, _finalize_stock_issue_posting,
// post_goods_receipt_accounting_and_ap, pay_po_ap, pay_payment_preparation) and the depreciation pair.
// Keep in sync with trg_coa_protect_code in supabase/migrations/164_journal_reverse_guard.sql (tests/journalGuards.test.js checks).
export const PROTECTED_ACCOUNT_CODES = ['1140-01', '5110-01', '5230-01', '5240-01', '1590-01', '2110-01', '1150-01', '5250-01']

/** True when the account's code may not be changed: a code hard-coded in DB functions, or an account mapped in accounting_account_roles. */
export function isProtectedAccount(account, roleAccountIds = new Set()) {
  if (!account) return false
  return PROTECTED_ACCOUNT_CODES.includes(account.account_code) || roleAccountIds.has(account.id)
}

/** Ids of journals that already have a reversal (source_key 'REV:<original id>'). */
export function reversedJournalIds(entries = []) {
  const ids = new Set()
  for (const e of entries) {
    if (typeof e?.source_key === 'string' && e.source_key.startsWith('REV:')) ids.add(e.source_key.slice(4))
  }
  return ids
}

/**
 * Whether the "กลับรายการ" button is shown: approved, not a module/reversal journal (source_key), not tied to a
 * source document (reference_id: cancel that document instead), and not already reversed.
 * reverse_journal_entry also refuses journals referenced by a document's journal_entry_id column.
 */
export function canReverseJournal(entry, reversedIds = new Set()) {
  if (!entry || entry.accounting_status !== 'อนุมัติแล้ว') return false
  if (entry.source_key || entry.reference_id) return false
  // depreciation JVs are 'ADJ' with no reference_id: the RPC refuses them, so hide the button too
  if (!MANUAL_REFERENCE_TYPES.includes(entry.reference_type || 'MANUAL')) return false
  return !reversedIds.has(entry.id)
}

/** Approve a pending journal. The status filter stops a stale page from approving an entry that was cancelled meanwhile. */
export async function approveJournalEntry(client, entryId, approverId = null) {
  const { data, error } = await client
    .from('journal_entries')
    .update({ accounting_status: 'อนุมัติแล้ว', approved_by: approverId, approved_at: new Date().toISOString() })
    .eq('id', entryId)
    .eq('accounting_status', 'รอดำเนินการ')
    .select('id')
  if (error) throw error
  if (!data?.length) throw new Error('อนุมัติไม่ได้ สถานะเปลี่ยนไปแล้วหรือไม่มีสิทธิ์ กรุณาโหลดหน้าใหม่')
}

// journals typed by hand / opening balance: journal_entries_reference_type_check allows only 'MANUAL' for them
export const MANUAL_REFERENCE_TYPES = ['MANUAL']
