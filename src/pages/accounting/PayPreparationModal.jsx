import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { payPaymentPreparation } from '../../lib/expensesApi'
import { prepWhtFormWarning } from '../../lib/paymentPrepUtils'
import { confirmWhtPayment } from '../../lib/whtDuplicateCheck'
import { detectWhtFormType } from '../../lib/poPaymentAccounting'
import { fetchEntityType } from '../../lib/contactsSync'
import { whtFormWarning } from '../../lib/contactsUtils'
import WarningLine from '../../components/common/WarningLine'
import Select from '../../components/common/Select'
import PaymentWindow, { payInputCls } from '../../components/payment/PaymentWindow'

/** Pays a payment preparation through the atomic RPC pay_payment_preparation (072): PV + JV + WHT record in one transaction. */
export default function PayPreparationModal({ doc, initialPayDate, onClose, onPaid }) {
  const items = doc.payment_preparation_items || []
  const directWht = items.some((it) => !it.expense_id && Number(it.wht_amount) > 0)
  const pending = doc.status === 'รอดำเนินการ'
  const [entityType, setEntityType] = useState('')
  const [whtFormPick, setWhtForm] = useState('') // chosen by the user; empty = follow the payee
  const whtForm = whtFormPick || detectWhtFormType({ vendorName: doc.recipient_name, taxId: doc.vendor_tax_id, entityType }).taxType

  useEffect(() => {
    fetchEntityType(doc.recipient_name).then(setEntityType).catch(() => {})
  }, [doc.recipient_name])

  const billIds = directWht ? items.map((it) => it.expense_id).filter(Boolean).join(',') : ''
  const [bills, setBills] = useState([])
  const [billsError, setBillsError] = useState('')
  useEffect(() => {
    if (!billIds) return undefined
    let alive = true
    supabase.from('expenses').select('expense_no, wht_form, wht_amount').in('id', billIds.split(',')).then(({ data, error }) => {
      if (!alive) return
      setBills(data || [])
      setBillsError(error ? 'ตรวจแบบ ภ.ง.ด. ของบิลในใบนี้ไม่สำเร็จ' : '')
    })
    return () => { alive = false }
  }, [billIds])

  const submit = async ({ payDate, paymentAccountId, slips }) => {
    const go = await confirmWhtPayment({
      whtAmount: doc.total_wht, payDate, docNos: [doc.pay_no], expenseIds: items.map((it) => it.expense_id).filter(Boolean),
      vendorId: doc.vendor_id, name: doc.recipient_name, taxId: doc.vendor_tax_id,
    })
    if (!go) return false
    await payPaymentPreparation({
      id: doc.id,
      payDate,
      paymentAccountId,
      whtForm: directWht ? whtForm : null,
      slipKeys: slips.length ? slips.map((s) => s.key) : null,
    })
    onPaid?.()
  }

  return (
    <PaymentWindow
      docNo={doc.pay_no}
      party={doc.recipient_name}
      total={doc.total_gross}
      remaining={doc.total_gross}
      amount={doc.total_gross}
      initialPayDate={initialPayDate}
      // the RPC stores the PAY number as the reference, and has no notes
      hasReference={false}
      hasNotes={false}
      extra={(
        <>
          {directWht && (
            <label>แบบยื่นภาษีหัก ณ ที่จ่าย
              <Select value={whtForm} onChange={(e) => setWhtForm(e.target.value)} className={payInputCls}>
                <option value="WHT_3">ภ.ง.ด.3 (บุคคลธรรมดา)</option>
                <option value="WHT_53">ภ.ง.ด.53 (นิติบุคคล)</option>
              </Select>
            </label>
          )}
          {directWht && <WarningLine className="col-span-full" text={whtFormWarning(whtForm, doc.vendor_tax_id)} />}
          {directWht && <WarningLine className="col-span-full" text={billsError || prepWhtFormWarning(whtForm, bills)} />}
          {Number(doc.total_wht) > 0 && items.some((it) => it.expense_id) && (
            <p className="col-span-full text-xs font-normal text-slate-500">รายการที่ผูกใบค่าใช้จ่าย (EXP) หัก ณ ที่จ่ายตามที่ตั้งไว้ในใบค่าใช้จ่ายนั้น</p>
          )}
          {pending && (
            <p className="col-span-full font-normal">ใบนี้ยังไม่ได้อนุมัติ: การโอนจ่ายจะบันทึกชื่อบัญชีที่ล็อกอินเป็นผู้อนุมัติด้วย</p>
          )}
        </>
      )}
      summary={() => [
        { k: 'ยอดตัดหนี้', v: Number(doc.total_gross) || 0 },
        { k: 'หัก ณ ที่จ่าย', v: -(Number(doc.total_wht) || 0) },
        { k: 'ยอดจ่ายสุทธิ', v: doc.net_amount, bold: true },
      ]}
      onClose={onClose}
      onSubmit={submit}
    />
  )
}
