import { useState } from 'react'
import { buildBoqShareMessage } from '../../lib/boqToQuotation'
import { baht } from '../../lib/projects'
import { buildCustomerQuotationSummary } from '../../lib/quotationPrintUtils'
import { getCustomerApprovalDisplay } from '../../lib/salesFlowUtils'
import { Check, Copy, Share2, MessageCircle, ExternalLink, X } from 'lucide-react'
import Modal from '../common/Modal'

/** Share a quotation, or a BOQ when `boq` is given. */
export default function QuotationShareModal({ quotation: quotationProp, boq, onClose }) {
  const quotation = quotationProp || boq
  if (!quotation) return null

  const [copiedLink, setCopiedLink] = useState(false)
  const [copiedText, setCopiedText] = useState(false)

  const docName = boq ? 'BOQ' : 'ใบเสนอราคา'
  const docNo = boq ? boq.boq_no : quotation.quotation_no
  const qtUrl = `${window.location.origin}/${boq ? 'boq' : 'quotations'}/${quotation.id}`
  const customerName = quotation.customer_name || 'ลูกค้า'
  const projectInfo = quotation.projects ? `${quotation.projects.project_code} ${quotation.projects.project_name}` : (boq?.title || quotation.ref_no || 'โครงการทั่วไป')
  const validUntilStr = quotation.valid_until || quotation.expiry_date || 'ตามเงื่อนไขในเอกสาร'
  const summary = buildCustomerQuotationSummary(quotation)
  const approval = getCustomerApprovalDisplay(quotation)
  const totalAmountStr = baht((boq ? boq.grand_total : summary.grandTotal) || 0)

  const summaryMessage = boq ? buildBoqShareMessage(boq, qtUrl) : `*ใบเสนอราคา (Quotation) - ANVA & Co.*
• เลขที่: ${quotation.quotation_no}
• ลูกค้า: ${customerName}
• โครงการ: ${projectInfo}
• ยอดเสนอราคารวม (${summary.vatShortTag}): ${totalAmountStr} บาท
• กำหนดยืนราคาถึง: ${validUntilStr}
${approval.isApproved && approval.shortLabel ? `• ${approval.shortLabel}\n` : ''}• ลิงก์ตรวจสอบเอกสาร: ${qtUrl}`

  const copyToClipboard = async (text, type) => {
    try {
      await navigator.clipboard.writeText(text)
      if (type === 'link') {
        setCopiedLink(true)
        setTimeout(() => setCopiedLink(false), 2500)
      } else {
        setCopiedText(true)
        setTimeout(() => setCopiedText(false), 2500)
      }
    } catch {
      // fallback
    }
  }

  const handleNativeShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${docName} ${docNo} - ANVA & Co.`,
          text: summaryMessage,
          url: qtUrl,
        })
      } catch {
        // user cancelled
      }
    } else {
      copyToClipboard(qtUrl, 'link')
    }
  }

  const lineShareUrl = `https://line.me/R/msg/text/?${encodeURIComponent(summaryMessage)}`

  return (
    <Modal onClose={onClose} size="sm" className="overflow-hidden">
        
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-5 py-4 text-white dark:border-slate-700">
          <div className="flex items-center gap-2">
            <Share2 className="h-5 w-5 text-hivis" />
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <span>แชร์{boq ? ' BOQ' : docName}</span>
                <span className="rounded bg-hivis px-2 py-0.5 text-xs font-black text-slate-900 font-mono dark:text-slate-100">
                  {docNo}
                </span>
              </h3>
              <p className="text-xs text-slate-400 dark:text-slate-500">{boq ? 'ส่งต่อให้ทีมงาน (ต้องเข้าสู่ระบบจึงเปิดลิงก์ได้)' : 'ส่งต่อให้ลูกค้า ทีมงาน หรือฝ่ายจัดซื้อเพื่อเปิด PO'}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition cursor-pointer dark:text-slate-500"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4">
          
          {/* Card สรุปข้อมูล */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5 text-sm dark:bg-slate-800/60 dark:border-slate-700">
            <div className="flex justify-between items-start">
              <span className="text-slate-500 dark:text-slate-400">ลูกค้า:</span>
              <span className="font-bold text-slate-900 text-right truncate max-w-[280px] dark:text-slate-100">{customerName}</span>
            </div>
            <div className="flex justify-between items-start">
              <span className="text-slate-500 dark:text-slate-400">โครงการ:</span>
              <span className="font-semibold text-slate-800 text-right truncate max-w-[280px] dark:text-slate-200">{projectInfo}</span>
            </div>
            <div className="flex justify-between items-center pt-1 border-t border-slate-200/60 dark:border-slate-700">
              <span className="text-slate-600 font-semibold dark:text-slate-400">ยอดเสนอราคารวม (สุทธิ):</span>
              <span className="font-black text-sm text-sky-900 font-mono">{totalAmountStr} บาท</span>
            </div>
          </div>

          {/* ช่องแชร์ 1: คัดลอกลิงก์ตรง */}
          <div className="space-y-1.5">
            <label className="text-sm font-bold text-slate-700 flex items-center gap-1.5 dark:text-slate-300">
              <ExternalLink className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
              <span>ลิงก์สำหรับเปิดดูเอกสาร (Web Link)</span>
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={qtUrl}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-mono text-slate-700 focus:outline-none dark:text-slate-300 dark:bg-slate-800/60 dark:border-slate-700"
              />
              <button
                type="button"
                onClick={() => copyToClipboard(qtUrl, 'link')}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-900 hover:bg-slate-800 px-3 py-2 text-sm font-semibold text-hivis shadow-xs transition cursor-pointer"
              >
                {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedLink ? 'คัดลอกแล้ว!' : 'คัดลอก'}</span>
              </button>
            </div>
          </div>

          {/* ช่องแชร์ 2: ข้อความสรุปสำหรับแชท */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-sm font-bold text-slate-700 dark:text-slate-300">ข้อความสรุป{boq ? ' BOQ' : docName}</label>
              <button
                type="button"
                onClick={() => copyToClipboard(summaryMessage, 'text')}
                className="text-sm text-sky-700 hover:underline font-semibold flex items-center gap-1 cursor-pointer"
              >
                {copiedText ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                <span>{copiedText ? 'คัดลอกข้อความแล้ว!' : 'คัดลอกทั้งหมด'}</span>
              </button>
            </div>
            <textarea
              readOnly
              rows={5}
              value={summaryMessage}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-sm text-slate-800 font-sans focus:outline-none leading-relaxed dark:text-slate-200 dark:bg-slate-800/60 dark:border-slate-700"
            />
          </div>

          {/* ปุ่มแชร์ด่วน 3 ทางเลือก */}
          <div className="grid grid-cols-2 gap-2 pt-2">
            <a
              href={lineShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] py-2.5 px-3 text-sm font-semibold text-white shadow-xs transition text-center"
            >
              <MessageCircle className="h-4 w-4" />
              <span>แชร์เข้า LINE</span>
            </a>

            <button
              type="button"
              onClick={handleNativeShare}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 py-2.5 px-3 text-sm font-semibold text-slate-800 shadow-xs transition cursor-pointer dark:text-slate-200 dark:bg-slate-900 dark:border-slate-700"
            >
              <Share2 className="h-4 w-4 text-slate-600 dark:text-slate-400" />
              <span>ส่งต่อผ่านอุปกรณ์</span>
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="border-t border-slate-100 bg-slate-50/50 px-5 py-3 text-right dark:bg-slate-800/60 dark:border-slate-700">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer dark:text-slate-300 dark:bg-slate-900 dark:border-slate-700"
          >
            ปิดหน้าต่าง
          </button>
        </div>

    </Modal>
  )
}

