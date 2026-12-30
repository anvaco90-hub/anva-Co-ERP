import { useEffect, useState } from 'react'
import { reimburseExpenseAdvance } from '../../lib/expensesApi'
import { supabase } from '../../lib/supabase'
import PaymentWindow from '../payment/PaymentWindow'

/** Pays the employee back for an advance. The RPC (168) takes the amount from the recorded advance payments. */
export default function ReimburseExpenseModal({ expense, onClose, onPaid }) {
  const [owed, setOwed] = useState(null) // null = loading
  const [loadError, setLoadError] = useState('')

  // same rows the RPC sums
  useEffect(() => {
    let alive = true
    supabase
      .from('payment_transactions')
      .select('amount_paid')
      .eq('document_type', 'EXP')
      .eq('document_id', expense.id)
      .eq('payment_method', 'employee_advance')
      .or('status.is.null,status.neq.cancelled')
      .then(({ data, error }) => {
        if (!alive) return
        if (error) setLoadError(error.message)
        else setOwed(Math.round((data || []).reduce((s, p) => s + (Number(p.amount_paid) || 0), 0) * 100) / 100)
      })
    return () => { alive = false }
  }, [expense.id])

  const amount = owed ?? 0
  const amountError = loadError || (owed === null ? 'กำลังโหลดยอดที่ต้องคืน...' : owed > 0 ? '' : 'ไม่พบรายการพนักงานสำรองจ่ายที่รอคืน')

  return (
    <PaymentWindow
      docNo={expense.expense_no}
      party={`คืนเงินสำรองจ่ายให้ ${expense.advance_payer_name || 'ผู้สำรองจ่าย'}`}
      total={amount}
      remaining={amount}
      amount={amount}
      amountError={amountError}
      methods={['transfer']}
      hasNotes={false}
      maxSlips={1}
      summary={() => [{ k: 'ยอดโอนคืนพนักงาน', v: amount, bold: true }]}
      onClose={onClose}
      onSubmit={async ({ paymentAccountId, payDate, reference, slips }) => {
        await reimburseExpenseAdvance({
          expenseId: expense.id, paymentAccountId, payDate,
          slipReference: reference, slipKey: slips[0]?.key || null, slipName: slips[0]?.name || null,
        })
        onPaid?.()
      }}
    />
  )
}
