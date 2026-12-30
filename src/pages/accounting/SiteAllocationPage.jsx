import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, Trash2, Save, MapPin, Calendar, ClipboardList, Users, PieChart, Building2, Wallet, BookCheck, ChevronRight, Info } from 'lucide-react'
import { supabase, fetchAll } from '../../lib/supabase'
import { toast } from '../../lib/toast'
import { baht } from '../../lib/projects'
import { localToday } from '../../lib/dates'
import { requireWrite, errorMessage } from '../../lib/permissions'
import { useAuth } from '../../context/AuthContext'
import { OFFICE, OFFICE_EXPENSE_COLUMNS, STAFF_DIVISIONS, allocateOfficeCost, allocateSalaries, officeCost, officeShareValues, personShares, wrongMonthReason } from '../../lib/siteAllocation'
import Button from '../../components/common/Button'
import PageHeader from '../../components/common/PageHeader'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import CurrencyInput from '../../components/CurrencyInput'
import StatusBadge from '../../components/common/StatusBadge'
import { allocationEntries, allocPrefix } from '../../lib/moduleJournal'
import { loadContractProjects } from '../../lib/projectCostData'
import { postedKeys, postModuleJvs, unpostModuleJvs } from '../../lib/moduleJournalApi'
import InlineNote from '../../components/common/InlineNote'
import FilterSelect from '../../components/common/FilterSelect'
import Select from '../../components/common/Select'

