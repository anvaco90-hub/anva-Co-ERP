import { useState } from 'react'
import { ArrowDownToLine, ArrowLeftRight, Ban, Pencil, Printer, RotateCcw } from 'lucide-react'
import { formatThaiDate } from '../../lib/accounting'
import { promptDialog } from '../../lib/confirmDialog'
import { localToday } from '../../lib/dates'
import { baht } from '../../lib/projects'
import { rpcErrorText } from '../../lib/rpcErrors'
import { formatIntQty } from '../../lib/store'
import { LOAN_DIRECTION, cancelLoan, cancelLoanReturn, loanAction, loanNextStep, loanRent, receiveLoan, saveLoanReturn, updateLoanReturn } from '../../lib/stockLoans'
import { toast } from '../../lib/toast'
import Button from '../../components/common/Button'
import DetailModal from '../../components/common/DetailModal'
import InlineNote from '../../components/common/InlineNote'
import { DetailSplit } from '../../components/common/DetailSplit'
import RowActionMenu from '../../components/common/RowActionMenu'
import { FieldError } from '../../components/FieldError'
import LoanStatus from './LoanStatus'

/** Record a return or a loss (`entry` null), or correct one return (`entry`). `page` = inside a step card: no frame of its own, normal-size buttons. */
export function ReturnForm({ loan, kind, entry = null, page = false, onCancel, onDone }) {
  const [date, setDate] = useState(entry?.return_date || localToday())
  const [notes, setNotes] = useState(entry?.notes || '')
  const rows = entry
    ? loan.lines.filter((l) => l.id === entry.loan_item_id).map((l) => ({ ...l, owed: l.owed + Number(entry.quantity) }))
    : loan.lines.filter((l) => l.owed > 0)
  const [qty, setQty] = useState(() => Object.fromEntries(rows.map((l) => [l.item_id, entry ? String(Number(entry.quantity)) : ''])))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lost = kind === 'lost'

  const save = async () => {
    const items = rows.filter((l) => Number(qty[l.item_id]) > 0).map((l) => ({ item_id: l.item_id, quantity: qty[l.item_id] }))
    if (!items.length) return setError('กรุณาใส่จำนวนอย่างน้อย 1 รายการ')
    if (rows.some((l) => Number(qty[l.item_id]) > l.owed)) return setError('จำนวนเกินยอดที่ค้าง')
    if (lost && !notes.trim()) return setError('กรุณาระบุเหตุผลที่ไม่ได้ของคืน')
    setError('')
    setBusy(true)
    const { error: err } = entry
      ? await updateLoanReturn(entry.id, { quantity: Number(items[0].quantity), date, notes })
      : await saveLoanReturn(loan.id, { kind, date, notes, items })
    setBusy(false)
    if (err) return setError(rpcErrorText(err))
    toast('บันทึกแล้ว', 'success')
    onDone()
  }

  return (
    <div className={page ? 'space-y-3' : 'space-y-2 rounded-xl border border-[var(--primary)] p-3'}>
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-bold text-slate-900 dark:text-slate-100">{entry ? 'แก้ไขรายการคืน' : lost ? 'ปิดยอดที่ไม่ได้คืน' : loan.direction === 'in' ? 'คืนของให้เขา' : 'รับของคืน'}</h4>
        {!entry && <Button size="sm" variant={page ? 'secondary' : 'ghost'} onClick={() => setQty(Object.fromEntries(rows.map((l) => [l.item_id, String(l.owed)])))}>ใส่ยอดค้างทั้งหมด</Button>}
      </div>
      {rows.map((l) => (
        <label key={l.id} className="flex items-center justify-between gap-3">
          <span className="min-w-0 truncate" title={l.inventory_items?.item_name}>{l.inventory_items?.item_name} <span className="text-slate-500 dark:text-slate-400">(ค้าง {formatIntQty(l.owed)} {l.inventory_items?.unit})</span></span>
          <input type="number" min="0" step="1" max={l.owed} className="erp-field w-28 shrink-0 text-right font-mono" value={qty[l.item_id]}
            onChange={(e) => setQty({ ...qty, [l.item_id]: e.target.value === '' ? '' : String(Math.floor(Number(e.target.value))) })} />
        </label>
      ))}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[10rem_1fr]">
        <input type="date" aria-label="วันที่คืน" className="erp-field w-full" min={loan.received_date || loan.loan_date} max={localToday()} value={date} onChange={(e) => setDate(e.target.value)} />
        {/* The reason for a loss is required, so it is never folded. */}
        {lost
          ? <input className="erp-field w-full" aria-label="หมายเหตุการคืน" placeholder="เหตุผลที่ไม่ได้ของคืน *" value={notes} onChange={(e) => setNotes(e.target.value)} />
          : <InlineNote ariaLabel="หมายเหตุการคืน" value={notes} onChange={setNotes} />}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div className="mr-auto" role="alert"><FieldError error={error} /></div>
        <Button size={page ? 'md' : 'sm'} variant="secondary" onClick={onCancel} disabled={busy}>{page ? 'ยกเลิก' : 'ไม่บันทึก'}</Button>
        <Button size={page ? 'md' : 'sm'} onClick={save} loading={busy}>{page ? 'บันทึกการคืน' : 'บันทึก'}</Button>
      </div>
    </div>
  )
}

