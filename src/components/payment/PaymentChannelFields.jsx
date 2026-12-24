import { AlertTriangle, Paperclip, Upload, X } from 'lucide-react'
import { baht } from '../../lib/projects'
import { paymentAccountLabel, NO_PAYMENT_ACCOUNTS_MSG } from '../../lib/paymentAccountOptions'
import Select from '../common/Select'

const CHANNELS = [
  { id: 'transfer', label: 'เงินโอน (Transfer)', desc: 'โอนผ่านบัญชีบริษัท' },
  { id: 'cheque', label: 'เช็คธนาคาร (Cheque)', desc: 'สั่งจ่ายตามหน้าเช็ค' },
  { id: 'cash', label: 'เงินสด (Cash)', desc: 'เงินสด/เงินสดย่อย' },
]

// full class strings per channel colour (Tailwind only keeps classes it can see in source)
const ATTACH_TONE = {
  sky: {
    fileBox: 'border-sky-300',
    iconBox: 'bg-sky-100 text-sky-700',
    dropZone: 'border-slate-200 hover:border-sky-400 hover:bg-sky-50/40',
    upIcon: 'text-slate-400 group-hover:text-sky-600',
    dropText: 'text-slate-600 group-hover:text-sky-700',
  },
  amber: {
    fileBox: 'border-amber-300',
    iconBox: 'bg-amber-100 text-amber-800',
    dropZone: 'border-amber-200 hover:border-amber-400 hover:bg-amber-50/40',
    upIcon: 'text-amber-500 group-hover:text-amber-700',
    dropText: 'text-amber-800 group-hover:text-amber-900',
  },
  emerald: {
    fileBox: 'border-emerald-300',
    iconBox: 'bg-emerald-100 text-emerald-800',
    dropZone: 'border-emerald-200 hover:border-emerald-400 hover:bg-emerald-50/40',
    upIcon: 'text-emerald-600 group-hover:text-emerald-700',
    dropText: 'text-emerald-800 group-hover:text-emerald-900',
  },
}

/** แจ้งเตือนเมื่อยังไม่มีบัญชีใน ตั้งค่าบัญชี แทน select */
function NoAccountsNotice() {
  return <div className="p-2 rounded-lg border border-rose-300 bg-rose-50 text-sm text-rose-800">{NO_PAYMENT_ACCOUNTS_MSG}</div>
}

/** 3. แท็บเลือกช่องทางการชำระเงิน (3 Channels) */
export function PaymentChannelPicker({ paymentMethod, setPaymentMethod }) {
  return (
    <div className="space-y-1.5">
      <label className="font-bold text-slate-700 block text-sm dark:text-slate-300">
         เลือกช่องทางการจ่ายเงินจริง (Payment Channel) *
      </label>
      <div className="grid grid-cols-3 gap-2">
        {CHANNELS.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setPaymentMethod(m.id)}
            className={`p-2.5 rounded-lg text-left transition border cursor-pointer ${
              paymentMethod === m.id
                ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-sm'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 dark:text-slate-300 dark:bg-slate-900 dark:border-slate-700'
            }`}
          >
            <div className="font-bold text-sm">{m.label}</div>
            <div className={`text-xs mt-0.5 ${paymentMethod === m.id ? 'text-sky-100' : 'text-slate-400 dark:text-slate-500'}`}>
              {m.desc}
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}

/** ช่องกรอกยอดเงิน + แจ้งเตือนเมื่อกรอกเกินยอดค้างชำระ */
function AmountField({ label, okClass, chequeWording = false, payAmount, setPayAmount, numericPay, outstanding, isOverpaid, overpaidAmount }) {
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <label className="font-bold text-slate-700 block text-sm dark:text-slate-300">
          {label}
        </label>
        {outstanding > 0 && (
          <span className="text-xs text-slate-500 font-mono dark:text-slate-400">
            (ค้างจ่าย: {baht(outstanding)} บ.)
          </span>
        )}
      </div>
      <input
        type="number"
        step="0.01"
        min="0.01"
        required
        value={payAmount}
        onChange={(e) => setPayAmount(e.target.value)}
        className={`w-full p-2 border rounded-lg bg-white font-mono font-bold ${
          isOverpaid
            ? 'border-rose-400 bg-rose-50/50 text-rose-900 focus:border-rose-600'
            : okClass
        }`}
      />
      {isOverpaid && (
        <div className="mt-2 p-2.5 rounded-lg bg-rose-50 border border-rose-300 text-sm text-rose-800 space-y-1 shadow-2xs animate-in fade-in">
          <div className="font-bold flex items-center gap-1.5 text-rose-950">
            <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
            <span>ยอดเงินเกินยอดค้างชำระจริง!</span>
          </div>
          <div className="text-xs text-rose-800 leading-relaxed">
            {chequeWording ? (
              <>ยอดที่ระบุ <b>{baht(numericPay)} บาท</b> เกินยอดหนี้คงค้าง (<b>{baht(outstanding)} บาท</b>) อยู่ <b className="text-rose-950 font-mono font-bold underline">+{baht(overpaidAmount)} บาท</b></>
            ) : (
              <>คุณกรอกยอด <b>{baht(numericPay)} บาท</b> ซึ่งเกินยอดค้างชำระ (<b>{baht(outstanding)} บาท</b>) อยู่ <b className="text-rose-950 font-mono font-bold underline">+{baht(overpaidAmount)} บาท</b></>
            )}
          </div>
          <button
            type="button"
            onClick={() => setPayAmount(String(outstanding))}
            className={`inline-flex items-center gap-1 ${chequeWording ? 'px-2 py-0.5' : 'px-2.5 py-1'} rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs transition cursor-pointer`}
          >
            <span>ปรับเป็นยอด {baht(outstanding)} บาท พอดี</span>
          </button>
        </div>
      )}
    </div>
  )
}

