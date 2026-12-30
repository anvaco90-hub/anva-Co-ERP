import { supabase as defaultSupabase } from './supabase.js'
import { isCancelledStatus } from './projectFinancials.js'

/**
 * ตรวจรับสินค้าตามใบสั่งซื้อ (PO) เข้าคลังสโตร์ พร้อมสร้าง stock_lots, อัปเดต qty_on_hand,
 * ปรับสถานะ PO (partial/received) และลงบัญชี GL + เจ้าหนี้ AP อัตโนมัติ
 * ใช้ร่วมกันระหว่างหน้า PODetail และปุ่มรับของ-ส่งมอบในหน้า QuotationDetail
 */
export async function executePoGoodsReceipt({
  po,
  poItems = [],
  receiveItems = [],
  actorId = null,
  client = defaultSupabase,
}) {
  if (!po?.id) throw new Error('ไม่พบข้อมูลใบสั่งซื้อ (PO)')
  if (!receiveItems || receiveItems.length === 0) {
    throw new Error('กรุณาระบุจำนวนที่ต้องการรับของอย่างน้อย 1 รายการ')
  }

  // the page's PO may be stale and the RPC does not check status or quantity: read both fresh before stock moves
  {
    const [{ data: freshPo, error: poErr }, { data: freshItems, error: itemsErr }] = await Promise.all([
      client.from('purchase_orders').select('status').eq('id', po.id).maybeSingle(),
      client.from('purchase_order_items').select('id, item_name, quantity, qty_received').eq('po_id', po.id),
    ])
    if (poErr || itemsErr) throw new Error(`ตรวจสถานะใบสั่งซื้อไม่สำเร็จ: ${(poErr || itemsErr).message} — ยังไม่ได้รับของ`)
    if (freshPo && isCancelledStatus(freshPo.status)) throw new Error('ใบสั่งซื้อนี้ถูกยกเลิกแล้ว รับของไม่ได้')
    const byId = new Map((freshItems || []).map((it) => [it.id, it]))
    for (const r of receiveItems) {
      const row = byId.get(r.po_item_id)
      if (!row) continue
      const remain = Math.max(0, Number(row.quantity || 0) - Number(row.qty_received || 0))
      if (Number(r.qty_received || 0) > remain + 0.0001) {
        throw new Error(`รับ "${row.item_name || r.item_name}" เกินจำนวนคงเหลือ (รับ ${r.qty_received} คงเหลือ ${remain}) อาจมีการรับของไปแล้ว กรุณาโหลดหน้าใหม่ — ยังไม่ได้รับของ`)
      }
    }
  }

  // RPC confirm_goods_receipt เป็น transaction เดียว (เลขเอกสารจาก DB) ถ้าล้มให้แจ้ง error ห้ามเขียนตารางตรงจาก client
  const { data: rpcGrnId, error: rpcErr } = await client.rpc('confirm_goods_receipt', {
    p_po_id: po.id,
    p_items: receiveItems,
  })
  if (rpcErr) throw rpcErr
  globalThis.window?.dispatchEvent(new Event('store-issues-updated')) // refresh the awaiting-goods counts on every page that receives goods

  // confirm_goods_receipt posts stock, JV, INPUT_VAT and AP in one DB transaction (post_goods_receipt_accounting_and_ap); no client writer
  return { ok: true, grnId: rpcGrnId || null, grnNo: null, accountingError: null }
}
