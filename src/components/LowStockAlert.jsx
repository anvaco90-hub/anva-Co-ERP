import { useEffect, useState } from 'react'
import { supabase, fetchAll } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { needsReorder } from '../lib/lowStock'
import AlertBanner from './common/AlertBanner'

export default function LowStockAlert() {
  const { profile } = useAuth()
  const [low, setLow] = useState([])
  const show = ['admin', 'store', 'purchasing', 'management'].includes(profile.role)

  useEffect(() => {
    if (!show) return
    fetchAll(() => supabase.from('inventory_items').select('id, item_name, unit, qty_on_hand, reorder_point, is_active').gt('reorder_point', 0))
      .then(({ data }) => setLow((data ?? []).filter(needsReorder)))
  }, [show])

  if (!show || low.length === 0) return null
  const canOpenStore = ['admin', 'store', 'management'].includes(profile.role)
  const left = (i) => (Number(i.qty_on_hand) > 0 ? `เหลือ ${i.qty_on_hand} ${i.unit}` : 'หมด')
  return (
    <AlertBanner
      tone="amber"
      title={`วัสดุใกล้หมด ${low.length} รายการ`}
      detail={low.slice(0, 3).map((i) => `${i.item_name} ${left(i)}`).join(', ') + (low.length > 3 ? ` และอีก ${low.length - 3} รายการ` : '')}
      actionLabel={canOpenStore ? 'ไปคลังสินค้า' : undefined}
      to="/store"
    />
  )
}
