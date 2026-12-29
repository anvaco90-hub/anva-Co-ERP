import { leaveTypeMeta } from './leaveTypes'

/** ช่องของการลา 1 ประเภท: มี balance = วันคงเหลือของพนักงาน, ไม่มี = กติกา (สิทธิ์ต่อปี และเกินแล้วเป็นอย่างไร) */
export default function LeaveTypeCard({ type, balance }) {
  const { icon: Icon, ruleIcon: RuleIcon, label, tone, card, chip, limit, rule } = leaveTypeMeta(type)
  return (
    <div className={`flex min-w-0 flex-col gap-2 rounded-xl border p-3 ${card}`}>
      <div className="flex min-h-8 items-center gap-2">
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${chip}`}><Icon className="h-4 w-4" aria-hidden="true" /></span>
        <span className={`text-sm font-bold leading-tight ${tone}`}>{label}</span>
      </div>
      <p className="text-xl font-bold leading-none tabular-nums text-slate-900">
        {balance && <span className="mr-1 text-xs font-medium text-slate-600">เหลือ</span>}
        {balance ? `${balance.remaining} วัน` : limit}
        {!balance && <span className="ml-1 text-xs font-medium text-slate-600">ต่อปี</span>}
      </p>
      <p className="mt-auto flex items-start gap-1.5 text-xs font-medium text-slate-700">
        {balance ? `ใช้แล้ว ${balance.used} จาก ${balance.quota} วัน` : <><RuleIcon className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />{rule}</>}
      </p>
    </div>
  )
}
