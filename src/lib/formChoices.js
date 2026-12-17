// ตัวเลือกกำไรและหน้าตา radio ที่ใช้ร่วมกันในฟอร์มใบเสนอราคา BOQ และเอกสารขาย
export const PROFIT_PRESETS = ['0', '10', '15', '20', '25', '30']
export const RADIO = 'h-4 w-4 cursor-pointer accent-emerald-600'
export const RADIO_LABEL = 'inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap'

export const clampDiscount = (raw, max) => (raw === '' ? '' : Number(raw) > max ? String(max) : Number(raw) >= 0 ? raw : '0')
