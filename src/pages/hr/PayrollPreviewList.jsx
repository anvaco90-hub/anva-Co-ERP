import { Pencil, X } from 'lucide-react'
import CurrencyInput from '../../components/CurrencyInput'
import Button from '../../components/common/Button'
import Modal from '../../components/common/Modal'
import { baht } from '../../lib/projects'
import { rowClick } from '../../lib/rowClick'
import { round2 } from '../../lib/tax'
import { formatThaiDate } from '../../lib/accounting'

const NUM = 'px-3 py-2.5 text-right tabular-nums'
const tone = (v, color) => (v > 0 ? color : 'text-slate-400')

function Line({ label, hint, htmlFor, unit = 'บาท', children }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <div className="min-w-0">
        <label htmlFor={htmlFor} className="block text-sm font-medium text-slate-900">{label}</label>
        {hint && <div className="text-xs text-slate-500">{hint}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <div className="w-32">{children}</div>
        <span className="w-8 text-xs text-slate-500">{unit}</span>
      </div>
    </div>
  )
}

const Fixed = ({ children }) => <p className="px-2.5 py-1.5 text-right text-sm font-bold tabular-nums text-slate-900">{children}</p>

/** หน้าต่างแก้ยอดของพนักงาน 1 คน: พิมพ์แล้วยอดเปลี่ยนทันที ยังไม่บันทึกจนกว่าจะกดยืนยันจ่าย */
function EditPayModal({ line, x, set, reset, paySalary, payOt, onClose }) {
  const { r, income, deduct } = line
  const fid = (key) => `pay-${r.emp.id}-${key}`
  // ยังไม่พิมพ์ = แสดงยอดที่ระบบคิดให้, ลบจนว่าง = กลับไปใช้ยอดระบบ
  const input = (key, auto = 0, showScaleHelper = false) => (
    <CurrencyInput
      id={fid(key)}
      value={x[key] ?? (auto || '')}
      onChange={(val) => set({ [key]: val })}
      placeholder={baht(auto)}
      color="sky"
      showScaleHelper={showScaleHelper}
    />
  )
  // แก้ % แล้วล้างยอดที่พิมพ์เอง ให้ยอดคิดใหม่ตาม %
  const rate = (pctKey, amountKey, label, note) => (
    <span className="mt-0.5 flex items-center gap-1.5">
      <input
        type="number"
        min="0"
        max="100"
        step="any"
        aria-label={`เปอร์เซ็นต์${label}`}
        value={x[pctKey] ?? r[pctKey]}
        onChange={(ev) => set({ [pctKey]: ev.target.value, [amountKey]: undefined })}
        placeholder={String(r[pctKey])}
        className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-right text-sm tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
      />
      {note}
    </span>
  )
  return (
    <Modal onClose={onClose} size="sm" labelledBy="pay-edit-title">
      <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div>
          <h3 id="pay-edit-title" className="text-base font-bold text-slate-900">{r.emp.full_name}</h3>
          <p className="text-xs text-slate-500">ระบบคิดยอดให้แล้ว พิมพ์ทับเฉพาะช่องที่ต้องการแก้</p>
        </div>
        <Button variant="icon" size="sm" onClick={onClose} aria-label="ปิด"><X className="h-4 w-4" /></Button>
      </div>

      <div className="space-y-4 px-4 py-3">
        <section>
          <h4 className="border-b border-slate-200 pb-1 text-sm font-bold text-emerald-700">เงินที่ได้</h4>
          {paySalary && r.daily && (
            <Line
              label="วันทำงาน"
              htmlFor={fid('workDays')}
              unit="วัน"
              hint={`นับจากการลงเวลา · วันละ ${baht(r.wageRate)} รวม ${baht(r.salary)} บาท`}
            >
              {input('workDays', r.workDays)}
            </Line>
          )}
          {paySalary && !r.daily && (
            <Line
              label="เงินเดือน"
              htmlFor={x.salaryManual ? fid('salary') : undefined}
              hint={(
                <label className="mt-0.5 flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={!x.salaryManual}
                    onChange={(ev) => set({ salaryManual: !ev.target.checked, salary: x.salary ?? Number(r.emp.salary || 0) })}
                  />
                  ใช้ฐานเงินเดือน (เอาติ๊กออกเพื่อพิมพ์เอง)
                </label>
              )}
            >
              {x.salaryManual ? input('salary', 0, true) : <Fixed>{baht(r.salary)}</Fixed>}
            </Line>
          )}
          {payOt && (
            <>
              <Line
                label="OT กี่ชั่วโมง"
                htmlFor={fid('otHours')}
                unit="ชม."
                hint={r.otUnapprovedHours > 0 && <span className="text-amber-700">มีอีก {r.otUnapprovedHours} ชม. ยังไม่อนุมัติ จึงไม่นับ</span>}
              >
                {input('otHours', r.otHours)}
              </Line>
              <Line label="OT ชั่วโมงละ" htmlFor={fid('otRate')} hint={`รวมค่า OT ${baht(r.otAmount)} บาท`}>{input('otRate', r.otRate)}</Line>
            </>
          )}
          {paySalary && <Line label="เบี้ยขยัน" htmlFor={fid('diligenceBonus')}>{input('diligenceBonus')}</Line>}
          {paySalary && <Line label="คอมมิชชั่น" htmlFor={fid('commission')}>{input('commission')}</Line>}
        </section>

        <section>
          <h4 className="border-b border-slate-200 pb-1 text-sm font-bold text-rose-700">เงินที่หัก</h4>
          {paySalary && (
            <>
              {r.absentDeduction > 0 && <Line label="ขาดงาน" hint={`${r.absentDays} วัน วันละ เงินเดือน/30`}><Fixed>{baht(r.absentDeduction)}</Fixed></Line>}
              {r.sickDeduction > 0 && <Line label="ลาป่วยเกินสิทธิ์" hint={`${r.sickDays} วัน วันละ เงินเดือน/30`}><Fixed>{baht(r.sickDeduction)}</Fixed></Line>}
              <Line label="ประกันสังคม" htmlFor={fid('ssfEmployee')} hint={rate('ssfPct', 'ssfEmployee', 'ประกันสังคม', '% ของเงินเดือน')}>{input('ssfEmployee', r.ssfEmp)}</Line>
              <Line label="กรมรายงาน" htmlFor={fid('deptReport')} hint={rate('deptReportPct', 'deptReport', 'กรมรายงาน', '% ของเงินเดือน')}>{input('deptReport', r.deptReport)}</Line>
              <Line label="หักเงินเดือน" htmlFor={fid('salaryDeduction')} hint="หักจากยอดโอน ไม่ลดฐานประกันสังคมและภาษี">{input('salaryDeduction')}</Line>
            </>
          )}
          <Line label="ภาษีหัก ณ ที่จ่าย" htmlFor={fid('whtAmount')} hint="ภ.ง.ด.1 คิดจากรายได้ทั้งเดือน">{input('whtAmount', r.autoWht)}</Line>
        </section>
      </div>

      <div className="sticky bottom-0 space-y-3 border-t border-slate-200 bg-slate-50 px-4 py-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <p className="text-sm text-slate-600 tabular-nums">ได้ {baht(income)} หัก {baht(deduct)}</p>
          <p className="text-right">
            <span className="mr-2 text-sm text-slate-600">โอนให้พนักงาน</span>
            <span className="text-lg font-bold tabular-nums text-emerald-700">{baht(r.netPay)}</span>
          </p>
        </div>
        <div className="flex justify-between gap-2">
          <Button variant="secondary" size="sm" onClick={reset}>กลับไปใช้ยอดที่ระบบคิด</Button>
          <Button size="sm" onClick={onClose}>เสร็จ</Button>
        </div>
      </div>
    </Modal>
  )
}

