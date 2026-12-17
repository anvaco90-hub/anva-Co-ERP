import { useCompanyProfile } from '../useCompanyProfile'
import { companyTaxLine, companyAddressLine } from '../../lib/companyProfile'
import { Fragment, useState } from 'react'
import { Check, FileText, Printer, X } from 'lucide-react'
import { baht } from '../../lib/projects'
import { buildBoqPrintGroups } from '../../lib/boqLabor'
import { printElement } from '../../lib/printElement'
import Modal from '../common/Modal'

// แบบเอกสารสำเร็จรูป: เลือกครั้งเดียวแล้วตั้งราคา/ค่าแรง/ต้นทุนให้
const DOC_MODES = [
  { label: 'ใช้ภายใน', hint: 'มีราคาทุนและกำไร', set: { prices: true, labor: false, costs: true } },
  { label: 'ส่งลูกค้า', hint: 'ไม่มีราคาทุนและกำไร', set: { prices: false, labor: false, costs: false } },
]
const ROW_MODES = [
  { label: 'หมวดละ 2 รายการ', set: { allItems: false } },
  { label: 'ทุกรายการ', set: { allItems: true } },
]
const PARTS = [
  ['categories', 'หัวข้อหมวด'],
  ['quantity', 'จำนวน'],
  ['prices', 'ราคาทุน'],
  ['labor', 'ค่าแรง'],
  ['costs', 'สรุปต้นทุนและกำไร'],
]

