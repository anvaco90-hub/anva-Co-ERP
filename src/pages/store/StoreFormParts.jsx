import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, CheckCircle2 } from 'lucide-react'
import Button from '../../components/common/Button'

// ต้นแบบฟอร์มทำรายการ: เบิกของ, คืนของ/ตัดชำรุด, ยืม-คืน ใช้ชิ้นส่วนชุดนี้ (กติกาอยู่ใน docs/superpowers/specs/2026-12-21-compact-layout-template.md หัวข้อ Action form)

/** สีประจำงาน: เบิก = ส้ม · คืน = เขียว · ตัดชำรุด = แดง · ยืม-คืน = ฟ้า (ตรงกับการ์ดหน้า "ทำรายการ") ใส่ที่กรอบนอก ชิ้นส่วนข้างในใช้สีตาม */
export const TASK_COLOR = {
  issue: '[--mod:#b45309] [--mod-soft:#fffbeb] [--mod-line:#fde68a] dark:[--mod:#fcd34d] dark:[--mod-soft:#3b2a10] dark:[--mod-line:#78350f]',
  return: '[--mod:#047857] [--mod-soft:#ecfdf5] [--mod-line:#a7f3d0] dark:[--mod:#6ee7b7] dark:[--mod-soft:#0d3326] dark:[--mod-line:#065f46]',
  damage: '[--mod:#be123c] [--mod-soft:#fff1f2] [--mod-line:#fecdd3] dark:[--mod:#fda4af] dark:[--mod-soft:#43141f] dark:[--mod-line:#9f1239]',
  loan: '[--mod:#0369a1] [--mod-soft:#f0f9ff] [--mod-line:#bae6fd] dark:[--mod:#7dd3fc] dark:[--mod-soft:#0c2d42] dark:[--mod-line:#075985]',
}

/** สีปุ่มบันทึกของงานที่ไม่มี variant ตรงสีใน Button (คืน = primary, ตัดชำรุด = danger) */
export const TASK_BUTTON = {
  issue: '!bg-amber-700 hover:!bg-amber-800',
  loan: '!bg-sky-700 hover:!bg-sky-800',
}

/** ปุ่มกลับไปหน้าการ์ดเลือกงาน: ใส่เป็นปุ่มแรกใน actions ของ PageHeader ทุกหน้าทำรายการ */
export function BackToActions() {
  return <Button as={Link} to="/store/actions" size="sm" variant="secondary" icon={<ArrowLeft className="h-4 w-4" />}>เลือกรายการอื่น</Button>
}

/** กรอบการ์ดของขั้นตอน */
const FORM_CARD = 'space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900'
/** แถบล่างสุด: หมายเหตุ ยอดรวม และปุ่มบันทึกในแถวเดียว · จอคอมติดขอบล่างไว้ กดบันทึกได้โดยไม่ต้องเลื่อน */
export const FORM_FOOTER = 'z-10 flex flex-wrap items-center justify-end gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-md sm:sticky sm:bottom-2 dark:border-slate-800 dark:bg-slate-900'
/** ชื่อเหนือช่องกรอก (ช่องกรอกใช้ class "input") */
export const FORM_LABEL = 'mb-1 block text-sm font-bold text-slate-700 dark:text-slate-300'

/** การ์ดหนึ่งขั้นตอน: เลขขั้น + ชื่อ + คำแนะนำสั้นด้านขวา (aside = เนื้อหาต่อท้ายชื่อในแถวเดียวกัน) */
export function FormStep({ no, title, hint = '', aside = null, children }) {
  return (
    <section aria-label={title} className={FORM_CARD}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <span aria-hidden="true" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--mod)] text-xs font-bold tabular-nums text-white dark:text-slate-900">{no}</span>
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">{title} <span className="text-rose-600 dark:text-rose-400">*</span></h2>
        {hint && <p className="text-xs text-slate-500 sm:ml-auto dark:text-slate-400">{hint}</p>}
        {aside}
      </div>
      {children}
    </section>
  )
}

const SELECTED = 'border-[color:var(--mod)] bg-[var(--mod)] text-white shadow-sm dark:text-slate-900'
const IDLE = 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-200 dark:hover:bg-slate-800'

/** ปุ่มเลือกหนึ่งอย่าง (small = ปุ่มเตี้ย) · ที่เลือกอยู่เป็นพื้นทึบสีของงาน พร้อมเครื่องหมายถูก */
export function ChoiceCard({ icon: Icon, label, selected, onSelect, small = false }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl border px-3 text-left text-sm font-semibold transition-colors ${small ? 'min-h-9 py-1' : 'min-h-10 py-1.5'} ${selected ? SELECTED : IDLE}`}
    >
      <Icon aria-hidden="true" className={`shrink-0 ${small ? 'h-4 w-4' : 'h-5 w-5'} ${selected ? '' : 'text-[color:var(--mod)]'}`} />
      <span className="min-w-0 flex-1 leading-snug">{label}</span>
      {selected && <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />}
    </button>
  )
}

/** ขั้นเลือกเหตุผล: foldable = พับเหลือบรรทัดเดียว (เหตุผลที่ระบบเลือกให้ + ปุ่มเปลี่ยน) เลือกแล้วพับกลับ */
export function ReasonStep({ no, title, options, value, onChange, foldable = false }) {
  const [open, setOpen] = useState(false)
  const current = options.find((r) => r.id === value)
  const folded = foldable && !open && Boolean(current)
  return (
    <FormStep
      no={no}
      title={title}
      aside={foldable && current && (
        <>
          {folded && (
            <span className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-[color:var(--mod)]">
              <current.icon aria-hidden="true" className="h-4 w-4 shrink-0" />{current.label}
            </span>
          )}
          <Button size="sm" variant="secondary" className="ml-auto" aria-expanded={!folded} aria-label={folded ? 'เปลี่ยนเหตุผล' : 'พับเหตุผล'} onClick={() => setOpen(folded)}>{folded ? 'เปลี่ยน' : 'พับ'}</Button>
        </>
      )}
    >
      {!folded && (
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {options.map((r) => (
            <ChoiceCard key={r.id} small icon={r.icon} label={r.label} selected={value === r.id} onSelect={() => { onChange(r.id); setOpen(false) }} />
          ))}
        </div>
      )}
    </FormStep>
  )
}
