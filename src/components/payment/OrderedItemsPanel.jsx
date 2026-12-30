import { useState, useEffect } from 'react'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'

const ITEMS_PER_PAGE = 5

/** รายการพัสดุ/สินค้าที่สั่งซื้อ (ให้ผู้จ่ายเงินเห็นชัดเจนว่าสั่งซื้ออะไรไปบ้าง) */
export default function OrderedItemsPanel({ items, docType, docId }) {
  // State สำหรับรายการสินค้าที่สั่งซื้อ (สำหรับให้ผู้จ่ายเงินเห็นว่าจ่ายค่าอะไรบ้าง)
  const [orderedItems, setOrderedItems] = useState(Array.isArray(items) && items.length > 0 ? items : [])
  const [loadingItems, setLoadingItems] = useState(false)
  const [showItemsList, setShowItemsList] = useState(!(Array.isArray(items) && items.length > 3))
  const [itemsPage, setItemsPage] = useState(0)
  useEffect(() => setItemsPage(0), [orderedItems])

  useEffect(() => {
    if (Array.isArray(items) && items.length > 0) {
      setOrderedItems(items)
      return
    }
    // หากเป็นใบสั่งซื้อ (PO) และยังไม่มี items ให้ดึงอัตโนมัติจากตาราง purchase_order_items
    if (docType === 'PO' && docId) {
      setLoadingItems(true)
      supabase
        .from('purchase_order_items')
        .select('*')
        .eq('po_id', docId)
        .order('id', { ascending: true })
        .then(({ data, error }) => {
          if (!error && data && data.length > 0) {
            setOrderedItems(data)
            setShowItemsList(data.length <= 3)
          }
        })
        .finally(() => setLoadingItems(false))
    }
  }, [items, docId, docType])

  return (
    <>
      {orderedItems.length > 0 && (
        <div className="rounded-xl border border-sky-200 dark:border-sky-900 bg-sky-50/40 dark:bg-sky-950/20 overflow-hidden shadow-2xs">
          <div
            className="flex items-center justify-between px-3 py-2 bg-sky-100/70 dark:bg-sky-900/40 border-b border-sky-200 dark:border-sky-800/60 cursor-pointer select-none"
            onClick={() => setShowItemsList(!showItemsList)}
            title="คลิกเพื่อย่อ/ขยายรายการสินค้า"
          >
            <div className="flex items-center gap-2">
              <span className="text-sm"></span>
              <span className="font-bold text-sky-950 dark:text-sky-200 text-sm">
                รายการสินค้าและพัสดุที่สั่งซื้อ ({orderedItems.length} รายการ)
              </span>
            </div>
            <span className="text-xs font-semibold text-sky-800 dark:text-sky-300 hover:underline">
              {showItemsList ? 'ย่อรายการ ▲' : 'ดูรายการสินค้า ▼'}
            </span>
          </div>

          {showItemsList && (
            <div className="max-h-44 overflow-y-auto divide-y divide-sky-100 dark:divide-sky-900/40 bg-white dark:bg-slate-900">
              <table className="w-full text-left text-sm">
                <thead className="erp-thead sticky top-0">
                  <tr>
                    <th className="py-1.5 px-3">#</th>
                    <th className="py-1.5 px-2">ชื่อวัสดุ / รายการสั่งซื้อ</th>
                    <th className="py-1.5 px-2 text-right">จำนวน</th>
                    <th className="py-1.5 px-2 text-right">ราคา/หน่วย</th>
                    <th className="py-1.5 px-3 text-right">รวมเงิน</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {orderedItems.slice(itemsPage * ITEMS_PER_PAGE, (itemsPage + 1) * ITEMS_PER_PAGE).map((it, i) => {
                    const idx = itemsPage * ITEMS_PER_PAGE + i
                    const qtyNum = Number(it.quantity || 1)
                    const priceNum = Number(it.unit_price ?? it.price ?? 0)
                    const totalLine = Number(it.total_amount) || (qtyNum * priceNum)
                    return (
                      <tr key={it.id || idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition">
                        <td className="py-1.5 px-3 text-slate-400 font-mono text-xs">{idx + 1}</td>
                        <td className="py-1.5 px-2 font-bold text-slate-900 dark:text-slate-100">
                          <div>{it.item_name}</div>
                          {it.notes && <div className="text-xs text-slate-400 font-normal">{it.notes}</div>}
                        </td>
                        <td className="py-1.5 px-2 text-right tabular-nums font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {qtyNum.toLocaleString()} {it.unit || 'หน่วย'}
                        </td>
                        <td className="py-1.5 px-2 text-right tabular-nums font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          ฿{baht(priceNum)}
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums font-mono font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          ฿{baht(totalLine)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {showItemsList && orderedItems.length > ITEMS_PER_PAGE && (
            <div className="flex items-center justify-between border-t border-sky-100 bg-white px-3 py-1.5 text-xs text-slate-600">
              <button type="button" disabled={itemsPage === 0} onClick={() => setItemsPage((p) => p - 1)} className="font-semibold text-sky-800 disabled:opacity-30 cursor-pointer">‹ ก่อนหน้า</button>
              <span>หน้า {itemsPage + 1}/{Math.ceil(orderedItems.length / ITEMS_PER_PAGE)}</span>
              <button type="button" disabled={(itemsPage + 1) * ITEMS_PER_PAGE >= orderedItems.length} onClick={() => setItemsPage((p) => p + 1)} className="font-semibold text-sky-800 disabled:opacity-30 cursor-pointer">ถัดไป ›</button>
            </div>
          )}
        </div>
      )}

      {loadingItems && (
        <div className="p-3 text-center text-sm text-sky-700 bg-sky-50 rounded-xl border border-sky-200 animate-pulse">
          กำลังโหลดรายการพัสดุที่สั่งซื้อ...
        </div>
      )}
    </>
  )
}
