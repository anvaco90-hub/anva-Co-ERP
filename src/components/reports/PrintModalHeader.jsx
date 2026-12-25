import { Check, FileText, Printer, RotateCcw, X } from 'lucide-react'
import { activePrintMode } from '../../lib/printOptions'

// แถบตัวเลือกก่อนพิมพ์: ทุกหน้าต่างพิมพ์ใช้กรอบเดียวกัน
export const PRINT_OPTIONS_BAR = 'no-print border-b border-slate-200 bg-slate-50 px-6 py-3'

/**
 * หัวหน้าต่างพิมพ์มาตรฐาน: ไอคอน + ชื่อเอกสาร + เลขที่ + บรรทัดรอง (ซ้าย),
 * ปุ่มเสริม + ปุ่มพิมพ์หลัก + ปุ่มปิด (ขวา) ไม่แสดงตอนพิมพ์
 */
export default function PrintModalHeader({ icon: Icon = FileText, title, docNo, tag = null, subtitle = null, actions = null, onPrint, printDisabled = false, printLabel = 'พิมพ์ / บันทึก PDF', onClose }) {
  return (
    <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-100 bg-sky-50 text-sky-700">
          <Icon className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-extrabold text-slate-900 sm:text-base">{title}</span>
            {docNo && <span className="rounded-md bg-sky-100 px-2.5 py-0.5 font-mono text-xs font-bold text-sky-800">{docNo}</span>}
            {tag}
          </div>
          {subtitle && <p className="mt-0.5 truncate text-xs text-slate-500">{subtitle}</p>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {actions}
        <button
          type="button"
          onClick={onPrint}
          disabled={printDisabled}
          className="inline-flex items-center gap-2 rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-[var(--primary-hover)] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Printer className="h-4 w-4" />
          <span>{printLabel}</span>
        </button>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            title="ปิดหน้าต่าง"
            className="rounded-lg border border-slate-300 bg-white p-2 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>
    </div>
  )
}

/** ปุ่มเสริมบนหัว (เช่น แก้ไข / เปิดไฟล์แนบ) สไตล์เดียวกันทุกหน้าต่าง */
export function PrintHeaderAction({ icon: Icon, children, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer"
    >
      {Icon && <Icon className="h-4 w-4 text-slate-500" />}
      <span>{children}</span>
    </button>
  )
}

/** แถวตัวเลือกก่อนพิมพ์: ชื่อแถวกว้างเท่ากันทุกแถว (ซ้าย), ตัวเลือก (กลาง), ปุ่มเสริมเช่นรีเซ็ต (ขวา) */
export function PrintOptionRow({ label, children, aside = null }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <span className="w-24 shrink-0 text-xs font-bold text-slate-700">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
      {aside && <div className="ml-auto flex items-center gap-2">{aside}</div>}
    </div>
  )
}

// ช่องเลือก/กรอกในแถบตัวเลือกพิมพ์: สูงเท่าปุ่มและชิปในแถวเดียวกัน
export const PRINT_FIELD = 'rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none'

/** ปุ่มเลือกแบบ (segmented) เลือกได้ทีละหนึ่ง เช่น แบบเอกสาร / ภาษี / ขนาดซอง */
export function PrintModeSwitch({ options, value, onChange, disabled = false }) {
  return (
    <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 shadow-2xs">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.hint}
          disabled={disabled}
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-md px-3 py-1 text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${
            value === o.value ? 'bg-[var(--primary)] text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** ชิปติ๊กเปิด/ปิด เช่น คอลัมน์ / ส่วนที่แสดง */
export function PrintToggleChip({ checked, onChange, disabled = false, children }) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? 'border-sky-300 bg-sky-50 font-semibold text-sky-800 shadow-2xs' : 'border-slate-300 bg-white font-medium text-slate-500 hover:bg-slate-100'
      }`}
    >
      <span className={`flex h-3.5 w-3.5 items-center justify-center rounded-xs ${checked ? 'bg-sky-600 text-white' : 'border border-slate-400'}`}>
        {checked && <Check className="h-3 w-3" />}
      </span>
      <span>{children}</span>
    </button>
  )
}

/**
 * แถบตัวเลือกมาตรฐานของเอกสารทุกชนิด: แบบเอกสาร → คอลัมน์ → ส่วนที่แสดง, รีเซ็ตอยู่ขวาบนเสมอ
 * config มาจาก lib/printOptions; hidden = key ของชิปที่ไม่เกี่ยวกับเอกสารใบนี้
 */
export function PrintOptionsBar({ config, show, onChange, hidden = [] }) {
  const set = (patch) => onChange({ ...show, ...patch })
  const chips = (list) => list.filter(([key]) => !hidden.includes(key)).map(([key, label]) => (
    <PrintToggleChip key={key} checked={Boolean(show[key])} onChange={(on) => set({ [key]: on })}>{label}</PrintToggleChip>
  ))
  const [first, ...others] = config.groups
  const modeSwitch = (g) => (
    <PrintModeSwitch
      options={g.modes.map((m, i) => ({ value: i, label: m.label, hint: m.hint }))}
      value={activePrintMode(g.modes, show)}
      onChange={(i) => set(g.modes[i].set)}
    />
  )
  const rows = [
    first && {
      label: first.label,
      body: (
        <>
          {modeSwitch(first)}
          {activePrintMode(first.modes, show) < 0 && <span className="text-xs font-medium text-amber-700">ปรับเอง</span>}
          {others.map((g) => (
            <div key={g.label} className="ml-3 flex items-center gap-2">
              <span className="text-xs font-bold text-slate-700">{g.label}</span>
              {modeSwitch(g)}
            </div>
          ))}
        </>
      ),
    },
    config.columns.length > 0 && { label: 'คอลัมน์', body: chips(config.columns) },
    { label: 'ส่วนที่แสดง', body: chips(config.parts) },
  ].filter(Boolean)

  return (
    <div className={`${PRINT_OPTIONS_BAR} space-y-2`}>
      {rows.map((r, i) => (
        <PrintOptionRow key={r.label} label={r.label} aside={i === 0 && <PrintResetAction onClick={() => onChange(config.defaults)} />}>
          {r.body}
        </PrintOptionRow>
      ))}
    </div>
  )
}

/** ปุ่มรีเซ็ต: อยู่ขวาสุดของแถวแรกทุกหน้าต่างพิมพ์ */
export function PrintResetAction({ onClick }) {
  return <PrintTextAction icon={RotateCcw} onClick={onClick}>รีเซ็ต</PrintTextAction>
}

/** ลิงก์เล็กท้ายแถว เช่น รีเซ็ต / เลือกทั้งหมด / ล้าง */
export function PrintTextAction({ icon: Icon, onClick, children }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer">
      {Icon && <Icon className="h-3 w-3" />}
      <span>{children}</span>
    </button>
  )
}
