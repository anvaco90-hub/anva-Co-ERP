import { useCallback, useEffect, useMemo, useState } from 'react'
import { rowClick } from '../../lib/rowClick'
import { Plus, Trash2, HardHat, Search, Users, UserCog, Landmark } from 'lucide-react'
import { supabase, fetchAll } from '../../lib/supabase'
import { useOutletContext } from 'react-router-dom'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import { createDefaultAccountingDateFilter, matchesAccountingDateFilter } from '../../lib/accountingDateFilter'
import { toast } from '../../lib/toast'
import { tryDeleteDocument, showBlockedByLinks } from '../../lib/deleteFlow'
import { baht } from '../../lib/projects'
import { requireWrite, errorMessage } from '../../lib/permissions'
import { useAuth } from '../../context/AuthContext'
import { isHourly, laborHistory, laborTotals, laborWht, lineAmount, lineDays, lineQty, lineUnit, nextDay, validateLaborLines, workDays } from '../../lib/dailyLabor'
import Button from '../../components/common/Button'
import PageHeader from '../../components/common/PageHeader'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import Modal from '../../components/common/Modal'
import DetailModal from '../../components/common/DetailModal'
import { DetailSplit } from '../../components/common/DetailSplit'
import CurrencyInput from '../../components/CurrencyInput'
import WhtRateRadio from '../../components/WhtRateRadio'
import { parseWhtRate, whtRateToInput } from '../../lib/whtRate'
import SearchableSelect from '../../components/SearchableSelect'
import { RADIO, RADIO_LABEL } from '../../lib/formChoices'
import { fieldErrorClass } from '../../components/FieldError'
import StatusBadge from '../../components/common/StatusBadge'
import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import { PAY_ACCOUNTS, laborEntries, laborPrefix } from '../../lib/moduleJournal'
import { assertNotPosted, POSTED_EDIT_BLOCKED, postedKeys, postModuleJvs, unpostModuleJvs } from '../../lib/moduleJournalApi'
import { localToday } from '../../lib/dates'
import { formatThaiDate } from '../../lib/accounting'
import InlineNote from '../../components/common/InlineNote'
import Select from '../../components/common/Select'
import StatusTabs from '../../components/common/StatusTabs'
import AlertBanner from '../../components/common/AlertBanner'

const inputCls = 'erp-field'
const money = (v) => <span className="tabular-nums">{baht(v || 0)} บาท</span>
const thDate = (d) => (d ? formatThaiDate(d) : '-')
const emptyLine = (prev) => ({
  worker_name: '',
  position: prev?.position || '',
  work_detail: '',
  pay_unit: prev?.pay_unit || 'day',
  hours: '',
  project_id: prev?.project_id || '',
  start_date: prev?.start_date || '',
  end_date: prev?.end_date || '',
  days: '',
  daily_rate: prev?.daily_rate || '',
  pay_via_lead: prev?.pay_via_lead || false,
  note: '',
})

