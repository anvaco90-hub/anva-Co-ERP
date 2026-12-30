import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { shouldCloseOnKey } from '../../lib/modal'

// ขนาดมาตรฐาน: sm = ฟอร์มสั้น/ยืนยัน, md = ฟอร์มทั่วไป, lg = ฟอร์ม+ตาราง, xl = เอกสาร/รายงานเต็ม
export const MODAL_SIZES = { sm: 'max-w-lg', md: 'max-w-3xl', lg: 'max-w-5xl', xl: 'max-w-6xl' }

// modal ที่เปิดอยู่ เรียงจากล่างขึ้นบน: Esc ปิดเฉพาะตัวบนสุด และปลดล็อก scroll เมื่อปิดครบทุกตัว
const openStack = []

/**
 * Modal กลางของระบบ: overlay, กรอบ panel, Esc, aria-modal และ scroll lock ชุดเดียวทุกโมดูล
 * เนื้อหา (header/body/footer) ยังเป็นของแต่ละหน้า; className ต่อท้าย class ของ panel
 * คลิกพื้นหลังไม่ปิด modal โดยค่าเริ่มต้น เพื่อไม่ให้ข้อมูลในฟอร์มหาย; dismissOnBackdrop ใช้กับหน้าดูอย่างเดียว (preview/รายละเอียด)
 */
export default function Modal({ onClose, size = 'md', className = '', stacked = false, labelledBy, label, dismissOnBackdrop = false, children }) {
  const panelRef = useRef(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const me = Symbol('modal')
    openStack.push(me)
    document.body.style.overflow = 'hidden'
    if (!panelRef.current?.contains(document.activeElement)) panelRef.current?.focus()

    const onKey = (e) => {
      // confirmDialog (ConfirmHost) เปิดทับอยู่: Esc เป็นของ dialog นั้น ไม่ปิด modal ด้านล่าง
      if (document.querySelector('[role="alertdialog"]')) return
      if (onCloseRef.current && shouldCloseOnKey(e, openStack[openStack.length - 1] === me)) onCloseRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      openStack.splice(openStack.indexOf(me), 1)
      if (!openStack.length) document.body.style.overflow = ''
    }
  }, [])

  // panel ที่กำหนดความสูง/การเลื่อนหรือสีพื้นเอง (เช่น หน้าพิมพ์เอกสาร) ใช้ค่าของตัวเอง
  const scroll = /max-h-/.test(className) ? '' : 'max-h-[92vh] overflow-y-auto'
  const surface = /(^|\s)bg-/.test(className) ? '' : 'bg-white dark:bg-slate-900'

  // portal to body: inside page content a parent stacking context let the sticky top bar cover the modal
  return createPortal(
    <div
      className={`fixed inset-0 ${stacked ? 'z-[60]' : 'z-50'} flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs sm:p-4`}
      onClick={dismissOnBackdrop ? (e) => { if (e.target === e.currentTarget) onCloseRef.current?.() } : undefined}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={labelledBy ? undefined : label}
        tabIndex={-1}
        className={`w-full ${MODAL_SIZES[size] || MODAL_SIZES.md} ${scroll} ${surface} rounded-xl border border-slate-200 shadow-2xl focus:outline-none dark:border-slate-800 ${className}`}
      >
        {children}
      </div>
    </div>,
    document.body
  )
}
