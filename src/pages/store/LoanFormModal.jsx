import { useEffect, useState } from 'react'
import { ArrowLeftRight, Plus, Trash2 } from 'lucide-react'
import { supabase, fetchAll } from '../../lib/supabase'
import { localToday } from '../../lib/dates'
import { formatIntQty } from '../../lib/store'
import { lastPriceOf } from '../../lib/lastPurchasePrice'
import { loadErrorOf } from '../../lib/loadError'
import { baht } from '../../lib/projects'
import { BRANCH_PARTY, LOAN_DIRECTION, loanErrorText, rentDays, saveLoan } from '../../lib/stockLoans'
import { toast } from '../../lib/toast'
import Modal from '../../components/common/Modal'
import Button from '../../components/common/Button'
import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import LoadError from '../../components/common/LoadError'
import WarningLine from '../../components/common/WarningLine'
import { DetailHeader } from '../../components/common/DetailSplit'
import { FieldError } from '../../components/FieldError'
import CurrencyInput from '../../components/CurrencyInput'
import SearchableSelect from '../../components/SearchableSelect'
import SearchableItemSelect from '../../components/SearchableItemSelect'
import SearchableProjectSelect from '../../components/SearchableProjectSelect'

const STEP = 'font-bold text-slate-900 dark:text-slate-100'
const EMPTY_LINE = { item_id: '', item_name: '', unit: '', quantity: '', unit_cost: '', daily_rate: '' } // item_name + unit: goods not in the register yet
const PARTY_TYPES = [
  { key: 'branch', label: BRANCH_PARTY },
  { key: 'contact', label: 'รายชื่อในทะเบียน' },
  { key: 'other', label: 'พิมพ์ชื่อเอง' },
]
const contactName = (c) => c.business_name || c.company_name

