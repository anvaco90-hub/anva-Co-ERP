// Max qty a project may still return for one item = approved issues − earlier returns.
// shortcut: counts only issues/returns tied to that project; returns booked as office/site have no project and are not netted.
const NOT_ISSUED = new Set(['รออนุมัติ', 'ไม่อนุมัติ'])

export function returnableQty({ issues = [], adjustments = [], projectId, itemId }) {
  let issued = 0
  for (const iss of issues) {
    if (iss.project_id !== projectId || NOT_ISSUED.has(iss.approval_status)) continue
    for (const line of iss.stock_issue_items || []) {
      if (line.item_id === itemId) issued += Number(line.quantity || 0)
    }
  }
  let returned = 0
  for (const a of adjustments) {
    if (a.source_project_id !== projectId || a.item_id !== itemId) continue
    const diff = Number(a.qty_after) - Number(a.qty_before)
    if (diff > 0) returned += diff
  }
  return Math.max(0, issued - returned)
}
