import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import Button from '../common/Button'
import { usePaymentAccounts } from '../usePaymentAccounts'
import { paymentAccountLabel, NO_PAYMENT_ACCOUNTS_MSG } from '../../lib/paymentAccountOptions'
import { ACCEPT_ALL, MAX_SIZE, uploadPaymentSlip } from '../../lib/files'
import { computeReceiptAmounts, docTitles, effectiveVatPoint } from '../../lib/salesDocuments'
import { createTaxReceipt } from '../../lib/salesDocumentsApi'
import { baht } from '../../lib/projects'
import Modal from '../common/Modal'
import WhtRateInput from '../WhtRateInput'
import { parseWhtRate, whtRateToInput } from '../../lib/whtRate'
import { localToday } from '../../lib/dates'

const today = () => localToday()
const inputCls = 'erp-field mt-1.5'

export default function CreateTaxReceiptModal({ billing, onClose, onCreated }) {
  const [issueDate, setIssueDate] = useState(today())
  const [receivedDate, setReceivedDate] = useState(today())
  const [account, setAccount] = useState('')
  const payAccounts = usePaymentAccounts()
  useEffect(() => {
    if (!payAccounts.loading) setAccount((v) => v || (payAccounts.banks[0] || payAccounts.cash[0])?.code || '')
  }, [payAccounts.loading, payAccounts.banks, payAccounts.cash])
  const [whtRate, setWhtRate] = useState(whtRateToInput(billing.wht_rate))
  const whtParsed = parseWhtRate(whtRate)
  const [slipKeys, setSlipKeys] = useState([])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [payMode, setPayMode] = useState('full') // 'full' | 'partial'
  const [partAmount, setPartAmount] = useState('')
  const [paid, setPaid] = useState({ total: 0, subtotal: 0, count: 0 })

  // ใบเสร็จที่ออกไปแล้วของ BL นี้ (แบ่งจ่าย)
  useEffect(() => {
    let alive = true
    supabase.from('tax_receipts').select('total_amount, subtotal').eq('billing_id', billing.id).neq('status', 'ยกเลิก')
      .then(({ data, error: e }) => {
        if (!alive) return
        if (e) { setError('โหลดยอดที่รับชำระแล้วไม่สำเร็จ: ' + e.message); return }
        const rows = data || []
        setPaid({
          total: rows.reduce((s, r) => s + Number(r.total_amount || 0), 0),
          subtotal: rows.reduce((s, r) => s + Number(r.subtotal || 0), 0),
          count: rows.length,
        })
      })
    return () => { alive = false }
  }, [billing.id])

  const remaining = Math.max(0, Number(billing.total_amount || 0) - paid.total)
  const partNum = Number(partAmount)
  const partError = payMode === 'partial' && (!(partNum > 0) || partNum > remaining + 0.005)
    ? `ระบุยอดรับชำระมากกว่า 0 และไม่เกินยอดคงเหลือ ${baht(remaining)}`
    : ''

  const title = docTitles(effectiveVatPoint(billing)).inv
  const amounts = useMemo(
    () => computeReceiptAmounts({
      billing,
      whtRate: whtParsed.rate,
      amount: payMode === 'partial' ? partAmount : null,
      paidTotal: paid.total,
      paidSubtotal: paid.subtotal,
    }),
    [billing, whtParsed.rate, payMode, partAmount, paid]
  )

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
    if (!whtParsed.ok) { setError(whtParsed.error); return }
    if (!account) { setError(payAccounts.all.length ? 'กรุณาเลือกบัญชีที่รับเงิน' : NO_PAYMENT_ACCOUNTS_MSG); return }
    setBusy(true)
    setError('')
    try {
      const inv = await createTaxReceipt({
        billingId: billing.id,
        issueDate,
        receivedDate,
        receiveAccountCode: account,
        whtRate: whtParsed.rate,
        slipKeys,
        amount: payMode === 'partial' ? partNum : null,
      })
      onCreated?.(inv)
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <Modal size="sm" className="space-y-3 p-5">
        <h3 className="text-base font-bold">สร้าง{title} — {billing.invoice_no}</h3>
        <div className="grid grid-cols-2 gap-4 text-sm font-medium text-slate-600 dark:text-slate-300">
          <label>วันที่ออกเอกสาร
            <input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} className={inputCls} />
          </label>
          <label>วันที่รับเงิน
            <input type="date" value={receivedDate} onChange={(e) => setReceivedDate(e.target.value)} className={inputCls} />
          </label>
          <label>บัญชีที่รับเงิน
            {!payAccounts.loading && !payAccounts.all.length ? (
              <p className="mt-1.5 text-rose-600">{NO_PAYMENT_ACCOUNTS_MSG}</p>
            ) : (
              <select value={account} onChange={(e) => setAccount(e.target.value)} className={inputCls}>
                <optgroup label="ธนาคาร">
                  {payAccounts.banks.map((a) => <option key={a.code} value={a.code}>{paymentAccountLabel(a)}</option>)}
                </optgroup>
                <optgroup label="เงินสด">
                  {payAccounts.cash.map((a) => <option key={a.code} value={a.code}>{paymentAccountLabel(a)}</option>)}
                </optgroup>
              </select>
            )}
          </label>
          <label>หัก ณ ที่จ่าย (%)
            <WhtRateInput value={whtRate} onChange={setWhtRate} className={inputCls} />
          </label>
        </div>

        <fieldset className="space-y-3 text-sm font-medium text-slate-600 dark:text-slate-300">
          <legend className="mb-1">การรับชำระ{paid.count > 0 && ` (รับแล้ว ${paid.count} ครั้ง ${baht(paid.total)} · คงเหลือ ${baht(remaining)})`}</legend>
          <div className="flex gap-4">
            <label className="flex items-center gap-2"><input type="radio" className="h-4 w-4" name="payMode" checked={payMode === 'full'} onChange={() => setPayMode('full')} />{paid.count > 0 ? 'รับยอดคงเหลือทั้งหมด' : 'จ่ายเต็มจำนวน'}</label>
            <label className="flex items-center gap-2"><input type="radio" className="h-4 w-4" name="payMode" checked={payMode === 'partial'} onChange={() => setPayMode('partial')} />แบ่งจ่าย</label>
          </div>
          {payMode === 'partial' && (
            <label className="block">ยอดรับครั้งนี้ (รวม VAT)
              <input type="number" min="0" step="0.01" max={remaining} value={partAmount} onChange={(e) => setPartAmount(e.target.value)} className={inputCls} placeholder={baht(remaining)} />
            </label>
          )}
          {partError && partAmount !== '' && <p className="text-rose-600">{partError}</p>}
        </fieldset>

        <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800">
          <Row k="ยอดก่อน VAT" v={amounts.subtotal} />
          <Row k="VAT" v={amounts.vat_amount} />
          <Row k="ยอดรวม" v={amounts.total_amount} />
          <Row k="หัก ณ ที่จ่าย" v={-amounts.wht_amount} />
          <Row k="ยอดรับสุทธิ" v={amounts.net_received} bold />
        </div>

        <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
          สลิปการโอน (อย่างน้อย 1 ไฟล์)
          <input type="file" multiple accept={ACCEPT_ALL} disabled={uploading}
            onChange={(e) => { addSlips([...e.target.files]); e.target.value = '' }} className="mt-1 block w-full text-sm" />
          {uploading && <p className="mt-1 text-slate-500">กำลังอัปโหลด...</p>}
          {slipKeys.length > 0 && <p className="mt-1 text-emerald-700">แนบแล้ว {slipKeys.length} ไฟล์</p>}
        </div>

        {error && <p className="text-sm text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>ปิด</Button>
          <Button disabled={uploading || slipKeys.length === 0 || Boolean(partError) || remaining <= 0} loading={busy} onClick={submit}>สร้าง{title}</Button>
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
