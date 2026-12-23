import { useCallback, useEffect, useMemo, useState } from 'react'
import { rowClick } from '../../lib/rowClick'
import { Plus, Trash2, Fuel, Pencil, Calendar, Search, Car, List, BookCheck, Landmark } from 'lucide-react'
import { supabase, fetchAll } from '../../lib/supabase'
import { useOutletContext } from 'react-router-dom'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import { createDefaultAccountingDateFilter, matchesAccountingDateFilter } from '../../lib/accountingDateFilter'
import { toast } from '../../lib/toast'
import { tryDeleteDocument, showBlockedByLinks } from '../../lib/deleteFlow'
import { baht } from '../../lib/projects'
import { localToday } from '../../lib/dates'
import { requireWrite, errorMessage } from '../../lib/permissions'
import { useAuth } from '../../context/AuthContext'
import { FLEET_DIVISIONS, inMonthRange, plateByMonth, sumBy } from '../../lib/fleetCard'
import Button from '../../components/common/Button'
import PageHeader from '../../components/common/PageHeader'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import Modal from '../../components/common/Modal'
import DetailModal, { DetailSection, DetailRow } from '../../components/common/DetailModal'
import CurrencyInput from '../../components/CurrencyInput'
import SearchableProjectSelect from '../../components/SearchableProjectSelect'
import { PAY_ACCOUNTS, fleetEntries, fleetPrefix } from '../../lib/moduleJournal'
import { postedKeys, postModuleJvs, unpostModuleJvs } from '../../lib/moduleJournalApi'
import { formatThaiDate } from '../../lib/accounting'

const money = (v) => <span className="tabular-nums">{baht(v || 0)} บาท</span>
const thDate = (d) => (d ? formatThaiDate(d) : '-')
const inputCls = 'erp-field'
const card = 'rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900'
const SectionTitle = ({ icon: Icon, children, right = null }) => (
  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
    <div className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-300"><Icon className="h-4 w-4 text-slate-400" />{children}</div>
    {right}
  </div>
)
const thisMonth = () => localToday().slice(0, 7)
const thaiMonth = (m) => {
  const [y, mm] = m.split('-').map(Number)
  return new Date(y, mm - 1, 1).toLocaleDateString('th-TH', { month: 'short', year: '2-digit' })
}

