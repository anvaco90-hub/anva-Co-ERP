import { Percent, DollarSign, ArrowRight } from 'lucide-react'
import { baht } from '../../lib/projects'

/** 1. ตัวเลือกขั้นตอนการจ่ายเงิน (Payment Stage - รองรับจ่ายมัดจำ แบ่งจ่ายหลายงวด และปิดยอด) */
export default function PaymentStagePanel({
  paymentStage,
  setPaymentStage,
  onSelectStage,
  payAmount,
  setPayAmount,
  numericPay,
  outstanding,
  remainingAfter,
  totalAmount,
  alreadyPaid,
  hasUnpaidDeposit,
  unpaidDepositRemaining,
  depositPercent,
  depositInputMode,
  setDepositInputMode,
  onDepositPercentChange,
  onDepositBahtChange,
  onQuickPercent,
  accountingPlan,
  codes,
}) {
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <label className="font-bold text-amber-950 block text-sm">
          รูปแบบการจ่ายเงิน (Payment Stage) *
        </label>
        {remainingAfter > 0.05 && numericPay > 0 && (
          <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-amber-200/80 text-amber-950">
            แบ่งจ่าย · จะเหลือค้าง {baht(remainingAfter)} บ.
          </span>
        )}
      </div>
      <div className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => {
            setPaymentStage('deposit')
            const pct = Number(depositPercent) || 30
            const calcDep = Math.round((Number(totalAmount) * (pct / 100)) * 100) / 100
            setPayAmount(String(Math.min(calcDep, outstanding)))
          }}
          className={`p-2 rounded-lg text-center transition border cursor-pointer ${
            paymentStage === 'deposit'
              ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-sm font-semibold'
              : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-100/50 dark:text-slate-300 dark:bg-slate-900'
          }`}
        >
          <div className="text-xs font-bold">1. จ่ายมัดจำ (Deposit)</div>
          <div className="font-mono text-sm mt-0.5">
            {hasUnpaidDeposit ? `${baht(unpaidDepositRemaining)} บ.` : `${depositPercent}% หรือระบุยอด`}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setPaymentStage('installment')
            if (!numericPay || numericPay >= outstanding) {
              setPayAmount(String(Math.round((outstanding / 2) * 100) / 100))
            }
          }}
          className={`p-2 rounded-lg text-center transition border cursor-pointer ${
            paymentStage === 'installment'
              ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-sm font-semibold'
              : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-100/50 dark:text-slate-300 dark:bg-slate-900'
          }`}
        >
          <div className="text-xs font-bold">2. แบ่งจ่ายตามงวด</div>
          <div className="font-mono text-sm mt-0.5">
            {remainingAfter > 0.05 && paymentStage === 'installment' ? `${baht(numericPay)} บ.` : 'ระบุยอดงวด'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onSelectStage(Number(alreadyPaid) > 0 ? 'remaining' : 'full')}
          className={`p-2 rounded-lg text-center transition border cursor-pointer ${
            paymentStage === 'full' || paymentStage === 'remaining'
              ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-sm font-semibold'
              : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-100/50 dark:text-slate-300 dark:bg-slate-900'
          }`}
        >
          <div className="text-xs font-bold">
            {Number(alreadyPaid) > 0 ? '3. จ่ายปิดยอดคงเหลือ' : '3. จ่ายเต็มจำนวน'}
          </div>
          <div className="font-mono text-sm mt-0.5">{baht(outstanding)} บ.</div>
        </button>
      </div>

      {/* เมื่อเลือก "จ่ายมัดจำ (Deposit)" -> แสดงเครื่องคิดเลขมัดจำคำนวณ % หรือ ระบุจำนวนเงิน */}
      {paymentStage === 'deposit' && (
        <div className="p-3 bg-amber-100/60 rounded-xl border border-amber-300 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-bold text-amber-950 text-sm">
              <Percent className="h-4 w-4 text-amber-800" />
              <span>คำนวณยอดเงินมัดจำ (Deposit Calculator)</span>
            </div>
            <div className="flex items-center bg-white rounded-lg p-0.5 border border-amber-300 text-xs dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setDepositInputMode('percent')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                  depositInputMode === 'percent'
                    ? 'bg-[var(--primary)] text-white shadow-2xs'
                    : 'text-amber-900 hover:bg-amber-100'
                }`}
              >
                คำนวณเป็น %
              </button>
              <button
                type="button"
                onClick={() => setDepositInputMode('baht')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                  depositInputMode === 'baht'
                    ? 'bg-[var(--primary)] text-white shadow-2xs'
                    : 'text-amber-900 hover:bg-amber-100'
                }`}
              >
                ระบุเป็นจำนวนเงิน (บาท)
              </button>
            </div>
          </div>

          {depositInputMode === 'percent' ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <label className="text-sm font-bold text-amber-950 shrink-0">สัดส่วนมัดจำ (%):</label>
                <div className="relative flex-1">
                  <input
                    type="number"
                    min="1"
                    max="100"
                    step="1"
                    value={depositPercent}
                    onChange={(e) => onDepositPercentChange(e.target.value)}
                    className="w-full p-2 border border-amber-300 rounded-lg bg-white text-sm font-mono font-bold text-amber-950 pr-8 dark:bg-slate-900"
                  />
                  <span className="absolute right-3 top-2 text-sm font-bold text-amber-600">%</span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-xs text-amber-800 font-semibold">เลือกด่วน:</span>
                {[10, 20, 30, 50].map((p) => {
                  const quickVal = Math.round((Number(totalAmount) * (p / 100)) * 100) / 100
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => onQuickPercent(p)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                        Number(depositPercent) === p
                          ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-2xs'
                          : 'bg-white text-amber-900 border-amber-200 hover:bg-amber-100 dark:bg-slate-900'
                      }`}
                    >
                      {p}% ({baht(quickVal)} บ.)
                    </button>
                  )
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-1">
              <label className="text-sm font-bold text-amber-950 block">จำนวนเงินมัดจำ (บาท):</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max={outstanding}
                value={payAmount}
                onChange={(e) => onDepositBahtChange(e.target.value)}
                className="w-full p-2 border border-amber-300 rounded-lg bg-white text-sm font-mono font-bold text-amber-950 dark:bg-slate-900"
              />
            </div>
          )}

          {/* สรุปยอดมัดจำ vs คงเหลือ */}
          <div className="grid grid-cols-2 gap-2 text-sm pt-2 border-t border-amber-200">
            <div className="p-2 rounded-lg bg-white border border-amber-200 dark:bg-slate-900">
              <span className="text-xs text-slate-500 block dark:text-slate-400">ยอดมัดจำที่ต้องชำระงวดนี้:</span>
              <span className="text-sm font-mono font-black text-amber-900">{baht(numericPay)} บาท</span>
              <span className="text-xs text-amber-700 block mt-0.5">({depositPercent}% ของยอดรวม {baht(totalAmount)} บ.)</span>
            </div>
            <div className="p-2 rounded-lg bg-white border border-amber-200 dark:bg-slate-900">
              <span className="text-xs text-slate-500 block dark:text-slate-400">ยอดคงเหลือชำระงวดถัดไป:</span>
              <span className="text-sm font-mono font-black text-slate-800 dark:text-slate-200">{baht(remainingAfter)} บาท</span>
              <span className="text-xs text-slate-500 block mt-0.5 dark:text-slate-400">({Math.max(0, 100 - Number(depositPercent))}% รอชำระเมื่องานเสร็จ/รับของ)</span>
            </div>
          </div>
          <div className="text-xs text-amber-900 bg-amber-200/50 p-2 rounded-lg flex items-center gap-1.5">
            <ArrowRight className="h-3.5 w-3.5 text-amber-700 shrink-0" />
            <span><b>ส่งไปยังระบบบัญชี:</b> ลงบัญชีเดบิต Dr. {codes.advance_deposit} (เงินมัดจำจ่ายล่วงหน้า) เพื่อรอเคลียร์ล้างยอดเมื่อรับของ/ได้รับใบแจ้งหนี้</span>
          </div>
        </div>
      )}

      {/* เมื่อไม่ใช่จ่ายมัดจำ (เป็นจ่ายงวด หรือ จ่ายเต็มจำนวน) */}
      {paymentStage !== 'deposit' && (
        <div className="p-3 bg-sky-50/70 rounded-xl border border-sky-200 space-y-2 text-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-bold text-sky-950">
              <DollarSign className="h-4 w-4 text-sky-700" />
              <span>สรุปยอดชำระ & วงเงินทางบัญชี</span>
            </div>
            <span className="text-xs px-2 py-0.5 rounded-md bg-sky-100 text-sky-800 font-bold border border-sky-300">
              {remainingAfter <= 0.05 ? 'จ่ายเต็มจำนวน / ปิดยอด' : 'แบ่งจ่ายตามงวด'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2 rounded-lg bg-white border border-sky-200 dark:bg-slate-900">
              <span className="text-xs text-slate-500 block dark:text-slate-400">ยอดที่ต้องการชำระงวดนี้:</span>
              <span className="text-sm font-mono font-black text-sky-950">{baht(numericPay)} บาท</span>
            </div>
            <div className="p-2 rounded-lg bg-white border border-sky-200 dark:bg-slate-900">
              <span className="text-xs text-slate-500 block dark:text-slate-400">ยอดคงเหลือหลังการชำระ:</span>
              <span className={`text-sm font-mono font-black ${remainingAfter <= 0.05 ? 'text-emerald-700' : 'text-amber-800'}`}>
                {baht(remainingAfter)} บาท
              </span>
            </div>
          </div>
          <div className="text-xs text-sky-900 bg-sky-100/60 p-2 rounded-lg flex items-center gap-1.5">
            <ArrowRight className="h-3.5 w-3.5 text-sky-700 shrink-0" />
            <span><b>ส่งไปยังระบบบัญชี:</b> ลงบัญชีเดบิต Dr. {accountingPlan.isPreReceiptDeposit
              ? `${codes.advance_deposit} (เงินมัดจำจ่ายล่วงหน้า ยังไม่ได้รับของ)`
              : `${codes.ap_trade} (ตัดยอดเจ้าหนี้การค้า)`} {accountingPlan.depositToClear > 0 ? `+ ล้างมัดจำ ${baht(accountingPlan.depositToClear)} บ.` : ''}</span>
          </div>
        </div>
      )}
    </div>
  )
}