/** New loan (`direction`) or edit (`loan` = a loanView row; its direction can not change). */
export default function LoanFormModal({ direction, loan = null, onClose, onSaved }) {
  const dir = loan?.direction || direction
  const [form, setForm] = useState({
    party_type: loan?.party_type || 'branch',
    contact_id: loan?.contact_id || '',
    party_name: loan?.party_type === 'other' ? loan.party_name : '',
    loan_date: loan?.loan_date || localToday(),
    received: Boolean(loan?.received_date),
    received_date: loan?.received_date || localToday(),
    due_date: loan?.due_date || '',
    fee: loan?.fee ?? '',
    project_id: loan?.project_id || '',
    notes: loan?.notes || '',
  })
  const [lines, setLines] = useState(loan
    ? loan.lines.map((l) => ({ item_id: l.item_id, quantity: String(l.quantity), unit_cost: '', daily_rate: Number(l.daily_rate) || '', saved: true, returned: l.returned, settled: l.returned + l.lost }))
    : [EMPTY_LINE])
  const [items, setItems] = useState([])
  const [contacts, setContacts] = useState([])
  const [projects, setProjects] = useState([])
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }))
  const setLine = (i, patch) => setLines((ls) => ls.map((l, n) => (n === i ? { ...l, ...patch } : l)))

  const load = () => Promise.all([
    fetchAll(() => supabase.from('inventory_items').select('id, item_code, item_name, unit, qty_on_hand, avg_unit_cost, last_unit_cost, is_active').order('item_name')),
    fetchAll(() => supabase.from('contacts').select('id, contact_code, business_name, company_name, is_active').order('business_name')),
    fetchAll(() => supabase.from('projects').select('id, project_code, project_name').order('project_code')),
  ]).then(([i, c, p]) => {
    setItems(i.data || [])
    setContacts(c.data || [])
    setProjects(p.data || [])
    setLoadError(loadErrorOf(i, c, p))
  })
  useEffect(() => { load() }, [])

  const hasReturns = lines.some((l) => l.settled > 0)
  const itemOf = (id) => items.find((i) => i.id === id)
  const needsPrice = (l) => dir === 'in' && !l.saved && (l.item_name || (l.item_id && !(lastPriceOf(itemOf(l.item_id)) > 0)))

  const perDay = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.daily_rate) || 0), 0)
  const rentStart = dir === 'in' && form.received ? form.received_date : form.loan_date
  const dueDays = rentStart && form.due_date >= rentStart ? rentDays(rentStart, form.due_date) : 0

  const problem = () => {
    if (form.party_type === 'contact' && !form.contact_id) return 'กรุณาเลือกรายชื่อจากทะเบียน'
    if (form.party_type === 'other' && !form.party_name.trim()) return 'กรุณาพิมพ์ชื่อที่ยืม-คืนด้วย'
    if (!form.loan_date) return 'กรุณาระบุวันที่ยืม'
    if (dir === 'in' && form.received && (!form.received_date || form.received_date < form.loan_date)) return 'วันที่รับของต้องไม่ก่อนวันที่ยืม'
    if (lines.some((l) => !(l.item_id || l.item_name) || !(Number(l.quantity) > 0))) return 'กรุณาเลือกวัสดุและใส่จำนวนให้ครบทุกแถว'
    if (lines.some((l) => l.item_name && !l.unit.trim())) return 'กรุณาใส่หน่วยนับของวัสดุใหม่'
    if (lines.some((l) => needsPrice(l) && !(Number(l.unit_cost) > 0))) return 'วัสดุที่ยังไม่เคยมีราคา ต้องใส่ราคาต่อหน่วยโดยประมาณ'
    return ''
  }

  const save = async () => {
    const msg = problem()
    setError(msg)
    if (msg) return
    setBusy(true)
    const contact = contacts.find((c) => c.id === form.contact_id)
    const party_name = form.party_type === 'contact' ? (contact ? contactName(contact) : loan?.party_name) : form.party_name
    const { received, received_date, ...head } = form
    const arrived = received ? received_date : ''
    // sent only when it was changed here: a form opened before someone else pressed "รับของ" must not undo that
    const sendArrived = dir === 'in' && (!loan || arrived !== (loan.received_date || ''))
    const { data, error: err } = await saveLoan(loan?.id || null,
      { ...head, party_name, fee: String(form.fee ?? ''), direction: dir, ...(sendArrived && { received_date: arrived }) },
      lines.map((l) => ({ item_id: l.item_id, ...(l.item_name && { item_name: l.item_name, unit: l.unit }), quantity: l.quantity, unit_cost: l.unit_cost, daily_rate: String(l.daily_rate ?? '') })))
    setBusy(false)
    if (err) {
      if (lines.some((l) => l.item_name)) load() // someone else may have just added this name, so it can be picked now
      return setError(loanErrorText(err))
    }
    toast(loan ? 'บันทึกการแก้ไขแล้ว' : `บันทึก${LOAN_DIRECTION[dir]}แล้ว`, 'success')
    onSaved(data)
  }

  return (
    <Modal onClose={busy ? undefined : onClose} size="lg" label={`${LOAN_DIRECTION[dir]}วัสดุ`} className="overflow-hidden">
      <div className="px-4 pt-4">
        <DetailHeader icon={ArrowLeftRight} title={loan ? `แก้ไขใบ${LOAN_DIRECTION[dir]}` : `บันทึก${LOAN_DIRECTION[dir]}`} no={loan?.loan_no}
          sub={dir === 'in' ? 'เรายืมของเขามา เราต้องคืนเขา · สต็อกเพิ่มเมื่อรับของ' : 'เขายืมของเราไป เขาต้องคืนเรา · สต็อกลดทันทีที่บันทึก'} onClose={onClose} />
      </div>
      <div className="max-h-[72vh] space-y-3 overflow-y-auto p-4 text-sm">
        <LoadError error={loadError} onRetry={load} />

        <div className="space-y-2">
          <h3 className={STEP}>1. {dir === 'in' ? 'ยืมจากใคร' : 'ให้ใครยืม'} *</h3>
          <div role="group" aria-label="ประเภทผู้ยืม-คืน" className="flex flex-wrap gap-1.5">
            {PARTY_TYPES.map((t) => (
              <Button key={t.key} size="sm" variant={form.party_type === t.key ? 'primary' : 'secondary'} aria-pressed={form.party_type === t.key} onClick={() => set('party_type', t.key)}>{t.label}</Button>
            ))}
          </div>
          {form.party_type === 'contact' && (
            <SearchableSelect
              value={form.contact_id}
              onChange={(v) => set('contact_id', v)}
              placeholder="พิมพ์ชื่อเพื่อค้นหา..."
              maxOptions={50}
              options={contacts.filter((c) => c.is_active !== false || c.id === form.contact_id).map((c) => ({ value: c.id, label: contactName(c), badge: c.contact_code, keywords: `${c.contact_code} ${contactName(c)}` }))}
            />
          )}
          {form.party_type === 'other' && (
            <input className="erp-field w-full" aria-label="ชื่อที่ยืม-คืนด้วย" placeholder="เช่น ร้าน ก. หรือชื่อคน" value={form.party_name} onChange={(e) => set('party_name', e.target.value)} />
          )}
          {form.party_type === 'branch' && dir === 'in' && (
            <WarningLine text="ถ้าของนี้เคยรับเข้าในระบบนี้แล้ว อย่าบันทึกยืมเข้าอีก เพราะยอดจะซ้ำ" />
          )}
        </div>

        <div className="space-y-2">
          <h3 className={STEP}>2. ของอะไร เท่าไร *</h3>
          <div aria-hidden="true" className="hidden gap-2 px-2 text-xs font-semibold text-slate-600 sm:grid sm:grid-cols-[1fr_7rem_8rem_2rem] dark:text-slate-300">
            <span>วัสดุ</span><span className="text-right">จำนวน</span><span className="text-right">ค่าเช่าต่อวัน</span><span />
          </div>
          {lines.map((l, i) => {
            const it = itemOf(l.item_id)
            return (
              <div key={i} className="grid grid-cols-1 items-start gap-2 rounded-xl border border-slate-200 p-2 sm:grid-cols-[1fr_7rem_8rem_2rem] dark:border-slate-800">
                <div className="min-w-0">
                  {l.saved ? (
                    <div className="flex min-h-9 flex-wrap items-center gap-x-2 font-semibold text-slate-900 dark:text-slate-100">
                      {it?.item_name || loan.lines.find((x) => x.item_id === l.item_id)?.inventory_items?.item_name}
                      {l.returned > 0 && <span className="text-xs font-normal text-slate-500 dark:text-slate-400">คืนแล้ว {formatIntQty(l.returned)}</span>}
                    </div>
                  ) : (
                    <SearchableItemSelect items={items} value={l.item_id} onChange={(id) => setLine(i, { ...EMPTY_LINE, item_id: id, quantity: l.quantity, daily_rate: l.daily_rate })}
                      allowCustom={dir === 'in'} customValue={l.item_name} onCustom={(name) => setLine(i, { item_id: '', item_name: name, unit: 'ชิ้น', unit_cost: '' })}
                      filterAvailableOnly={dir === 'out'} disabledItemIds={lines.filter((_, n) => n !== i).map((x) => x.item_id)} />
                  )}
                  {needsPrice(l) && (
                    <div className="mt-2 flex flex-wrap items-end gap-2">
                      {l.item_name && (
                        <label className="block w-24"><span className="erp-label">หน่วยนับ *</span>
                          <input className="erp-field w-full" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} /></label>
                      )}
                      <div className="max-w-xs">
                        <span className="erp-label">ราคาต่อหน่วยโดยประมาณ * (วัสดุนี้ยังไม่เคยมีราคา)</span>
                        <CurrencyInput value={l.unit_cost} onChange={(v) => setLine(i, { unit_cost: v })} showScaleHelper={false} ariaLabel={`ราคาต่อหน่วยแถวที่ ${i + 1}`} />
                      </div>
                    </div>
                  )}
                </div>
                <div>
                  <input type="number" min="1" step="1" placeholder="จำนวน" aria-label={`จำนวนแถวที่ ${i + 1}`} className="erp-field w-full text-right font-mono"
                    value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value === '' ? '' : String(Math.floor(Number(e.target.value))) })} />
                  {it && <div className="mt-0.5 text-right text-xs text-slate-500 dark:text-slate-400">{it.unit} · ในสโตร์ {formatIntQty(it.qty_on_hand)}</div>}
                </div>
                <div>
                  <CurrencyInput value={l.daily_rate} onChange={(v) => setLine(i, { daily_rate: v })} placeholder="ไม่มี" showScaleHelper={false} ariaLabel={`ค่าเช่าต่อวันแถวที่ ${i + 1}`} />
                  <div className="mt-0.5 text-right text-xs text-slate-500 dark:text-slate-400">บาท ต่อ{it?.unit || l.unit || 'หน่วย'} ต่อวัน</div>
                </div>
                <Button variant="icon" size="sm" tooltip={l.settled > 0 ? 'มีรายการคืนแล้ว ลบไม่ได้' : 'ลบแถวนี้'} aria-label={`ลบแถวที่ ${i + 1}`}
                  disabled={lines.length === 1 || l.settled > 0} icon={<Trash2 className="h-4 w-4" />} onClick={() => setLines(lines.filter((_, n) => n !== i))} />
              </div>
            )
          })}
          <Button size="sm" variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => setLines([...lines, EMPTY_LINE])}>เพิ่มวัสดุ</Button>
        </div>

        <h3 className={STEP}>3. วันที่และค่าใช้จ่าย</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block"><span className="erp-label">วันที่ยืม *</span>
            <input type="date" className="erp-field w-full" value={form.loan_date} onChange={(e) => set('loan_date', e.target.value)} /></label>
          <label className="block"><span className="erp-label">กำหนดคืน</span>
            <input type="date" className="erp-field w-full" value={form.due_date} onChange={(e) => set('due_date', e.target.value)} /></label>
          <div><span className="erp-label">ค่ายืมเหมา (บาท)</span>
            <CurrencyInput value={form.fee} onChange={(v) => set('fee', v)} placeholder="ไม่มี" showScaleHelper={false} ariaLabel="ค่ายืมเหมา" />
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">ยอดเดียวทั้งใบ ไม่คูณจำนวนวัน</p></div>
        </div>

        {form.loan_date > localToday() && !form.received && <WarningLine text="วันที่ยืมเป็นวันในอนาคต" />}
        {form.due_date && form.due_date < form.loan_date && <WarningLine text="กำหนดคืนอยู่ก่อนวันที่ยืม" />}

        {dir === 'in' && (
          <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1">
            <label className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100" title={hasReturns ? 'มีรายการคืนแล้ว ต้องยกเลิกรายการคืนก่อน' : undefined}>
              <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={form.received} disabled={hasReturns} onChange={(e) => set('received', e.target.checked)} />
              ได้รับของแล้ว
            </label>
            {form.received
              ? <input type="date" aria-label="วันที่รับของ" className="erp-field w-40" min={form.loan_date} max={localToday()} value={form.received_date} onChange={(e) => set('received_date', e.target.value)} />
              : <span className="text-xs text-slate-500 dark:text-slate-400">สต็อกยังไม่เพิ่ม ของมาถึงแล้วค่อยกด "รับของ" ในใบ</span>}
          </div>
        )}

        {perDay > 0 && (
          <p role="status" className="rounded-xl bg-[var(--primary-soft)] px-3 py-2 text-slate-900 dark:text-slate-100">
            ค่าเช่าวันละ <b>{baht(perDay)}</b> บาท{dueDays > 0 && !hasReturns && <> · ถึงกำหนดคืน {dueDays} วัน ประมาณ <b>{baht(perDay * dueDays)}</b> บาท</>}
            <span className="block text-xs text-slate-600 dark:text-slate-300">นับจาก{dir === 'in' ? 'วันที่รับของ' : 'วันที่ยืม'}ถึงวันที่คืนจริง อย่างน้อย 1 วัน · จดไว้ดูเท่านั้น ไม่ลงบัญชี</span>
          </p>
        )}

        <h3 className={STEP}>4. เพิ่มเติม (ไม่ใส่ก็ได้)</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div><span className="erp-label">โครงการ (จดไว้ดูเท่านั้น)</span>
            <SearchableProjectSelect projects={projects} value={form.project_id} onChange={(id) => set('project_id', id)} /></div>
          <CollapsibleDetailField className="sm:self-end" value={form.notes} onChange={(v) => set('notes', v)} addLabel="เพิ่มหมายเหตุ" editLabel="หมายเหตุ" />
        </div>
        {loan && <p className="text-xs text-slate-500 dark:text-slate-400">แก้จำนวนแล้วสต็อกจะปรับตามส่วนต่าง ถ้าสต็อกเหลือไม่พอ จะหยุดที่ 0 และแสดงจำนวนที่ต้องตรวจนับในใบนี้</p>}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
        <div className="mr-auto" role="alert"><FieldError error={error} /></div>
        <Button variant="secondary" onClick={onClose} disabled={busy}>ปิด</Button>
        <Button onClick={save} loading={busy} disabled={Boolean(loadError)}>บันทึก</Button>
      </div>
    </Modal>
  )
}
