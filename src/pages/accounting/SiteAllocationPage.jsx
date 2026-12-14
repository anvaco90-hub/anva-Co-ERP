import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, Trash2, Save, MapPin, Calendar, ClipboardList, Users, PieChart, Building2, Wallet, BookCheck } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { toast } from '../../lib/toast'
import { baht } from '../../lib/projects'
import { localToday } from '../../lib/dates'
import { requireWrite, errorMessage } from '../../lib/permissions'
import { useAuth } from '../../context/AuthContext'
import { OFFICE, STAFF_DIVISIONS, allocateOfficeCost, allocateSalaries, officeCost, personShares } from '../../lib/siteAllocation'
import Button from '../../components/common/Button'
import PageHeader from '../../components/common/PageHeader'
import CurrencyInput from '../../components/CurrencyInput'
import { allocationEntries, allocPrefix } from '../../lib/moduleJournal'
import { postedKeys, postModuleJvs, unpostModuleJvs } from '../../lib/moduleJournalApi'

const inputCls = 'erp-field'
const card = 'rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm'
const SectionTitle = ({ icon: Icon, children }) => (
  <div className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-300"><Icon className="h-4 w-4 text-slate-400" />{children}</div>
)
const MonthField = ({ month, setMonth }) => (
  <label>
    <span className="erp-label flex items-center gap-1"><Calendar className="h-3.5 w-3.5" />เดือน</span>
    <input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
  </label>
)
const rowCls = 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
const TABS = [['log', 'บันทึกลงหน้างาน'], ['report', 'รายงาน % หน้างาน'], ['alloc', 'ปันส่วนค่าใช้จ่ายออฟฟิศ'], ['salary', 'ปันส่วนเงินเดือนออฟฟิศ']]
const nextMonthStart = (m) => {
  const [y, mm] = m.split('-').map(Number)
  return mm === 12 ? `${y + 1}-01-01` : `${y}-${String(mm + 1).padStart(2, '0')}-01`
}

export default function SiteAllocationPage() {
  const { profile } = useAuth()
  const [tab, setTab] = useState('log')
  const [staff, setStaff] = useState([])
  const [projects, setProjects] = useState([])
  const [logs, setLogs] = useState([])
  const [month, setMonth] = useState(() => localToday().slice(0, 7))

  const load = useCallback(async () => {
    const [s, p, l] = await Promise.all([
      supabase.from('site_staff').select('*').order('name'),
      supabase.from('projects').select('id, project_code, project_name').order('project_name'),
      supabase.from('staff_site_logs').select('*').order('month'),
    ])
    const err = s.error || l.error
    if (err) toast(`โหลดข้อมูลไม่สำเร็จ (รัน migration 109 แล้วหรือยัง): ${err.message}`, 'error')
    setStaff(s.data || [])
    setProjects(p.data || [])
    setLogs(l.data || [])
  }, [])
  useEffect(() => { load() }, [load])

  const siteName = useCallback((key) => (key === OFFICE ? 'ออฟฟิศ' : projects.find((p) => p.id === key)?.project_name || 'โครงการที่ลบแล้ว'), [projects])
  const canWrite = () => requireWrite(profile?.role, 'accounting')

  return (
    <div className="space-y-4">
      <PageHeader
        icon={MapPin}
        title="ลงหน้างาน & ปันส่วนค่าใช้จ่ายออฟฟิศ"
        subtitle="บันทึกวันที่แต่ละคนลงหน้างานต่อเดือน แล้วปันส่วนค่าใช้จ่ายออฟฟิศเข้าต้นทุนหน้างานตาม % วันทำงาน"
      />
      <div className="flex flex-wrap items-center gap-2">
        {TABS.map(([k, l]) => <Button key={k} variant={tab === k ? 'primary' : 'secondary'} onClick={() => setTab(k)}>{l}</Button>)}
      </div>
      {tab === 'log' && <LogTab {...{ staff, projects, logs, month, setMonth, canWrite, reload: load }} />}
      {tab === 'report' && <ReportTab {...{ staff, logs, siteName }} />}
      {(tab === 'alloc' || tab === 'salary') && <PostAllocationBar {...{ logs, month, canPost: () => requireWrite(profile?.role, 'accounting') }} />}
      {tab === 'alloc' && <AllocTab {...{ logs, month, setMonth, siteName }} />}
      {tab === 'salary' && <SalaryTab {...{ staff, logs, month, setMonth, siteName, canWrite }} />}
    </div>
  )
}