/** The borrowed goods arrived: the whole loan enters the stock. */
function ReceiveForm({ loan, onCancel, onDone }) {
  const [date, setDate] = useState(localToday())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const save = async () => {
    if (!date) return setError('กรุณาระบุวันที่รับของ')
    setError('')
    setBusy(true)
    const { error: err } = await receiveLoan(loan.id, date)
    setBusy(false)
    if (err) return setError(rpcErrorText(err))
    toast('รับของแล้ว สต็อกเพิ่มแล้ว', 'success')
    onDone()
  }

  return (
    <div className="space-y-2 rounded-xl border border-[var(--primary)] p-3">
      <h4 className="font-bold text-slate-900 dark:text-slate-100">รับของที่ยืมมา</h4>
      <p className="text-slate-600 dark:text-slate-300">สต็อกจะเพิ่มตามจำนวนในใบ ถ้าได้ของไม่ตรงจำนวน ให้แก้ไขใบก่อน</p>
      <input type="date" aria-label="วันที่รับของ" className="erp-field w-40" min={loan.loan_date} max={localToday()} value={date} onChange={(e) => setDate(e.target.value)} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div className="mr-auto" role="alert"><FieldError error={error} /></div>
        <Button size="sm" variant="secondary" onClick={onCancel} disabled={busy}>ไม่บันทึก</Button>
        <Button size="sm" onClick={save} loading={busy}>ยืนยันรับของ</Button>
      </div>
    </div>
  )
}