/** แนบไฟล์หลักฐาน (สลิป / หน้าเช็ค / บิลเงินสด) */
function AttachmentPicker({ tone, label, emptyText, attachedFile, setAttachedFile }) {
  const t = ATTACH_TONE[tone]
  return (
    <div className="space-y-1.5 pt-1">
      <label className="font-bold text-slate-700 block text-sm flex items-center justify-between dark:text-slate-300">
        <span>{label}</span>
        <span className="text-xs text-slate-400 font-normal dark:text-slate-500">รองรับ JPG, PNG, PDF ขนาดไม่เกิน 15MB</span>
      </label>

      {attachedFile ? (
        <div className={`flex items-center justify-between p-2.5 rounded-lg bg-white border ${t.fileBox} shadow-2xs`}>
          <div className="flex items-center gap-2 min-w-0">
            <div className={`h-8 w-8 rounded-lg ${t.iconBox} flex items-center justify-center shrink-0 font-bold`}>
              <Paperclip className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm text-slate-900 truncate dark:text-slate-100">{attachedFile.name}</div>
              <div className="text-xs text-slate-500 font-mono dark:text-slate-400">{(attachedFile.size / 1024).toFixed(1)} KB</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAttachedFile(null)}
            className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer dark:text-slate-500"
            title="ลบไฟล์แนบ"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <label className={`flex items-center justify-center gap-2 p-3 rounded-lg border-2 border-dashed ${t.dropZone} bg-white transition cursor-pointer group`}>
          <Upload className={`h-4 w-4 ${t.upIcon} transition`} />
          <span className={`text-sm font-semibold ${t.dropText} transition`}>
            {emptyText}
          </span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files[0]) {
                setAttachedFile(e.target.files[0])
              }
            }}
          />
        </label>
      )}
    </div>
  )
}

