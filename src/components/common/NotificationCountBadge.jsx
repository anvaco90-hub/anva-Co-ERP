/**
 * NotificationCountBadge - ป้ายตัวเลขแจ้งเตือนมาตรฐานเดียวกันทั้งระบบ
 * กรอบขอบมน สีแดง Rose ชัดเจน อ่านง่าย พร้อมตัวเลขแบบ tabular-nums
 */
export default function NotificationCountBadge({ count = 0, className = '' }) {
  const num = Number(count || 0)
  if (!(num > 0)) return null

  return (
    <span
      className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-rose-500 text-white border border-rose-600 text-[10px] font-bold font-mono tabular-nums leading-none shadow-xs ring-2 ring-rose-500/20 shrink-0 ${className}`}
    >
      {num}
    </span>
  )
}