export default function DailyLaborPage() {
  const { profile } = useAuth()
  const [sheets, setSheets] = useState([])
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [posted, setPosted] = useState(new Set())
  const [payCode, setPayCode] = useState(PAY_ACCOUNTS[0][0])
  const [q, setQ] = useState('')
  const [viewing, setViewing] = useState(null)
  const [detailReady, setDetailReady] = useState(true) // columns of migration 236
  const [tab, setTab] = useState('sheets') // 'sheets' | 'history'
  const [histProject, setHistProject] = useState('')
  const [histUnit, setHistUnit] = useState('')
  const outletCtx = useOutletContext() || {}
  const [localDateFilter, setLocalDateFilter] = useState(createDefaultAccountingDateFilter)
  const dateFilter = outletCtx.dateFilter || localDateFilter
  const setDateFilter = outletCtx.setDateFilter || setLocalDateFilter
  const [editing, setEditing] = useState(null) // null | sheet draft { id?, title, lead_*, notes, status, lines }

  const load = useCallback(async () => {
    setLoading(true)
    const [s, p, d] = await Promise.all([
      // paged: PostgREST cuts a plain select at 1000 rows without saying so; newest-first order is applied below
      fetchAll(() => supabase.from('daily_labor_sheets').select('*, daily_labor_lines(*)')),
      supabase.from('projects').select('id, project_name, project_code').order('project_name'),
      supabase.from('daily_labor_lines').select('pay_unit').limit(1),
    ])
    // without 236 the save RPC drops position, detail and hours without an error, so the form refuses to save them
    setDetailReady(!d.error)
    setLoadError(s.error ? `${loadErrorOf(s)} (รัน migration 105 แล้วหรือยัง)` : loadErrorOf(p))
    setSheets((s.data || []).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))))
    setPosted(await postedKeys('LABOR:'))
    setProjects(p.data || [])
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  const projectName = (id) => projects.find((p) => p.id === id)?.project_name || '-'

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return sheets.filter((s) => {
      if (t && ![s.title, s.lead_name, s.notes].some((v) => String(v || '').toLowerCase().includes(t))) return false
      // sheet date = earliest line start date, else when it was created
      const starts = (s.daily_labor_lines || []).map((l) => l.start_date).filter(Boolean).sort()
      return matchesAccountingDateFilter(starts[0] || s.created_at, dateFilter)
    })
  }, [sheets, q, dateFilter])

  const history = useMemo(
    () => laborHistory(sheets, { dateFilter, query: q, projectId: histProject, unit: histUnit }),
    [sheets, dateFilter, q, histProject, histUnit]
  )

  const openNew = () => {
    if (!requireWrite(profile?.role, 'expenses')) return
    setEditing({ title: '', lead_name: '', lead_bank_name: '', lead_bank_account_no: '', notes: '', status: 'ร่าง', lines: [emptyLine()] })
  }
  const openEdit = (sheet) => {
    if (isPosted(sheet)) { toast(POSTED_EDIT_BLOCKED, 'error'); return }
    setEditing({
      ...sheet,
      lead_name: sheet.lead_name || '', // saved as null when empty; save() calls .trim()
      lines: [...(sheet.daily_labor_lines || [])]
        .sort((a, b) => a.seq - b.seq)
        // amount is worked out again while editing; the stored one would keep the tax and net of the old figures
        .map(({ amount: _saved, ...l }) => ({
          ...l, project_id: l.project_id || '', days: l.days ?? '', note: l.note || '',
          position: l.position || '', work_detail: l.work_detail || '', pay_unit: l.pay_unit || 'day', hours: l.hours ?? '',
        })),
    })
  }

  const remove = async (sheet) => {
    if (!requireWrite(profile?.role, 'expenses')) return
    let unpostInstead = false
    try {
      const { deleted } = await tryDeleteDocument({
        type: 'LABOR',
        id: sheet.id,
        docNo: sheet.title,
        remove: async () => {
          const { error } = await supabase.from('daily_labor_sheets').delete().eq('id', sheet.id)
          if (error) throw error
        },
        deps: {
          showBlocked: async (a) => {
            unpostInstead = await showBlockedByLinks(isPosted(sheet) ? { ...a, actionLabel: 'ยกเลิกลงบัญชี' } : a)
          },
        },
      })
      if (deleted) load()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
    if (unpostInstead) await unpost(sheet)
  }

  const isPosted = (sheet) => [...posted].some((k) => k.startsWith(laborPrefix(sheet.id)))
  const post = async (sheet) => {
    if (!requireWrite(profile?.role, 'accounting')) return
    const entries = laborEntries(sheet, sheet.daily_labor_lines || [], payCode, sheet.paid_date || localToday())
    if (await postModuleJvs(laborPrefix(sheet.id), entries, `ค่าแรง "${sheet.title}"`)) load()
  }
  const unpost = async (sheet) => {
    if (!requireWrite(profile?.role, 'accounting')) return
    if (await unpostModuleJvs(laborPrefix(sheet.id), `ค่าแรง "${sheet.title}"`)) load()
  }

  return (
    <div className="space-y-4">
      <PageHeader
        icon={HardHat}
        title="จ่ายค่าแรงรายวัน / รายชั่วโมง"
        subtitle="คิดค่าแรงจากจำนวนวันหรือชั่วโมง × อัตรา แยกหน้างานได้ และรวมยอดโอนให้หัวหน้าช่าง"
        actions={
          <>
            <label className="flex flex-wrap items-center gap-2 whitespace-nowrap text-sm font-medium text-slate-600 dark:text-slate-300"><Landmark className="h-4 w-4 text-slate-400" />จ่ายจากบัญชี
              <Select className="erp-field w-auto min-w-[14rem]" value={payCode} onChange={(e) => setPayCode(e.target.value)}>
                {PAY_ACCOUNTS.map(([c, l]) => <option key={c} value={c}>{l}</option>)}
              </Select>
            </label>
            <Button icon={<Plus className="h-4 w-4" />} onClick={openNew}>สร้างรายการค่าแรง</Button>
          </>
        }
      />
      <LoadError error={loadError} onRetry={load} loading={loading} />
      {!loading && !loadError && !detailReady && (
        <AlertBanner tone="amber" title="ยังบันทึกค่าแรงรายชั่วโมง หน้าที่ และรายละเอียดงานไม่ได้" detail="ต้องรัน migration 236 ก่อน" />
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3">
          <StatusTabs
            ariaLabel="เลือกมุมมอง"
            items={[{ key: 'sheets', label: 'รอบจ่าย', count: shown.length }, { key: 'history', label: 'ประวัติจ่ายรายคน', count: history.rows.length }]}
            value={tab}
            onChange={setTab}
            summary={tab === 'history' && <>{history.people} คน · รวมก่อนหัก ณ ที่จ่าย <b>{baht(history.total)}</b> บาท</>}
          />
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="erp-field pl-9" placeholder={tab === 'history' ? 'ค้นหาชื่อคนงาน หน้าที่ หรือรายละเอียดงาน...' : 'ค้นหาชื่อรายการ หรือหัวหน้าช่าง...'} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {tab === 'history' && (
            <>
              <Select aria-label="โครงการ" className="erp-field w-auto min-w-[12rem]" value={histProject} onChange={(e) => setHistProject(e.target.value)}>
                <option value="">ทุกโครงการ</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.project_name}</option>)}
              </Select>
              <Select aria-label="ประเภทค่าแรง" className="erp-field w-auto min-w-[10rem]" value={histUnit} onChange={(e) => setHistUnit(e.target.value)}>
                <option value="">ทุกประเภทค่าแรง</option>
                <option value="day">จ่ายรายวัน</option>
                <option value="hour">จ่ายรายชั่วโมง</option>
              </Select>
            </>
          )}
        </div>
        <AccountingDateFilter className="mb-3" value={dateFilter} onChange={setDateFilter} dateLabel={tab === 'history' ? 'วันที่จ่าย' : 'วันเริ่มงาน'} />
        {tab === 'history' ? (
          <HistoryTable rows={history.rows} loading={loading} projectName={projectName} onOpen={setViewing} />
        ) : (
        <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="erp-thead">
            <tr>
              <th className="py-2 px-3">รายการ</th>
              <th className="py-2 px-3">หน้างาน</th>
              <th className="py-2 px-3 text-center">คน</th>
              <th className="py-2 px-3">หัวหน้าช่าง</th>
              <th className="py-2 px-3 text-right">โอนหัวหน้าช่าง (สุทธิ)</th>
              <th className="py-2 px-3 text-right">ค่าแรงรวม</th>
              <th className="py-2 px-3 text-center">สถานะ</th>
              <th className="py-2 px-3 text-right">จัดการ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <tr><td colSpan={8} className="erp-empty">กำลังโหลดข้อมูล...</td></tr>
            ) : shown.length === 0 ? (
              <tr><td colSpan={8} className="erp-empty">ยังไม่มีรายการค่าแรง</td></tr>
            ) : (
              shown.map((s) => {
                const lines = s.daily_labor_lines || []
                const t = laborTotals(lines)
                const rate = Number(s.wht_rate) || 0
                const { net, leadNet } = laborWht(lines, rate)
                const sites = [...new Set(lines.map((l) => l.project_id).filter(Boolean))]
                return (
                  <tr key={s.id} {...rowClick(() => setViewing(s))} title="คลิกเพื่อดูรายละเอียด" className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="py-1.5 px-3 font-semibold text-slate-800 dark:text-slate-100">{s.title}</td>
                    <td className="py-1.5 px-3 text-slate-600 dark:text-slate-300">{sites.map(projectName).join(', ') || '-'}</td>
                    <td className="py-1.5 px-3 text-center tabular-nums">{new Set(lines.map((l) => l.worker_name)).size}</td>
                    <td className="py-1.5 px-3">{s.lead_name || '-'}</td>
                    <td className="py-1.5 px-3 text-right tabular-nums">
                      {t.viaLead ? baht(leadNet) : '-'}
                      {t.viaLead > 0 && rate > 0 && <div className="text-sm text-slate-500">ก่อนหัก {baht(t.viaLead)}</div>}
                    </td>
                    <td className="py-1.5 px-3 text-right tabular-nums font-semibold">
                      {baht(t.total)}
                      {rate > 0 && <div className="text-sm font-normal text-slate-500">โอนสุทธิ {baht(net)} (หัก {rate}%)</div>}
                    </td>
                    <td className="py-1.5 px-3 text-center"><StatusBadge status={s.status} />{s.paid_date && <div className="text-sm text-slate-500">{formatThaiDate(s.paid_date)}</div>}</td>
                    <td className="py-1.5 px-3 text-right tabular-nums whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {s.status === 'จ่ายแล้ว' && (isPosted(s)
                        ? <Button size="sm" variant="ghost" className="mr-1 text-emerald-700" title="กดเพื่อยกเลิกการลงบัญชี" onClick={() => unpost(s)}>ลงบัญชีแล้ว</Button>
                        : <Button size="sm" variant="secondary" className="mr-1" onClick={() => post(s)}>ลงบัญชี</Button>)}
                      <Button size="sm" variant="secondary" onClick={() => openEdit(s)}>เปิด</Button>
                      <Button size="sm" variant="ghost" className="ml-1" onClick={() => remove(s)}><Trash2 className="h-4 w-4" /></Button>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
        </div>
        )}
      </div>

      {viewing && (() => {
        const s = viewing
        const lines = s.daily_labor_lines || []
        const t = laborTotals(lines)
        const rate = Number(s.wht_rate) || 0
        const w = laborWht(lines, rate)
        return (
          <DetailModal icon={HardHat} kind="ค่าแรงรายวัน" no={s.title} status={<StatusBadge status={s.status} />} onClose={() => setViewing(null)}
            actions={<Button onClick={() => { setViewing(null); openEdit(s) }}>แก้ไข</Button>}>
            <DetailSplit
              info={[
                ['หัวหน้าช่าง', s.lead_name || '-'],
                ['จำนวนคน', `${new Set(lines.map((l) => l.worker_name)).size} คน`],
                ['วันที่จ่าย', thDate(s.paid_date)],
                ['บัญชีหัวหน้าช่าง', s.lead_bank_name ? `${s.lead_bank_name} ${s.lead_bank_account_no || ''}` : '-'],
                s.notes && ['หมายเหตุ', <span className="block whitespace-pre-line font-normal">{s.notes}</span>],
              ]}
              amounts={[
                { label: 'ค่าแรงรวม', value: baht(t.total || 0) },
                t.viaLead > 0 && { label: 'โอนผ่านหัวหน้าช่าง', value: baht(w.leadNet || 0) },
                rate > 0 && { label: `หัก ณ ที่จ่าย (${rate}%)`, value: baht(w.wht || 0) },
                { label: 'ยอดโอนสุทธิ', value: baht(w.net || 0), total: true },
              ]}
            />
            <section>
              <h4 className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">รายชื่อคนงาน ({lines.length} แถว)</h4>
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                <table className="w-full text-sm">
                  <thead className="erp-thead text-xs"><tr><th className="px-3 py-1.5">ชื่อ</th><th className="px-3 py-1.5">หน้างาน</th><th className="px-3 py-1.5">ช่วงวันที่</th><th className="px-3 py-1.5 text-right">จำนวน</th><th className="px-3 py-1.5 text-right">อัตรา</th><th className="px-3 py-1.5 text-right">รวม</th></tr></thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {lines.map((l, i) => (
                      <tr key={l.id || i} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-1.5">{l.worker_name}{l.pay_via_lead && <span className="ml-1 text-xs text-slate-400">(โอนผ่านหัวหน้า)</span>}<WorkNote line={l} /></td>
                        <td className="px-3 py-1.5">{projectName(l.project_id)}</td>
                        <td className="px-3 py-1.5 whitespace-nowrap">{thDate(l.start_date)} – {thDate(l.end_date)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap">{lineQty(l)} {lineUnit(l)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{baht(l.daily_rate || 0)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums font-semibold">{baht(lineAmount(l))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </DetailModal>
        )
      })()}

      {editing && (
        <LaborSheetModal
          draft={editing}
          projects={projects}
          detailReady={detailReady}
          canWrite={() => requireWrite(profile?.role, 'expenses')}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load() }}
        />
      )}
    </div>
  )
}

function WorkNote({ line }) {
  const text = [line.position, line.work_detail].filter(Boolean).join(' · ')
  return text ? <div className="text-xs text-slate-500 dark:text-slate-400">{text}</div> : null
}

/** One row per worker line of the paid sheets; a click opens the pay round. */
function HistoryTable({ rows, loading, projectName, onOpen }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="erp-thead">
          <tr>
            <th className="py-2 px-3">วันที่จ่าย</th>
            <th className="py-2 px-3">ชื่อ</th>
            <th className="py-2 px-3">หน้าที่</th>
            <th className="py-2 px-3">รายละเอียดงาน</th>
            <th className="py-2 px-3">โครงการ</th>
            <th className="py-2 px-3">วันทำงาน</th>
            <th className="py-2 px-3 text-right">จำนวน</th>
            <th className="py-2 px-3 text-right">อัตรา</th>
            <th className="py-2 px-3 text-right">ค่าแรง (ก่อนหัก)</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {loading || rows.length === 0 ? (
            <tr><td colSpan={9} className="erp-empty">{loading ? 'กำลังโหลดข้อมูล...' : 'ไม่พบประวัติการจ่ายในช่วงที่เลือก (แสดงเฉพาะรอบที่จ่ายแล้ว)'}</td></tr>
          ) : rows.map((r) => (
            <tr key={r.id} {...rowClick(() => onOpen(r.sheet))} title="คลิกเพื่อดูรอบจ่าย" className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
              <td className="py-1.5 px-3 whitespace-nowrap">{thDate(r.payDate)}</td>
              <td className="py-1.5 px-3 font-semibold text-slate-800 dark:text-slate-100">{r.worker_name}</td>
              <td className="py-1.5 px-3">{r.position || '-'}</td>
              <td className="py-1.5 px-3">{r.work_detail || '-'}</td>
              <td className="py-1.5 px-3">{projectName(r.project_id)}</td>
              <td className="py-1.5 px-3 whitespace-nowrap">{thDate(r.start_date)}{r.end_date !== r.start_date && ` – ${thDate(r.end_date)}`}</td>
              <td className="py-1.5 px-3 text-right tabular-nums whitespace-nowrap">{lineQty(r)} {lineUnit(r)}</td>
              <td className="py-1.5 px-3 text-right tabular-nums">{baht(r.daily_rate)}</td>
              <td className="py-1.5 px-3 text-right tabular-nums font-semibold">{baht(r.paid)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// one card per worker: who and where on the first line, unit, dates and quantity x rate = total on the second
const LINE_WHO = 'grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.6fr)]'
const LINE_PAY = 'grid grid-cols-2 items-end gap-2 sm:grid-cols-3 xl:grid-cols-[13rem_9.5rem_9.5rem_8rem_auto_10.5rem_auto_minmax(0,1fr)]'
const dateCls = `${inputCls} !px-2`
const UNITS = [['day', 'รายวัน'], ['hour', 'รายชั่วโมง']]
const NEED_236 = 'ยังบันทึกค่าแรงรายชั่วโมง หน้าที่ และรายละเอียดงานไม่ได้ ต้องรัน migration 236 ก่อน'
function Cell({ label, className = '', children }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <span className="mb-0.5 block text-xs font-medium text-slate-500 dark:text-slate-400">{label}</span>
      {children}
    </div>
  )
}
const Sign = ({ children }) => <span aria-hidden="true" className="hidden h-10 items-center text-slate-400 xl:flex">{children}</span>

function LaborSheetModal({ draft, projects, detailReady, canWrite, onClose, onSaved }) {
  const [sheet, setSheet] = useState(draft)
  const [whtRaw, setWhtRaw] = useState(() => whtRateToInput(draft.wht_rate)) // free input string; sheet.wht_rate keeps the saved value
  const [errors, setErrors] = useState([])
  const [saving, setSaving] = useState(false)
  const set = (patch) => setSheet((s) => ({ ...s, ...patch }))
  const setLine = (i, patch) => set({ lines: sheet.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) })
  const addWorker = () => set({ lines: [...sheet.lines, emptyLine(sheet.lines.at(-1))] })
  // same worker at another site: a new row right below, starting the day after this one ends
  const addSite = (i) => {
    const l = sheet.lines[i]
    const row = { ...emptyLine(l), worker_name: l.worker_name, project_id: '', start_date: nextDay(l.end_date), end_date: '' }
    set({ lines: [...sheet.lines.slice(0, i + 1), row, ...sheet.lines.slice(i + 1)] })
  }
  const projectOptions = useMemo(
    () => projects.map((p) => ({ value: p.id, label: p.project_name, badge: p.project_code, keywords: `${p.project_code} ${p.project_name}` })),
    [projects]
  )
  const hasLead = sheet.lines.some((l) => l.pay_via_lead) || Boolean(sheet.lead_name)
  const totals = useMemo(() => laborTotals(sheet.lines), [sheet.lines])
  const whtParsed = parseWhtRate(whtRaw)
  const tried = errors.length > 0 // after a refused save, mark the fields still missing
  const wht = useMemo(() => laborWht(sheet.lines, whtParsed.rate), [sheet.lines, whtParsed.rate])

  const save = async () => {
    if (!canWrite()) return
    const errs = validateLaborLines(sheet.lines).errors
    if (!sheet.title.trim()) errs.unshift('กรุณาระบุชื่อรายการ')
    if (sheet.status === 'จ่ายแล้ว' && !sheet.paid_date) errs.push('สถานะจ่ายแล้ว กรุณาระบุวันที่จ่าย')
    if (totals.viaLead > 0 && !sheet.lead_name.trim()) errs.push('มีรายการรวมโอนหัวหน้าช่าง กรุณาระบุชื่อหัวหน้าช่าง')
    if (!whtParsed.ok) errs.push(whtParsed.error)
    if (!detailReady && sheet.lines.some((l) => isHourly(l) || l.position?.trim() || l.work_detail?.trim())) errs.push(NEED_236)
    setErrors(errs)
    if (errs.length) return
    setSaving(true)
    try {
      if (sheet.id) await assertNotPosted(laborPrefix(sheet.id)) // may have been posted while the form was open
      const header = {
        title: sheet.title.trim(),
        lead_name: sheet.lead_name.trim() || null,
        lead_bank_name: sheet.lead_bank_name?.trim() || null,
        lead_bank_account_no: sheet.lead_bank_account_no?.trim() || null,
        notes: sheet.notes?.trim() || null,
        status: sheet.status,
        // only sent when set: the RPC leaves the stored value alone when the key is missing
        ...(sheet.paid_date ? { paid_date: sheet.paid_date } : {}),
        ...(whtParsed.rate ? { wht_rate: whtParsed.rate } : sheet.wht_rate != null ? { wht_rate: 0 } : {}),
      }
      // one RPC (188): header + lines in a single transaction, so a failure cannot leave a paid sheet with no lines
      const { error: saveErr } = await supabase.rpc('save_daily_labor_sheet', {
        p_sheet_id: sheet.id || null,
        p_header: header,
        p_lines: sheet.lines.map((l) => ({
          worker_name: l.worker_name.trim(),
          project_id: l.project_id || null,
          start_date: l.start_date,
          end_date: l.end_date,
          position: l.position?.trim() || null,
          work_detail: l.work_detail?.trim() || null,
          pay_unit: l.pay_unit || 'day',
          hours: isHourly(l) ? Number(l.hours) : null,
          days: isHourly(l) || l.days === '' ? null : Number(l.days),
          daily_rate: Number(l.daily_rate),
          amount: lineAmount(l),
          pay_via_lead: Boolean(l.pay_via_lead),
          note: l.note?.trim() || null,
        })),
      })
      if (saveErr) throw saveErr
      toast('บันทึกรายการค่าแรงแล้ว', 'success')
      onSaved()
    } catch (err) {
      setErrors([errorMessage(err)])
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal onClose={onClose} size="xl" label="รายการค่าแรงรายวัน" className="flex max-h-[92vh] !max-w-7xl flex-col overflow-hidden">
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 px-5 py-3">
        <HardHat className="h-5 w-5 text-[var(--primary)]" />
        <h3 className="text-base font-bold text-slate-900 dark:text-white">{sheet.id ? 'แก้ไขรายการค่าแรง' : 'สร้างรายการค่าแรง'}</h3>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-sm text-slate-700 dark:text-slate-300">
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 lg:grid-cols-[minmax(0,1fr)_auto_auto]">
          <label>
            <span className="erp-label">ชื่อรายการ *</span>
            <input className={fieldErrorClass(tried && !sheet.title.trim(), inputCls)} autoFocus={!sheet.id} value={sheet.title} placeholder="เช่น ค่าแรงช่าง 1-15 ม.ค." onChange={(e) => set({ title: e.target.value })} />
          </label>
          <div>
            <span className="erp-label">สถานะ</span>
            <div role="radiogroup" aria-label="สถานะ" className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-1.5">
              {['ร่าง', 'จ่ายแล้ว', 'ยกเลิก'].map((v) => (
                <label key={v} className={RADIO_LABEL}>
                  <input type="radio" name="labor-status" className={RADIO} checked={sheet.status === v} onChange={() => set({ status: v })} /> {v}
                </label>
              ))}
              {sheet.status === 'จ่ายแล้ว' && (
                <label className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  วันที่จ่าย *
                  <input type="date" className={`${fieldErrorClass(tried && !sheet.paid_date, inputCls)} !w-36`} value={sheet.paid_date || ''} onChange={(e) => set({ paid_date: e.target.value })} />
                </label>
              )}
            </div>
          </div>
          <div>
            <span className="erp-label">หัก ณ ที่จ่าย (ภ.ง.ด.3)</span>
            <WhtRateRadio name="labor-wht" value={whtRaw} onChange={setWhtRaw} />
          </div>
        </div>

        <section>
          <h4 className="mb-1.5 flex items-center gap-2 font-semibold"><Users className="h-4 w-4 text-slate-400" />รายชื่อคนงาน ({sheet.lines.length} แถว)</h4>
          <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
            <div className="divide-y divide-slate-200 dark:divide-slate-700">
              {sheet.lines.map((l, i) => {
                const range = workDays(l.start_date, l.end_date)
                const hourly = isHourly(l)
                const badQty = hourly
                  ? (tried && !(lineQty(l) > 0)) || (range > 0 && lineQty(l) > 24 * range)
                  : lineDays(l) > range
                return (
                  <div key={i} className="space-y-2 px-3 py-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">แถวที่ {i + 1}</span>
                      <button type="button" aria-label={`ลบแถวที่ ${i + 1}`} title="ลบแถว" className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer dark:hover:bg-rose-950/40" onClick={() => set({ lines: sheet.lines.filter((_, j) => j !== i) })}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <div className={LINE_WHO}>
                      <Cell label="ชื่อ *">
                        <input className={fieldErrorClass(tried && !l.worker_name.trim(), inputCls)} aria-label={`ชื่อคนงานแถวที่ ${i + 1}`} placeholder="ชื่อคนงาน" autoFocus={i > 0 && !l.worker_name} value={l.worker_name} onChange={(e) => setLine(i, { worker_name: e.target.value })} />
                      </Cell>
                      <Cell label="หน้าที่">
                        <input className={inputCls} aria-label={`หน้าที่แถวที่ ${i + 1}`} placeholder="เช่น ช่างไฟ" value={l.position || ''} onChange={(e) => setLine(i, { position: e.target.value })} />
                      </Cell>
                      <Cell label="โครงการ / หน้างาน">
                        <SearchableSelect options={projectOptions} value={l.project_id || ''} onChange={(v) => setLine(i, { project_id: v || '' })} placeholder="พิมพ์รหัสหรือชื่อโครงการ..." />
                      </Cell>
                      <Cell label="รายละเอียดงาน">
                        <input className={inputCls} aria-label={`รายละเอียดงานแถวที่ ${i + 1}`} placeholder="เช่น เดินสายไฟชั้น 2" value={l.work_detail || ''} onChange={(e) => setLine(i, { work_detail: e.target.value })} />
                      </Cell>
                    </div>
                    <div className={LINE_PAY}>
                      <Cell label="คิดค่าแรงแบบ" className="col-span-2 sm:col-span-1">
                        <div role="radiogroup" aria-label={`คิดค่าแรงแบบ แถวที่ ${i + 1}`} className="flex h-10 items-center gap-3">
                          {UNITS.map(([v, label]) => (
                            <label key={v} className={RADIO_LABEL}>
                              {/* the rate belongs to the unit: 500 a day must not become 500 an hour */}
                              <input type="radio" name={`labor-unit-${i}`} className={RADIO} checked={(l.pay_unit || 'day') === v} onChange={() => setLine(i, { pay_unit: v, daily_rate: '' })} /> {label}
                            </label>
                          ))}
                        </div>
                      </Cell>
                      <Cell label="วันที่เริ่ม *">
                        <input type="date" aria-label={`วันที่เริ่มแถวที่ ${i + 1}`} className={fieldErrorClass(tried && !range, dateCls)} value={l.start_date} onChange={(e) => setLine(i, { start_date: e.target.value })} />
                      </Cell>
                      <Cell label="วันที่สิ้นสุด *">
                        <input type="date" aria-label={`วันที่สิ้นสุดแถวที่ ${i + 1}`} min={l.start_date || undefined} className={fieldErrorClass(tried && !range, dateCls)} value={l.end_date} onChange={(e) => setLine(i, { end_date: e.target.value })} />
                      </Cell>
                      <Cell label={hourly ? 'กี่ชั่วโมง (รวม) *' : 'กี่วัน'}>
                        <input
                          type="number"
                          min="0"
                          step="0.5"
                          aria-label={`${hourly ? 'จำนวนชั่วโมง' : 'จำนวนวัน'}แถวที่ ${i + 1}`}
                          className={`${fieldErrorClass(badQty, inputCls)} !px-2 text-right tabular-nums`}
                          value={(hourly ? l.hours : l.days) ?? ''}
                          placeholder={hourly ? 'เช่น 8' : String(range)}
                          title={hourly ? 'ชั่วโมงรวมทั้งช่วงวันที่' : 'เว้นว่าง = นับทุกวันในช่วง; ใส่เองเมื่อมีวันหยุด'}
                          onChange={(e) => setLine(i, hourly ? { hours: e.target.value } : { days: e.target.value })}
                        />
                      </Cell>
                      <Sign>×</Sign>
                      <Cell label={hourly ? 'ชั่วโมงละ (บาท) *' : 'วันละ (บาท) *'}>
                        <CurrencyInput ariaLabel={`${hourly ? 'ค่าแรงต่อชั่วโมง' : 'ค่าแรงต่อวัน'}แถวที่ ${i + 1}`} className={`!h-10 !py-2 !text-sm ${tried && !(Number(l.daily_rate) > 0) ? '!border-rose-400' : ''}`} value={l.daily_rate} showScaleHelper={false} onChange={(v) => setLine(i, { daily_rate: v })} />
                      </Cell>
                      <Sign>=</Sign>
                      <Cell label="รวม (บาท)" className="text-right">
                        <div className="flex h-10 items-center justify-end text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">{baht(lineAmount(l))}</div>
                      </Cell>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                      <label className={RADIO_LABEL}>
                        <input type="checkbox" className={RADIO} checked={Boolean(l.pay_via_lead)} onChange={(e) => setLine(i, { pay_via_lead: e.target.checked })} /> โอนผ่านหัวหน้าช่าง
                      </label>
                      <InlineNote className="grow basis-full sm:basis-0" inputClassName={`${inputCls} !h-8 !min-h-0 !py-1`} ariaLabel={`หมายเหตุแถวที่ ${i + 1}`} value={l.note || ''} onChange={(v) => setLine(i, { note: v })} />
                      <button type="button" className="inline-flex items-center gap-1 font-medium text-slate-500 hover:text-[var(--primary)] cursor-pointer dark:text-slate-400" title="คนเดิมย้ายไปทำอีกหน้างาน" onClick={() => addSite(i)}>
                        <Plus className="h-3.5 w-3.5" /> หน้างานอื่นของคนนี้
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="border-t border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800">
              <Button variant="secondary" size="sm" icon={<Plus className="h-4 w-4" />} onClick={addWorker}>เพิ่มคน</Button>
            </div>
          </div>
        </section>

        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            {hasLead && (
              <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="flex items-center gap-2 font-semibold"><UserCog className="h-4 w-4 text-slate-400" />หัวหน้าช่าง (รับโอนรวม)</div>
                <input className={fieldErrorClass(tried && totals.viaLead > 0 && !sheet.lead_name?.trim(), inputCls)} aria-label="ชื่อหัวหน้าช่าง" placeholder="ชื่อหัวหน้าช่าง *" value={sheet.lead_name || ''} onChange={(e) => set({ lead_name: e.target.value })} />
                <div className="grid grid-cols-2 gap-2">
                  <input className={inputCls} aria-label="ธนาคาร" placeholder="ธนาคาร" value={sheet.lead_bank_name || ''} onChange={(e) => set({ lead_bank_name: e.target.value })} />
                  <input className={inputCls} aria-label="เลขบัญชี" placeholder="เลขบัญชี" value={sheet.lead_bank_account_no || ''} onChange={(e) => set({ lead_bank_account_no: e.target.value })} />
                </div>
              </div>
            )}
            <CollapsibleDetailField value={sheet.notes || ''} onChange={(v) => set({ notes: v })} addLabel="เพิ่มหมายเหตุ" editLabel="หมายเหตุ" />
          </div>
          <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/60 p-3 tabular-nums">
            {hasLead && <div className="flex justify-between"><span>รวมโอนให้หัวหน้าช่าง ({totals.viaLeadCount} คน)</span><span className="font-semibold">{baht(totals.viaLead)}</span></div>}
            {hasLead && <div className="flex justify-between"><span>จ่ายแยกรายคน</span><span className="font-semibold">{baht(totals.direct)}</span></div>}
            <div className="flex justify-between font-bold"><span>ค่าแรงรวมทั้งหมด</span><span>{baht(totals.total)}</span></div>
            {wht.wht > 0 && <div className="flex justify-between text-rose-600 dark:text-rose-400"><span>หัก ณ ที่จ่าย {whtParsed.rate}%</span><span>{baht(wht.wht)}</span></div>}
            <div className="flex justify-between border-t border-slate-200 dark:border-slate-700 pt-1.5 text-base font-bold text-emerald-700 dark:text-emerald-400"><span>ยอดโอนสุทธิ</span><span>{baht(wht.net)}</span></div>
          </div>
        </div>
      </div>

      <div className="border-t border-slate-200 dark:border-slate-800 px-5 py-3 text-sm">
        {errors.length > 0 && (
          <ul role="alert" className="mb-2 list-disc rounded-lg border border-rose-200 bg-rose-50 py-2 pl-8 pr-3 font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
            {errors.map((e) => <li key={e}>{e}</li>)}
          </ul>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>ยกเลิก</Button>
          <Button loading={saving} disabled={saving} onClick={save}>บันทึก</Button>
        </div>
      </div>
    </Modal>
  )
}
