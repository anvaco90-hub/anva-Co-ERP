/**
 * NotificationCountBadge - ป้ายตัวเลขแจ้งเตือนมาตรฐานเดียวกันทั้งระบบ
 * ทรงกลม สีแดง Rose ชัดเจน อ่านง่าย พร้อมตัวเลขแบบ tabular-nums
 */
export default function NotificationCountBadge({ count = 0, className = '' }) {
  const num = Number(count || 0)
  if (!(num > 0)) return null

  return (
    <span
      className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full border text-[10px] font-semibold tabular-nums leading-none bg-rose-500 text-white border-rose-600 shadow-xs ring-2 ring-rose-500/20 shrink-0 ${className}`}
    >
      {num}
    </span>
  )
}
