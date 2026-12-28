import { useState } from 'react'
import { X } from 'lucide-react'
import { ACCEPT_ALL, MAX_SIZE, discardFile, uploadPaymentSlip } from '../../lib/files'
import { localToday } from '../../lib/dates'
import { NO_PAYMENT_ACCOUNTS_MSG, paymentAccountLabel } from '../../lib/paymentAccountOptions'
import { baht } from '../../lib/projects'
import Button from '../common/Button'
import InlineNote from '../common/InlineNote'
import Modal from '../common/Modal'
import Select from '../common/Select'
import CurrencyInput from '../CurrencyInput'
import { usePaymentAccounts } from '../usePaymentAccounts'

// The one look of "record a payment". PaymentWindow serves EXP, PAY and reimbursement;
// PaymentActionModal (PO) builds its longer form from the same parts.

export const PAY_METHODS = {
  transfer: { label: 'โอนเงิน', kind: 'bank' },
  cash: { label: 'เงินสด', kind: 'cash' },
  cheque: { label: 'เช็ค', kind: 'bank' },
  employee_advance: { label: 'พนักงานสำรองจ่าย', kind: null },
}

export const payInputCls = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm dark:border-slate-700 dark:bg-slate-800'
export const payGridCls = 'grid grid-cols-1 gap-3 text-sm font-medium text-slate-600 sm:grid-cols-2 dark:text-slate-300'

export function PayHeader({ id, docNo, party, onClose, disabled }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 id={id} className="text-base font-bold text-slate-900 dark:text-slate-100">บันทึกการชำระเงิน — {docNo}</h3>
        {party && <p className="truncate text-sm text-slate-500 dark:text-slate-400">{party}</p>}
      </div>
      <button type="button" onClick={onClose} disabled={disabled} aria-label="ปิดหน้าต่าง" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer dark:hover:bg-slate-800">
        <X className="h-5 w-5" />
      </button>
    </div>
  )
}

export function PayTotals({ total, paid = 0, remaining }) {
  const cell = (label, value, cls = '') => (
    <div>
      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</div>
      <div className={`font-bold tabular-nums ${cls}`}>{baht(value)}</div>
    </div>
  )
  return (
    <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200 p-2.5 text-center text-sm dark:border-slate-700">
      {cell('ยอดเอกสาร', total)}
      {cell('ชำระแล้ว', paid, 'text-emerald-700 dark:text-emerald-400')}
      {cell('คงเหลือ', remaining, 'text-rose-700 dark:text-rose-400')}
    </div>
  )
}

export function PayMethodField({ methods, value, onChange }) {
  return (
    <label>วิธีจ่าย
      <Select value={value} onChange={(e) => onChange(e.target.value)} className={payInputCls}>
        {methods.map((m) => <option key={m} value={m}>{PAY_METHODS[m].label}</option>)}
      </Select>
    </label>
  )
}

/** `valueKey`: which field of the account the caller stores ('id', or 'code' for the PO window). */
export function PayAccountField({ accounts, kind, value, onChange, valueKey = 'id' }) {
  const options = kind === 'cash' ? accounts.cash : accounts.banks
  return (
    <label>บัญชีจ่ายเงิน
      {!accounts.loading && options.length === 0 ? (
        <div className="mt-1 rounded-lg border border-rose-300 bg-rose-50 p-2 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
          {accounts.error?.message || NO_PAYMENT_ACCOUNTS_MSG}
        </div>
      ) : (
        <Select value={value} onChange={(e) => onChange(e.target.value)} className={payInputCls}>
          {options.map((a) => <option key={a.id} value={a[valueKey]}>{paymentAccountLabel(a)}</option>)}
        </Select>
      )}
    </label>
  )
}

/** rows: [{ k, v, bold }] */
export function PaySummary({ rows }) {
  return (
    <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800">
      {rows.map(({ k, v, bold }) => (
        <div key={k} className={`flex justify-between ${bold ? 'font-bold' : ''}`}>
          <span>{k}</span><span className="tabular-nums">{baht(v)}</span>
        </div>
      ))}
    </div>
  )
}

