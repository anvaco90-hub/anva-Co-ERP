import { Outlet, useSearchParams } from 'react-router-dom'
import SalesLayout from '../quotations/SalesLayout'
import PurchasingLayout from '../purchasing/PurchasingLayout'

// ทะเบียนลูกค้าเปิดจากงานขาย ทะเบียนผู้ขายเปิดจากจัดซื้อ: แสดงแถบแท็บของโมดูลนั้น ผู้ใช้จะรู้ว่าอยู่ส่วนไหน
export default function ContactsLayout() {
  const [params] = useSearchParams()
  const role = params.get('role')
  if (role === 'customer') return <SalesLayout />
  if (role === 'vendor') return <PurchasingLayout />
  return <Outlet />
}
