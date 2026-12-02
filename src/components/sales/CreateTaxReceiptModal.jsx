import { useMemo, useState } from 'react'
import Button from '../common/Button'
import { COMPANY_BANKS, CASH_SOURCES } from '../../lib/companyAccounts'
import { ACCEPT_ALL, MAX_SIZE, uploadPaymentSlip } from '../../lib/files'
import { computeReceiptAmounts, docTitles, effectiveVatPoint } from '../../lib/salesDocuments'
import { createTaxReceipt } from '../../lib/salesDocumentsApi'
import { baht } from '../../lib/projects'

const today = () => new Date().toISOString().split('T')[0]
const inputCls = 'mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800'

export default function CreateTaxReceiptModal({ billing, onClose, onCreated }) {
  const [issueDate, setIssueDate] = useState(today())
  const [receivedDate, setReceivedDate] = useState(today())
  const [account, setAccount] = useState(COMPANY_BANKS[0].code)
  const [whtRate, setWhtRate] = useState(Number(billing.wht_rate) || 0)
  const [slipKeys, setSlipKeys] = useState([])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const title = docTitles(effectiveVatPoint(billing)).inv
  const amounts = useMemo(() => computeReceiptAmounts({ billing, whtRate }), [billing, whtRate])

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
      const inv = await createTaxReceipt({
        billingId: billing.id,
        issueDate,
        receivedDate,
        receiveAccountCode: account,
        whtRate: Number(whtRate) || 0,
        slipKeys,
      })
      onCreated?.(inv)
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-lg space-y-3 rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
        <h3 className="text-base font-bold">สร้าง{title} — {billing.invoice_no}</h3>
        <div className="grid grid-cols-2 gap-3 text-xs font-medium text-slate-600 dark:text-slate-300">
          <label>วันที่ออกเอกสาร
            <input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} className={inputCls} />
          </label>
          <label>วันที่รับเงิน
            <input type="date" value={receivedDate} onChange={(e) => setReceivedDate(e.target.value)} className={inputCls} />
          </label>
          <label>บัญชีที่รับเงิน
            <select value={account} onChange={(e) => setAccount(e.target.value)} className={inputCls}>
              <optgroup label="ธนาคาร">
                {COMPANY_BANKS.map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}
              </optgroup>
              <optgroup label="เงินสด">
                {CASH_SOURCES.map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}
              </optgroup>
            </select>
          </label>
          <label>หัก ณ ที่จ่าย (%)
            <input type="number" min="0" max="100" step="0.5" value={whtRate} onChange={(e) => setWhtRate(e.target.value)} className={inputCls} />
          </label>
        </div>

        <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800">
          <Row k="ยอดก่อน VAT" v={amounts.subtotal} />
          <Row k="VAT" v={amounts.vat_amount} />
          <Row k="ยอดรวม" v={amounts.total_amount} />
          <Row k="หัก ณ ที่จ่าย" v={-amounts.wht_amount} />
          <Row k="ยอดรับสุทธิ" v={amounts.net_received} bold />
        </div>

        <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
          สลิปการโอน (อย่างน้อย 1 ไฟล์)
          <input type="file" multiple accept={ACCEPT_ALL} disabled={uploading}
            onChange={(e) => { addSlips([...e.target.files]); e.target.value = '' }} className="mt-1 block w-full text-xs" />
          {uploading && <p className="mt-1 text-slate-500">กำลังอัปโหลด...</p>}
          {slipKeys.length > 0 && <p className="mt-1 text-emerald-700">แนบแล้ว {slipKeys.length} ไฟล์</p>}
        </div>

        {error && <p className="text-sm text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>ปิด</Button>
          <Button disabled={uploading || slipKeys.length === 0} loading={busy} onClick={submit}>สร้าง{title}</Button>
        </div>
      </div>
    </div>
  )
}

function Row({ k, v, bold }) {
  return (
    <div className={`flex justify-between ${bold ? 'font-bold' : ''}`}>
      <span>{k}</span><span className="tabular-nums">{baht(v)}</span>
    </div>
  )
}