export default function FleetCardPage() {
  const { profile } = useAuth()
  const [rows, setRows] = useState([])
  const [plates, setPlates] = useState([])
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [fromMonth, setFromMonth] = useState(thisMonth)
  const [toMonth, setToMonth] = useState(thisMonth)
  const [editing, setEditing] = useState(null)
  const [posted, setPosted] = useState(new Set())
  const [payCode, setPayCode] = useState(PAY_ACCOUNTS[0][0])
  const [q, setQ] = useState('')
  const [viewing, setViewing] = useState(null)
  const outletCtx = useOutletContext() || {}
  const [localDateFilter, setLocalDateFilter] = useState(createDefaultAccountingDateFilter)
  const dateFilter = outletCtx.dateFilter || localDateFilter
  const setDateFilter = outletCtx.setDateFilter || setLocalDateFilter

  const load = useCallback(async () => {
    setLoading(true)
    const [f, v, p] = await Promise.all([
      fetchAll(() => supabase.from('fleet_card_expenses').select('*, projects(project_code, project_name)').order('transaction_date', { ascending: false })),
      supabase.from('fleet_vehicles').select('id, plate').order('plate'),
      supabase.from('projects').select('id, project_code, project_name').order('project_name'),
    ])
    setLoadError(f.error ? loadErrorOf(f) : v.error ? `${loadErrorOf(v)} (รัน migration 106 แล้วหรือยัง)` : loadErrorOf(p))
    setRows(f.data || [])
    setPosted(await postedKeys('FLEET:'))
    setPlates((v.data || []).map((x) => x.plate))
    setProjects(p.data || [])
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  const inRange = useMemo(() => inMonthRange(rows, fromMonth, toMonth), [rows, fromMonth, toMonth])
  const byDivision = useMemo(() => sumBy(inRange, 'division'), [inRange])
  const grid = useMemo(() => plateByMonth(rows, fromMonth, toMonth), [rows, fromMonth, toMonth])
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return inRange.filter((r) =>
      (!t || [r.vehicle_plate, r.station_name, r.driver_name, r.site_name, r.slip_no, r.projects?.project_name].some((v) => String(v || '').toLowerCase().includes(t)))
      && matchesAccountingDateFilter(r.transaction_date, dateFilter))
  }, [inRange, q, dateFilter])
  const total = byDivision.reduce((s, d) => s + d.amount, 0)

  const oneMonth = fromMonth === toMonth ? toMonth : ''
  const monthPosted = oneMonth && [...posted].some((k) => k.startsWith(fleetPrefix(oneMonth)))
  const postMonth = async () => {
    if (!requireWrite(profile?.role, 'accounting')) return
    const entries = fleetEntries(rows.filter((r) => String(r.transaction_date).startsWith(oneMonth)), oneMonth, payCode)
    if (await postModuleJvs(fleetPrefix(oneMonth), entries, `ค่าน้ำมันเดือน ${oneMonth}`)) load()
  }
  const unpostMonth = async () => {
    if (!requireWrite(profile?.role, 'accounting')) return
    if (await unpostModuleJvs(fleetPrefix(oneMonth), `ค่าน้ำมันเดือน ${oneMonth}`)) load()
  }

  const setYear = () => {
    const y = localToday().slice(0, 4)
    setFromMonth(`${y}-01`)
    setToMonth(`${y}-12`)
  }

  const openNew = () => {
    if (!requireWrite(profile?.role, 'accounting')) return
    setEditing({ transaction_date: localToday(), station_name: '', division: 'โยธา', project_id: '', site_name: '', amount: '', slip_no: '', driver_name: '', paid_date: '', vehicle_plate: plates[0] || '' })
  }
  const remove = async (r) => {
    if (!requireWrite(profile?.role, 'accounting')) return
    // the journal is month-level: un-post the row's own month, not the filter month (oneMonth)
    const month = String(r.transaction_date || '').slice(0, 7)
    let unpostInstead = false
    try {
      const { deleted } = await tryDeleteDocument({
        type: 'FLEET',
        id: r.id,
        docNo: r.slip_no || `${r.vehicle_plate} ${baht(r.amount)} บาท`,
        remove: async () => {
          const { error } = await supabase.from('fleet_card_expenses').delete().eq('id', r.id)
          if (error) throw error
        },
        // FLEET links are only the month's journals (migration 158), so a block always means "posted"
        deps: { showBlocked: async (a) => { unpostInstead = await showBlockedByLinks({ ...a, actionLabel: 'ยกเลิกการลงบัญชี' }) } },
      })
      if (deleted) load()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
    if (unpostInstead && (await unpostModuleJvs(fleetPrefix(month), `ค่าน้ำมันเดือน ${month}`))) load()
  }

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Fuel}
        title="ฟีดการ์ด (ค่าน้ำมัน)"
        subtitle="บันทึกการเติมน้ำมัน สรุปรายทะเบียนรถและรายฝ่าย"
        actions={<Button icon={<Plus className="h-4 w-4" />} onClick={openNew}>บันทึกเติมน้ำมัน</Button>}
      />
      <LoadError error={loadError} onRetry={load} loading={loading} />

      <div className={`${card} flex flex-wrap items-end gap-3 text-sm`}>
        <label>
          <span className="erp-label flex items-center gap-1"><Calendar className="h-3.5 w-3.5" />ตั้งแต่เดือน</span>
          <input type="month" className={inputCls} value={fromMonth} onChange={(e) => setFromMonth(e.target.value)} />
        </label>
        <label>
          <span className="erp-label flex items-center gap-1"><Calendar className="h-3.5 w-3.5" />ถึงเดือน</span>
          <input type="month" className={inputCls} value={toMonth} onChange={(e) => setToMonth(e.target.value)} />
        </label>
        <Button variant="secondary" onClick={() => { setFromMonth(thisMonth()); setToMonth(thisMonth()) }}>เดือนนี้</Button>
        <Button variant="secondary" onClick={setYear}>ทั้งปี</Button>
        {oneMonth ? (
          <div className="ml-auto flex flex-wrap items-end gap-2">
            <label>
              <span className="erp-label flex items-center gap-1"><Landmark className="h-3.5 w-3.5" />จ่ายจากบัญชี</span>
              <select className={inputCls} value={payCode} onChange={(e) => setPayCode(e.target.value)}>
                {PAY_ACCOUNTS.map(([c, l]) => <option key={c} value={c}>{l}</option>)}
              </select>
            </label>
            <Button icon={<BookCheck className="h-4 w-4" />} onClick={postMonth}>{monthPosted ? 'ลงบัญชีใหม่' : 'ลงบัญชี'}เดือน {oneMonth}</Button>
            {monthPosted && <Button variant="secondary" onClick={unpostMonth}>ยกเลิกการลงบัญชี</Button>}
          </div>
        ) : (
          <span className="ml-auto text-slate-500">เลือกเดือนเดียวเพื่อลงบัญชี</span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className={card}>
          <div className="text-xs text-slate-500">รวมทั้งหมด</div>
          <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">{baht(total)}</div>
        </div>
        {FLEET_DIVISIONS.map((d) => (
          <div key={d} className={card}>
            <div className="text-xs text-slate-500">ฝ่าย{d}</div>
            <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">{baht(byDivision.find((x) => x.key === d)?.amount || 0)}</div>
          </div>
        ))}
      </div>

      <div className={card}>
        <SectionTitle icon={Car}>สรุปรายทะเบียนรถ</SectionTitle>
        <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="erp-thead">
            <tr>
              <th className="py-2 px-3 whitespace-nowrap">ทะเบียนรถ</th>
              {grid.months.map((m) => <th key={m} className="py-2 px-3 text-right whitespace-nowrap">{thaiMonth(m)}</th>)}
              <th className="py-2 px-3 text-right whitespace-nowrap">รวม</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {grid.rows.length === 0 ? (
              <tr><td colSpan={grid.months.length + 2} className="erp-empty">ไม่มีข้อมูลในช่วงที่เลือก</td></tr>
            ) : (
              grid.rows.map((g) => (
                <tr key={g.key} className="hover:bg-slate-50 dark:hover:bg-slate-800/50" {...rowClick(() => setQ(g.key))}>
                  <td className="py-1.5 px-3 font-semibold">{g.key}</td>
                  {grid.months.map((m) => <td key={m} className="py-1.5 px-3 text-right tabular-nums">{g.byMonth[m] ? baht(g.byMonth[m]) : '-'}</td>)}
                  <td className="py-1.5 px-3 text-right tabular-nums font-semibold">{baht(g.total)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>
      </div>

      <div className={card}>
        <SectionTitle icon={List}>รายการเติมน้ำมัน</SectionTitle>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="erp-field pl-9" placeholder="ค้นหาทะเบียน ปั๊ม ผู้เบิก หน้างาน..." value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        <AccountingDateFilter className="mb-3" value={dateFilter} onChange={setDateFilter} dateLabel="วันที่เติม" />
        <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="erp-thead">
            <tr>
              <th className="py-2 px-3 whitespace-nowrap">วันที่เติม</th>
              <th className="py-2 px-3 whitespace-nowrap">ทะเบียนรถ</th>
              <th className="py-2 px-3">ปั๊ม</th>
              <th className="py-2 px-3">ฝ่าย</th>
              <th className="py-2 px-3">หน้างาน</th>
              <th className="py-2 px-3 whitespace-nowrap">เลขที่ใบกำกับ</th>
              <th className="py-2 px-3">ผู้เบิก</th>
              <th className="py-2 px-3 whitespace-nowrap">วันที่ชำระ</th>
              <th className="py-2 px-3 text-right">ยอด</th>
              <th className="py-2 px-3 text-right">จัดการ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <tr><td colSpan={10} className="erp-empty">กำลังโหลดข้อมูล...</td></tr>
            ) : shown.length === 0 ? (
              <tr><td colSpan={10} className="erp-empty">ไม่มีรายการในช่วงที่เลือก</td></tr>
            ) : (
              shown.map((r) => (
                <tr key={r.id} {...rowClick(() => setViewing(r))} title="คลิกเพื่อดูรายละเอียด" className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="py-1.5 px-3 whitespace-nowrap">{formatThaiDate(r.transaction_date)}</td>
                  <td className="py-1.5 px-3 font-semibold whitespace-nowrap">{r.vehicle_plate}</td>
                  <td className="py-1.5 px-3">{r.station_name || '-'}</td>
                  <td className="py-1.5 px-3">{r.division || '-'}</td>
                  <td className="py-1.5 px-3">{[r.site_name, r.projects?.project_name].filter(Boolean).join(' · ') || '-'}</td>
                  <td className="py-1.5 px-3">{r.slip_no || '-'}{r.vat_claim && <span className="ml-1 text-sm font-semibold text-emerald-600">VAT</span>}</td>
                  <td className="py-1.5 px-3">{r.driver_name || '-'}</td>
                  <td className="py-1.5 px-3 whitespace-nowrap">{r.paid_date ? formatThaiDate(r.paid_date) : <span className="text-amber-600">ยังไม่ชำระ</span>}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums font-semibold">{baht(r.amount)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    <Button size="sm" variant="ghost" onClick={() => setEditing({ ...r, project_id: r.project_id || '', paid_date: r.paid_date || '', slip_no: r.slip_no || '', site_name: r.site_name || '' })}><Pencil className="h-4 w-4" /></Button>
                    <Button size="sm" variant="ghost" onClick={() => remove(r)}><Trash2 className="h-4 w-4" /></Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>
      </div>

      {viewing && (
        <DetailModal icon={Fuel} kind="การเติมน้ำมัน" no={viewing.vehicle_plate} onClose={() => setViewing(null)}
          status={<span className={`text-xs font-semibold ${viewing.paid_date ? 'text-emerald-600' : 'text-amber-600'}`}>{viewing.paid_date ? 'ชำระแล้ว' : 'ยังไม่ชำระ'}</span>}
          actions={<Button onClick={() => { const r = viewing; setViewing(null); setEditing({ ...r, project_id: r.project_id || '', paid_date: r.paid_date || '', slip_no: r.slip_no || '', site_name: r.site_name || '' }) }}>แก้ไข</Button>}>
          <DetailSection title="ข้อมูลการเติม" columns={2}>
            <DetailRow stacked label="วันที่เติม">{thDate(viewing.transaction_date)}</DetailRow>
            <DetailRow stacked label="ทะเบียนรถ">{viewing.vehicle_plate}</DetailRow>
            <DetailRow stacked label="ปั๊ม">{viewing.station_name || '-'}</DetailRow>
            <DetailRow stacked label="ผู้เบิก">{viewing.driver_name || '-'}</DetailRow>
            <DetailRow stacked label="ฝ่าย">{viewing.division || '-'}</DetailRow>
            <DetailRow stacked label="หน้างาน / โครงการ">{[viewing.site_name, viewing.projects?.project_name].filter(Boolean).join(' · ') || '-'}</DetailRow>
          </DetailSection>
          <DetailSection title="เอกสารและการชำระ">
            <DetailRow label="เลขที่ใบกำกับ">{viewing.slip_no || '-'}{viewing.vat_claim ? ' (ขอคืน VAT)' : ''}</DetailRow>
            <DetailRow label="วันที่ชำระ">{thDate(viewing.paid_date)}</DetailRow>
            <DetailRow label="ยอดเงิน" strong>{money(viewing.amount)}</DetailRow>
          </DetailSection>
        </DetailModal>
      )}

      {editing && (
        <FleetEntryModal
          draft={editing}
          plates={plates}
          projects={projects}
          canWrite={() => requireWrite(profile?.role, 'accounting')}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load() }}
        />
      )}
    </div>
  )
}

function FleetEntryModal({ draft, plates, projects, canWrite, onClose, onSaved }) {
  const [f, setF] = useState(draft)
  const [newPlate, setNewPlate] = useState('')
  const [errors, setErrors] = useState([])
  const [saving, setSaving] = useState(false)
  const set = (patch) => setF((x) => ({ ...x, ...patch }))

  const save = async () => {
    if (!canWrite()) return
    const plate = (newPlate.trim() || f.vehicle_plate || '').trim()
    const errs = []
    if (!f.transaction_date) errs.push('กรุณาระบุวันที่เติมน้ำมัน')
    if (!plate) errs.push('กรุณาเลือกหรือเพิ่มป้ายทะเบียน')
    if (!f.driver_name?.trim()) errs.push('กรุณาระบุผู้เบิก')
    if (!(Number(f.amount) > 0)) errs.push('ยอดค่าน้ำมันต้องมากกว่า 0')
    if (f.vat_claim && !f.slip_no?.trim()) errs.push('ขอคืนภาษีซื้อต้องมีเลขที่ใบกำกับ')
    setErrors(errs)
    if (errs.length) return
    setSaving(true)
    try {
      if (newPlate.trim() && !plates.includes(plate)) {
        const v = await supabase.from('fleet_vehicles').insert({ plate })
        if (v.error) throw v.error
      }
      const row = {
        transaction_date: f.transaction_date,
        vehicle_plate: plate,
        station_name: f.station_name?.trim() || null,
        division: f.division || null,
        project_id: f.project_id || null,
        site_name: f.site_name?.trim() || null,
        amount: Number(f.amount),
        slip_no: f.slip_no?.trim() || null,
        driver_name: f.driver_name.trim(),
        paid_date: f.paid_date || null,
        // only sent once touched, so saving still works before migration 115
        ...('vat_claim' in f ? { vat_claim: Boolean(f.vat_claim) } : {}),
      }
      const res = f.id
        ? await supabase.from('fleet_card_expenses').update(row).eq('id', f.id)
        : await supabase.from('fleet_card_expenses').insert(row)
      if (res.error) throw res.error
      toast('บันทึกรายการฟีดการ์ดแล้ว', 'success')
      onSaved()
    } catch (err) {
      setErrors([err?.code === '23505' ? 'เลขที่ใบกำกับนี้มีอยู่แล้ว' : errorMessage(err)])
    } finally {
      setSaving(false)
    }
  }

  const field = (label, node, span = '') => (
    <label className={span}>
      <span className="erp-label">{label}</span>
      {node}
    </label>
  )

  return (
    <Modal onClose={onClose} size="md" label="บันทึกเติมน้ำมัน">
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
        <Fuel className="h-5 w-5 text-[var(--primary)]" />
        <h3 className="text-base font-bold text-slate-900 dark:text-white">{f.id ? 'แก้ไขรายการฟีดการ์ด' : 'บันทึกเติมน้ำมัน'}</h3>
      </div>
      <div className="grid grid-cols-1 gap-3 p-5 text-sm sm:grid-cols-2">
        {field('วันที่เติมน้ำมัน *', <input type="date" className={inputCls} value={f.transaction_date} onChange={(e) => set({ transaction_date: e.target.value })} />)}
        {field('ชื่อปั๊มน้ำมัน', <input className={inputCls} value={f.station_name || ''} onChange={(e) => set({ station_name: e.target.value })} />)}
        {field(
          'ป้ายทะเบียนรถ *',
          <div className="flex gap-2">
            <select className={inputCls} value={f.vehicle_plate} disabled={Boolean(newPlate.trim())} onChange={(e) => set({ vehicle_plate: e.target.value })}>
              <option value="">-- เลือก --</option>
              {[...new Set([...plates, draft.vehicle_plate].filter(Boolean))].map((p) => <option key={p}>{p}</option>)}
            </select>
            <input className={inputCls} placeholder="หรือเพิ่มทะเบียนใหม่" value={newPlate} onChange={(e) => setNewPlate(e.target.value)} />
          </div>,
          'sm:col-span-2'
        )}
        {field(
          'ฝ่าย',
          <select className={inputCls} value={f.division || ''} onChange={(e) => set({ division: e.target.value })}>
            <option value="">-- ไม่ระบุ --</option>
            {FLEET_DIVISIONS.map((d) => <option key={d}>{d}</option>)}
          </select>
        )}
        {field('ยอดค่าน้ำมัน *', <CurrencyInput className="!h-10 !py-2 !text-sm" value={f.amount} showScaleHelper={false} onChange={(v) => set({ amount: v })} />)}
        {field('ชื่อหน้างาน (พิมพ์ได้)', <input className={inputCls} value={f.site_name} placeholder="เช่น หน้างานบ้านคุณ ก, ไปซื้อของ" onChange={(e) => set({ site_name: e.target.value })} />)}
        {field('โครงการ (ถ้ามี)', <SearchableProjectSelect projects={projects} value={f.project_id} onChange={(v) => set({ project_id: v })} />)}
        {field('เลขที่ใบกำกับ', <input className={inputCls} value={f.slip_no} onChange={(e) => set({ slip_no: e.target.value })} />)}
        <label className="flex items-center gap-2 sm:col-span-2">
          <input type="checkbox" checked={Boolean(f.vat_claim)} onChange={(e) => set({ vat_claim: e.target.checked })} />
          ยอดนี้รวม VAT 7% และขอคืนภาษีซื้อได้ (มีใบกำกับเต็มรูป ไม่ใช่รถยนต์นั่ง)
        </label>
        {field('ผู้เบิก *', <input className={inputCls} value={f.driver_name || ''} onChange={(e) => set({ driver_name: e.target.value })} />)}
        {field('วันที่ชำระ', <input type="date" className={inputCls} value={f.paid_date} onChange={(e) => set({ paid_date: e.target.value })} />)}
        {errors.map((e) => <p key={e} className="sm:col-span-2 font-semibold text-rose-600">{e}</p>)}
      </div>
      <div className="flex justify-end gap-2 border-t border-slate-200 dark:border-slate-800 px-5 py-3">
        <Button variant="secondary" onClick={onClose}>ยกเลิก</Button>
        <Button loading={saving} onClick={save}>บันทึก</Button>
      </div>
    </Modal>
  )
}