/** ขั้นที่ 3 ของรอบจ่าย: ตารางสรุปคนละ 1 แถว อ่านอย่างเดียว แก้ยอดในหน้าต่างของแต่ละคน */
export default function PayrollPreviewList({ rows, extras, setExtras, payMode, total, editId, setEditId }) {
  const paySalary = payMode !== 'ot'
  const payOt = payMode !== 'salary'

  const lines = rows.map((r) => {
    // grossPay หักขาดงานและลาป่วยเกินสิทธิ์ไปแล้ว จึงบวกกลับ เพื่อให้ เงินที่ได้ − เงินที่หัก = โอนให้พนักงาน ตรงกับช่องที่เห็น
    const absent = paySalary ? round2(r.salary - r.effectiveBaseSalary) : 0
    const income = round2(r.grossPay + absent)
    return { r, income, deduct: round2(income - r.netPay), other: round2(r.diligenceBonus + r.commission) }
  })
  const editing = lines.find((l) => l.r.emp.id === editId)
  const cols = [
    paySalary && { key: 'salary', label: 'ค่าจ้าง', of: (l) => l.r.salary, color: 'text-slate-900', small: true },
    payOt && { key: 'ot', label: 'ค่า OT', of: (l) => l.r.otAmount, color: 'text-slate-900', small: true },
    paySalary && { key: 'other', label: 'เบี้ยขยัน + คอมฯ', of: (l) => l.other, color: 'text-slate-900', small: true },
    { key: 'deduct', label: 'หัก', of: (l) => l.deduct, color: 'text-rose-700' },
  ].filter(Boolean)
  const hide = (c) => (c.small ? 'hidden lg:table-cell' : 'hidden sm:table-cell')

  return (
    <>
      <table className="w-full text-left text-sm">
        <thead className="erp-thead">
          <tr>
            <th className="px-3 py-2">พนักงาน</th>
            {cols.map((c) => <th key={c.key} className={`px-3 py-2 text-right ${hide(c)}`}>{c.label}</th>)}
            <th className="px-3 py-2 text-right">โอนให้พนักงาน</th>
            <th className="w-28 px-3 py-2"><span className="sr-only">แก้ยอด</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {lines.map((l) => (
            <tr key={l.r.emp.id} {...rowClick(() => setEditId(l.r.emp.id))} className="cursor-pointer hover:bg-slate-50" title="คลิกเพื่อแก้ยอด">
              <td className="px-3 py-2.5">
                <div className="font-semibold text-slate-900">{l.r.emp.full_name}</div>
                {paySalary && l.r.daily && (
                  <div className={`text-xs ${l.r.workDays > 0 ? 'text-slate-500' : 'font-semibold text-rose-700'}`}>
                    {l.r.workDays > 0 ? `รายวัน ${l.r.workDays} วัน วันละ ${baht(l.r.wageRate)}` : 'รายวัน ยังไม่มีวันทำงานในงวดนี้'}
                  </div>
                )}
                {paySalary && l.r.sickDeduction > 0 && (
                  <div className="text-xs text-amber-700">หักลาป่วยเกินสิทธิ์ {l.r.sickDays} วัน</div>
                )}
                {l.r.emp.resign_date && (
                  <div className="text-xs text-amber-700">ลาออกมีผล {formatThaiDate(l.r.emp.resign_date)}{!l.r.daily && ' ตรวจเงินเดือนงวดสุดท้ายก่อนจ่าย'}</div>
                )}
                {payOt && l.r.otUnapprovedHours > 0 && (
                  <div className="text-xs text-amber-700">OT {l.r.otUnapprovedHours} ชม. ยังไม่อนุมัติ จึงไม่นับ</div>
                )}
              </td>
              {cols.map((c) => <td key={c.key} className={`${NUM} ${hide(c)} ${tone(c.of(l), c.color)}`}>{baht(c.of(l))}</td>)}
              <td className={`${NUM} text-base font-bold ${tone(l.r.netPay, 'text-emerald-700')}`}>{baht(l.r.netPay)}</td>
              <td className="px-3 py-2.5 text-right">
                <Button variant="secondary" size="sm" className="whitespace-nowrap" icon={<Pencil className="h-3.5 w-3.5" />} aria-label={`แก้ยอด ${l.r.emp.full_name}`} onClick={() => setEditId(l.r.emp.id)}>แก้ยอด</Button>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-slate-300 bg-slate-50 font-bold">
          <tr>
            <td className="px-3 py-2.5 text-slate-900">รวม {rows.length} คน</td>
            {cols.map((c) => {
              const v = round2(lines.reduce((s, l) => s + c.of(l), 0))
              return <td key={c.key} className={`${NUM} ${hide(c)} ${tone(v, c.color)}`}>{baht(v)}</td>
            })}
            <td className={`${NUM} text-base text-emerald-700`}>{baht(total)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
      {editing && (
        <EditPayModal
          line={editing}
          x={extras[editId] || {}}
          set={(patch) => setExtras((prev) => ({ ...prev, [editId]: { ...prev[editId], ...patch } }))}
          reset={() => setExtras((prev) => ({ ...prev, [editId]: {} }))}
          paySalary={paySalary}
          payOt={payOt}
          onClose={() => setEditId(null)}
        />
      )}
    </>
  )
}
