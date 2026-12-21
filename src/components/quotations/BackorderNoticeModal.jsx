import { useState } from 'react'
import { AlertTriangle, Check, CheckCircle2, Copy, RotateCcw, Truck } from 'lucide-react'
import { printElement } from '../../lib/printElement'
import { toast } from '../../lib/toast'
import { formatThaiDate } from '../../lib/accounting'
import { companyAddressLine, companyTaxLine } from '../../lib/companyProfile'
import { deliveryNoticeMessage, deliveryNoticeRows, qtyText } from '../../lib/deliveryNotice'
import { useCompanyProfile } from '../useCompanyProfile'
import PrintModalHeader from '../reports/PrintModalHeader'
import Button from '../common/Button'
import Modal from '../common/Modal'

const TITLE = 'ใบแจ้งส่งมอบสินค้าและรายการค้างส่ง'
const ready = 'text-emerald-700 dark:text-emerald-400'
const owed = 'text-amber-700 dark:text-amber-400'
const num = 'px-2 py-1.5 text-right tabular-nums whitespace-nowrap'

export default function BackorderNoticeModal({ quotation, items = [], stockRows = [], onClose }) {
  const company = useCompanyProfile()
  const [copied, setCopied] = useState(false)
  const [draft, setDraft] = useState(null) // null = ยังไม่แก้ ใช้ข้อความอัตโนมัติ

  if (!quotation) return null

  const rows = deliveryNoticeRows(items, stockRows)
  const readyCount = rows.filter((r) => r.ready > 0).length
  const shortCount = rows.filter((r) => r.short > 0).length
  const hasDelivered = rows.some((r) => r.delivered > 0)
  const serviceCount = stockRows.filter((s) => s?.status === 'service').length

  const customerName = quotation.customer_name || 'ลูกค้าคนสำคัญ'
  const quotationNo = quotation.quotation_no || '-'
  const docDate = formatThaiDate(quotation.issue_date || quotation.created_at)
  const defaultMessage = deliveryNoticeMessage({ customerName, quotationNo, rows })
  const message = draft ?? defaultMessage

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      toast('คัดลอกไม่สำเร็จ เลือกข้อความในช่องแล้วกด Ctrl+C', 'error')
    }
  }

  // เลข 0 ไม่มีความหมายในตารางนี้ แสดงเป็นขีดให้ยอดที่ต้องสนใจเด่นขึ้น
  const qty = (v, tone) => (v > 0 ? <b className={tone}>{qtyText(v)}</b> : <span className="text-slate-400">-</span>)

  return (
    <Modal onClose={onClose} size="md" label={TITLE} className="flex max-h-[90vh] flex-col overflow-hidden text-slate-800 dark:text-slate-100">
      <PrintModalHeader
        icon={Truck}
        title="ใบแจ้งส่งมอบสินค้า"
        docNo={quotationNo}
        subtitle={`${customerName} · ${docDate}`}
        printLabel="พิมพ์"
        onPrint={() => printElement('delivery-notice', `ใบแจ้งส่งมอบ ${quotationNo}`)}
        onClose={onClose}
      />

      <div className="flex-1 space-y-3 overflow-y-auto px-6 py-4 text-sm">
        <div id="delivery-notice" className="flex flex-col gap-3">
          {/* หัวกระดาษ แสดงเฉพาะตอนพิมพ์ */}
          <div className="hidden print:block">
            <p className="text-base font-bold">{company.name}</p>
            <p className="text-xs">{companyAddressLine(company)}</p>
            <p className="text-xs">{companyTaxLine(company)}</p>
            <h1 className="mt-4 border-b-2 border-slate-800 pb-1 text-lg font-bold">{TITLE}</h1>
            <p className="mt-2">ลูกค้า: <b>{customerName}</b></p>
            <p>อ้างอิงใบเสนอราคา: <b>{quotationNo}</b> ลงวันที่ {docDate}</p>
          </div>

          {rows.length === 0 ? (
            <p className="erp-empty">ไม่มีสินค้าที่ต้องส่งมอบในใบเสนอราคานี้</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-x-5 gap-y-1 font-semibold">
                {readyCount > 0 && <span className={`inline-flex items-center gap-1.5 ${ready}`}><CheckCircle2 className="h-4 w-4" />ส่งได้ทันที {readyCount} รายการ</span>}
                {shortCount > 0 && <span className={`inline-flex items-center gap-1.5 ${owed}`}><AlertTriangle className="h-4 w-4" />ค้างส่ง {shortCount} รายการ</span>}
                {readyCount + shortCount === 0 && <span className={`inline-flex items-center gap-1.5 ${ready}`}><CheckCircle2 className="h-4 w-4" />ส่งมอบครบทุกรายการแล้ว</span>}
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    <tr>
                      <th className="w-10 px-2 py-2 text-center">#</th>
                      <th className="px-2 py-2">รายการสินค้า</th>
                      <th className="px-2 py-2 text-right">สั่ง</th>
                      {hasDelivered && <th className="px-2 py-2 text-right whitespace-nowrap">ส่งแล้ว</th>}
                      <th className="px-2 py-2 text-right whitespace-nowrap">รอบ 1 ส่งทันที</th>
                      <th className="px-2 py-2 text-right whitespace-nowrap">รอบ 2 ค้างส่ง</th>
                      <th className="px-3 py-2">หน่วย</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {rows.map((r, i) => (
                      <tr key={r.id}>
                        <td className="px-2 py-1.5 text-center tabular-nums text-slate-400">{i + 1}</td>
                        <td className="px-2 py-1.5 font-medium">{r.name}</td>
                        <td className={num}>{qtyText(r.ordered)}</td>
                        {hasDelivered && <td className={num}>{qty(r.delivered, '')}</td>}
                        <td className={num}>{qty(r.ready, ready)}</td>
                        <td className={num}>{qty(r.short, owed)}</td>
                        <td className="px-3 py-1.5 whitespace-nowrap text-slate-500 dark:text-slate-400">{r.unit}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {shortCount > 0 && <p className="hidden print:block">รายการค้างส่งจะจัดส่งทันทีที่สินค้าเข้า ครบถ้วนตามใบเสนอราคา</p>}
            </>
          )}
        </div>

        {(shortCount > 0 || serviceCount > 0) && (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {[
              shortCount > 0 && 'ของค้างส่ง: เปิด PR, ออก PO, ตรวจรับเข้าสโตร์ แล้วจึงเบิกส่งรอบ 2',
              serviceCount > 0 && `ไม่รวมงานบริการ ${serviceCount} รายการ`,
            ].filter(Boolean).join(' · ')}
          </p>
        )}

        {rows.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="delivery-message" className="font-semibold">ข้อความแจ้งลูกค้า <span className="font-normal text-slate-500 dark:text-slate-400">แก้ไขได้ก่อนคัดลอก</span></label>
              <div className="flex items-center gap-2">
                {draft !== null && draft !== defaultMessage && <Button variant="ghost" size="sm" icon={<RotateCcw className="h-4 w-4" />} onClick={() => setDraft(null)}>คืนข้อความเดิม</Button>}
                <Button variant="secondary" size="sm" disabled={!message.trim()} icon={copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} onClick={handleCopy}>{copied ? 'คัดลอกแล้ว' : 'คัดลอกข้อความ'}</Button>
              </div>
            </div>
            <textarea
              id="delivery-message"
              rows={10}
              className="erp-field resize-y leading-relaxed"
              value={message}
              onChange={(e) => { setDraft(e.target.value); setCopied(false) }}
            />
          </div>
        )}
      </div>
    </Modal>
  )
}
