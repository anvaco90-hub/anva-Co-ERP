import { Printer } from 'lucide-react'
import Button from '../../components/common/Button'
import StatusBadge from '../../components/common/StatusBadge'
import { rowClick } from '../../lib/rowClick'
import { baht } from '../../lib/projects'
import { formatThaiDate } from '../../lib/accounting'
import { payPeriodLabel } from '../../lib/payrollReport'
import { DataTable, th, td, strong, muted } from './hrTable'

const num = (v) => Number(v) || 0

// คอลัมน์ยอดของแต่ละประเภท: [หัวตาราง, ค่าที่แสดง]
const KINDS = {
  salary: {
    title: 'ประวัติเงินเดือน',
    totalLabel: 'โอนสุทธิรวม',
    empty: 'ยังไม่มีประวัติจ่ายเงินเดือน',
    cols: [
      ['ค่าจ้าง', (p) => baht(p.base_salary)],
      ['เบี้ยขยัน + คอมฯ', (p) => baht(num(p.diligence_bonus) + num(p.commission))],
      ['หัก', (p) => baht(num(p.gross_pay) - num(p.net_pay))],
      ['โอนสุทธิ', (p) => baht(p.net_pay)],
    ],
  },
  ot: {
    title: 'OT ที่จ่ายแล้ว',
    totalLabel: 'ค่า OT รวม',
    empty: 'ยังไม่มีประวัติจ่าย OT',
    cols: [
      ['ชั่วโมง', (p) => num(p.ot_hours)],
      ['ชั่วโมงละ', (p) => baht(p.ot_rate)],
      ['ค่า OT ก่อนหัก', (p) => baht(p.ot_amount)],
    ],
  },
  bonus: {
    title: 'ประวัติโบนัส',
    totalLabel: 'โบนัสก่อนหักรวม',
    empty: 'ยังไม่มีประวัติจ่ายโบนัส',
    cols: [
      ['โบนัส', (p) => baht(p.bonus)],
      ['ภาษี', (p) => baht(p.wht_amount)],
      ['โอนสุทธิ', (p) => baht(p.net_pay)],
    ],
  },
}

const OT_STATUS = {
  approved: { group: 'success', label: 'อนุมัติแล้ว' },
  rejected: { group: 'danger', label: 'ไม่อนุมัติ' },
}

/** ประวัติการจ่ายของพนักงาน 1 คน ทีละประเภท คลิกแถวเพื่อเปิดสลิป */
export default function EmployeePayHistory({ kind, rows, total, ready, attendance, empId, onOpenPayslip }) {
  const { title, totalLabel, empty, cols } = KINDS[kind]
  const otDays = kind === 'ot'
    ? attendance.filter((a) => a.emp_id === empId && (num(a.ot_hours) > 0 || a.ot_status === 'rejected'))
    : []

  return (
    <>
      {ready ? (
        <DataTable
          title={title}
          action={<span className="text-sm tabular-nums">{totalLabel} <strong className="text-emerald-700">{baht(total)}</strong> บาท</span>}
          head={[th('งวด'), th('วันที่จ่าย'), ...cols.map(([label]) => th(label, 'right')), th('สลิป', 'center')]}
          rows={rows}
          empty={empty}
          renderRow={(p) => {
            const cancelled = p.status === 'cancelled'
            return (
              <tr
                key={p.id}
                {...rowClick(!cancelled && (() => onOpenPayslip(p)))}
                className={cancelled ? 'text-slate-400' : 'cursor-pointer hover:bg-slate-50'}
                title={cancelled ? `ยกเลิกแล้ว: ${p.cancel_reason || ''}` : 'คลิกเพื่อดูสลิป'}
              >
                <td className={td()}>
                  <div className={cancelled ? '' : strong}>{payPeriodLabel(p.pay_period_start, p.pay_period_end) || '-'}</div>
                  <div className="font-mono text-xs">{p.run_code}</div>
                  {kind === 'salary' && num(p.ot_amount) > 0 && <div className="text-xs">ยอดโอนรวม OT {baht(p.ot_amount)}</div>}
                </td>
                <td className={`${td()} whitespace-nowrap`}>{formatThaiDate(p.pay_date)}</td>
                {cols.map(([label, of]) => <td key={label} className={td('right')}>{of(p)}</td>)}
                <td className={td('center')}>
                  {cancelled
                    ? <StatusBadge group="danger" label="ยกเลิกแล้ว" />
                    : <Button variant="icon" size="sm" aria-label={`ดูสลิป ${p.run_code}`} onClick={() => onOpenPayslip(p)}><Printer className="h-4 w-4" /></Button>}
                </td>
              </tr>
            )
          }}
        />
      ) : (
        <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 font-semibold text-amber-800">
          ประวัติการจ่ายยังโหลดไม่สำเร็จ ปิดหน้าต่างนี้แล้วกด &ldquo;ลองใหม่&rdquo; ที่แถบด้านบน
        </p>
      )}

      {kind === 'ot' && (
        <DataTable
          title={`OT รายวันจากการลงเวลา (${otDays.length})`}
          head={[th('วันที่ทำ'), th('ชั่วโมง', 'right'), th('สถานะ', 'center')]}
          rows={otDays}
          empty="ยังไม่มี OT จากการลงเวลา"
          renderRow={(a) => {
            const st = OT_STATUS[a.ot_status] || { group: 'warning', label: 'รออนุมัติ' }
            return (
              <tr key={a.id}>
                <td className={td()}>{formatThaiDate(a.work_date)}</td>
                <td className={td('right')}>{num(a.ot_hours) || <span className={muted}>-</span>}</td>
                <td className={td('center')}><StatusBadge group={st.group} label={st.label} /></td>
              </tr>
            )
          }}
        />
      )}
    </>
  )
}
