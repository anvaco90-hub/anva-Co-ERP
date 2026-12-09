import { useEffect, useRef } from 'react'

// เรียก onOutside เมื่อ mousedown นอก element ของ ref (ใช้กับ dropdown ที่ปิดเองเมื่อคลิกข้างนอก)
export function useClickOutside(ref, onOutside, enabled = true) {
  const cb = useRef(onOutside)
  cb.current = onOutside
  useEffect(() => {
    if (!enabled) return undefined
    function handle(e) {
      if (ref.current && !ref.current.contains(e.target)) cb.current()
    }
    document.addEventListener('mousedown', handle)
    return () => document.removeEventListener('mousedown', handle)
  }, [ref, enabled])
}
