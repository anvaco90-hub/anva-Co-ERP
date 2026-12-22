import { supabase } from './supabase.js'
import { DOC_TYPE_LABEL } from './docTypeLabels.js'

/** Documents linked to (type, id) per the DB function `document_links`. Blocking decisions use this, not the client-side chain. */
export async function fetchDocumentLinks(type, id) {
  const { data, error } = await supabase.rpc('document_links', { p_type: type, p_id: id })
  if (error) throw error
  return data ?? []
}

export const formatLinkLine = (l) =>
  `${DOC_TYPE_LABEL[l.doc_type] ?? l.doc_type} ${l.doc_no ?? ''} (${l.status ?? '-'})`.replace(/\s{2,}/g, ' ').trim()
