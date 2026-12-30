import { useAuth } from '../../context/AuthContext'
import { companyAddressLine } from '../../lib/companyProfile'
import { useCompanyProfile } from '../useCompanyProfile'

// ชิ้นส่วนกระดาษที่รายงานประวัติเบิก คืน และยืมใช้ร่วมกัน หน้าตาเดียวกับรายงานสต็อก (InventoryReportModal)
const SIGNERS = ['ผู้จัดทำรายงาน (สโตร์)', 'ผู้ตรวจสอบ', 'ผู้อนุมัติรับทราบ']
export const REPORT_HEAD_ROW = 'border-y-2 border-black bg-neutral-100 font-bold'
export const reportPaper = (orientation) =>
  `mx-auto w-full ${orientation === 'portrait' ? 'min-w-[640px] max-w-[210mm] [&_td]:!px-1 [&_th]:!px-1' : 'min-w-[900px] max-w-6xl'} rounded border border-slate-200 bg-white p-6 text-xs leading-relaxed text-black shadow-lg sm:p-8`

/** facts = [[label, text]] ตัวกรองที่เลือก แถวที่ไม่มีค่าไม่พิมพ์ */
export function ReportHead({ title, period, facts }) {
  const company = useCompanyProfile()
  const { profile } = useAuth()
  const rows = [...facts, ['พิมพ์เมื่อ', new Date().toLocaleString('th-TH', { dateStyle: 'long', timeStyle: 'short' })], ['ผู้จัดทำ', profile?.full_name || '-']]
  return (
    <div className="border-b-2 border-black pb-4 text-center">
      <h1 className="text-base font-bold">{company.name}</h1>
      <p className="text-neutral-600">{companyAddressLine(company)}</p>
      <h2 className="mx-auto mt-3 w-fit border-y border-black px-4 py-1 text-lg font-bold">{title}</h2>
      <p className="mt-2 font-semibold">{period}</p>
      <div className="mt-2 flex flex-wrap justify-between gap-x-4 border-t border-neutral-200 pt-1 text-neutral-700">
        {rows.filter(([, text]) => text).map(([label, text]) => <span key={label}>{label}: <b>{text}</b></span>)}
      </div>
    </div>
  )
}

/** boxes = [[label, value, note]] */
export function ReportBoxes({ boxes }) {
  return (
    <div className="my-4 flex gap-2 text-center">
      {boxes.map(([label, value, note]) => (
        <div key={label} className="flex-1 rounded border border-neutral-300 bg-neutral-50 p-2">
          <p className="text-neutral-600">{label}</p>
          <p className="text-sm font-bold">{value}</p>
          {note && <p className="tabular-nums">{note}</p>}
        </div>
      ))}
    </div>
  )
}

export function ReportSigners() {
  const { profile } = useAuth()
  return (
    <div className="grid grid-cols-3 gap-6 pt-14 text-center break-inside-avoid">
      {SIGNERS.map((s, i) => (
        <div key={s}>
          <div className="mx-auto w-3/4 border-b border-dotted border-black" />
          <p className="mt-2">({(i === 0 && profile?.full_name) || '...................................................'})</p>
          <p className="font-semibold">{s}</p>
          <p>วันที่ ..... / ..... / .........</p>
        </div>
      ))}
    </div>
  )
}
