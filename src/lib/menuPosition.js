const GAP = 6
const EDGE = 8

/** Top-left corner of a menu: below the anchor, above when it does not fit, always inside the viewport. */
export function placeMenu(anchor, menu, viewport, align = 'right') {
  const below = anchor.bottom + GAP
  const above = anchor.top - GAP - menu.height
  const lowest = viewport.height - EDGE - menu.height
  const top = below <= lowest ? below : above >= EDGE ? above : Math.max(EDGE, lowest)
  const wanted = align === 'right' ? anchor.right - menu.width : anchor.left
  const left = Math.max(EDGE, Math.min(wanted, viewport.width - EDGE - menu.width))
  return { top, left }
}