function ModeSwitch({ title, modes, show, onPick }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs font-bold text-slate-700">{title}</span>
      <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 shadow-2xs">
        {modes.map((m) => {
          const active = Object.entries(m.set).every(([key, value]) => show[key] === value)
          return (
            <button
              key={m.label}
              type="button"
              title={m.hint}
              aria-pressed={active}
              onClick={() => onPick(m.set)}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                active ? 'bg-[var(--primary)] text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {m.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export default function BOQPrintModal({ boq, items, onClose }) {
  const company = useCompanyProfile()
  const [show, setShow] = useState({ categories: true, quantity: true, allItems: false, ...DOC_MODES[0].set })
  if (!boq) return null

  const change = (patch) => setShow((prev) => ({ ...prev, ...patch }))

  const handlePrint = () => {
    printElement('printable-report', `BOQ-${String(boq.boq_no || '').replace(/^BOQ-/, '')}`)
  }

  // จัดกลุ่มตามหมวดหมู่ ตามตัวเลือกที่เลือกไว้
  const groups = buildBoqPrintGroups(items ?? [], { withLabor: show.labor, allItems: show.allItems })
  let rowNo = 0
  const columnCount = 2 + (show.quantity ? 2 : 0) + (show.prices ? 2 : 0)
  const dateStr = new Date(boq.created_at).toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' })
  const kwp = Number(boq.system_size_kwp || 0)

  return (
    <Modal onClose={onClose} size="lg" className="flex max-h-[96vh] flex-col bg-slate-100 overflow-hidden">
        {/* หัวโมดัล ไม่แสดงตอนพิมพ์ */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-700 border border-sky-100">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-slate-900 text-sm sm:text-base">พิมพ์ / ส่งออก BOQ</span>
                <span className="font-mono text-xs font-bold text-sky-800 bg-sky-100 px-2.5 py-0.5 rounded-md">{boq.boq_no}</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                ลูกค้า: <span className="font-medium text-slate-700">{boq.customer_name || '-'}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-2 rounded-lg bg-[var(--primary)] px-4 py-2 text-xs sm:text-sm font-semibold text-white shadow-sm hover:bg-[var(--primary-hover)] transition cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              <span>พิมพ์เอกสาร / บันทึก PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition cursor-pointer"
              title="ปิดหน้าต่าง"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* ตัวเลือกก่อนพิมพ์ */}
        <div className="no-print border-b border-slate-200 bg-slate-50 px-6 py-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <ModeSwitch title="แบบเอกสาร" modes={DOC_MODES} show={show} onPick={change} />
            <ModeSwitch title="รายการ" modes={ROW_MODES} show={show} onPick={change} />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-bold text-slate-700">ส่วนที่แสดง</span>
            {PARTS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={show[key]}
                onClick={() => change({ [key]: !show[key] })}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                  show[key]
                    ? 'border-sky-300 bg-sky-50 text-sky-800 font-semibold shadow-2xs'
                    : 'border-slate-300 bg-white text-slate-500 hover:bg-slate-100'
                }`}
              >
                <span className={`flex h-3.5 w-3.5 items-center justify-center rounded-xs ${show[key] ? 'bg-sky-600 text-white' : 'border border-slate-400'}`}>
                  {show[key] && <Check className="h-3 w-3" />}
                </span>
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* ส่วนเอกสารที่พิมพ์ (A4) จัดแบบเดียวกับใบเสนอราคา */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-8 bg-slate-200/70">
          <div
            id="printable-report"
            className="mx-auto max-w-[210mm] bg-white p-8 sm:p-10 shadow-md border border-slate-300 rounded-sm text-black font-sans leading-relaxed text-xs"
          >
            {/* หัวบริษัทและชื่อเอกสาร */}
            <div className="flex justify-between items-start gap-6 border-b-2 border-black pb-4">
              <div>
                <h1 className="text-lg font-bold">{company.name}</h1>
                <p className="text-[11px] text-neutral-500 mt-1">{companyAddressLine(company)}</p>
                <p className="text-[11px] text-neutral-500">{companyTaxLine(company)}</p>
              </div>
              <div className="text-right shrink-0">
                <div className="rounded border-2 border-black bg-neutral-100 px-4 py-2 inline-block text-center">
                  <h2 className="text-base font-extrabold tracking-wider">ใบถอดแบบและประมาณราคา</h2>
                  <p className="text-[10px] font-bold">BILL OF QUANTITIES (BOQ)</p>
                </div>
                <div className="mt-2 text-xs space-y-0.5">
                  <div>เลขที่: <b className="font-mono text-sm">{boq.boq_no}</b></div>
                  <div>วันที่: <b>{dateStr}</b></div>
                </div>
              </div>
            </div>

            {/* ข้อมูลลูกค้า และข้อมูลงาน */}
            <div className="my-4 grid grid-cols-2 gap-4 rounded border border-neutral-300 p-3 text-xs">
              <div className="space-y-1">
                <span className="font-bold text-neutral-700 underline">ลูกค้า / CUSTOMER:</span>
                <div className="font-bold text-sm">{boq.customer_name || '-'}</div>
              </div>
              <div className="space-y-1 border-l border-neutral-200 pl-4">
                <span className="font-bold text-neutral-700 underline">ข้อมูลงาน:</span>
                <div>ชื่องาน: <b>{boq.title}</b></div>
                <div>โครงการ: <b>{boq.projects ? `${boq.projects.project_code} ${boq.projects.project_name}` : 'ทั่วไป / ไม่ระบุโครงการ'}</b></div>
                {kwp > 0 && <div>ขนาดติดตั้ง: <b>{kwp.toLocaleString()} kWp</b></div>}
              </div>
            </div>

            {/* ตารางรายการตามหมวด */}
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-y-2 border-black bg-neutral-100 font-bold">
                  <th className="py-2 px-2 text-center w-12">ลำดับ</th>
                  <th className="py-2 px-3 text-left">รายการ / รายละเอียด</th>
                  {show.quantity && (
                    <>
                      <th className="py-2 px-3 text-right w-20">จำนวน</th>
                      <th className="py-2 px-3 text-center w-20">หน่วย</th>
                    </>
                  )}
                  {show.prices && (
                    <>
                      <th className="py-2 px-3 text-right w-28">ราคาทุน/หน่วย</th>
                      <th className="py-2 px-3 text-right w-28">จำนวนเงิน (บาท)</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {groups.map(({ category, shown, hiddenCount, hiddenTotal }) => (
                  <Fragment key={category}>
                    {show.categories && (
                      <tr className="bg-neutral-50 font-bold border-b border-neutral-300 break-after-avoid">
                        <td colSpan={columnCount} className="py-2 px-2 text-neutral-900">{category}</td>
                      </tr>
                    )}
                    {shown.map((it, idx) => (
                      <tr key={it.id || idx} className="border-b border-neutral-200 break-inside-avoid">
                        <td className="py-2 px-2 text-center text-neutral-500 font-mono">{show.categories ? idx + 1 : ++rowNo}</td>
                        <td className="py-2 px-3">
                          <div className="font-semibold text-neutral-900">{it.item_name}</div>
                          {it.description && (
                            <div className="text-[10px] text-neutral-600 mt-0.5 whitespace-pre-line leading-relaxed">{it.description}</div>
                          )}
                        </td>
                        {show.quantity && (
                          <>
                            <td className="py-2 px-3 text-right font-mono font-semibold">{Number(it.quantity || 0).toLocaleString('th-TH')}</td>
                            <td className="py-2 px-3 text-center text-neutral-600">{it.unit || '-'}</td>
                          </>
                        )}
                        {show.prices && (
                          <>
                            <td className="py-2 px-3 text-right font-mono">{baht(it.print_unit)}</td>
                            <td className="py-2 px-3 text-right font-mono font-bold">{baht(it.print_total)}</td>
                          </>
                        )}
                      </tr>
                    ))}
                    {hiddenCount > 0 && (
                      <tr className="border-b border-neutral-200 text-neutral-600">
                        <td />
                        <td colSpan={columnCount - (show.prices ? 2 : 1)} className="py-2 px-3">
                          {show.categories ? '' : `${category} `}และอีก {hiddenCount} รายการ
                        </td>
                        {show.prices && <td className="py-2 px-3 text-right font-mono">{baht(hiddenTotal)}</td>}
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>

            {/* สรุปยอด */}
            <div className="mt-4 ml-auto w-1/2 rounded border border-neutral-300 bg-neutral-50 p-3 space-y-1.5 text-xs break-inside-avoid">
              {show.costs && (
                <div className="space-y-1.5 border-b border-neutral-300 pb-2 text-neutral-700">
                  {[
                    ['ต้นทุนค่าวัสดุ', boq.total_material_cost],
                    ['ต้นทุนค่าแรง', boq.total_labor_cost],
                    ['รวมต้นทุน', boq.total_cost],
                    [`กำไร (${Number(boq.markup_percent ?? 15)}%)`, boq.markup_amount],
                  ].map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-2">
                      <span>{label}:</span>
                      <span className="font-mono font-semibold">{baht(value || 0)} บาท</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex justify-between items-baseline gap-2">
                <span className="font-extrabold text-sm">ราคาเสนอขายรวม</span>
                <span className="font-mono text-base font-extrabold whitespace-nowrap">{baht(boq.grand_total || 0)} บาท</span>
              </div>
            </div>

            {/* ช่องลงนาม */}
            <div className="mt-10 grid grid-cols-2 gap-8 text-center text-xs break-inside-avoid">
              {[
                ['ผู้ถอดแบบและประมาณราคา', 'วิศวกรผู้ประมาณราคา'],
                ['ผู้อนุมัติราคาเสนอขาย', 'ผู้จัดการโครงการ / ผู้มีอำนาจลงนาม'],
              ].map(([title, role]) => (
                <div key={title} className="rounded border border-neutral-300 p-4 space-y-4">
                  <p className="font-bold text-neutral-800">{title}</p>
                  <div className="h-16 flex items-center justify-center">
                    <div className="border-b border-dotted border-black w-3/5" />
                  </div>
                  <div>
                    <p className="font-semibold">(...................................................)</p>
                    <p className="text-[10px] text-neutral-500">{role}</p>
                    <p className="text-[10px] text-neutral-400">วันที่: ..... / ..... / .........</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
    </Modal>
  )
}