function LogTab({ staff, projects, logs, month, setMonth, canWrite, reload }) {
  const [rows, setRows] = useState([])
  const [newName, setNewName] = useState('')
  const [newDiv, setNewDiv] = useState('โยธา')
  const [saving, setSaving] = useState(false)
  const [openNote, setOpenNote] = useState(() => new Set())

  useEffect(() => {
    setOpenNote(new Set())
    setRows(logs.filter((l) => l.month === month).map((l) => ({ staff_id: l.staff_id, project_id: l.project_id || '', days: String(l.days), note: l.note || '' })))
  }, [logs, month])
  const setRow = (i, patch) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  const addStaff = async () => {
    if (!canWrite() || !newName.trim()) return
    const { error } = await supabase.from('site_staff').insert({ name: newName.trim(), division: newDiv })
    if (error) return toast(error.code === '23505' ? 'มีชื่อนี้แล้ว' : errorMessage(error), 'error')
    setNewName('')
    reload()
  }
  const setDivision = async (s, division) => {
    if (!canWrite()) return
    const { error } = await supabase.from('site_staff').update({ division }).eq('id', s.id)
    if (error) return toast(errorMessage(error), 'error')
    reload()
  }

  const save = async () => {
    if (!canWrite()) return
    if (rows.some((r) => !r.staff_id || !(Number(r.days) > 0) || Number(r.days) > 31)) return toast('ทุกแถวต้องมีชื่อ และจำนวนวัน 0-31', 'error')
    const perPerson = {}
    for (const r of rows) perPerson[r.staff_id] = (perPerson[r.staff_id] || 0) + Number(r.days)
    if (Object.values(perPerson).some((d) => d > 31)) return toast('วันรวมของบางคนเกิน 31 วันในเดือนนี้', 'error')
    setSaving(true)
    try {
      // shortcut: the month is replaced as a whole (not one transaction); move to an RPC if edited concurrently
      const del = await supabase.from('staff_site_logs').delete().eq('month', month)
      if (del.error) throw del.error
      if (rows.length) {
        const ins = await supabase.from('staff_site_logs').insert(
          rows.map((r) => ({ staff_id: r.staff_id, month, project_id: r.project_id || null, days: Number(r.days), note: r.note.trim() || null }))
        )
        if (ins.error) throw ins.error
      }
      toast(`บันทึกเดือน ${month} แล้ว`, 'success')
      reload()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_20rem]">
      <div className={`${card} space-y-3 p-4 text-sm`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionTitle icon={ClipboardList}>วันลงหน้างานรายเดือน</SectionTitle>
          <Button variant="secondary" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setRows((rs) => [...rs, { staff_id: rs.at(-1)?.staff_id || '', project_id: '', days: '', note: '' }])}>
            เพิ่มแถว
          </Button>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <MonthField month={month} setMonth={setMonth} />
          <Button className="ml-auto" loading={saving} icon={<Save className="h-4 w-4" />} onClick={save}>บันทึกเดือนนี้</Button>
        </div>
        <table className="w-full text-sm">
          <thead className="erp-thead">
            <tr><th className="px-3 py-2.5">ชื่อ-สกุล</th><th className="px-3 py-2.5">หน้างาน</th><th className="px-3 py-2.5 w-24 text-right">จำนวนวัน</th><th className="px-3 py-2.5">หมายเหตุ</th><th className="w-8" /></tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.length === 0 && <tr><td colSpan={5} className="erp-empty">ยังไม่มีการลงหน้างานเดือนนี้</td></tr>}
            {rows.map((r, i) => (
              <tr key={i} className={rowCls}>
                <td className="px-3 py-2.5">
                  <select className={inputCls} value={r.staff_id} onChange={(e) => setRow(i, { staff_id: e.target.value })}>
                    <option value="">-- เลือก --</option>
                    {staff.filter((s) => s.active || s.id === r.staff_id).map((s) => <option key={s.id} value={s.id}>{s.name} ({s.division})</option>)}
                  </select>
                </td>
                <td className="px-3 py-2.5">
                  <select className={inputCls} value={r.project_id} onChange={(e) => setRow(i, { project_id: e.target.value })}>
                    <option value="">ออฟฟิศ (ไม่ลงหน้างาน)</option>
                    {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code ? `${p.project_code} · ` : ''}{p.project_name}</option>)}
                  </select>
                </td>
                <td className="px-3 py-2.5"><input type="number" min="0.5" max="31" step="0.5" className={`${inputCls} w-full text-right`} value={r.days} onChange={(e) => setRow(i, { days: e.target.value })} /></td>
                <td className="px-3 py-2.5">
                  {r.note || openNote.has(i)
                    ? <input className={inputCls} autoFocus={!r.note} value={r.note} onChange={(e) => setRow(i, { note: e.target.value })} />
                    : <button type="button" className="text-sm font-medium text-slate-500 hover:text-[var(--primary)]" onClick={() => setOpenNote((s) => new Set(s).add(i))}>+ หมายเหตุ</button>}
                </td>
                <td className="text-center"><button type="button" className="text-rose-600" title="ลบแถว" onClick={() => { setOpenNote(new Set()); setRows((rs) => rs.filter((_, j) => j !== i)) }}><Trash2 className="h-4 w-4" /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className={`${card} space-y-3 p-4 text-sm`}>
        <SectionTitle icon={Users}>รายชื่อและฝ่าย</SectionTitle>
        <div className="flex gap-2">
          <input className={`${inputCls} flex-1`} placeholder="ชื่อ-สกุล" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <select className={inputCls} value={newDiv} onChange={(e) => setNewDiv(e.target.value)}>{STAFF_DIVISIONS.map((d) => <option key={d}>{d}</option>)}</select>
          <Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={addStaff}>เพิ่ม</Button>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {staff.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-2 py-1.5">
              <span>{s.name}</span>
              <select className={inputCls} value={s.division} onChange={(e) => setDivision(s, e.target.value)}>{STAFF_DIVISIONS.map((d) => <option key={d}>{d}</option>)}</select>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function ReportTab({ staff, logs, siteName }) {
  const [mode, setMode] = useState('month')
  const [period, setPeriod] = useState(() => localToday().slice(0, 7))
  const [staffId, setStaffId] = useState('')
  const [division, setDivision] = useState('')
  const key = mode === 'month' ? period.slice(0, 7) : period.slice(0, 4)
  const picked = logs.filter((l) => l.month.startsWith(key) && (!staffId || l.staff_id === staffId))
  const shares = personShares(picked)
  const people = staff.filter((s) => shares[s.id] && (!division || s.division === division))

  return (
    <div className={`${card} space-y-3 p-4 text-sm`}>
      <SectionTitle icon={PieChart}>สัดส่วนวันลงหน้างาน</SectionTitle>
      <div className="flex flex-wrap items-center gap-2">
        <select className={inputCls} value={mode} onChange={(e) => { setMode(e.target.value); setPeriod(localToday().slice(0, e.target.value === 'month' ? 7 : 4)) }}>
          <option value="month">รายเดือน</option>
          <option value="year">รายปี</option>
        </select>
        {mode === 'month'
          ? <input type="month" className={inputCls} value={period} onChange={(e) => setPeriod(e.target.value)} />
          : <input type="number" className={`${inputCls} w-24`} value={period} onChange={(e) => setPeriod(e.target.value)} />}
        <select className={inputCls} value={staffId} onChange={(e) => setStaffId(e.target.value)}>
          <option value="">ทุกคน</option>
          {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select className={inputCls} value={division} onChange={(e) => setDivision(e.target.value)}>
          <option value="">ทุกฝ่าย</option>
          {STAFF_DIVISIONS.map((d) => <option key={d}>{d}</option>)}
        </select>
      </div>
      <table className="w-full text-sm">
        <thead className="erp-thead">
          <tr><th className="px-3 py-2.5">ชื่อ-สกุล</th><th className="px-3 py-2.5">ฝ่าย</th><th className="px-3 py-2.5">หน้างาน</th><th className="px-3 py-2.5 text-right">วัน</th><th className="px-3 py-2.5 text-right">% ของวันทำงาน</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {people.length === 0 && <tr><td colSpan={5} className="erp-empty">ไม่มีข้อมูลในช่วงที่เลือก</td></tr>}
          {people.flatMap((s) => {
            const p = shares[s.id]
            const sites = Object.entries(p.sites).sort((a, b) => b[1].days - a[1].days)
            return sites.map(([k, v], i) => (
              <tr key={`${s.id}-${k}`} className={`${rowCls} ${i === 0 ? 'border-t-2 border-slate-200 dark:border-slate-700' : ''}`}>
                <td className="px-3 py-2.5 font-semibold">{i === 0 ? `${s.name} (รวม ${p.total} วัน)` : ''}</td>
                <td className="px-3 py-2.5">{i === 0 ? s.division : ''}</td>
                <td className="px-3 py-2.5">{siteName(k)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{v.days}</td>
                <td className="px-3 py-2.5 text-right tabular-nums font-semibold">{v.pct.toFixed(2)}%</td>
              </tr>
            ))
          })}
        </tbody>
      </table>
    </div>
  )
}

function AllocTab({ logs, month, setMonth, siteName }) {
  const [expenses, setExpenses] = useState([])
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    let alive = true
    setLoading(true)
    supabase
      .from('expenses')
      .select('id, project_id, status, is_asset, subtotal, total_amount')
      .is('project_id', null)
      .gte('expense_date', `${month}-01`)
      .lt('expense_date', nextMonthStart(month))
      .then(({ data, error }) => {
        if (!alive) return
        if (error) toast(`โหลดค่าใช้จ่ายออฟฟิศไม่สำเร็จ: ${error.message}`, 'error')
        setExpenses(data || [])
        setLoading(false)
      })
    return () => { alive = false }
  }, [month])

  const cost = officeCost(expenses)
  const rows = useMemo(() => allocateOfficeCost(cost, logs.filter((l) => l.month === month)), [cost, logs, month])
  const charged = rows.filter((r) => r.key !== OFFICE).reduce((s, r) => s + r.amount, 0)

  return (
    <div className={`${card} space-y-3 p-4 text-sm`}>
      <SectionTitle icon={Building2}>ปันส่วนค่าใช้จ่ายออฟฟิศ</SectionTitle>
      <MonthField month={month} setMonth={setMonth} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <div className="text-xs text-slate-500">ค่าใช้จ่ายออฟฟิศ (ก่อน VAT, {expenses.length} รายการ)</div>
          <div className="text-lg font-bold tabular-nums">{loading ? '...' : baht(cost)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <div className="text-xs text-slate-500">ปันเข้าต้นทุนหน้างาน</div>
          <div className="text-lg font-bold tabular-nums text-[var(--primary)]">{baht(charged)}</div>
        </div>
      </div>
      <table className="w-full text-sm">
        <thead className="erp-thead">
          <tr><th className="px-3 py-2.5">หน้างาน</th><th className="px-3 py-2.5 text-right">วันทำงานรวม</th><th className="px-3 py-2.5 text-right">%</th><th className="px-3 py-2.5 text-right">ค่าใช้จ่ายที่ปันส่วน</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.length === 0 && <tr><td colSpan={4} className="erp-empty">ยังไม่มีการลงหน้างานหรือค่าใช้จ่ายออฟฟิศในเดือนนี้</td></tr>}
          {rows.map((r) => (
            <tr key={r.key} className={rowCls}>
              <td className="px-3 py-2.5">{siteName(r.key)}{r.key === OFFICE && <span className="ml-1 text-slate-400">(ไม่ปันเข้างาน)</span>}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{r.days}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{r.pct.toFixed(2)}%</td>
              <td className="px-3 py-2.5 text-right tabular-nums font-semibold">{baht(r.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function SalaryTab({ staff, logs, month, setMonth, siteName, canWrite }) {
  const [amounts, setAmounts] = useState({})
  const [saving, setSaving] = useState(false)
  const [ver, setVer] = useState(0)
  useEffect(() => {
    let alive = true
    supabase.from('staff_salaries').select('staff_id, amount').eq('month', month).then(({ data, error }) => {
      if (!alive) return
      if (error) toast(`โหลดเงินเดือนไม่สำเร็จ (รัน migration 112 แล้วหรือยัง): ${error.message}`, 'error')
      setAmounts(Object.fromEntries((data || []).map((r) => [r.staff_id, String(r.amount)])))
    })
    return () => { alive = false }
  }, [month, ver])

  const monthLogs = useMemo(() => logs.filter((l) => l.month === month), [logs, month])
  const shares = useMemo(() => personShares(monthLogs), [monthLogs])
  const salaries = useMemo(() => Object.fromEntries(Object.entries(amounts).map(([k, v]) => [k, Number(v) || 0])), [amounts])
  const rows = useMemo(() => allocateSalaries(salaries, monthLogs), [salaries, monthLogs])
  const total = rows.reduce((s, r) => s + r.amount, 0)
  const charged = rows.filter((r) => r.key !== OFFICE).reduce((s, r) => s + r.amount, 0)
  const people = staff.filter((s) => s.active || amounts[s.id])

  const save = async () => {
    if (!canWrite()) return
    if (Object.values(amounts).some((v) => v !== '' && !(Number(v) >= 0))) return toast('เงินเดือนต้องเป็นตัวเลขไม่ติดลบ', 'error')
    setSaving(true)
    const keep = Object.entries(amounts).filter(([, v]) => v !== '')
    const drop = Object.entries(amounts).filter(([, v]) => v === '').map(([k]) => k)
    let { error } = keep.length
      ? await supabase.from('staff_salaries').upsert(keep.map(([staff_id, v]) => ({ staff_id, month, amount: Number(v) })), { onConflict: 'staff_id,month' })
      : { error: null }
    if (!error && drop.length) ({ error } = await supabase.from('staff_salaries').delete().eq('month', month).in('staff_id', drop))
    setSaving(false)
    if (error) return toast(errorMessage(error), 'error')
    toast(`บันทึกเงินเดือนเดือน ${month} แล้ว`, 'success')
    setVer((v) => v + 1)
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className={`${card} space-y-3 p-4 text-sm`}>
        <SectionTitle icon={Wallet}>เงินเดือนรายคน</SectionTitle>
        <div className="flex flex-wrap items-end gap-3">
          <MonthField month={month} setMonth={setMonth} />
          <Button className="ml-auto" loading={saving} icon={<Save className="h-4 w-4" />} onClick={save}>บันทึกเงินเดือน</Button>
        </div>
        <p className="text-slate-500">เงินเดือนแต่ละคนแบ่งเข้าหน้างานตาม % วันที่คนนั้นลงหน้างานในเดือนเดียวกัน เว้นว่าง = ไม่มีเงินเดือนเดือนนี้</p>
        <table className="w-full text-sm">
          <thead className="erp-thead">
            <tr><th className="px-3 py-2.5">ชื่อ-สกุล</th><th className="px-3 py-2.5">ลงหน้างาน</th><th className="px-3 py-2.5 w-40 text-right">เงินเดือน</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {people.length === 0 && <tr><td colSpan={3} className="erp-empty">ยังไม่มีรายชื่อ เพิ่มได้ที่แท็บบันทึกลงหน้างาน</td></tr>}
            {people.map((p) => {
              const sites = shares[p.id]?.sites
              return (
                <tr key={p.id} className={rowCls}>
                  <td className="px-3 py-2.5">{p.name} <span className="text-slate-400">({p.division})</span></td>
                  <td className="px-3 py-2.5 text-slate-500">
                    {sites ? Object.entries(sites).map(([k, x]) => `${siteName(k)} ${x.pct}%`).join(', ') : 'ไม่ได้ลง (ออฟฟิศ 100%)'}
                  </td>
                  <td className="px-3 py-2.5">
                    <CurrencyInput showScaleHelper={false} className={`${inputCls} w-full text-right`} value={amounts[p.id] ?? ''}
                      onChange={(v) => setAmounts((a) => ({ ...a, [p.id]: v }))} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className={`${card} space-y-3 p-4 text-sm`}>
        <SectionTitle icon={PieChart}>สรุปปันส่วนเงินเดือน</SectionTitle>
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"><div className="text-xs text-slate-500">เงินเดือนรวม</div><div className="text-lg font-bold tabular-nums">{baht(total)}</div></div>
          <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"><div className="text-xs text-slate-500">ปันเข้าต้นทุนหน้างาน</div><div className="text-lg font-bold tabular-nums text-[var(--primary)]">{baht(charged)}</div></div>
        </div>
        <table className="w-full text-sm">
          <thead className="erp-thead">
            <tr><th className="px-3 py-2.5">หน้างาน</th><th className="px-3 py-2.5 text-right">%</th><th className="px-3 py-2.5 text-right">เงินเดือนที่ปันส่วน</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.length === 0 && <tr><td colSpan={3} className="erp-empty">ยังไม่มีเงินเดือนในเดือนนี้</td></tr>}
            {rows.map((r) => (
              <tr key={r.key} className={rowCls}>
                <td className="px-3 py-2.5">{siteName(r.key)}{r.key === OFFICE && <span className="ml-1 text-slate-400">(ไม่ปันเข้างาน)</span>}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{total ? ((r.amount / total) * 100).toFixed(2) : '0.00'}%</td>
                <td className="px-3 py-2.5 text-right tabular-nums font-semibold">{baht(r.amount)}</td>
              </tr>
            ))}
          </tbody>
          {rows.length > 0 && (
            <tfoot className="border-t-2 border-slate-200 dark:border-slate-700 font-bold">
              <tr><td className="px-3 py-2.5">รวม</td><td className="px-3 py-2.5 text-right tabular-nums">100.00%</td><td className="px-3 py-2.5 text-right tabular-nums">{baht(total)}</td></tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  )
}

// Posts one JV per project for the month: office cost share + salary share (office's own share is not moved).
function PostAllocationBar({ logs, month, canPost }) {
  const [isPosted, setIsPosted] = useState(false)
  const [busy, setBusy] = useState(false)
  const refresh = useCallback(() => postedKeys(allocPrefix(month)).then((k) => setIsPosted(k.size > 0)), [month])
  useEffect(() => { refresh() }, [refresh])

  const post = async () => {
    if (!canPost()) return
    setBusy(true)
    try {
      const [exp, sal] = await Promise.all([
        supabase.from('expenses').select('project_id, status, is_asset, subtotal, total_amount').is('project_id', null)
          .gte('expense_date', `${month}-01`).lt('expense_date', nextMonthStart(month)),
        supabase.from('staff_salaries').select('staff_id, amount').eq('month', month),
      ])
      if (exp.error || sal.error) return toast(errorMessage(exp.error || sal.error), 'error')
      const monthLogs = logs.filter((l) => l.month === month)
      const entries = allocationEntries(
        month,
        allocateOfficeCost(officeCost(exp.data || []), monthLogs),
        allocateSalaries(Object.fromEntries((sal.data || []).map((r) => [r.staff_id, r.amount])), monthLogs)
      )
      if (await postModuleJvs(allocPrefix(month), entries, `ปันส่วนเดือน ${month}`)) refresh()
    } finally {
      setBusy(false)
    }
  }
  const unpost = async () => {
    if (canPost() && (await unpostModuleJvs(allocPrefix(month), `ปันส่วนเดือน ${month}`))) refresh()
  }

  return (
    <div className={`${card} flex flex-wrap items-center gap-3 p-3 text-sm`}>
      <span className={isPosted ? 'font-semibold text-emerald-700' : 'text-slate-500'}>
        {isPosted ? `ลงบัญชีปันส่วนเดือน ${month} แล้ว` : `ยังไม่ลงบัญชีปันส่วนเดือน ${month}`}
      </span>
      <span className="text-slate-400">ค่าใช้จ่ายออฟฟิศ Dr 5150-01 / Cr 5270-01 · เงินเดือน Dr 5120-01 / Cr 5210-01 แยกตามหน้างาน</span>
      <div className="ml-auto flex gap-2">
        <Button loading={busy} icon={<BookCheck className="h-4 w-4" />} onClick={post}>{isPosted ? 'ลงบัญชีใหม่' : 'ลงบัญชีปันส่วน'}</Button>
        {isPosted && <Button variant="secondary" onClick={unpost}>ยกเลิกการลงบัญชี</Button>}
      </div>
    </div>
  )
}
