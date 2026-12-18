import { AlertTriangle, Ban } from 'lucide-react'
import { isCancelledStatus } from '../../lib/projectFinancials'
import { findCustomerById, findCustomerByName } from '../../lib/contactsUtils'

/** ลูกค้าของเอกสารในทะเบียน (รวมรายที่ระงับ) จับจาก customer_id ก่อน แล้วค่อยชื่อ */
export function docCustomer(customers, doc) {
  if (!customers?.length || !doc) return null
  return findCustomerById(customers, doc.customer_id) || findCustomerByName(customers, doc.customer_name) || null
}

/** ข้อความเตือนสีแดงของเอกสารหนึ่งใบ: เอกสารยกเลิก (พร้อมเหตุผล), ลูกค้าถูกระงับ, โครงการพักงาน */
export function docAlerts({ status, cancelReason, customer, projectStatus } = {}) {
  const out = []
  if (isCancelledStatus(status)) out.push({ key: 'cancel', icon: Ban, text: cancelReason ? `ยกเลิกแล้ว: ${cancelReason}` : 'เอกสารนี้ถูกยกเลิกแล้ว' })
  if (customer?.is_active === false) out.push({ key: 'customer', icon: AlertTriangle, text: 'ลูกค้ารายนี้ถูกระงับใช้งาน' })
  if (projectStatus === 'on_hold') out.push({ key: 'project', icon: AlertTriangle, text: 'โครงการนี้ระงับชั่วคราว' })
  return out
}

export default function DocAlertPills({ alerts, className = '' }) {
  if (!alerts?.length) return null
  return (
    <div className={`flex flex-wrap gap-1 ${className}`}>
      {alerts.map(({ key, icon: Icon, text }) => (
        <span key={key} title={text} className="inline-flex max-w-[280px] items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">
          <Icon className="h-3 w-3 shrink-0" />
          <span className="truncate">{text}</span>
        </span>
      ))}
    </div>
  )
}
