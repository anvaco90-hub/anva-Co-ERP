import { useState } from 'react'
import { payExpense, previewPaymentWht } from '../../lib/expensesApi'
import { confirmWhtPayment } from '../../lib/whtDuplicateCheck'
import { baht } from '../../lib/projects'
import PaymentWindow from '../payment/PaymentWindow'

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100

/** One payment (PV) of an EXP not linked to a PO. `paidSoFar` / `whtPaidSoFar` follow the expenses_with_payment rule. */
export default function PayExpenseModal({ expense, party, paidSoFar = 0, whtPaidSoFar = 0, initialMethod = 'transfer', initialPayDate, onClose, onPaid }) {
  const total = Number(expense.total_amount) || 0
  const remaining = Math.max(0, r2(total - paidSoFar))
  const [amount, setAmount] = useState(String(remaining))

  const amt = r2(Number(amount) || 0)
  const wht = previewPaymentWht({
    payAmount: amt,
    totalAmount: total,
    whtTotal: Number(expense.wht_amount) || 0,
    whtPaidSoFar,
    paidSoFar,
  })
  const net = r2(amt - wht)
  const amountError =
    !(amt > 0) ? 'ยอดชำระต้องมากกว่า 0' : amt > remaining ? `ยอดชำระเกินยอดคงเหลือ (${baht(remaining)})` : net <= 0 ? 'ยอดจ่ายสุทธิหลังหักภาษีต้องมากกว่า 0' : ''

  const submit = async ({ slips, ...values }) => {
    const go = await confirmWhtPayment({
      whtAmount: wht, payDate: values.payDate, docNos: [expense.expense_no], vendorId: expense.vendor_id, contactId: expense.contact_id,
    })
    if (!go) return false
    await payExpense({ expenseId: expense.id, amount: amt, ...values, slipKeys: slips.map((s) => s.key) })
    onPaid?.()
  }

  return (
    <PaymentWindow
      docNo={expense.expense_no}
      party={party}
      total={total}
      paid={paidSoFar}
      remaining={remaining}
      amount={amount}
      onAmountChange={setAmount}
      amountError={amountError}
      methods={['transfer', 'cash', 'employee_advance']}
      initialMethod={initialMethod}
      initialPayDate={initialPayDate}
      minDate={expense.expense_date}
      summary={(method) => [
        { k: 'ยอดตัดหนี้', v: amt },
        { k: 'หัก ณ ที่จ่าย', v: -wht },
        { k: method === 'employee_advance' ? 'ยอดค้างคืนพนักงานสุทธิ' : 'ยอดจ่ายสุทธิ', v: net, bold: true },
        { k: 'คงเหลือหลังจ่าย', v: Math.max(0, r2(remaining - amt)) },
      ]}
      onClose={onClose}
      onSubmit={submit}
    />
  )
}
