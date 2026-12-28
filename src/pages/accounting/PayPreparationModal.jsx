import { useEffect, useState } from 'react'
import Button from '../../components/common/Button'
import { fetchPaymentAccounts } from '../../lib/accountRoles'
import { payPaymentPreparation } from '../../lib/expensesApi'
import { confirmWhtPayment } from '../../lib/whtDuplicateCheck'
import { baht } from '../../lib/projects'
import { localToday } from '../../lib/dates'
import { detectWhtFormType } from '../../lib/poPaymentAccounting'
import { fetchEntityType } from '../../lib/contactsSync'
import { whtFormWarning } from '../../lib/contactsUtils'
import WarningLine from '../../components/common/WarningLine'
import Modal from '../../components/common/Modal'
import Select from '../../components/common/Select'

const inputCls = 'mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800'
const KINDS = [
  { key: 'bank', label: 'โอนเงินผ่านธนาคาร' },
  { key: 'cash', label: 'เงินสด' },
]

/** Pays a payment preparation through the atomic RPC pay_payment_preparation (072): PV + JV + WHT record in one transaction. */
export default function PayPreparationModal({ doc, onClose, onPaid }) {
  const items = doc.payment_preparation_items || []
  const directWht = items.some((it) => !it.expense_id && Number(it.wht_amount) > 0)
  const pending = doc.status === 'รอดำเนินการ'
  const [payDate, setPayDate] = useState(localToday())
  const [kind, setKind] = useState('bank')
  const [accounts, setAccounts] = useState([])
  const [accountId, setAccountId] = useState('')
  const [entityType, setEntityType] = useState('')
  const [whtFormPick, setWhtForm] = useState('') // chosen by the user; empty = follow the payee
  const whtForm = whtFormPick || detectWhtFormType({ vendorName: doc.recipient_name, taxId: doc.vendor_tax_id, entityType }).taxType
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    fetchPaymentAccounts().then(setAccounts).catch((e) => setError(e.message))
  }, [])

  useEffect(() => {
    fetchEntityType(doc.recipient_name).then(setEntityType).catch(() => {})
  }, [doc.recipient_name])

  const options = accounts.filter((a) => a.kind === kind)
  // the picked account must match the chosen kind; fall back to the first one
  const account = options.some((a) => a.id === accountId) ? accountId : options[0]?.id || ''
  const formError = !payDate ? 'กรุณาระบุวันที่จ่ายเงิน' : ''
  const canSubmit = !formError && account && !busy

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      const go = await confirmWhtPayment({
        whtAmount: doc.total_wht, payDate, docNos: [doc.pay_no], expenseIds: items.map((it) => it.expense_id).filter(Boolean),
        vendorId: doc.vendor_id, name: doc.recipient_name, taxId: doc.vendor_tax_id,
      })
      if (!go) return setBusy(false)
      await payPaymentPreparation({
        id: doc.id,
        payDate,
        paymentAccountId: account,
        whtForm: directWht ? whtForm : null,
      })
      onPaid?.()
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <Modal size="sm" labelledBy="pay-prep-title" className="max-h-[92vh] space-y-3 overflow-y-auto p-5">
        <h3 id="pay-prep-title" className="text-base font-bold">โอนจ่ายใบเตรียมจ่าย — {doc.pay_no}</h3>
        <div className="grid grid-cols-2 gap-3 text-sm font-medium text-slate-600 dark:text-slate-300">
          <label>วันที่จ่าย
            <input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} className={inputCls} />
          </label>
          <label>วิธีจ่าย
            <Select value={kind} onChange={(e) => setKind(e.target.value)} className={inputCls}>
              {KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
            </Select>
          </label>
          <label className="col-span-2">บัญชีจ่ายเงิน
            <Select value={account} onChange={(e) => setAccountId(e.target.value)} className={inputCls}>
              {options.length === 0 && <option value="">— ไม่มีบัญชี{kind === 'cash' ? 'เงินสด' : 'ธนาคาร'} —</option>}
              {options.map((a) => (
                <option key={a.id} value={a.id}>{a.display_name}{a.account_no ? ` (${a.account_no})` : ''}</option>
              ))}
            </Select>
          </label>
          {directWht && (
            <label>แบบยื่นภาษีหัก ณ ที่จ่าย
              <Select value={whtForm} onChange={(e) => setWhtForm(e.target.value)} className={inputCls}>
                <option value="WHT_3">ภ.ง.ด.3 (บุคคลธรรมดา)</option>
                <option value="WHT_53">ภ.ง.ด.53 (นิติบุคคล)</option>
              </Select>
            </label>
          )}
          {directWht && <WarningLine className="col-span-full" text={whtFormWarning(whtForm, doc.vendor_tax_id)} />}
          {pending && (
            <p className="text-sm text-slate-600 dark:text-slate-300">ใบนี้ยังไม่ได้อนุมัติ: การโอนจ่ายจะบันทึกชื่อบัญชีที่ล็อกอินเป็นผู้อนุมัติด้วย</p>
          )}
        </div>

        <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800">
          <Row k="ยอดตั้งเบิก" v={doc.total_gross} />
          <Row k="หัก ณ ที่จ่าย" v={Number(doc.total_wht || 0)} />
          <Row k="ยอดโอนสุทธิ" v={doc.net_amount} bold />
        </div>
        <p className="text-xs text-slate-500">รายการที่ผูกใบค่าใช้จ่าย (EXP) หัก ณ ที่จ่ายตามที่ตั้งไว้ในใบค่าใช้จ่ายนั้น</p>

        {(formError || error) && <p role="alert" className="text-sm text-rose-600">{error || formError}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>ปิด</Button>
          <Button disabled={!canSubmit} loading={busy} onClick={submit}>ยืนยันโอนจ่าย</Button>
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
