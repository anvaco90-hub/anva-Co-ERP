import { baht } from '../../lib/projects'
import Select from '../common/Select'
import WarningLine from '../common/WarningLine'
import { whtFormWarning } from '../../lib/contactsUtils'

/** กล่องสรุปสิทธิ์ทางบัญชี & หัก ณ ที่จ่าย (สำหรับ PO) */
export default function PoAccountingSummary({ accountingPlan, codes, whtFormOverride, setWhtFormOverride, vendorTaxId = '' }) {
  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 space-y-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-bold text-indigo-950">
          การลงบัญชีอัตโนมัติ:
        </span>
        <span
          className={`text-xs font-bold ${
            accountingPlan.isPreReceiptDeposit
              ? 'text-amber-900'
              : 'text-emerald-900'
          }`}
        >
          {accountingPlan.isPreReceiptDeposit
            ? `ยังไม่ได้รับของ (RI) → Dr. ${codes.advance_deposit} เงินมัดจำจ่ายล่วงหน้า`
            : accountingPlan.depositToClear > 0
            ? `รับของแล้ว → Dr. ${codes.ap_trade} เจ้าหนี้ + ล้างมัดจำ ${baht(accountingPlan.depositToClear)} บ.`
            : `รับของแล้ว → Dr. ${codes.ap_trade} ตัดยอดเจ้าหนี้การค้า`}
        </span>
      </div>

      {accountingPlan.whtRate > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-indigo-200/80">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-purple-900">
              หัก ณ ที่จ่าย ({accountingPlan.whtRate}%):
            </span>
            <Select
              value={whtFormOverride || accountingPlan.whtTaxType}
              onChange={(e) => setWhtFormOverride(e.target.value)}
              className="rounded border border-purple-300 bg-white px-2 py-0.5 text-xs font-bold text-purple-900"
            >
              <option value="WHT_53">ภ.ง.ด. 53 (นิติบุคคล)</option>
              <option value="WHT_3">ภ.ง.ด. 3 (บุคคลธรรมดา)</option>
            </Select>
          </div>
          <div className="font-mono text-xs text-purple-900">
            ฐานภาษี <b>{baht(accountingPlan.whtBaseForThisPayment)}</b> บ. · ภาษีหัก{' '}
            <b className="text-purple-950 underline">{baht(accountingPlan.whtForThisPayment)}</b> บ.
          </div>
          <WarningLine className="w-full" text={whtFormWarning(whtFormOverride || accountingPlan.whtTaxType, vendorTaxId)} />
        </div>
      )}
    </div>
  )
}