/** 4. ฟอร์มตามแต่ละช่องทาง (Dynamic Channel Fields): f = ค่าและ setter ของฟอร์มจาก PaymentActionModal */
export function PaymentChannelFields({ paymentMethod, f }) {
  const amount = {
    payAmount: f.payAmount,
    setPayAmount: f.setPayAmount,
    numericPay: f.numericPay,
    outstanding: f.outstanding,
    isOverpaid: f.isOverpaid,
    overpaidAmount: f.overpaidAmount,
  }
  const attach = { attachedFile: f.attachedFile, setAttachedFile: f.setAttachedFile }

  /* ช่องทางที่ 1: เงินโอน (Transfer) */
  if (paymentMethod === 'transfer') {
    return (
      <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-3.5 space-y-3">
        <div className="font-bold text-sky-950 text-sm">
           รายละเอียดการโอนเงินผ่านบัญชีธนาคาร
        </div>

        <div>
          <label className="font-bold text-slate-700 block mb-1 text-sm dark:text-slate-300">
            เลือกบัญชีธนาคารของบริษัทที่ใช้จ่ายเงิน *
          </label>
          {!f.payAccounts.loading && f.payAccounts.banks.length === 0 ? <NoAccountsNotice /> : (
            <Select
              value={f.companyBank}
              onChange={(e) => f.setCompanyBank(e.target.value)}
              className="w-full p-2 border border-sky-300 rounded-lg bg-white text-sm font-semibold text-slate-900 dark:text-slate-100 dark:bg-slate-900"
            >
              {f.payAccounts.banks.map((b) => (
                <option key={b.code} value={b.code}>{paymentAccountLabel(b)}</option>
              ))}
            </Select>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="font-bold text-slate-700 block mb-1 text-sm dark:text-slate-300">
              วันที่โอนเงิน *
            </label>
            <input
              type="date"
              required
              value={f.payDate}
              onChange={(e) => f.setPayDate(e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-lg bg-white text-sm font-semibold dark:bg-slate-900 dark:border-slate-700"
            />
          </div>

          <AmountField label="ยอดเงินที่โอน (บาท) *" okClass="border-slate-300 text-sky-900 focus:border-sky-500" {...amount} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="font-bold text-slate-700 block mb-1 text-sm dark:text-slate-300">
              เลขที่อ้างอิงสลิปโอนเงิน / Slip Ref
            </label>
            <input
              type="text"
              placeholder="เช่น #KBANK-8890214 หรือเลขอ้างอิงสลิป"
              value={f.slipRef}
              onChange={(e) => f.setSlipRef(e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-lg bg-white text-sm font-mono dark:bg-slate-900 dark:border-slate-700"
            />
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1 text-sm dark:text-slate-300">
              ค่าธรรมเนียมการโอน (บาท)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              placeholder="0.00"
              value={f.bankFee}
              onChange={(e) => f.setBankFee(e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-lg bg-white text-sm font-mono dark:bg-slate-900 dark:border-slate-700"
            />
            <span className="text-xs text-slate-500 mt-0.5 block dark:text-slate-400">
              ระบบลงบัญชี Dr.5250-01 (ค่าธรรมเนียม) อัตโนมัติ
            </span>
          </div>
        </div>

        {/* แนบหลักฐานสลิปโอนเงิน */}
        <AttachmentPicker tone="sky" label="แนบไฟล์สลิปโอนเงิน / เอกสารหลักฐาน" emptyText="คลิกเพื่อแนบรูปสลิป หรือลากไฟล์มาวางที่นี่" {...attach} />
      </div>
    )
  }

  /* ช่องทางที่ 2: เช็ค (Cheque) */
  if (paymentMethod === 'cheque') {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-3">
        <div className="font-bold text-amber-950 text-sm">
          รายละเอียดเช็คธนาคารสั่งจ่าย (Cheque Disbursement)
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="font-bold text-slate-700 block mb-1 text-sm dark:text-slate-300">
              ชื่อผู้รับเงิน (สั่งจ่ายตามหน้าเช็ค) *
            </label>
            <input
              type="text"
              required
              value={f.chequePayeeName}
              onChange={(e) => f.setChequePayeeName(e.target.value)}
              placeholder="ระบุชื่อตามหน้าเช็ค"
              className="w-full p-2 border border-slate-300 rounded-lg bg-white text-sm font-semibold dark:bg-slate-900 dark:border-slate-700"
            />
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1 text-sm dark:text-slate-300">
              เลขที่เช็ค (Cheque No.) *
            </label>
            <input
              type="text"
              required
              placeholder="เช่น CHQ-589021"
              value={f.chequeNo}
              onChange={(e) => f.setChequeNo(e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-lg bg-white text-sm font-mono font-bold dark:bg-slate-900 dark:border-slate-700"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="font-bold text-slate-700 block mb-1 text-sm dark:text-slate-300">
              ธนาคารเจ้าของเช็ค (ตัดกระแสรายวันบริษัท) *
            </label>
            {!f.payAccounts.loading && f.payAccounts.banks.length === 0 ? <NoAccountsNotice /> : (
              <Select
                value={f.chequeBank}
                onChange={(e) => f.setChequeBank(e.target.value)}
                className="w-full p-2 border border-slate-300 rounded-lg bg-white text-sm font-semibold dark:bg-slate-900 dark:border-slate-700"
              >
                {f.payAccounts.banks.map((b) => (
                  <option key={b.code} value={b.code}>{paymentAccountLabel(b)}</option>
                ))}
              </Select>
            )}
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1 text-sm dark:text-slate-300">
              วันที่สั่งจ่ายบนเช็ค (Cheque Date) *
            </label>
            <input
              type="date"
              required
              value={f.chequeDate}
              onChange={(e) => f.setChequeDate(e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-lg bg-white text-sm font-semibold dark:bg-slate-900 dark:border-slate-700"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <AmountField label="ยอดเงินตามหน้าเช็ค (บาท) *" okClass="border-slate-300 text-amber-950 focus:border-amber-500" chequeWording {...amount} />

          <div>
            <label className="font-bold text-slate-700 block mb-1 text-sm dark:text-slate-300">
              บันทึกอ้างอิงหน้าเช็ค / หมายเหตุ
            </label>
            <input
              type="text"
              placeholder="เช่น เช็คขีดคร่อม A/C PAYEE ONLY"
              value={f.chequeAttachmentNote}
              onChange={(e) => f.setChequeAttachmentNote(e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-lg bg-white text-sm dark:bg-slate-900 dark:border-slate-700"
            />
          </div>
        </div>

        {/* แนบรูปหน้าเช็ค / สลิปเช็ค */}
        <AttachmentPicker tone="amber" label="แนบไฟล์ภาพถ่ายหน้าเช็ค / ใบรับเช็ค" emptyText="คลิกเพื่อแนบรูปหน้าเช็ค หรือลากไฟล์มาวางที่นี่" {...attach} />
      </div>
    )
  }

  /* ช่องทางที่ 3: เงินสด (Cash) */
  if (paymentMethod === 'cash') {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 space-y-3">
        <div className="font-bold text-emerald-950 text-sm">
           รายละเอียดการจ่ายด้วยเงินสด (Cash Payment)
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="font-bold text-slate-700 block mb-1 text-sm dark:text-slate-300">
              แหล่งเงินสดที่ใช้จ่าย (Cash Source) *
            </label>
            {!f.payAccounts.loading && f.payAccounts.cash.length === 0 ? <NoAccountsNotice /> : (
              <Select
                value={f.cashSource}
                onChange={(e) => f.setCashSource(e.target.value)}
                className="w-full p-2 border border-emerald-300 rounded-lg bg-white text-sm font-semibold dark:bg-slate-900"
              >
                {f.payAccounts.cash.map((c) => (
                  <option key={c.code} value={c.code}>{paymentAccountLabel(c)}</option>
                ))}
              </Select>
            )}
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1 text-sm dark:text-slate-300">
              วันที่จ่ายเงินสด *
            </label>
            <input
              type="date"
              required
              value={f.payDate}
              onChange={(e) => f.setPayDate(e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-lg bg-white text-sm font-semibold dark:bg-slate-900 dark:border-slate-700"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <AmountField label="ยอดเงินสดที่จ่าย (บาท) *" okClass="border-slate-300 text-emerald-950 focus:border-emerald-500" {...amount} />

          <div>
            <label className="font-bold text-slate-700 block mb-1 text-sm dark:text-slate-300">
              เลขที่ใบสำคัญจ่ายเงินสด (Receipt Voucher No.)
            </label>
            <input
              type="text"
              placeholder="เช่น RV-2026-0042 / บิลเงินสดหน้างาน"
              value={f.cashVoucherNo}
              onChange={(e) => f.setCashVoucherNo(e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-lg bg-white text-sm font-mono dark:bg-slate-900 dark:border-slate-700"
            />
          </div>
        </div>

        {/* แนบใบสำคัญจ่าย / บิลเงินสด */}
        <AttachmentPicker tone="emerald" label="แนบไฟล์ภาพบิลเงินสด / ใบสำคัญรับเงิน" emptyText="คลิกเพื่อแนบรูปบิลเงินสด หรือลากไฟล์มาวางที่นี่" {...attach} />
      </div>
    )
  }

  return null
}
