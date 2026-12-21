import { useCompanyProfile } from '../useCompanyProfile'
import { baht } from '../../lib/projects'
import { printElement } from '../../lib/printElement'
import { PR_PRINT } from '../../lib/printOptions'
import { useState } from 'react'
import Modal from '../common/Modal'
import PrintModalHeader, { PrintOptionsBar } from './PrintModalHeader'

export default function PRDocumentModal({ pr, items, onClose }) {
  const company = useCompanyProfile()
  const [show, setShow] = useState(PR_PRINT.defaults)
  if (!pr) return null

  const handlePrint = () => {
    printElement('printable-report', `ใบขอซื้อ-${pr.pr_no}`)
  }

  const reqDate = pr.request_date
    ? new Date(pr.request_date).toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' })
    : '-'

  const totalEstimated = (items ?? []).reduce(
    (s, i) => s + Number(i.quantity || 0) * Number(i.estimated_price || 0),
    0
  )

  return (
    <Modal onClose={onClose} size="lg" className="flex max-h-[95vh] flex-col overflow-hidden">
        <PrintModalHeader
          title="พิมพ์ใบขอซื้อ"
          docNo={pr.pr_no}
          subtitle={`ผู้ขอซื้อ: ${pr.creator?.full_name || 'เจ้าหน้าที่หน้างาน / สโตร์'}`}
          onPrint={handlePrint}
          onClose={onClose}
        />
        <PrintOptionsBar config={PR_PRINT} show={show} onChange={setShow} />

        {/* ส่วนเอกสารที่พิมพ์ */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-8 bg-slate-200/70">
          <div
            id="printable-report"
            className="mx-auto max-w-[210mm] bg-white p-8 shadow-sm border border-steel-200 rounded text-black font-sans leading-relaxed text-xs"
          >
            {/* หัวบริษัท */}
            <div className="flex justify-between items-start border-b-2 border-black pb-4">
              <div>
                <h1 className="text-lg font-bold">{company.name}</h1>
                <p className="text-[11px] text-neutral-500 mt-1">ฝ่ายควบคุมงานก่อสร้างและพัสดุ</p>
              </div>
              <div className="text-right">
                <div className="rounded border-2 border-black bg-neutral-100 px-3 py-1.5 inline-block text-center">
                  <h2 className="text-base font-extrabold uppercase tracking-wide">ใบขอซื้อ</h2>
                  <p className="text-[10px] font-bold">PURCHASE REQUISITION (PR)</p>
                </div>
                <div className="mt-2 text-xs space-y-0.5">
                  <div>เลขที่: <b className="font-mono text-sm">{pr.pr_no}</b></div>
                  <div>วันที่ขอ: <b>{reqDate}</b></div>
                </div>
              </div>
            </div>

            {/* ข้อมูลโครงการ */}
            <div className="my-4 rounded border border-neutral-300 p-3 text-xs space-y-1">
              {show.internalInfo && <div>โครงการ: <b className="text-sm">{pr.custom_project_name || (pr.projects ? `${pr.projects.project_code} ${pr.projects.project_name}` : 'ของกลางบริษัท / สต็อกส่วนกลาง')}</b></div>}
              {show.internalInfo && pr.customer_name && <div>ลูกค้า / ผู้ว่าจ้าง: <b>{pr.customer_name}</b></div>}
              {show.internalInfo && pr.suggested_vendor && <div>ร้านค้าแนะนำ / แหล่งซื้อ: <b>{pr.suggested_vendor}</b></div>}
              <div>ผู้ขอซื้อ: <b>{pr.creator?.full_name || 'เจ้าหน้าที่หน้างาน / สโตร์'}</b></div>
              {show.internalInfo && pr.notes && <div>วัตถุประสงค์ / หมายเหตุ: <span className="italic">{pr.notes}</span></div>}
            </div>

            {/* ตารางรายการขอซื้อ */}
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-y-2 border-black bg-neutral-100 font-bold">
                  <th className="py-2 px-2 text-center w-10">ลำดับ</th>
                  <th className="py-2 px-3 text-left">รายการวัสดุที่ต้องการ</th>
                  {show.quantity && <th className="py-2 px-2 text-right w-24">จำนวน</th>}
                  {show.unit && <th className="py-2 px-2 text-center w-16">หน่วย</th>}
                  {show.unitPrice && <th className="py-2 px-3 text-right w-28">ราคาประมาณการ/หน่วย</th>}
                  {show.lineTotal && <th className="py-2 px-3 text-right w-32">รวมประมาณการ (บาท)</th>}
                </tr>
              </thead>
              <tbody>
                {(items ?? []).map((it, idx) => {
                  const estLine = Number(it.quantity || 0) * Number(it.estimated_price || 0)
                  return (
                    <tr key={it.id || idx} className="border-b border-neutral-200">
                      <td className="py-2 px-2 text-center text-neutral-500">{idx + 1}</td>
                      <td className="py-2 px-3 font-medium">{it.item_name}</td>
                      {show.quantity && <td className="py-2 px-2 text-right font-semibold">{it.quantity}</td>}
                      {show.unit && <td className="py-2 px-2 text-center text-neutral-600">{it.unit || '-'}</td>}
                      {show.unitPrice && <td className="py-2 px-3 text-right">{baht(it.estimated_price)}</td>}
                      {show.lineTotal && <td className="py-2 px-3 text-right font-semibold">{baht(estLine)}</td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {show.totals && (
              <div className="flex justify-end gap-6 border-t-2 border-black bg-neutral-100 px-3 py-2 text-sm font-bold break-inside-avoid">
                <span>ยอดรวมประมาณการทั้งสิ้น:</span>
                <span className="text-sky-800">{baht(totalEstimated)}</span>
              </div>
            )}

            {/* ช่องลงนาม */}
            {show.signatures && <div className="mt-16 grid grid-cols-3 gap-6 text-center text-xs break-inside-avoid">
              <div className="space-y-12">
                <div className="border-b border-dotted border-black w-3/4 mx-auto" />
                <div>
                  <p className="font-semibold">({pr.creator?.full_name || '..................................'})</p>
                  <p className="text-[11px] text-neutral-500">ผู้ขอซื้อ (หน้างาน / สโตร์)</p>
                  <p className="text-[10px] text-neutral-400">วันที่: ..... / ..... / .........</p>
                </div>
              </div>

              <div className="space-y-12">
                <div className="border-b border-dotted border-black w-3/4 mx-auto" />
                <div>
                  <p className="font-semibold">(..................................)</p>
                  <p className="text-[11px] text-neutral-500">ผู้ตรวจสอบ (ฝ่ายจัดซื้อ)</p>
                  <p className="text-[10px] text-neutral-400">วันที่: ..... / ..... / .........</p>
                </div>
              </div>

              <div className="space-y-12">
                <div className="border-b border-dotted border-black w-3/4 mx-auto" />
                <div>
                  <p className="font-semibold">(..................................)</p>
                  <p className="text-[11px] text-neutral-500">ผู้มีอำนาจอนุมัติ (ผู้บริหาร)</p>
                  <p className="text-[10px] text-neutral-400">วันที่: ..... / ..... / .........</p>
                </div>
              </div>
            </div>}
          </div>
        </div>
    </Modal>
  )
}

