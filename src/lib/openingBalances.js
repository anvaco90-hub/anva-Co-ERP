import { supabase as defaultSupabase } from './supabase.js'
import { rpcErrorText } from './rpcErrors.js'

// Opening balances are written by the RPCs of migration 209: document and journal in one transaction.
const call = async (client, name, args) => {
  const { data, error } = await client.rpc(name, args)
  if (error) throw Object.assign(new Error(rpcErrorText(error)), { code: error.code })
  return data
}

export const createApOpening = (ap, client = defaultSupabase) =>
  call(client, 'create_ap_opening', {
    p_vendor_id: ap.vendorId || null,
    p_vendor_name: ap.vendorName,
    p_invoice_no: ap.invoiceNo?.trim() || null,
    p_invoice_date: ap.invoiceDate,
    p_due_date: ap.dueDate,
    p_amount: ap.amount,
  })

/** Migration 219. Refused while the opening payable still has a live payment. */
export const cancelApOpening = (apId, reason, client = defaultSupabase) =>
  call(client, 'cancel_ap_opening', { p_ap_id: apId, p_reason: reason })

/** Returns the journal number. */
export const createOpeningJournal = (jv, client = defaultSupabase) =>
  call(client, 'create_opening_journal', {
    p_date: jv.date,
    p_debit_account_id: jv.debitAccountId,
    p_credit_account_id: jv.creditAccountId,
    p_amount: jv.amount,
    p_description: jv.description,
  })
