import { Check, XCircle, ArrowRight } from 'lucide-react'
import { computeProcurementFlow } from '../../lib/purchasingFlow'

export { computeProcurementFlow }

/**
 * แถบ Stepper ขนาดกะทัดรัดสำหรับใช้ในตาราง/การ์ดของหน้า PurchasingHub
 */
export function CompactProcurementSteps({ flow }) {
  if (!flow) return null
  if (flow.isCancelled) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 px-2 py-0.5 rounded-full border border-rose-200 dark:border-rose-800">
        <XCircle className="h-3 w-3 shrink-0" />
        <span>ยกเลิกเอกสาร</span>
      </span>
    )
  }

  const steps = [
    { key: 's1', num: 1, label: 'PR', state: flow.stepStates.s1 },
    { key: 's2', num: 2, label: 'PO', state: flow.stepStates.s2 },
    { key: 's3', num: 3, label: 'รับของ', state: flow.stepStates.s3 },
    { key: 's4', num: 4, label: 'ปิดงานจัดซื้อ', state: flow.stepStates.s4 },
  ]

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1 flex-wrap">
        {steps.map((st, idx) => (
          <div key={st.key} className="flex items-center gap-1">
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold border whitespace-nowrap ${
                st.state === 'done'
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  : st.state === 'active'
                  ? 'bg-amber-100 dark:bg-amber-950/80 text-amber-900 dark:text-amber-300 border-amber-300 dark:border-amber-700 ring-1 ring-amber-400/30'
                  : 'bg-slate-50 dark:bg-slate-800/60 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-700'
              }`}
            >
              {st.state === 'done' ? (
                <Check className="h-2.5 w-2.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <span className="font-mono text-[9px]">{st.num}</span>
              )}
              <span>{st.label}</span>
            </span>
            {idx < steps.length - 1 && (
              <ArrowRight className="h-2.5 w-2.5 text-slate-300 dark:text-slate-600 shrink-0" />
            )}
          </div>
        ))}
      </div>
      <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
        {flow.currentStepLabel}
      </div>
    </div>
  )
}
