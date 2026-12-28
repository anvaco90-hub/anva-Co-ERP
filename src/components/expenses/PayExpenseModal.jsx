import { useEffect, useState } from 'react'
import Button from '../common/Button'
import CurrencyInput from '../CurrencyInput'
import { fetchPaymentAccounts } from '../../lib/accountRoles'
import { payExpense, previewPaymentWht } from '../../lib/expensesApi'
import { ACCEPT_ALL, MAX_SIZE, discardFile, uploadPaymentSlip } from '../../lib/files'
import { confirmWhtPayment } from '../../lib/whtDuplicateCheck'
import { baht } from '../../lib/projects'
import { localToday } from '../../lib/dates'
import Modal from '../common/Modal'
import InlineNote from '../common/InlineNote'
import Select from '../common/Select'

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100
const inputCls = 'mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm dark:border-slate-700 dark:bg-slate-800'
const METHODS = [
  { key: 'transfer', label: 'โอนเงิน', kind: 'bank' },
  { key: 'cash', label: 'เงินสด', kind: 'cash' },
  { key: 'employee_advance', label: 'พนักงานสำรองจ่าย', kind: null },
]

/** One payment (PV) of an EXP not linked to a PO. `paidSoFar` / `whtPaidSoFar` follow the expenses_with_payment rule. */
export default function PayExpenseModal({ expense, paidSoFar = 0, whtPaidSoFar = 0, initialMethod = 'transfer', onClose, onPaid }) {
  const total = Number(expense.total_amount) || 0
  const remaining = Math.max(0, r2(total - paidSoFar))
  const [payDate, setPayDate] = useState(localToday())
  const [amount, setAmount] = useState(String(remaining))
  const [method, setMethod] = useState(initialMethod)
  const [accounts, setAccounts] = useState([])
  const [accountId, setAccountId] = useState('')
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')
  const [advancePayer, setAdvancePayer] = useState('')
  const [slipKeys, setSlipKeys] = useState([])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    fetchPaymentAccounts().then(setAccounts).catch((e) => setError(e.message))
  }, [])

  const kind = METHODS.find((m) => m.key === method).kind
  const options = accounts.filter((a) => a.kind === kind)
  // the picked account must match the method's kind; fall back to the first one
  const account = options.some((a) => a.id === accountId) ? accountId : options[0]?.id || ''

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
  const dateError = !payDate
    ? 'กรุณาระบุวันที่จ่ายเงิน'
    : expense.expense_date && payDate < expense.expense_date
      ? `วันที่จ่ายต้องไม่ก่อนวันที่เอกสาร (${expense.expense_date})`
      : ''
  const payerError =
    method === 'employee_advance' && !advancePayer.trim() ? 'กรุณาระบุชื่อผู้สำรองจ่าย' : ''
  const formError = dateError || amountError || payerError
  const canSubmit = !formError && (kind === null || account) && !uploading && !busy

  const addSlips = async (files) => {
    setError('')
    setUploading(true)
    try {
      const keys = []
      for (const f of files) {
        if (f.size > MAX_SIZE) throw new Error(`ไฟล์ ${f.name} ใหญ่เกิน 15MB`)
        keys.push(await uploadPaymentSlip(f))
      }
      setSlipKeys((k) => [...k, ...keys])
    } catch (e) {
      setError(e.message)
    } finally {
      setUploading(false)
    }
  }

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      const go = await confirmWhtPayment({
        whtAmount: wht, payDate, docNos: [expense.expense_no], vendorId: expense.vendor_id, contactId: expense.contact_id,
      })
      if (!go) return setBusy(false)
      await payExpense({
        expenseId: expense.id,
        amount: amt,
        payDate,
        method,
        paymentAccountId: kind === null ? null : account,
        reference: reference.trim() || null,
        notes: notes.trim() || null,
        slipKeys,
        advancePayer: method === 'employee_advance' ? advancePayer.trim() || null : null,
      })
      onPaid?.()
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <Modal size="sm" labelledBy="pay-exp-title" className="max-h-[92vh] space-y-3 overflow-y-auto p-5">
        <h3 id="pay-exp-title" className="text-base font-bold">บันทึกการชำระเงิน — {expense.expense_no}</h3>
        <div className="grid grid-cols-2 gap-3 text-sm font-medium text-slate-600 dark:text-slate-300">
          <label>วันที่จ่าย
            <input type="date" min={expense.expense_date || undefined} value={payDate} onChange={(e) => setPayDate(e.target.value)} className={inputCls} />
          </label>
          <label>ยอดที่ตัดหนี้ (คงเหลือ {baht(remaining)})
            <CurrencyInput value={amount} onChange={setAmount} showScaleHelper={false} className="mt-1 h-[38px]" />
          </label>
          <label>วิธีจ่าย
            <Select value={method} onChange={(e) => setMethod(e.target.value)} className={inputCls}>
              {METHODS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
            </Select>
          </label>
          {kind ? (
            <label>บัญชีจ่ายเงิน
              <Select value={account} onChange={(e) => setAccountId(e.target.value)} className={inputCls}>
                {options.length === 0 && <option value="">— ไม่มีบัญชี{kind === 'cash' ? 'เงินสด' : 'ธนาคาร'} —</option>}
                {options.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.display_name}{a.account_no ? ` (${a.account_no})` : ''}
                  </option>
                ))}
              </Select>
            </label>
          ) : (
            <label>ชื่อผู้สำรองจ่าย
              <input value={advancePayer} onChange={(e) => setAdvancePayer(e.target.value)} className={inputCls} />
            </label>
          )}
          <label>เลขอ้างอิง
            <input value={reference} onChange={(e) => setReference(e.target.value)} className={inputCls} />
          </label>
          <InlineNote className="self-end min-h-9" value={notes} onChange={setNotes} />
        </div>

        <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800">
          <Row k="ยอดตัดหนี้" v={amt} />
          <Row k="หัก ณ ที่จ่าย" v={-wht} />
          <Row k={method === 'employee_advance' ? 'ยอดค้างคืนพนักงานสุทธิ' : 'ยอดจ่ายสุทธิ'} v={net} bold />
        </div>

        <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
          สลิป / หลักฐานการจ่าย (ไม่บังคับ)
          <input type="file" multiple accept={ACCEPT_ALL} disabled={uploading}
            onChange={(e) => { addSlips([...e.target.files]); e.target.value = '' }} className="mt-1 block w-full text-sm" />
          {uploading && <p className="mt-1 text-slate-500">กำลังอัปโหลด...</p>}
          {slipKeys.length > 0 && (
            <ul className="mt-1 space-y-0.5">
              {slipKeys.map((k, i) => (
                <li key={k} className="flex items-center gap-2 text-emerald-700">
                  <span>สลิป {i + 1}</span>
                  <button type="button" onClick={() => { setSlipKeys((ks) => ks.filter((x) => x !== k)); discardFile(k) }}
                    aria-label={`ลบสลิป ${i + 1}`} className="text-rose-600 hover:underline cursor-pointer">ลบ</button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {(formError || error) && <p role="alert" className="text-sm text-rose-600">{error || formError}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>ปิด</Button>
          <Button disabled={!canSubmit} loading={busy} onClick={submit}>บันทึกการชำระเงิน</Button>
        </div>
    </Modal>
  )
}

function Row({ k, v, bold }) {
  return (
    <div className={`flex justify-between ${bold ? 'font-bold' : ''}`}>
      <span>{k}</span><span className="tabular-nums">{baht(v)}</span>
    </div>
  )
}