/** `loan` = a loanView row. `startForm` = open with this form ('receive' or 'return'). onChanged reloads the list; the window stays open. */
export default function LoanDetailModal({ loan, startForm = null, canEdit, onClose, onEdit, onPrint, onChanged }) {
  const [form, setForm] = useState(startForm && { kind: startForm }) // { kind, entry }
  const live = loan.status !== 'cancelled'
  const action = loanAction(loan)
  const rent = loanRent(loan, localToday())
  const lineOf = (id) => loan.stock_loan_items.find((l) => l.id === id)
  const returns = [...(loan.stock_loan_returns || [])].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))

  const cancel = async (message, run) => {
    const reason = await promptDialog(message, { title: 'ยืนยันการยกเลิก', confirmLabel: 'ยกเลิกรายการ', cancelLabel: 'ไม่ยกเลิก', danger: true, placeholder: 'เหตุผล' })
    if (reason === null) return
    if (!reason.trim()) return toast('กรุณาระบุเหตุผล', 'error')
    const { error } = await run(reason.trim())
    if (error) return toast(rpcErrorText(error), 'error')
    toast('ยกเลิกแล้ว สต็อกปรับกลับให้แล้ว', 'success')
    onChanged()
  }

  return (
    <DetailModal
      icon={ArrowLeftRight}
      kind={`ใบ${LOAN_DIRECTION[loan.direction]}`}
      no={loan.loan_no}
      status={<LoanStatus loan={loan} />}
      onClose={onClose}
      actions={!form && (
        <>
          <Button variant="ghost" icon={<Printer className="h-4 w-4" />} onClick={() => onPrint(loan)}>{live ? 'พิมพ์ / ลงนาม' : 'พิมพ์'}</Button>
          {canEdit && live && <>
          <Button variant="ghost" icon={<Ban className="h-4 w-4" />} disabled={loan.returned + loan.lost > 0} tooltip={loan.returned + loan.lost > 0 ? 'ต้องยกเลิกรายการคืนก่อน' : ''}
            onClick={() => cancel(`ยกเลิก ${loan.loan_no} และปรับสต็อกกลับ?`, (r) => cancelLoan(loan.id, r))}>ยกเลิกใบ</Button>
          <Button variant="secondary" icon={<Pencil className="h-4 w-4" />} onClick={() => onEdit(loan)}>แก้ไข</Button>
          {loan.owed > 0 && loan.direction === 'out' && <Button variant="secondary" onClick={() => setForm({ kind: 'lost' })}>ไม่ได้คืน</Button>}
          {action && <Button icon={action.kind === 'receive' ? <ArrowDownToLine className="h-4 w-4" /> : <RotateCcw className="h-4 w-4" />} onClick={() => setForm({ kind: action.kind })}>{action.label}</Button>}
          </>}
        </>
      )}
    >
      <p className="rounded-xl bg-[var(--primary-soft)] px-3 py-2 font-semibold text-slate-900 dark:text-slate-100">{loanNextStep(loan)}</p>

      {form?.kind === 'receive' && <ReceiveForm loan={loan} onCancel={() => setForm(null)} onDone={() => { setForm(null); onChanged() }} />}
      {form && form.kind !== 'receive' && <ReturnForm key={form.entry?.id || form.kind} loan={loan} kind={form.kind} entry={form.entry} onCancel={() => setForm(null)} onDone={() => { setForm(null); onChanged() }} />}

      {loan.shortage > 0 && (
        <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          ต้องตรวจนับ: ตอนแก้ไขใบนี้ สต็อกเหลือไม่พอให้ปรับ {loan.shortLines.map((l) => `${l.inventory_items?.item_name} ขาด ${formatIntQty(l.shortage)}`).join(', ')}
        </p>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
        <table className="w-full text-sm">
          <thead className="erp-thead"><tr>
            <th className="px-3 py-2 text-left">วัสดุ</th><th className="px-3 py-2 text-right">จำนวน</th><th className="px-3 py-2 text-right">คืนแล้ว</th><th className="px-3 py-2 text-right">ค้าง</th>
            {rent.hasRate && <><th className="px-3 py-2 text-right">ค่าเช่า/วัน</th><th className="px-3 py-2 text-right">ค่าเช่า (บาท)</th></>}
          </tr></thead>
          <tbody>
            {loan.lines.map((l) => (
              <tr key={l.id} className="border-t border-slate-100 dark:border-slate-800">
                <td className="px-3 py-1.5">{l.inventory_items?.item_name} <span className="text-xs text-slate-500 dark:text-slate-400">{l.inventory_items?.item_code}</span></td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{formatIntQty(l.quantity)} {l.inventory_items?.unit}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{formatIntQty(l.returned)}{l.lost > 0 && <span className="block text-xs text-rose-700 dark:text-rose-400">ไม่ได้คืน {formatIntQty(l.lost)}</span>}</td>
                <td className="px-3 py-1.5 text-right font-bold tabular-nums">{formatIntQty(live ? l.owed : 0)}</td>
                {rent.hasRate && <><td className="px-3 py-1.5 text-right tabular-nums">{baht(l.daily_rate)}</td><td className="px-3 py-1.5 text-right font-bold tabular-nums">{baht(rent.byLine[l.id])}</td></>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {rent.hasRate && live && (
        <div className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-slate-900 dark:text-slate-100">
          <p className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="font-semibold">รวมค่าเช่า{loan.owed > 0 ? 'ถึงวันนี้' : ''}{Number(loan.fee) > 0 && ` (รายวัน ${baht(rent.daily)} + เหมา ${baht(loan.fee)})`}</span>
            <b className="tabular-nums">{baht(rent.total)} บาท</b>
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            {loan.status === 'waiting' ? 'เริ่มนับเมื่อรับของ' : rent.perDay > 0 ? `ของที่ยังค้าง คิดเพิ่มวันละ ${baht(rent.perDay)} บาทจนกว่าจะคืน` : 'หยุดนับแล้ว'} · ไม่ลงบัญชี
          </p>
        </div>
      )}

      <DetailSplit info={[
        [loan.direction === 'in' ? 'ยืมจาก' : 'ให้ยืมแก่', loan.party_name],
        ['วันที่ยืม', formatThaiDate(loan.loan_date)],
        loan.direction === 'in' && ['วันที่รับของ', loan.received_date ? formatThaiDate(loan.received_date) : 'ยังไม่ได้รับ (สต็อกยังไม่เพิ่ม)'],
        ['กำหนดคืน', loan.due_date ? formatThaiDate(loan.due_date) : 'ไม่ได้กำหนด'],
        ['ค่ายืมเหมา', Number(loan.fee) > 0 ? `${baht(loan.fee)} บาท` : 'ไม่มี'],
        loan.projects && ['โครงการ', `${loan.projects.project_code} ${loan.projects.project_name}`],
        loan.notes && ['หมายเหตุ', loan.notes],
        ['ผู้บันทึก', `${loan.creator?.full_name || '-'} · ${formatThaiDate(loan.created_at)}`],
        !live && ['ยกเลิก', `${loan.cancel_reason} (${loan.canceller?.full_name || '-'} · ${formatThaiDate(loan.cancelled_at)})`],
      ]} />

      {returns.length > 0 && (
        <div className="space-y-1">
          <h4 className="font-bold text-slate-900 dark:text-slate-100">ประวัติการคืน</h4>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {returns.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
                <div className={`min-w-0 ${r.cancelled_at ? 'text-slate-400 line-through dark:text-slate-500' : ''}`}>
                  <span className="font-semibold">{formatThaiDate(r.return_date)}</span> · {r.kind === 'lost' ? 'ไม่ได้คืน' : 'คืน'} {lineOf(r.loan_item_id)?.inventory_items?.item_name} <b>{formatIntQty(r.quantity)}</b>
                  <span className="block truncate text-xs text-slate-500 dark:text-slate-400" title={r.cancel_reason || r.notes || ''}>{[r.creator?.full_name, r.notes, r.cancelled_at && `ยกเลิก: ${r.cancel_reason}`].filter(Boolean).join(' · ')}</span>
                </div>
                {canEdit && live && !r.cancelled_at && !form && (
                  <RowActionMenu actions={[
                    { label: 'แก้ไข', icon: Pencil, onClick: () => setForm({ kind: r.kind, entry: r }) },
                    { label: 'ยกเลิกรายการคืน', icon: Ban, danger: true, onClick: () => cancel('ยกเลิกรายการคืนนี้ และปรับสต็อกกลับ?', (reason) => cancelLoanReturn(r.id, reason)) },
                  ]} />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </DetailModal>
  )
}
