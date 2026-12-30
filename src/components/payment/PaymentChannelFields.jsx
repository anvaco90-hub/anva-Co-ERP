import CurrencyInput from '../CurrencyInput'
import { PAY_METHODS, PayAccountField, PayMethodField, PaySlipField, payGridCls, payInputCls } from './PaymentWindow'

/** Payment fields of the PO window, in the same order and look as PaymentWindow. f = values and setters from PaymentActionModal. */
export function PaymentChannelFields({ paymentMethod, setPaymentMethod, notesField, f }) {
  const [account, setAccount] = {
    transfer: [f.companyBank, f.setCompanyBank],
    cheque: [f.chequeBank, f.setChequeBank],
    cash: [f.cashSource, f.setCashSource],
  }[paymentMethod]
  const cheque = paymentMethod === 'cheque'

  return (
    <>
      <div className={payGridCls}>
        <label>วันที่จ่าย
          <input type="date" required value={f.payDate} onChange={(e) => f.setPayDate(e.target.value)} className={payInputCls} />
        </label>
        {/* a PO total is already net of WHT, so this is the money that leaves the bank */}
        <label>ยอดจ่ายสุทธิ
          <CurrencyInput value={f.payAmount} onChange={f.setPayAmount} showScaleHelper={false} className="mt-1 h-[38px]" />
        </label>
        <PayMethodField methods={['transfer', 'cash', 'cheque']} value={paymentMethod} onChange={setPaymentMethod} />
        <PayAccountField accounts={f.payAccounts} kind={PAY_METHODS[paymentMethod].kind} valueKey="code" value={account} onChange={setAccount} />

        {cheque && (
          <>
            <label>เลขที่เช็ค *
              <input required value={f.chequeNo} onChange={(e) => f.setChequeNo(e.target.value)} className={payInputCls} />
            </label>
            <label>วันที่บนเช็ค *
              <input type="date" required value={f.chequeDate} onChange={(e) => f.setChequeDate(e.target.value)} className={payInputCls} />
            </label>
            <label>ชื่อผู้รับเงินตามหน้าเช็ค *
              <input required value={f.chequePayeeName} onChange={(e) => f.setChequePayeeName(e.target.value)} className={payInputCls} />
            </label>
          </>
        )}
        <label>เลขอ้างอิง
          {paymentMethod === 'transfer' && <input value={f.slipRef} onChange={(e) => f.setSlipRef(e.target.value)} className={payInputCls} />}
          {paymentMethod === 'cash' && <input value={f.cashVoucherNo} onChange={(e) => f.setCashVoucherNo(e.target.value)} className={payInputCls} />}
          {cheque && <input value={f.chequeAttachmentNote} onChange={(e) => f.setChequeAttachmentNote(e.target.value)} className={payInputCls} />}
        </label>
        {paymentMethod === 'transfer' && (
          <label>ค่าธรรมเนียมการโอน
            <CurrencyInput value={f.bankFee} onChange={f.setBankFee} showScaleHelper={false} className="mt-1 h-[38px]" />
          </label>
        )}
        {notesField}
      </div>
      <PaySlipField files={f.attachedFile ? [f.attachedFile] : []} max={1}
        onAdd={([file]) => file && f.setAttachedFile(file)} onRemove={() => f.setAttachedFile(null)} />
    </>
  )
}