/** files: [{ name }]; the caller uploads (now or on save). */
export function PaySlipField({ files, onAdd, onRemove, max = Infinity, uploading = false }) {
  return (
    <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
      สลิป / หลักฐานการจ่าย (ไม่บังคับ)
      {files.length < max && (
        <input type="file" multiple={max > 1} accept={ACCEPT_ALL} disabled={uploading} aria-label="สลิป / หลักฐานการจ่าย"
          onChange={(e) => { onAdd([...e.target.files].slice(0, max - files.length)); e.target.value = '' }} className="mt-1 block w-full text-sm" />
      )}
      {uploading && <p className="mt-1 text-slate-500">กำลังอัปโหลด...</p>}
      {files.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {files.map((f, i) => (
            <li key={f.key || f.name} className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
              <span className="truncate">{f.name}</span>
              <button type="button" onClick={() => onRemove(i)} aria-label={`ลบ ${f.name}`} className="shrink-0 text-rose-600 hover:underline cursor-pointer">ลบ</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function PayFooter({ error, onClose, busy, disabled, ...submit }) {
  return (
    <>
      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" disabled={busy} onClick={onClose}>ปิด</Button>
        <Button disabled={disabled} loading={busy} {...submit}>บันทึกการชำระเงิน</Button>
      </div>
    </>
  )
}

/**
 * Standard payment window. Hide a field only when the RPC behind it cannot store the value.
 * Without `onAmountChange` the amount is fixed. `summary(method)` returns the PaySummary rows.
 * `onSubmit(values)` throws to show an error and returns false when the user backed out.
 */
export default function PaymentWindow({
  docNo, party, total, paid = 0, remaining, amount, onAmountChange, amountError = '',
  methods = ['transfer', 'cash'], initialMethod = 'transfer', initialPayDate, minDate,
  hasReference = true, hasNotes = true, maxSlips = Infinity,
  summary, extra = null, onClose, onSubmit,
}) {
  const accounts = usePaymentAccounts()
  const [payDate, setPayDate] = useState(initialPayDate || localToday())
  const [method, setMethod] = useState(initialMethod)
  const [accountId, setAccountId] = useState('')
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')
  const [advancePayer, setAdvancePayer] = useState('')
  const [slips, setSlips] = useState([]) // [{ key, name }]
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const { kind } = PAY_METHODS[method]
  const options = kind === 'cash' ? accounts.cash : accounts.banks
  // the picked account must match the method's kind; fall back to the first one
  const account = options.some((a) => a.id === accountId) ? accountId : options[0]?.id || ''

  const dateError = !payDate
    ? 'กรุณาระบุวันที่จ่ายเงิน'
    : minDate && payDate < minDate
      ? `วันที่จ่ายต้องไม่ก่อนวันที่เอกสาร (${minDate})`
      : ''
  const payerError = method === 'employee_advance' && !advancePayer.trim() ? 'กรุณาระบุชื่อผู้สำรองจ่าย' : ''
  const formError = dateError || amountError || payerError
  const canSubmit = !formError && (kind === null || account) && !uploading && !busy

  const addSlips = async (files) => {
    setError('')
    setUploading(true)
    try {
      for (const f of files) {
        if (f.size > MAX_SIZE) throw new Error(`ไฟล์ ${f.name} ใหญ่เกิน 15MB`)
        const key = await uploadPaymentSlip(f)
        setSlips((s) => [...s, { key, name: f.name }])
      }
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
      const done = await onSubmit({
        payDate,
        method,
        paymentAccountId: kind === null ? null : account,
        reference: reference.trim() || null,
        notes: notes.trim() || null,
        slips,
        advancePayer: method === 'employee_advance' ? advancePayer.trim() : null,
      })
      if (done === false) setBusy(false)
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <Modal size="sm" labelledBy="pay-window-title" onClose={busy ? undefined : onClose} className="max-h-[92vh] space-y-3 overflow-y-auto p-5">
      <PayHeader id="pay-window-title" docNo={docNo} party={party} onClose={onClose} disabled={busy} />
      <PayTotals total={total} paid={paid} remaining={remaining} />
      <div className={payGridCls}>
        <label>วันที่จ่าย
          <input type="date" min={minDate || undefined} value={payDate} onChange={(e) => setPayDate(e.target.value)} className={payInputCls} />
        </label>
        <label>ยอดที่ตัดหนี้
          {onAmountChange
            ? <CurrencyInput value={amount} onChange={onAmountChange} showScaleHelper={false} className="mt-1 h-[38px]" />
            : <input readOnly value={baht(amount)} className={`${payInputCls} text-right tabular-nums`} />}
        </label>
        <PayMethodField methods={methods} value={method} onChange={setMethod} />
        {kind ? (
          <PayAccountField accounts={accounts} kind={kind} value={account} onChange={setAccountId} />
        ) : (
          <label>ชื่อผู้สำรองจ่าย
            <input value={advancePayer} onChange={(e) => setAdvancePayer(e.target.value)} className={payInputCls} />
          </label>
        )}
        {hasReference && (
          <label>เลขอ้างอิง
            <input value={reference} onChange={(e) => setReference(e.target.value)} className={payInputCls} />
          </label>
        )}
        {hasNotes && <InlineNote className="self-end min-h-9" value={notes} onChange={setNotes} />}
        {extra}
      </div>
      <PaySlipField files={slips} max={maxSlips} uploading={uploading} onAdd={addSlips}
        onRemove={(i) => { discardFile(slips[i].key); setSlips((s) => s.filter((_, j) => j !== i)) }} />
      <PaySummary rows={summary(method)} />
      <PayFooter error={error || formError} onClose={onClose} busy={busy} disabled={!canSubmit} onClick={submit} />
    </Modal>
  )
}
