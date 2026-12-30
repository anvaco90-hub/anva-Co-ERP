/** Status tone (StatusBadge group) behind a colour class that older pages still carry. */
export function toneFromClass(cls = '') {
  if (/emerald|green/.test(cls)) return 'success'
  if (/rose|red-/.test(cls)) return 'danger'
  if (/amber|yellow|orange|hivis/.test(cls)) return 'warning'
  if (/sky|blue/.test(cls)) return 'progress'
  return 'draft'
}
