import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { placeMenu } from '../../lib/menuPosition'

/**
 * Popover panel for table rows. Rendered on <body> so a scrolling table never clips it, opened below its
 * anchor or above when there is no room, and kept next to the anchor while scrolling.
 * Anchor = anchorEl, else the element this component sits in. The caller owns open/close and styling.
 */
export default function FloatingMenu({ align = 'right', anchorEl = null, menuRef = null, className = '', children, ...rest }) {
  const markerRef = useRef(null)
  const ownRef = useRef(null)

  const place = () => {
    const menu = ownRef.current
    const anchor = anchorEl || markerRef.current?.parentElement
    if (!menu || !anchor) return
    const r = anchor.getBoundingClientRect()
    const { top, left } = placeMenu(
      r,
      { width: menu.offsetWidth, height: menu.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
      align
    )
    menu.style.top = `${top}px`
    menu.style.left = `${left}px`
    menu.style.visibility = r.bottom < 0 || r.top > window.innerHeight ? 'hidden' : 'visible'
  }
  const placeRef = useRef(place)

  useLayoutEffect(() => {
    placeRef.current = place
    place()
  })
  useLayoutEffect(() => {
    const onMove = () => placeRef.current()
    window.addEventListener('scroll', onMove, true)
    window.addEventListener('resize', onMove)
    return () => {
      window.removeEventListener('scroll', onMove, true)
      window.removeEventListener('resize', onMove)
    }
  }, [])

  return (
    <>
      <span ref={markerRef} hidden />
      {createPortal(
        <div
          {...rest}
          ref={(el) => {
            ownRef.current = el
            if (menuRef) menuRef.current = el
          }}
          style={{ position: 'fixed', zIndex: 100, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}
          className={className}
        >
          {children}
        </div>,
        document.body
      )}
    </>
  )
}
