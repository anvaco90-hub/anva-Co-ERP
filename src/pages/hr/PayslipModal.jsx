import { useCompanyProfile } from '../../components/useCompanyProfile'
import { baht } from '../../lib/projects'
import { thaiBahtText, formatThaiDate } from '../../lib/accounting'
import { escHtml } from '../../lib/printElement'
import { Printer, X } from 'lucide-react'
import Modal from '../../components/common/Modal'

const PAY_TYPE_LABEL = { salary: 'เงินเดือน', ot: 'OT', bonus: 'โบนัส' }

export default function PayslipModal({ entry, employee, onClose }) {
  const company = useCompanyProfile()
  if (!entry) return null

  const baseSalary = Number(entry.base_salary || 0)
  const otAmount = Number(entry.ot_amount || 0)
  const diligenceBonus = Number(entry.diligence_bonus || 0)
  const commission = Number(entry.commission || 0)
  const bonus = Number(entry.bonus || 0)
  const deptReport = Number(entry.dept_report_deduction || 0)
  const typeLabel = PAY_TYPE_LABEL[entry.pay_type] || PAY_TYPE_LABEL.salary
  const grossPay = Number(entry.gross_pay || baseSalary + otAmount + diligenceBonus + commission + bonus)
  const ssfEmp = Number(entry.ssf_employee || 0)
  const whtAmt = Number(entry.wht_amount || 0)
  const netPay = Number(entry.net_pay || grossPay - ssfEmp - whtAmt - deptReport)
  const totalDeduct = ssfEmp + whtAmt + deptReport

  const handlePrintPdf = () => {
    const win = window.open('', '_blank', 'width=820,height=700')
    if (!win) return
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>สลิปเงินเดือน ${escHtml(entry.emp_name)}</title>
<style>
  body { font-family: 'Sarabun', sans-serif; color: #0f172a; padding: 28px; font-size: 13px; }
  .head { display: flex; justify-content: space-between; border-bottom: 2px solid #1e88e5; padding-bottom: 12px; margin-bottom: 16px; }
  h1 { margin: 0; font-size: 18px; color: #1e88e5; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; }
  th { background: #f8fafc; text-align: left; }
  .num { text-align: right; font-family: monospace; }
  .net { margin-top: 16px; background: #ecfdf5; border: 1px solid #10b981; padding: 12px; border-radius: 8px; display: flex; justify-content: space-between; font-weight: bold; font-size: 15px; }
</style></head><body>
  <div class="head">
    <div>
      <h1>${escHtml(company.name)} — ใบแจ้งเงินเดือน (PAYSLIP) · ${escHtml(typeLabel)}</h1>
      <div>งวดจ่าย: ${escHtml(entry.pay_period_start)} ถึง ${escHtml(entry.pay_period_end)}</div>
    </div>
    <div style="text-align:right">
      <div><strong>รหัสรอบ:</strong> ${escHtml(entry.run_code)}</div>
      <div><strong>วันที่จ่าย:</strong> ${escHtml(formatThaiDate(entry.pay_date))}</div>
    </div>
  </div>
  <div style="margin-bottom:14px">
    <strong>พนักงาน:</strong> ${escHtml(entry.emp_name)} (${escHtml(employee?.emp_code || '-')}) &nbsp;|&nbsp;
    <strong>แผนก:</strong> ${escHtml(entry.department || employee?.department || '-')} &nbsp;|&nbsp;
    <strong>บัญชีรับเงิน:</strong> ${escHtml(employee?.bank_name || '-')} ${escHtml(employee?.bank_account_no || '')}
  </div>
  <div class="grid">
    <table>
      <thead><tr><th>รายการได้ (Earnings)</th><th class="num">จำนวนเงิน (บาท)</th></tr></thead>
      <tbody>
        <tr><td>เงินเดือนประจำ</td><td class="num">${baht(baseSalary)}</td></tr>
        <tr><td>ค่าล่วงเวลา (OT ${Number(entry.ot_hours || 0)} ชม.)</td><td class="num">${baht(otAmount)}</td></tr>
        <tr><td>เบี้ยขยัน</td><td class="num">${baht(diligenceBonus)}</td></tr>
        <tr><td>ค่าคอมมิชชั่น</td><td class="num">${baht(commission)}</td></tr>
        ${bonus ? `<tr><td>โบนัส</td><td class="num">${baht(bonus)}</td></tr>` : ''}
        <tr style="background:#f8fafc;font-weight:bold"><td>รวมรายได้ทั้งหมด</td><td class="num">${baht(grossPay)}</td></tr>
      </tbody>
    </table>
    <table>
      <thead><tr><th>รายการหัก (Deductions)</th><th class="num">จำนวนเงิน (บาท)</th></tr></thead>
      <tbody>
        <tr><td>หักประกันสังคม (5%)</td><td class="num">${baht(ssfEmp)}</td></tr>
        <tr><td>ภาษีหัก ณ ที่จ่าย (ภ.ง.ด.1)</td><td class="num">${baht(whtAmt)}</td></tr>
        ${deptReport ? `<tr><td>หักกรมรายงาน</td><td class="num">${baht(deptReport)}</td></tr>` : ''}
        <tr style="background:#f8fafc;font-weight:bold"><td>รวมรายการหัก</td><td class="num">${baht(totalDeduct)}</td></tr>
      </tbody>
    </table>
  </div>
  <div class="net">
    <span>ยอดเงินโอนสุทธิ (${escHtml(thaiBahtText(netPay))})</span>
    <span>${baht(netPay)} บาท</span>
  </div>
</body></html>`)
    win.document.close()
    win.focus()
    setTimeout(() => win.print(), 250)
  }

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
              <div className="flex justify-between"><span>เงินเดือนประจำ</span><span className="font-mono">{baht(baseSalary)}</span></div>
              <div className="flex justify-between"><span>ค่า OT ({entry.ot_hours || 0} ชม.)</span><span className="font-mono">{baht(otAmount)}</span></div>
              <div className="flex justify-between"><span>เบี้ยขยัน</span><span className="font-mono">{baht(diligenceBonus)}</span></div>
              <div className="flex justify-between"><span>ค่าคอมมิชชั่น</span><span className="font-mono">{baht(commission)}</span></div>
              {bonus > 0 && <div className="flex justify-between"><span>โบนัส</span><span className="font-mono">{baht(bonus)}</span></div>}
              <div className="flex justify-between border-t border-slate-100 pt-1 font-bold"><span>รวมรายได้</span><span className="font-mono">{baht(grossPay)}</span></div>
            </div>

            <div className="rounded-xl border border-slate-200 p-3 space-y-1.5">
              <div className="font-bold text-rose-700 border-b border-slate-100 pb-1">รายการหัก</div>
              <div className="flex justify-between"><span>ประกันสังคม (5%)</span><span className="font-mono">{baht(ssfEmp)}</span></div>
              <div className="flex justify-between"><span>ภาษี (ภ.ง.ด.1)</span><span className="font-mono">{baht(whtAmt)}</span></div>
              {deptReport > 0 && <div className="flex justify-between"><span>หักกรมรายงาน</span><span className="font-mono">{baht(deptReport)}</span></div>}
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
