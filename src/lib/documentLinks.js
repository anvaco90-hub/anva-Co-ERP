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

/** Page of a linked document, or null when it has none. `parent` ({ type, id }) = the document a payment (PV) hangs on. */
export function documentPath(link, parent) {
  const q = encodeURIComponent(link.doc_no ?? '')
  switch (link.doc_type) {
    case 'QT': return `/quotations/${link.doc_id}`
    case 'BOQ': return `/boq/${link.doc_id}`
    case 'PR': return `/purchasing/pr/${link.doc_id}`
    case 'PO': return `/purchasing/po/${link.doc_id}`
    case 'EXP': return `/accounting/expenses/${link.doc_id}`
    case 'PAY': return `/expenses/payment-prep?q=${q}`
    case 'ASSET': return `/expenses/assets?q=${q}`
    case 'DEP': return '/expenses/assets?tab=depreciation'
    case 'PV':
      if (parent?.type === 'PO') return `/purchasing/po/${parent.id}?tab=receiving`
      return parent?.type === 'EXP' ? `/accounting/expenses/${parent.id}` : null
    default: return null
  }
}
