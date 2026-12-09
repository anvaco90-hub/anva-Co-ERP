import { canCreatePrFromQuotation, canRequestPurchase } from './quotationStockCheck.js'

/** QTs offered on the PR form. The saved one stays listed even when it no longer qualifies. */
export function quotationChoices(quotations = [], projectId = '', selectedId = '') {
  return (quotations || []).filter(
    (q) => q.id === selectedId || (canRequestPurchase(q) && (!projectId || q.project_id === projectId))
  )
}

export function autoPickQuotation(quotations = [], projectId = '') {
  if (!projectId) return null
  const approved = (quotations || []).filter((q) => q.project_id === projectId && canCreatePrFromQuotation(q))
  return approved.length === 1 ? approved[0] : null
}

export function keepQuotationOnProjectChange(quotation, projectId) {
  return !projectId || quotation?.project_id === projectId
}

/** Removes the line PRForm writes when opened from a QT: the QT page also matches PRs by notes. */
export function stripQuotationNoteTag(notes) {
  return String(notes || '')
    .split('\n')
    .filter((line) => !/^อ้างอิงใบเสนอราคา:\s*QT-/i.test(line.trim()))
    .join('\n')
}

export function needsPrWarning({ isNew, hasPr, purchaseKind, hasProject, hasQuotation }) {
  if (!isNew || hasPr) return false
  return purchaseKind !== 'office' || Boolean(hasProject) || Boolean(hasQuotation)
}
