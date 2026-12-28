import { useEffect, useState } from 'react'
import { baht } from '../../lib/projects'
import { thaiBahtText } from '../../lib/accounting'
import { customerNotesText, printDate, splitWarranty } from '../../lib/quotationPrintUtils'
import { customerHeadingLabel, customerHeadingTail } from '../../lib/boqPresets'
import { getCustomerApprovalDisplay } from '../../lib/salesFlowUtils'
import { supabase } from '../../lib/supabase'
import R2Image from '../R2Image'
import { PRINT_FONT_FAMILY, PRINT_SIZE } from '../../lib/printFont'

// เลขหน้า "หน้าที่ 1/2" แบบตัวอย่าง: margin box ของ @page (Chrome/Edge 131 ขึ้นไป) ติดไปกับเอกสารตอน printElement clone
const PAGE_NUMBER_CSS = `@page { @bottom-left { content: "หน้าที่ " counter(page) "/" counter(pages); font: ${PRINT_SIZE.note}pt ${PRINT_FONT_FAMILY}; } }`

function Meta({ label, children }) {
  return (
    <div className="flex gap-2">
      <span className="qt-accent w-28 shrink-0">{label}</span>
      <span className="min-w-0">{children}</span>
    </div>
  )
}

function Total({ label, children }) {
  return (
    <div className="flex justify-end gap-4">
      <span className="qt-accent">{label}</span>
      <span className="w-36 text-right tabular-nums">{children}</span>
    </div>
  )
}

function SignLine({ label, children }) {
  return (
    <div className="flex flex-1 flex-col text-center">
      <div className="flex h-12 items-end justify-center pb-1">{children}</div>
      <div className="border-t border-neutral-300 pt-1">{label}</div>
    </div>
  )
}

/**
 * เนื้อหาใบเสนอราคาแบบส่งลูกค้า (หน้าตาตาม FlowAccount) ไม่มีต้นทุน/กำไร
 * มี `scopeGroups` = งานเหมาบรรทัดเดียว ไม่มี = ใช้ตารางรายการจาก `children`
 */
