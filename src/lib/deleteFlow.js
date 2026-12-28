import { confirmDialog } from './confirmDialog.js'
import { DOC_TYPE_LABEL } from './docTypeLabels.js'
import { documentPath, fetchDocumentLinks, formatLinkLine } from './documentLinks.js'

export { DOC_TYPE_LABEL }

const labelOf = (type) => DOC_TYPE_LABEL[type] ?? type

export function confirmDeleteDoc({ type, docNo }) {
  const label = labelOf(type)
  return confirmDialog('รายการนี้จะถูกลบถาวร {subject} ไม่สามารถกู้คืนได้', {
    title: `ลบ${label}?`,
    confirmLabel: `ลบ${label}`,
    subject: docNo,
    danger: true,
  })
}

/** Alert listing the links. With `actionLabel` it also offers that action (e.g. cancel instead) and resolves true when chosen. */
export function showBlockedByLinks({ type, id, docNo, links, actionLabel }) {
  return confirmDialog('{subject} มีเอกสารที่เกี่ยวข้องอยู่', {
    title: 'ลบไม่ได้',
    subject: docNo || labelOf(type),
    alertOnly: !actionLabel,
    confirmLabel: actionLabel,
    cancelLabel: 'ปิด',
    danger: Boolean(actionLabel),
    details: links.map((l) => ({ text: formatLinkLine(l), to: documentPath(l, { type, id }) })),
  }).then((ok) => Boolean(actionLabel) && ok)
}

/** Check links, confirm, then call `remove`. DB errors from `remove` propagate unchanged (their Thai message is shown by the caller). */
export async function tryDeleteDocument({ type, id, docNo, remove, deps = {} }) {
  const { fetchLinks = fetchDocumentLinks, confirm = confirmDeleteDoc, showBlocked = showBlockedByLinks } = deps
  const links = await fetchLinks(type, id)
  if (links.length) {
    await showBlocked({ type, id, docNo, links })
    return { deleted: false, blocked: true }
  }
  if (!(await confirm({ type, docNo }))) return { deleted: false, blocked: false }
  await remove()
  return { deleted: true, blocked: false }
}