const inputCls = 'erp-field'
const card = 'rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm'
const SectionTitle = ({ icon: Icon, children }) => (
  <div className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-300"><Icon className="h-4 w-4 text-slate-400" />{children}</div>
)
const MonthField = ({ month, setMonth }) => (
  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
    <span className="inline-flex items-center gap-1 whitespace-nowrap"><Calendar className="h-3.5 w-3.5 text-slate-400" />เดือน</span>
    <input type="month" className={`${inputCls} !w-auto min-w-[10.5rem] !py-1.5`} value={month} onChange={(e) => setMonth(e.target.value)} />
  </label>
)
const rowCls = 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
// Steps in the order a user works through a month
const TABS = [
  { key: 'log', step: 1, icon: ClipboardList, label: 'บันทึกวันลงหน้างาน', desc: 'ใช้ปันส่วนเงินเดือน' },
  { key: 'report', step: 2, icon: PieChart, label: 'ดูสัดส่วน % หน้างาน', desc: 'ตรวจสัดส่วนวันทำงานรายคน' },
  { key: 'alloc', step: 3, icon: Building2, label: 'ปันส่วนค่าใช้จ่ายออฟฟิศ', desc: 'แบ่งตามมูลค่าสัญญาของโครงการ' },
  { key: 'salary', step: 4, icon: Wallet, label: 'ปันส่วนเงินเดือน', desc: 'กรอกเงินเดือนแล้วแบ่งเข้าหน้างาน' },
]
const thaiMonth = (m) => {
  const [y, mm] = m.split('-').map(Number)
  return y && mm ? new Date(y, mm - 1, 1).toLocaleDateString('th-TH', { month: 'long', year: 'numeric' }) : m
}
const Kpi = ({ label, value, accent = false }) => (
  <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-800/40">
    <div className="text-xs text-slate-500 dark:text-slate-400">{label}</div>
    <div className={`text-lg font-bold tabular-nums ${accent ? 'text-[var(--primary)]' : 'text-slate-900 dark:text-slate-100'}`}>{value}</div>
  </div>
)
const Hint = ({ children }) => (
  <p className="flex items-start gap-1.5 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:bg-sky-950/40 dark:text-sky-300"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />{children}</p>
)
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
  const [loadError, setLoadError] = useState('')
  const [logsReady, setLogsReady] = useState(false) // saving replaces the whole month, so it needs the saved rows on screen first

  const load = useCallback(async () => {
    const [s, p, l] = await Promise.all([
      supabase.from('site_staff').select('*').order('name'),
      supabase.from('projects').select('id, project_code, project_name, start_date, end_date, contract_extension_end').order('project_name'),
      fetchAll(() => supabase.from('staff_site_logs').select('*').order('month').order('created_at').order('id')),
    ])
    const err = s.error || l.error
    setLoadError(err ? `${loadErrorOf({ error: err })} (รัน migration 109 แล้วหรือยัง)` : loadErrorOf(p))
    setStaff(s.data || [])
    setProjects(p.data || [])
    setLogs(l.data || [])
    setLogsReady(!err)
  }, [])
  useEffect(() => { load() }, [load])

  const siteName = useCallback((key) => (key === OFFICE ? 'ออฟฟิศ' : projects.find((p) => p.id === key)?.project_name || 'โครงการที่ลบแล้ว'), [projects])
  const canWrite = () => requireWrite(profile?.role, 'accounting')

  return (
    <div className="space-y-3">
      <PageHeader
        icon={MapPin}
        title="ลงหน้างาน & ปันส่วนค่าใช้จ่ายออฟฟิศ"
        subtitle="บันทึกวันที่แต่ละคนลงหน้างานต่อเดือน ปันส่วนเงินเดือนตามวันทำงาน และค่าใช้จ่ายออฟฟิศตามมูลค่าสัญญา"
      />
      <LoadError error={loadError} onRetry={load} />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {TABS.map((t) => {
          const active = tab === t.key
          const Icon = t.icon
          return (
            <button key={t.key} type="button" onClick={() => setTab(t.key)}
              className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${active
                ? 'border-[var(--primary)] bg-white ring-2 ring-[var(--primary)]/20 dark:bg-slate-900'
                : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'}`}>
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${active ? 'bg-[var(--primary)] text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'}`}>{t.step}</span>
              <span className="min-w-0 flex-1">
                <span className={`flex items-center gap-1.5 text-sm font-semibold ${active ? 'text-slate-900 dark:text-slate-100' : 'text-slate-700 dark:text-slate-300'}`}><Icon className="h-3.5 w-3.5 shrink-0 text-slate-400" /><span className="truncate">{t.label}</span></span>
                <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">{t.desc}</span>
              </span>
              <ChevronRight className={`h-4 w-4 shrink-0 ${active ? 'text-[var(--primary)]' : 'text-slate-300 dark:text-slate-600'}`} />
            </button>
          )
        })}
      </div>
      {tab !== 'report' && (
        <div className={`${card} flex flex-wrap items-center gap-3 px-3.5 py-2 text-xs`}>
          <MonthField month={month} setMonth={setMonth} />
          <div className="text-slate-500 dark:text-slate-400">กำลังทำงานกับเดือน <span className="font-semibold text-slate-900 dark:text-slate-100">{thaiMonth(month)}</span></div>
        </div>
      )}
      {tab === 'log' && <LogTab {...{ staff, projects, logs, month, setMonth, canWrite, logsReady, reload: load }} />}
      {tab === 'report' && <ReportTab {...{ staff, logs, siteName }} />}
      {tab === 'alloc' && <PostAllocationBar {...{ month, canPost: () => requireWrite(profile?.role, 'accounting') }} />}
      {tab === 'alloc' && <AllocTab {...{ month, siteName }} />}
      {tab === 'salary' && <SalaryTab {...{ staff, logs, month, setMonth, siteName, canWrite }} />}
    </div>
  )
}

function LogTab({ staff, projects, logs, month, setMonth, canWrite, logsReady, reload }) {
  const [rows, setRows] = useState([])
  const [newName, setNewName] = useState('')
  const [newDiv, setNewDiv] = useState('โยธา')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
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
    if (!logsReady) return toast('ข้อมูลเดิมยังโหลดไม่สำเร็จ จึงยังบันทึกไม่ได้ กดลองใหม่ก่อน', 'error')
    if (rows.some((r) => !r.staff_id || !(Number(r.days) > 0) || Number(r.days) > 31)) return toast('ทุกแถวต้องมีชื่อ และจำนวนวัน 0-31', 'error')
    const perPerson = {}
    for (const r of rows) perPerson[r.staff_id] = (perPerson[r.staff_id] || 0) + Number(r.days)
    if (Object.values(perPerson).some((d) => d > 31)) return toast('วันรวมของบางคนเกิน 31 วันในเดือนนี้', 'error')
    // an empty list is let through, so a wrong month can still be cleared
    const wrong = rows.length ? wrongMonthReason(month, localToday(), projects.filter((p) => rows.some((r) => r.project_id === p.id))) : ''
    if (wrong) return toast(wrong, 'error')
    setSaving(true)
    try {
      // 221: the month is replaced in one transaction
      const { error } = await supabase.rpc('replace_site_logs', {
        p_month: month,
        p_rows: rows.map((r) => ({ staff_id: r.staff_id, project_id: r.project_id || null, days: Number(r.days), note: r.note.trim() || null })),
      })
      if (error) throw error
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
          <SectionTitle icon={ClipboardList}>วันลงหน้างาน · {thaiMonth(month)}</SectionTitle>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setRows((rs) => [...rs, { staff_id: rs.at(-1)?.staff_id || '', project_id: '', days: '', note: '' }])}>
              เพิ่มแถว
            </Button>
            <Button size="sm" loading={saving} disabled={!logsReady} icon={<Save className="h-4 w-4" />} onClick={save}>บันทึกเดือนนี้</Button>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Kpi label="จำนวนคน" value={new Set(rows.map((r) => r.staff_id).filter(Boolean)).size} />
          <Kpi label="วันทำงานรวม" value={rows.reduce((t, r) => t + (Number(r.days) || 0), 0)} />
          <Kpi label="จำนวนหน้างาน" value={new Set(rows.filter((r) => r.project_id).map((r) => r.project_id)).size} />
        </div>
        <Hint>เพิ่ม 1 แถวต่อ 1 คนต่อ 1 หน้างาน ถ้าไม่ได้ลงหน้างานให้เลือก "ออฟฟิศ" แล้วกด "บันทึกเดือนนี้"</Hint>
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="erp-thead">
            <tr><th className="px-3 py-2">ชื่อ-สกุล</th><th className="px-3 py-2">หน้างาน</th><th className="px-3 py-2 w-24 text-right">จำนวนวัน</th><th className="px-3 py-2">หมายเหตุ</th><th className="w-8" /></tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.length === 0 && <tr><td colSpan={5} className="erp-empty">ยังไม่มีการลงหน้างานเดือนนี้</td></tr>}
            {rows.map((r, i) => (
              <tr key={i} className={`erp-input-row ${rowCls}`}>
                <td className="px-3 py-1.5">
                  <Select className={inputCls} value={r.staff_id} onChange={(e) => setRow(i, { staff_id: e.target.value })}>
                    <option value="">-- เลือก --</option>
                    {staff.filter((s) => s.active || s.id === r.staff_id).map((s) => <option key={s.id} value={s.id}>{s.name} ({s.division})</option>)}
                  </Select>
                </td>
                <td className="px-3 py-1.5">
                  <Select className={inputCls} value={r.project_id} onChange={(e) => setRow(i, { project_id: e.target.value })}>
                    <option value="">ออฟฟิศ (ไม่ลงหน้างาน)</option>
                    {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code ? `${p.project_code} · ` : ''}{p.project_name}</option>)}
                  </Select>
                </td>
                <td className="px-3 py-1.5"><input type="number" min="0.5" max="31" step="0.5" className={`${inputCls} w-full text-right`} value={r.days} onChange={(e) => setRow(i, { days: e.target.value })} /></td>
                <td className="px-3 py-1.5">
                  <InlineNote inputClassName={inputCls} ariaLabel={`หมายเหตุแถวที่ ${i + 1}`} value={r.note} onChange={(v) => setRow(i, { note: v })} />
                </td>
                <td className="text-center"><button type="button" className="text-rose-600" title="ลบแถว" onClick={() => { setRows((rs) => rs.filter((_, j) => j !== i)) }}><Trash2 className="h-4 w-4" /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>

      <div className={`${card} space-y-2.5 self-start p-3.5 text-sm`}>
        <SectionTitle icon={Users}>รายชื่อพนักงานและฝ่าย ({staff.length})</SectionTitle>
        <p className="text-xs text-slate-500 dark:text-slate-400">เพิ่มชื่อที่นี่ก่อน แล้วจึงเลือกในตารางวันลงหน้างาน</p>
        <div className="space-y-2">
          <input
            className={`${inputCls} w-full`}
            placeholder="พิมพ์ชื่อ-สกุลพนักงาน..."
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addStaff() } }}
          />
          <div className="flex items-center gap-2">
            <Select className={`${inputCls} min-w-0 flex-1`} value={newDiv} onChange={(e) => setNewDiv(e.target.value)}>
              {STAFF_DIVISIONS.map((d) => <option key={d}>{d}</option>)}
            </Select>
            <Button variant="secondary" size="sm" className="shrink-0 whitespace-nowrap" icon={<Plus className="h-4 w-4" />} onClick={addStaff}>
              เพิ่ม
            </Button>
          </div>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {staff.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-2 py-1.5">
              <span className="min-w-0 truncate text-sm font-medium text-slate-800 dark:text-slate-200">{s.name}</span>
              <Select className={`${inputCls} !w-auto min-w-[6.5rem] !py-1 text-xs shrink-0`} value={s.division} onChange={(e) => setDivision(s, e.target.value)}>{STAFF_DIVISIONS.map((d) => <option key={d}>{d}</option>)}</Select>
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
      <Hint>% คำนวณจากวันที่แต่ละคนลงหน้างาน เทียบกับวันทำงานรวมของคนนั้นในช่วงที่เลือก</Hint>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-2 dark:border-slate-800 dark:bg-slate-800/40">
        <FilterSelect
          value={mode}
          ariaLabel="ช่วง"
          onChange={(v) => { setMode(v); setPeriod(localToday().slice(0, v === 'month' ? 7 : 4)) }}
          options={[{ value: 'month', label: 'รายเดือน' }, { value: 'year', label: 'รายปี' }]}
          className="w-40"
        />
        {mode === 'month'
          ? <input type="month" className={inputCls} value={period} onChange={(e) => setPeriod(e.target.value)} />
          : <input type="number" className={`${inputCls} w-24`} value={period} onChange={(e) => setPeriod(e.target.value)} />}
        <FilterSelect
          value={staffId}
          ariaLabel="พนักงาน"
          fallback="person"
          onChange={setStaffId}
          options={[{ value: '', label: 'ทุกคน' }, ...staff.map((s) => ({ value: s.id, label: s.name }))]}
          className="w-48"
        />
        <FilterSelect
          value={division}
          ariaLabel="ฝ่าย"
          onChange={setDivision}
          options={[{ value: '', label: 'ทุกฝ่าย' }, ...STAFF_DIVISIONS.map((d) => ({ value: d, label: d }))]}
          className="w-44"
        />
      </div>
      <table className="w-full text-sm">
        <thead className="erp-thead">
          <tr><th className="px-3 py-2">ชื่อ-สกุล</th><th className="px-3 py-2">ฝ่าย</th><th className="px-3 py-2">หน้างาน</th><th className="px-3 py-2 text-right">วัน</th><th className="px-3 py-2 text-right">% ของวันทำงาน</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {people.length === 0 && <tr><td colSpan={5} className="erp-empty">ไม่มีข้อมูลในช่วงที่เลือก</td></tr>}
          {people.flatMap((s) => {
            const p = shares[s.id]
            const sites = Object.entries(p.sites).sort((a, b) => b[1].days - a[1].days)
            return sites.map(([k, v], i) => (
              <tr key={`${s.id}-${k}`} className={`${rowCls} ${i === 0 ? 'border-t-2 border-slate-200 dark:border-slate-700' : ''}`}>
                <td className="px-3 py-1.5 font-semibold">{i === 0 ? `${s.name} (รวม ${p.total} วัน)` : ''}</td>
                <td className="px-3 py-1.5">{i === 0 ? s.division : ''}</td>
                <td className="px-3 py-1.5">{siteName(k)}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{v.days}</td>
                <td className="px-3 py-1.5 text-right tabular-nums font-semibold">{v.pct.toFixed(2)}%</td>
              </tr>
            ))
          })}
        </tbody>
      </table>
    </div>
  )
}

const fetchOfficeExpenses = (month) =>
  fetchAll(() => supabase.from('expenses').select(OFFICE_EXPENSE_COLUMNS).is('project_id', null)
    .gte('expense_date', `${month}-01`).lt('expense_date', nextMonthStart(month)))

/** Projects with their contract value; throws when a source fails, because a missing project would change every share. */
const fetchContractProjects = async () => {
  const warn = []
  const projects = await loadContractProjects(supabase, warn)
  if (warn.length) throw new Error(warn.join(' · '))
  return projects
}

function AllocTab({ month, siteName }) {
  const [expenses, setExpenses] = useState([])
  const [contracts, setContracts] = useState([])
  useEffect(() => {
    fetchContractProjects().then(setContracts).catch((e) => toast(`โหลดมูลค่าสัญญาไม่สำเร็จ: ${e.message}`, 'error'))
  }, [])
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    let alive = true
    setLoading(true)
    fetchOfficeExpenses(month)
      .then(({ data, error }) => {
        if (!alive) return
        if (error) toast(`โหลดค่าใช้จ่ายออฟฟิศไม่สำเร็จ: ${error.message}`, 'error')
        setExpenses(data || [])
        setLoading(false)
      })
    return () => { alive = false }
  }, [month])

  const { total: cost, byAccount, count, unposted } = useMemo(() => officeCost(expenses), [expenses])
  const { values, skipped } = useMemo(() => officeShareValues(contracts, month), [contracts, month])
  const rows = useMemo(() => allocateOfficeCost(byAccount, values), [byAccount, values])
  const charged = rows.reduce((s, r) => s + r.amount, 0)

  return (
    <div className={`${card} space-y-3 p-4 text-sm`}>
      <SectionTitle icon={Building2}>ปันส่วนค่าใช้จ่ายออฟฟิศ · {thaiMonth(month)}</SectionTitle>
      <Hint>ค่าใช้จ่ายที่ไม่ระบุโครงการในเดือนนี้ เฉพาะส่วนที่ลงบัญชีต้นทุน/ค่าใช้จ่าย (หมวด 5) แล้ว จะถูกแบ่งตามมูลค่าสัญญาก่อน VAT เข้าโครงการที่วันเริ่มและวันสิ้นสุดครอบเดือนนี้{unposted > 0 && ` · ไม่รวม ${unposted} ใบที่ไม่มีรายการบัญชีที่อนุมัติแล้ว`}</Hint>
      {skipped.length > 0 && (
        <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          ยังไม่ได้รับส่วนแบ่ง {skipped.length} โครงการ เพราะไม่มีวันเริ่ม/วันสิ้นสุด หรือไม่มีมูลค่าสัญญา: {skipped.map((p) => p.project_code || p.project_name).join(', ')}
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Kpi label={`ค่าใช้จ่ายออฟฟิศ (${count} รายการ)`} value={loading ? '...' : baht(cost)} />
        <Kpi label="ปันเข้าต้นทุนหน้างาน" value={baht(charged)} accent />
        <Kpi label="คงอยู่ที่ออฟฟิศ" value={baht(cost - charged)} />
      </div>
      <table className="w-full text-sm">
        <thead className="erp-thead">
          <tr><th className="px-3 py-2">หน้างาน</th><th className="px-3 py-2 text-right">มูลค่าสัญญา (ก่อน VAT)</th><th className="px-3 py-2 text-right">%</th><th className="px-3 py-2 text-right">ค่าใช้จ่ายที่ปันส่วน</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.length === 0 && <tr><td colSpan={4} className="erp-empty">ยังไม่มีค่าใช้จ่ายออฟฟิศ หรือไม่มีโครงการที่ดำเนินการในเดือนนี้</td></tr>}
          {rows.map((r) => (
            <tr key={r.key} className={rowCls}>
              <td className="px-3 py-1.5">{siteName(r.key)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{baht(r.value)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{r.pct.toFixed(2)}%</td>
              <td className="px-3 py-1.5 text-right tabular-nums font-semibold">{baht(r.amount)}</td>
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
    const keep = Object.entries(amounts).filter(([, v]) => v !== '')
    const wrong = keep.length ? wrongMonthReason(month, localToday()) : ''
    if (wrong) return toast(wrong, 'error')
    setSaving(true)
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionTitle icon={Wallet}>เงินเดือนรายคน · {thaiMonth(month)}</SectionTitle>
          <Button size="sm" loading={saving} icon={<Save className="h-4 w-4" />} onClick={save}>บันทึกเงินเดือน</Button>
        </div>
        <Hint>เงินเดือนแต่ละคนแบ่งเข้าหน้างานตาม % วันที่คนนั้นลงหน้างานในเดือนเดียวกัน เว้นว่าง = ไม่มีเงินเดือนเดือนนี้ · ใช้ในรายงานต้นทุนเท่านั้น ไม่ลงบัญชี</Hint>
        <table className="w-full text-sm">
          <thead className="erp-thead">
            <tr><th className="px-3 py-2">ชื่อ-สกุล</th><th className="px-3 py-2">ลงหน้างาน</th><th className="px-3 py-2 w-40 text-right">เงินเดือน</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {people.length === 0 && <tr><td colSpan={3} className="erp-empty">ยังไม่มีรายชื่อ เพิ่มได้ที่แท็บบันทึกลงหน้างาน</td></tr>}
            {people.map((p) => {
              const sites = shares[p.id]?.sites
              return (
                <tr key={p.id} className={rowCls}>
                  <td className="px-3 py-1.5">{p.name} <span className="text-slate-400">({p.division})</span></td>
                  <td className="px-3 py-1.5 text-slate-500">
                    {sites ? Object.entries(sites).map(([k, x]) => `${siteName(k)} ${x.pct}%`).join(', ') : 'ไม่ได้ลง (ออฟฟิศ 100%)'}
                  </td>
                  <td className="px-3 py-1.5">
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
          <Kpi label="เงินเดือนรวม" value={baht(total)} />
          <Kpi label="ปันเข้าต้นทุนหน้างาน" value={baht(charged)} accent />
        </div>
        <table className="w-full text-sm">
          <thead className="erp-thead">
            <tr><th className="px-3 py-2">หน้างาน</th><th className="px-3 py-2 text-right">%</th><th className="px-3 py-2 text-right">เงินเดือนที่ปันส่วน</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.length === 0 && <tr><td colSpan={3} className="erp-empty">ยังไม่มีเงินเดือนในเดือนนี้</td></tr>}
            {rows.map((r) => (
              <tr key={r.key} className={rowCls}>
                <td className="px-3 py-1.5">{siteName(r.key)}{r.key === OFFICE && <span className="ml-1 text-slate-400">(ไม่ปันเข้างาน)</span>}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{total ? ((r.amount / total) * 100).toFixed(2) : '0.00'}%</td>
                <td className="px-3 py-1.5 text-right tabular-nums font-semibold">{baht(r.amount)}</td>
              </tr>
            ))}
          </tbody>
          {rows.length > 0 && (
            <tfoot className="border-t-2 border-slate-200 dark:border-slate-700 font-bold">
              <tr><td className="px-3 py-1.5">รวม</td><td className="px-3 py-1.5 text-right tabular-nums">100.00%</td><td className="px-3 py-1.5 text-right tabular-nums">{baht(total)}</td></tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  )
}

// Posts one JV per project for the month: its office cost share (office's own share is not moved).
// Salaries are report only: payroll posts no journal, so there is no salary balance to move.
function PostAllocationBar({ month, canPost }) {
  const [isPosted, setIsPosted] = useState(false)
  const [busy, setBusy] = useState(false)
  const refresh = useCallback(() => postedKeys(allocPrefix(month)).then((k) => setIsPosted(k.size > 0)), [month])
  useEffect(() => { refresh() }, [refresh])

  const post = async () => {
    if (!canPost()) return
    setBusy(true)
    try {
      const [{ data, error }, contracts] = await Promise.all([fetchOfficeExpenses(month), fetchContractProjects()])
      if (error) return toast(errorMessage(error), 'error')
      const entries = allocationEntries(month, allocateOfficeCost(officeCost(data).byAccount, officeShareValues(contracts, month).values))
      if (await postModuleJvs(allocPrefix(month), entries, `ปันส่วนเดือน ${month}`)) refresh()
    } catch (e) {
      toast(errorMessage(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const unpost = async () => {
    if (canPost() && (await unpostModuleJvs(allocPrefix(month), `ปันส่วนเดือน ${month}`))) refresh()
  }

  return (
    <div className={`${card} flex flex-wrap items-center gap-3 p-3 text-sm`}>
      <BookCheck className="h-5 w-5 text-slate-400" />
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
          ลงบัญชีปันส่วน {thaiMonth(month)}
          <StatusBadge status={isPosted ? 'paid' : 'draft'} label={isPosted ? 'ลงบัญชีแล้ว' : 'ยังไม่ลงบัญชี'} />
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400">ค่าใช้จ่ายออฟฟิศ Dr 5150-01 / Cr บัญชีที่ค่าใช้จ่ายแต่ละใบลงไว้ แยกตามหน้างาน</div>
      </div>
      <div className="ml-auto flex gap-2">
        <Button loading={busy} icon={<BookCheck className="h-4 w-4" />} onClick={post}>{isPosted ? 'ลงบัญชีใหม่' : 'ลงบัญชีปันส่วน'}</Button>
        {isPosted && <Button variant="secondary" onClick={unpost}>ยกเลิกการลงบัญชี</Button>}
      </div>
    </div>
  )
}
