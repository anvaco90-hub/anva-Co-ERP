import { useState } from 'react'
import {
  X,
  Truck,
  Copy,
  Check,
  Printer,
  Package,
  AlertTriangle,
  CheckCircle2,
  Calendar,
  Building2,
  FileText,
  Clock,
  ArrowRight,
} from 'lucide-react'
import { formatIntQty } from '../../lib/store'

export default function BackorderNoticeModal({
  quotation,
  items = [],
  stockRows = [],
  onClose,
}) {
  const [copied, setCopied] = useState(false)

  if (!quotation) return null

  // รายการที่พร้อมส่งมอบรอบ 1 (มีของในสโตร์)
  const readyItems = items
    .map((it, idx) => ({ it, stock: stockRows[idx] }))
    .filter(
      ({ stock }) =>
        stock && (stock.status === 'enough' || (stock.status === 'partial' && stock.inStock > 0))
    )

  // รายการที่ค้างส่งมอบรอบ 2 (ของขาดสต็อก ต้องรอจัดซื้อเข้าสโตร์)
  const backorderItems = items
    .map((it, idx) => ({ it, stock: stockRows[idx] }))
    .filter(
      ({ stock }) =>
        stock &&
        (stock.status === 'partial' ||
          stock.status === 'out_of_stock' ||
          stock.status === 'not_in_inventory') &&
        stock.shortfall > 0
    )

  const customerName = quotation.customer_name || 'ลูกค้าคนสำคัญ'
  const quotationNo = quotation.quotation_no || '-'
  const docDate = quotation.date ? new Date(quotation.date).toLocaleDateString('th-TH') : '-'

  // สร้างข้อความสำเร็จรูปสำหรับส่ง LINE / Email
  const generateCustomerMessage = () => {
    let msg = `เรียน ลูกค้า ${customerName}\n`
    msg += `เรื่อง: แจ้งยืนยันสถานะการส่งมอบสินค้าตามใบเสนอราคา ${quotationNo}\n\n`
    msg += `บริษัทฯ ขอแจ้งยืนยันการจัดส่งสินค้า โดยแบ่งการส่งมอบเพื่อให้ท่านสามารถนำสินค้าไปใช้งานได้ทันที ดังนี้ครับ:\n\n`

    if (readyItems.length > 0) {
      msg += `📦 【รอบที่ 1: จัดส่งทันที (มีสินค้าพร้อมในสโตร์)】\n`
      readyItems.forEach(({ it, stock }, i) => {
        const qtyToSend =
          stock.status === 'enough' ? it.quantity : stock.inStock
        msg += `  ${i + 1}. ${it.item_name}: จำนวน ${formatIntQty(qtyToSend)} ${it.unit || 'หน่วย'}\n`
      })
      msg += `\n`
    }

    if (backorderItems.length > 0) {
      msg += `⏳ 【รอบที่ 2: รายการค้างส่งมอบ (Backorder — อยู่ระหว่างนำเข้าสโตร์)】\n`
      backorderItems.forEach(({ it, stock }, i) => {
        msg += `  ${i + 1}. ${it.item_name}: ยอดค้างส่ง ${formatIntQty(stock.shortfall)} ${it.unit || 'หน่วย'}\n`
      })
      msg += `\n`
    }

    msg += `🛡️ บริษัทฯ ขอการันตีว่าท่านจะได้รับสินค้าครบถ้วน 100% ตามรายการในใบเสนอราคาอย่างแน่นอน โดยรายการรอบที่ 2 จะจัดส่งมอบทันทีที่สินค้าเข้าสโตร์เรียบร้อยแล้ว\n\n`
    msg += `ขอขอบพระคุณที่ไว้วางใจในบริการของเราครับ\nฝ่ายขายและบริการลูกค้า`

    return msg
  }

  const handleCopy = () => {
    const text = generateCustomerMessage()
    navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2500)
  }

  const handlePrint = () => {
    window.print()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="relative w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden text-slate-800 dark:text-slate-100">
        
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 bg-slate-950 text-white px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30">
              <Truck className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <span>ใบแจ้งการส่งมอบสินค้า &amp; รายการค้างส่ง (Backorder Notice)</span>
              </h3>
              <p className="text-xs text-slate-400">
                เลขที่ {quotationNo} · ลูกค้า: {customerName} · วันที่: {docDate}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 text-sm">
          {/* Workflow Explanation Banner */}
          <div className="rounded-xl border border-sky-200 dark:border-sky-800/80 bg-sky-50/70 dark:bg-sky-950/30 p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500 text-white font-bold text-xs mt-0.5">
                i
              </div>
              <div className="text-xs leading-relaxed text-sky-950 dark:text-sky-200">
                <p className="font-bold text-sky-900 dark:text-sky-300 mb-1">
                  กระบวนการส่งมอบ 2 รอบ เพื่อให้ลูกค้าได้ของทันใช้และครบถ้วน 100%:
                </p>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium mt-1">
                  <span className="inline-flex items-center gap-1 rounded bg-white dark:bg-slate-800 px-2 py-0.5 border border-sky-300 dark:border-sky-700 font-bold text-emerald-700 dark:text-emerald-400">
                    รอบ 1: เบิกสโตร์ทันที (ไม่ผ่าน PO)
                  </span>
                  <ArrowRight className="h-3 w-3 text-sky-400" />
                  <span className="inline-flex items-center gap-1 rounded bg-white dark:bg-slate-800 px-2 py-0.5 border border-sky-300 dark:border-sky-700 font-bold text-amber-700 dark:text-amber-400">
                    ของขาด: เปิด PR ➔ จัดซื้อ PO ➔ ตรวจรับ RI
                  </span>
                  <ArrowRight className="h-3 w-3 text-sky-400" />
                  <span className="inline-flex items-center gap-1 rounded bg-white dark:bg-slate-800 px-2 py-0.5 border border-sky-300 dark:border-sky-700 font-bold text-sky-700 dark:text-sky-300">
                    รอบ 2: เบิกจ่ายส่วนที่เหลือครบ 100%
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Section 1: ของพร้อมเบิกส่งมอบทันที (รอบ 1) */}
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/40 dark:bg-emerald-950/20 p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <h4 className="font-bold text-emerald-900 dark:text-emerald-300 text-xs uppercase tracking-wider">
                  รอบที่ 1: รายการพร้อมส่งมอบทันที ({readyItems.length} รายการ)
                </h4>
              </div>
              <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                เบิกจ่ายจากสต็อกสโตร์ตรง ไม่ต้องรอ PO
              </span>
            </div>

            {readyItems.length === 0 ? (
              <p className="text-xs text-slate-500 italic">ไม่มีสินค้าในคลังพร้อมเบิก</p>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="border-b border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-300 font-bold">
                  <tr>
                    <th className="py-1.5 w-10 text-center">#</th>
                    <th className="py-1.5">รายการสินค้า</th>
                    <th className="py-1.5 text-right w-24">สั่งทั้งหมด</th>
                    <th className="py-1.5 text-right w-28">ส่งรอบนี้ (มีในคลัง)</th>
                    <th className="py-1.5 text-center w-16">หน่วย</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-100 dark:divide-emerald-900/40">
                  {readyItems.map(({ it, stock }, i) => {
                    const sendQty =
                      stock.status === 'enough' ? it.quantity : stock.inStock
                    return (
                      <tr key={it.id || i}>
                        <td className="py-2 text-center font-mono text-slate-400">{i + 1}</td>
                        <td className="py-2 font-medium text-slate-900 dark:text-white">
                          {it.item_name}
                        </td>
                        <td className="py-2 text-right font-mono font-bold text-slate-700 dark:text-slate-300">
                          {formatIntQty(it.quantity)}
                        </td>
                        <td className="py-2 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">
                          {formatIntQty(sendQty)}
                        </td>
                        <td className="py-2 text-center text-slate-500">{it.unit || 'หน่วย'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* Section 2: ของที่ขาดสต็อก / Backorder (รอบ 2) */}
          <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/40 dark:bg-amber-950/20 p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <h4 className="font-bold text-amber-900 dark:text-amber-300 text-xs uppercase tracking-wider">
                  รอบที่ 2: รายการค้างส่งมอบ / Backorder ({backorderItems.length} รายการ)
                </h4>
              </div>
              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                เปิด PR ➔ จัดซื้อ ➔ ตรวจรับเข้าสโตร์ ➔ เบิกส่งมอบรอบจบ
              </span>
            </div>

            {backorderItems.length === 0 ? (
              <p className="text-xs text-emerald-700 font-bold">สต็อกครบถ้วนทุกรายการ ไม่มีของค้างส่ง!</p>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="border-b border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-300 font-bold">
                  <tr>
                    <th className="py-1.5 w-10 text-center">#</th>
                    <th className="py-1.5">รายการสินค้า</th>
                    <th className="py-1.5 text-right w-24">สั่งทั้งหมด</th>
                    <th className="py-1.5 text-right w-28">ยอดค้างส่ง (ขาด)</th>
                    <th className="py-1.5 text-center w-16">หน่วย</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100 dark:divide-amber-900/40">
                  {backorderItems.map(({ it, stock }, i) => (
                    <tr key={it.id || i}>
                      <td className="py-2 text-center font-mono text-slate-400">{i + 1}</td>
                      <td className="py-2 font-medium text-slate-900 dark:text-white">
                        {it.item_name}
                      </td>
                      <td className="py-2 text-right font-mono font-bold text-slate-700 dark:text-slate-300">
                        {formatIntQty(it.quantity)}
                      </td>
                      <td className="py-2 text-right font-mono font-bold text-amber-700 dark:text-amber-400">
                        {formatIntQty(stock.shortfall)}
                      </td>
                      <td className="py-2 text-center text-slate-500">{it.unit || 'หน่วย'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Quick Copy Text Preview */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-sky-600" />
                <span>ข้อความสำหรับส่งแจ้งลูกค้าทาง LINE / Email</span>
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition shadow-2xs ${
                  copied
                    ? 'bg-emerald-600 text-white'
                    : 'bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100'
                }`}
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'คัดลอกข้อความแล้ว!' : 'คัดลอกข้อความ'}</span>
              </button>
            </div>
            <pre className="text-[11px] leading-relaxed font-sans bg-white dark:bg-slate-900 p-3 rounded-lg border border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 whitespace-pre-wrap max-h-40 overflow-y-auto">
              {generateCustomerMessage()}
            </pre>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-6 py-3.5 flex items-center justify-between">
          <div className="text-xs text-slate-500 flex items-center gap-1">
            <Clock className="h-3.5 w-3.5" />
            <span>การันตีส่งมอบครบ 100% ตามใบเสนอราคา</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 transition shadow-2xs"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>พิมพ์ใบแจ้งค้างส่ง</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-slate-800 dark:bg-slate-700 hover:bg-slate-700 dark:hover:bg-slate-600 text-white px-4 py-2 text-xs font-bold transition shadow-2xs"
            >
              ปิดหน้าต่าง
            </button>
          </div>
        </div>

      </div>
    </div>
  )
}
