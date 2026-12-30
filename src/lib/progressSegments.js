/** Most segments a progress strip shows: the same length as the four PR/PO steps. */
const MAX_SEGMENTS = 4

/**
 * done / total -> { count, filled } for a strip of segments. Up to 4 units get one segment each; more are scaled.
 * All filled only when everything is done, none only when nothing is (a single segment cannot show a part).
 */
export function progressSegments(done, total) {
  const d = Number(done) || 0
  const t = Number(total) || 0
  if (t <= 0) return { count: 0, filled: 0 }
  const count = Math.min(MAX_SEGMENTS, Math.ceil(t))
  if (d >= t) return { count, filled: count }
  if (d <= 0) return { count, filled: 0 }
  return { count, filled: Math.min(count - 1, Math.max(1, Math.round((d / t) * count))) }
}
