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
      <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 px-2 py-0.5 rounded-md border border-rose-200 dark:border-rose-800">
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
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs font-bold border whitespace-nowrap ${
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
                <span className="font-mono text-[11px]">{st.num}</span>
              )}
              <span>{st.label}</span>
            </span>
            {idx < steps.length - 1 && (
              <ArrowRight className="h-2.5 w-2.5 text-slate-300 dark:text-slate-600 shrink-0" />
            )}
          </div>
        ))}
      </div>
      <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
        {flow.currentStepLabel}
      </div>
    </div>
  )
}

const STAGE_TONE = {
  cancelled: 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300',
  done: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
  po: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  receive: 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300',
}
const SEGMENT = {
  done: 'bg-emerald-500',
  active: 'bg-amber-400',
  pending: 'bg-slate-200 dark:bg-slate-700',
}

/**
 * ช่องสถานะในตาราง PR/PO: ป้ายบอกขั้นตอนปัจจุบัน (สีตามขั้น) + แถบ 4 ช่องบอกความคืบหน้า
 * ใช้แทนป้ายสถานะทั่วไป + ข้อความขั้นตอนซ้ำกัน
 */
export function FlowStatusCell({ flow }) {
  if (!flow) return null
  const tone = flow.isCancelled ? 'cancelled' : flow.isComplete ? 'done' : flow.currentStep >= 3 ? 'receive' : 'po'
  const label = String(flow.currentStepLabel || '').replace(/^ขั้นที่\s*\d+\/\d+\s*·\s*/, '')
  return (
    <div className="inline-flex flex-col items-center gap-1" title={flow.currentStepLabel}>
      <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${STAGE_TONE[tone]}`}>
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
        {label}
      </span>
      {!flow.isCancelled && (
        <span className="flex items-center gap-1.5" aria-label={`ขั้นที่ ${flow.currentStep} จาก 4`}>
          <span className="flex gap-0.5" aria-hidden="true">
            {['s1', 's2', 's3', 's4'].map((k) => (
              <span key={k} className={`h-1.5 w-4 rounded-full ${SEGMENT[flow.stepStates?.[k]] || SEGMENT.pending}`} />
            ))}
          </span>
          <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{flow.currentStep}/4</span>
        </span>
      )}
    </div>
  )
}
