import { THAI_MONTHS, getAvailableAccountingYears } from '../../lib/accountingDateFilter'
import Select from '../common/Select'
import { PRINT_FIELD, PrintModeSwitch } from './PrintModalHeader'

const MODES = [
  { value: 'all', label: 'ทั้งหมด' },
  { value: 'day', label: 'รายวัน' },
  { value: 'month', label: 'รายเดือน' },
  { value: 'year', label: 'รายปี' },
  { value: 'range', label: 'กำหนดเอง' },
]

/** เลือกวัน / เดือน / ปี ในหน้าต่างพิมพ์ · value = ค่าของ lib/accountingDateFilter */
export default function PrintPeriodPicker({ value, onChange }) {
  const set = (patch) => onChange({ ...value, ...patch })
  const dateInput = (key, label) => <input type="date" aria-label={label} className={PRINT_FIELD} value={value[key] || ''} onChange={(e) => set({ [key]: e.target.value })} />
  return (
    <>
      <PrintModeSwitch value={value.mode} onChange={(mode) => set({ mode })} options={MODES} />
      {value.mode === 'day' && dateInput('date', 'วันที่')}
      {value.mode === 'month' && (
        <Select aria-label="เดือน" className={PRINT_FIELD} value={value.month} onChange={(e) => set({ month: Number(e.target.value) })}>
          {THAI_MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </Select>
      )}
      {(value.mode === 'month' || value.mode === 'year') && (
        <Select aria-label="ปี" className={PRINT_FIELD} value={value.year} onChange={(e) => set({ year: Number(e.target.value) })}>
          {getAvailableAccountingYears().map((y) => <option key={y} value={y}>พ.ศ. {y + 543}</option>)}
        </Select>
      )}
      {value.mode === 'range' && <>{dateInput('fromDate', 'ตั้งแต่วันที่')}<span className="text-xs text-slate-500">ถึง</span>{dateInput('toDate', 'ถึงวันที่')}</>}
    </>
  )
}