export default function CustomerQuotationPaper({ quotation, company, summary, scopeGroups, scopePrice, children }) {
  const currency = !quotation.currency || quotation.currency === 'THB' ? 'บาท' : quotation.currency
  const approval = getCustomerApprovalDisplay(quotation)
  const issueDate = printDate(quotation.issue_date)
  const projectName = quotation.projects?.project_name || quotation.project_name || quotation.title || quotation.subject || ''
  const website = company.website || 'https://anvaandco.com/'
  const [installments, setInstallments] = useState([])

  // งวดชำระพิมพ์ในหมายเหตุแบบตัวอย่าง โหลดไม่ได้ก็ยังพิมพ์ได้ แค่ไม่มีงวด
  useEffect(() => {
    if (quotation.payment_plan !== 'installments' || !quotation.id) return
    supabase
      .from('quotation_installments')
      .select('seq, label, amount_type, amount_value')
      .eq('quotation_id', quotation.id)
      .order('seq')
      .then(({ data }) => setInstallments(data || []))
  }, [quotation.id, quotation.payment_plan])

  return (
    <>
    <style>{PAGE_NUMBER_CSS}</style>
    {/* หัวเอกสารอยู่ใน thead เพื่อให้ซ้ำทุกหน้าตอนพิมพ์ */}
    <table className="w-full border-collapse text-xs leading-normal">
      <thead className="break-inside-avoid">
        <tr>
          <td className="p-0 pb-4 text-left font-normal">
            <div className="relative flex items-start justify-between gap-6">
              <svg className="absolute right-0 top-0 h-20 w-16" viewBox="0 0 90 100" preserveAspectRatio="none" aria-hidden="true">
                <polygon points="0,0 90,0 90,100" fill="#F49735" />
              </svg>
              <div className="w-1/2">
                <img src="/company-logo.png" alt={company.name} className="mb-2 h-16 w-16 object-contain" />
                <div>{company.name}{company.branchCode && company.branchCode !== '00000' ? ` (${company.branchCode})` : ''}</div>
                <div>{[company.address, company.postcode].filter(Boolean).join(' ')}</div>
                {company.taxId && <div>เลขประจำตัวผู้เสียภาษี {company.taxId}</div>}
                {company.phone && <div>โทร. {company.phone}</div>}
                {website && <div>{website}</div>}
                <div className="qt-accent mt-2 font-semibold">ลูกค้า</div>
                <div>{quotation.customer_name}</div>
                {quotation.customer_address && <div>{quotation.customer_address} {quotation.customer_postal_code}</div>}
                {quotation.customer_tax_id && (
                  <div>เลขประจำตัวผู้เสียภาษี {quotation.customer_tax_id} ({quotation.customer_branch || 'สำนักงานใหญ่'})</div>
                )}
              </div>
              <div className="mr-16 w-5/12">
                <h2 className="qt-accent pb-2 pt-4 text-center text-xl">ใบเสนอราคา</h2>
                <div className="border-y border-neutral-300 py-2">
                  <Meta label="เลขที่">{quotation.quotation_no}</Meta>
                  <Meta label="วันที่">{issueDate}</Meta>
                  {quotation.sales_person && <Meta label="ผู้ขาย">{quotation.sales_person}</Meta>}
                  {quotation.ref_no && <Meta label="เลขที่อ้างอิง">{quotation.ref_no}</Meta>}
                  {approval.isApproved && !approval.isDirectQt && <Meta label="PO ลูกค้า">{approval.refNo}</Meta>}
                </div>
                {projectName && <div className="pt-2"><Meta label="ชื่องาน">{projectName}</Meta></div>}
              </div>
            </div>
          </td>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td className="p-0 !align-top">
            {scopeGroups ? (
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-y border-neutral-300">
                    <th className="w-12 px-2 py-1.5 text-center font-normal">#</th>
                    <th className="px-2 py-1.5 text-center font-normal">รายละเอียด</th>
                    <th className="w-20 px-2 py-1.5 text-center font-normal">จำนวน</th>
                    <th className="w-28 px-2 py-1.5 text-right font-normal">ราคาต่อหน่วย</th>
                    <th className="w-28 px-2 py-1.5 text-right font-normal">ยอดรวม</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-neutral-300">
                    <td className="px-2 py-1.5 text-center !align-top">1</td>
                    <td className="px-2 py-2 !align-top">
                      {/* ตามตัวอย่าง: ทุกบรรทัดชิดซ้าย ตัวปกติ ไม่เว้นระยะระหว่างข้อ */}
                      <div>{projectName || 'งานตามใบเสนอราคา'}</div>
                      <div>วัสดุอุปกรณ์หลัก ดังนี้</div>
                      <div>
                        {scopeGroups.map((g, i) => (
                          <div key={g.category ?? i} className="break-inside-avoid">
                            <div>{i + 1}. {g.category ? customerHeadingLabel(g.category) : 'รายการอื่นๆ'}</div>
                            {g.rows.length > 0 ? (
                              <div>
                                {g.rows.map((it, k) => {
                                  const { detail, warranty } = splitWarranty(it.description)
                                  return (
                                    <div key={it.id || k}>
                                      {it.item_name && <div>{it.item_name}</div>}
                                      {detail && <div className="whitespace-pre-line">{detail}</div>}
                                      <div>จำนวน {Number(it.quantity || 0).toLocaleString('th-TH')} {it.unit}{warranty && ` ${warranty}`}</div>
                                    </div>
                                  )
                                })}
                              </div>
                            ) : (
                              <div>{g.category ? customerHeadingTail(g.category) : 'จำนวน 1 งาน'}</div>
                            )}
                          </div>
                        ))}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-center !align-top">1 งาน</td>
                    <td className="px-2 py-1.5 text-right tabular-nums !align-top">{baht(scopePrice)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums !align-top">{baht(scopePrice)}</td>
                  </tr>
                </tbody>
              </table>
            ) : children}

            <div className="mt-3 flex items-end justify-between gap-4 break-inside-avoid">
              <div>{currency === 'บาท' ? `(${thaiBahtText(summary.grandTotal)})` : ''}</div>
              <div className="shrink-0 space-y-1">
                {summary.discountAmount > 0 && (
                  <>
                    <Total label="ราคาก่อนส่วนลด">{baht(summary.subtotal)} {currency}</Total>
                    <Total label="ส่วนลด">-{baht(summary.discountAmount)} {currency}</Total>
                  </>
                )}
                <Total label="รวมเป็นเงิน">{baht(summary.amountBeforeVat)} {currency}</Total>
                <Total label={summary.hasVat ? `ภาษีมูลค่าเพิ่ม ${summary.vatRate}%` : 'ภาษีมูลค่าเพิ่ม'}>
                  {summary.hasVat ? `${baht(summary.vatAmount)} ${currency}` : 'ไม่มี VAT'}
                </Total>
                {summary.whtAmount > 0 && (
                  <Total label={`หัก ณ ที่จ่าย ${summary.whtRate}%`}>-{baht(summary.whtAmount)} {currency}</Total>
                )}
                <div className="font-semibold">
                  <Total label="จำนวนเงินรวมทั้งสิ้น">{baht(summary.grandTotal)} {currency}</Total>
                </div>
              </div>
            </div>

            <div className="mt-4">
              <div className="qt-accent">หมายเหตุ</div>
              <div className="whitespace-pre-line">{customerNotesText(quotation, installments)}</div>
            </div>

            <div className="mt-12 flex items-end gap-4 break-inside-avoid">
              <div className="flex-1">
                <div>ในนาม {quotation.customer_name}</div>
                <div className="flex gap-3">
                  <SignLine label="ผู้สั่งซื้อสินค้า" />
                  <SignLine label="วันที่" />
                </div>
              </div>
              <div className="flex w-28 justify-center">
                {company.stampKey
                  ? <R2Image fileKey={company.stampKey} alt="ตราประทับ" loading="eager" className="max-h-28 object-contain" />
                  : <img src="/company-logo.png" alt={company.name} className="max-h-28 object-contain" />}
              </div>
              <div className="flex-1">
                <div className="text-right">ในนาม {company.name}</div>
                <div className="flex gap-3">
                  <SignLine label="ผู้อนุมัติ">
                    {(quotation.signature_url || company.signatureKey) && (
                      <R2Image fileKey={quotation.signature_url || company.signatureKey} alt="ลายเซ็น" loading="eager" className="max-h-10 object-contain" />
                    )}
                  </SignLine>
                  <SignLine label="วันที่">{issueDate}</SignLine>
                </div>
              </div>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
    </>
  )
}
