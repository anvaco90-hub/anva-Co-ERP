import { useCompanyProfile } from '../../components/useCompanyProfile'
import { baht } from '../../lib/projects'
import { thaiBahtText } from '../../lib/accounting'
import { localToday } from '../../lib/dates'
import { payslipHtml } from '../../lib/documentPrints'
import { printDoc } from '../../lib/printDoc'
import { Printer, X } from 'lucide-react'
import Modal from '../../components/common/Modal'

const PAY_TYPE_LABEL = { salary: 'เงินเดือน', ot: 'OT', bonus: 'โบนัส', salary_ot: 'เงินเดือน + OT' }

export default function PayslipModal({ entry, employee, onClose }) {
  const company = useCompanyProfile()
  if (!entry) return null

  const baseSalary = Number(entry.base_salary || 0)
  const otAmount = Number(entry.ot_amount || 0)
  const diligenceBonus = Number(entry.diligence_bonus || 0)
  const commission = Number(entry.commission || 0)
  const bonus = Number(entry.bonus || 0)
  const deptReport = Number(entry.dept_report_deduction || 0)
  const salaryDeduction = Number(entry.salary_deduction || 0)
  const typeLabel = PAY_TYPE_LABEL[entry.pay_type] || PAY_TYPE_LABEL.salary
  const grossPay = Number(entry.gross_pay || baseSalary + otAmount + diligenceBonus + commission + bonus)
  const ssfEmp = Number(entry.ssf_employee || 0)
  const whtAmt = Number(entry.wht_amount || 0)
  const netPay = Number(entry.net_pay || grossPay - ssfEmp - whtAmt - deptReport - salaryDeduction)
  const totalDeduct = ssfEmp + whtAmt + deptReport + salaryDeduction

  const handlePrintPdf = () => printDoc(payslipHtml({ company, entry, employee, today: localToday() }))

  return (
    <Modal onClose={onClose} size="md" className="overflow-hidden text-sm">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-4 py-2.5">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">สลิปเงินเดือน (Payslip)</h3>
            <p className="text-xs text-slate-500">{entry.run_code} · {entry.emp_name} · {typeLabel}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <div><span className="text-slate-500">แผนก:</span> <strong>{entry.department || employee?.department || '-'}</strong></div>
            <div><span className="text-slate-500">วันที่จ่าย:</span> <strong>{entry.pay_date}</strong></div>
            <div><span className="text-slate-500">งวด:</span> <strong>{entry.pay_period_start} ถึง {entry.pay_period_end}</strong></div>
            <div><span className="text-slate-500">บัญชี:</span> <strong>{employee?.bank_name || '-'} {employee?.bank_account_no || ''}</strong></div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 p-3 space-y-1.5">
              <div className="font-bold text-emerald-700 border-b border-slate-100 pb-1">รายการได้</div>
              <div className="flex justify-between"><span>{Number(entry.work_days) > 0 ? `ค่าจ้างรายวัน (${Number(entry.work_days)} วัน)` : 'เงินเดือนประจำ'}</span><span className="font-mono">{baht(baseSalary)}</span></div>
              <div className="flex justify-between"><span>ค่า OT ({entry.ot_hours || 0} ชม.)</span><span className="font-mono">{baht(otAmount)}</span></div>
              <div className="flex justify-between"><span>เบี้ยขยัน</span><span className="font-mono">{baht(diligenceBonus)}</span></div>
              <div className="flex justify-between"><span>ค่าคอมมิชชั่น</span><span className="font-mono">{baht(commission)}</span></div>
              {bonus > 0 && <div className="flex justify-between"><span>โบนัส</span><span className="font-mono">{baht(bonus)}</span></div>}
              <div className="flex justify-between border-t border-slate-100 pt-1 font-bold"><span>รวมรายได้</span><span className="font-mono">{baht(grossPay)}</span></div>
            </div>

            <div className="rounded-xl border border-slate-200 p-3 space-y-1.5">
              <div className="font-bold text-rose-700 border-b border-slate-100 pb-1">รายการหัก</div>
              <div className="flex justify-between"><span>ประกันสังคม</span><span className="font-mono">{baht(ssfEmp)}</span></div>
              <div className="flex justify-between"><span>ภาษี (ภ.ง.ด.1)</span><span className="font-mono">{baht(whtAmt)}</span></div>
              {deptReport > 0 && <div className="flex justify-between"><span>หักกรมรายงาน</span><span className="font-mono">{baht(deptReport)}</span></div>}
              {salaryDeduction > 0 && <div className="flex justify-between"><span>หักเงินเดือน</span><span className="font-mono">{baht(salaryDeduction)}</span></div>}
              <div className="flex justify-between border-t border-slate-100 pt-1 font-bold"><span>รวมหัก</span><span className="font-mono">{baht(totalDeduct)}</span></div>
            </div>
          </div>

          <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 flex items-center justify-between font-bold text-emerald-900">
            <span>ยอดโอนสุทธิ ({thaiBahtText(netPay)})</span>
            <span className="text-base font-mono">{baht(netPay)} บาท</span>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 font-semibold text-slate-600 cursor-pointer">
              ปิด
            </button>
            <button
              type="button"
              onClick={handlePrintPdf}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-4 py-2 font-semibold text-white cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              <span>พิมพ์สลิปเงินเดือน (PDF)</span>
            </button>
          </div>
        </div>
    </Modal>
  )
}
