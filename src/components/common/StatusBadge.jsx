import React from 'react'

/**
 * ANVA & Co ERP Standard Universal Status Badge
 * 5 Standard States: draft | progress | success | warning | danger
 */
// สีสถานะชุดเดียวทั้งระบบ: ป้ายที่กดเปลี่ยนสถานะได้ (StatusPillMenu, หน้า EXP) ใช้ชุดนี้ด้วย
// dotCls ใช้สีธีม (index.css): กลางวันเข้มพอให้เห็นชัด กลางคืนนวลตา · อย่าใช้ bg-*-500 กฎโหมดมืดจับเป็น bg-*-50 แล้วจางเหลือ 15%
export const STATUS_TONES = {
  draft: { badgeCls: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700', dotCls: 'bg-current text-slate-500' },
  progress: { badgeCls: 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800', dotCls: 'bg-current text-anva-info' },
  success: { badgeCls: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800', dotCls: 'bg-current text-anva-primary' },
  warning: { badgeCls: 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800', dotCls: 'bg-current text-anva-warning' },
  danger: { badgeCls: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800', dotCls: 'bg-current text-anva-danger' },
}

const STATUS_MAP = {
  // 1. ร่าง / รอ (Gray)
  draft: ['draft', 'ฉบับร่าง'],
  pending: ['draft', 'รอดำเนินการ'],
  archived: ['draft', 'เก็บถาวร'],

  // 2. กำลังดำเนินการ (Blue)
  in_progress: ['progress', 'กำลังดำเนินการ'],
  progress: ['progress', 'กำลังดำเนินการ'],
  installing: ['progress', 'กำลังติดตั้ง'],
  partial: ['progress', 'รับบางส่วน'],
  partial_paid: ['progress', 'ชำระบางส่วน'],
  sent: ['progress', 'ส่งลูกค้าแล้ว'],
  converted_to_quotation: ['progress', 'เปิดใบเสนอราคาแล้ว'],

  // 3. สำเร็จ (Green)
  success: ['success', 'สำเร็จ'],
  approved: ['success', 'อนุมัติแล้ว'],
  ordered: ['success', 'สั่งซื้อแล้ว'],
  received: ['success', 'รับครบแล้ว'],
  paid: ['success', 'ชำระแล้ว'],
  completed: ['success', 'ส่งมอบแล้ว'],

  // 4. รอคนทำ / ต้องระวัง (Orange / Amber)
  warning: ['warning', 'ต้องระวัง'],
  waiting_approval: ['warning', 'รออนุมัติ'],
  open: ['warning', 'รอรับของ'], // purchase_orders.status
  pending_receipt: ['warning', 'รอรับของ'],
  near_due: ['warning', 'ใกล้ครบกำหนด'],
  urgent: ['warning', 'ด่วน / ต้องส่ง'],
  low_stock: ['warning', 'สต็อกต่ำ'],
  unpaid: ['warning', 'รอชำระเงิน'],
  expired: ['warning', 'หมดอายุ'],

  // 5. มีปัญหา / ยกเลิก (Red)
  danger: ['danger', 'มีปัญหา'],
  overdue: ['danger', 'เกินกำหนด'],
  cancelled: ['danger', 'ยกเลิก'],
  rejected: ['danger', 'ไม่อนุมัติ'],
  suspended: ['danger', 'ระงับ'],
}

export default function StatusBadge({
  status,
  group,
  label,
  className = '',
}) {
  const key = String(status || group || 'draft').toLowerCase()
  const [tone, defaultLabel] = STATUS_MAP[key] || ['draft', status || 'ไม่ระบุ']
  const config = STATUS_TONES[tone]

  const displayLabel = label || defaultLabel

  // แสดงเป็นจุดสี + ข้อความเท่านั้น ไม่มีกรอบ/พื้นสี (ทั้งระบบ)
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap ${className}`}>
      <span className={`erp-dot ${config.dotCls}`} />
      <span className="truncate">{displayLabel}</span>
    </span>
  )
}
