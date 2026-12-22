import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, Trash2, HardHat, Search, List, Users, UserCog, Landmark } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useOutletContext } from 'react-router-dom'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import { createDefaultAccountingDateFilter, matchesAccountingDateFilter } from '../../lib/accountingDateFilter'
import { toast } from '../../lib/toast'
import { tryDeleteDocument, showBlockedByLinks } from '../../lib/deleteFlow'
import { baht } from '../../lib/projects'
import { requireWrite, errorMessage } from '../../lib/permissions'
import { useAuth } from '../../context/AuthContext'
import { laborTotals, laborWht, lineAmount, lineDays, validateLaborLines, workDays } from '../../lib/dailyLabor'
import Button from '../../components/common/Button'
import PageHeader from '../../components/common/PageHeader'
import Modal from '../../components/common/Modal'
import DetailModal, { DetailSection, DetailRow } from '../../components/common/DetailModal'
import CurrencyInput from '../../components/CurrencyInput'
import WhtRateInput from '../../components/WhtRateInput'
import { parseWhtRate, whtRateToInput } from '../../lib/whtRate'
import SearchableProjectSelect from '../../components/SearchableProjectSelect'
import StatusBadge from '../../components/common/StatusBadge'
import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import { PAY_ACCOUNTS, laborEntries, laborPrefix } from '../../lib/moduleJournal'
import { postedKeys, postModuleJvs, unpostModuleJvs } from '../../lib/moduleJournalApi'
import { localToday } from '../../lib/dates'
import { formatThaiDate } from '../../lib/accounting'

const inputCls = 'erp-field'
const money = (v) => <span className="tabular-nums">{baht(v || 0)} บาท</span>
const thDate = (d) => (d ? formatThaiDate(d) : '-')
const emptyLine = (prev) => ({
  worker_name: '',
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
  const [posted, setPosted] = useState(new Set())
  const [payCode, setPayCode] = useState(PAY_ACCOUNTS[0][0])
  const [q, setQ] = useState('')
  const [viewing, setViewing] = useState(null)
  const outletCtx = useOutletContext() || {}
  const [localDateFilter, setLocalDateFilter] = useState(createDefaultAccountingDateFilter)
  const dateFilter = outletCtx.dateFilter || localDateFilter
  const setDateFilter = outletCtx.setDateFilter || setLocalDateFilter
  const [editing, setEditing] = useState(null) // null | sheet draft { id?, title, lead_*, notes, status, lines }

  const load = useCallback(async () => {
    setLoading(true)
    const [s, p] = await Promise.all([
      supabase.from('daily_labor_sheets').select('*, daily_labor_lines(*)').order('created_at', { ascending: false }),
      supabase.from('projects').select('id, project_name, project_code').order('project_name'),
    ])
    if (s.error) toast(`โหลดรายการค่าแรงไม่สำเร็จ: ${s.error.message} (รัน migration 105 แล้วหรือยัง)`, 'error')
    setSheets(s.data || [])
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

  const openNew = () => {
    if (!requireWrite(profile?.role, 'expenses')) return
    setEditing({ title: '', lead_name: '', lead_bank_name: '', lead_bank_account_no: '', notes: '', status: 'ร่าง', lines: [emptyLine()] })
  }
  const openEdit = (sheet) =>
    setEditing({
      ...sheet,
      lead_name: sheet.lead_name || '', // saved as null when empty; save() calls .trim()
      lines: [...(sheet.daily_labor_lines || [])]
        .sort((a, b) => a.seq - b.seq)
        .map((l) => ({ ...l, project_id: l.project_id || '', days: l.days ?? '', note: l.note || '' })),
    })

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
        title="ค่าแรงรายวัน / ชั่วคราว"
        subtitle="คิดค่าแรงจากจำนวนวัน × ค่าแรงต่อวัน แยกหน้างานได้ และรวมยอดโอนให้หัวหน้าช่าง"
        actions={
          <>
            <label className="flex items-center gap-2 whitespace-nowrap text-sm font-medium text-slate-600 dark:text-slate-300"><Landmark className="h-4 w-4 text-slate-400" />จ่ายจากบัญชี
              <select className="erp-field w-auto min-w-[14rem]" value={payCode} onChange={(e) => setPayCode(e.target.value)}>
                {PAY_ACCOUNTS.map(([c, l]) => <option key={c} value={c}>{l}</option>)}
              </select>
            </label>
            <Button icon={<Plus className="h-4 w-4" />} onClick={openNew}>สร้างรายการค่าแรง</Button>
          </>
        }
      />

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-300"><List className="h-4 w-4 text-slate-400" />รายการค่าแรง</div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="erp-field pl-9" placeholder="ค้นหาชื่อรายการ หรือหัวหน้าช่าง..." value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        <AccountingDateFilter className="mb-3" value={dateFilter} onChange={setDateFilter} dateLabel="วันเริ่มงาน" />
        <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="erp-thead">
            <tr>
              <th className="py-3 px-4">รายการ</th>
              <th className="py-3 px-4">หน้างาน</th>
              <th className="py-3 px-4 text-center">คน</th>
              <th className="py-3 px-4">หัวหน้าช่าง</th>
              <th className="py-3 px-4 text-right">โอนหัวหน้าช่าง (สุทธิ)</th>
              <th className="py-3 px-4 text-right">ค่าแรงรวม</th>
              <th className="py-3 px-4 text-center">สถานะ</th>
              <th className="py-3 px-4 text-right">จัดการ</th>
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
                  <tr key={s.id} onClick={() => setViewing(s)} title="คลิกเพื่อดูรายละเอียด" className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="py-3 px-4 font-semibold text-slate-800 dark:text-slate-100">{s.title}</td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{sites.map(projectName).join(', ') || '-'}</td>
                    <td className="py-3 px-4 text-center tabular-nums">{new Set(lines.map((l) => l.worker_name)).size}</td>
                    <td className="py-3 px-4">{s.lead_name || '-'}</td>
                    <td className="py-3 px-4 text-right tabular-nums">
                      {t.viaLead ? baht(leadNet) : '-'}
                      {t.viaLead > 0 && rate > 0 && <div className="text-sm text-slate-500">ก่อนหัก {baht(t.viaLead)}</div>}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums font-semibold">
                      {baht(t.total)}
                      {rate > 0 && <div className="text-sm font-normal text-slate-500">โอนสุทธิ {baht(net)} (หัก {rate}%)</div>}
                    </td>
                    <td className="py-3 px-4 text-center"><StatusBadge status={s.status} />{s.paid_date && <div className="text-sm text-slate-500">{formatThaiDate(s.paid_date)}</div>}</td>
                    <td className="py-3 px-4 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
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
            <DetailSection title="ข้อมูลรายการ">
              <DetailRow label="หัวหน้าช่าง">{s.lead_name || '-'}</DetailRow>
              {s.lead_bank_name && <DetailRow label="บัญชีหัวหน้าช่าง">{s.lead_bank_name} {s.lead_bank_account_no || ''}</DetailRow>}
              <DetailRow label="จำนวนคน">{new Set(lines.map((l) => l.worker_name)).size} คน</DetailRow>
              <DetailRow label="วันที่จ่าย">{thDate(s.paid_date)}</DetailRow>
              {s.notes && <DetailRow label="หมายเหตุ"><span className="block whitespace-pre-line text-left">{s.notes}</span></DetailRow>}
            </DetailSection>
            <section>
              <h4 className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">รายชื่อคนงาน ({lines.length} แถว)</h4>
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                <table className="w-full text-sm">
                  <thead className="erp-thead"><tr><th className="px-3 py-2">ชื่อ</th><th className="px-3 py-2">หน้างาน</th><th className="px-3 py-2">ช่วงวันที่</th><th className="px-3 py-2 text-right">วัน</th><th className="px-3 py-2 text-right">ค่าแรง/วัน</th><th className="px-3 py-2 text-right">รวม</th></tr></thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {lines.map((l, i) => (
                      <tr key={l.id || i}>
                        <td className="px-3 py-2">{l.worker_name}{l.pay_via_lead && <span className="ml-1 text-xs text-slate-400">(โอนผ่านหัวหน้า)</span>}</td>
                        <td className="px-3 py-2">{projectName(l.project_id)}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{thDate(l.start_date)} – {thDate(l.end_date)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{lineDays(l)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{baht(l.daily_rate || 0)}</td>
                        <td className="px-3 py-2 text-right tabular-nums font-semibold">{baht(lineAmount(l))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <DetailSection title="สรุปยอดเงิน">
              <DetailRow label="ค่าแรงรวม">{money(t.total)}</DetailRow>
              {t.viaLead > 0 && <DetailRow label="โอนผ่านหัวหน้าช่าง">{money(w.leadNet)}</DetailRow>}
              {rate > 0 && <DetailRow label={`หัก ณ ที่จ่าย (${rate}%)`}>{money(w.wht)}</DetailRow>}
              <DetailRow label="ยอดโอนสุทธิ" strong>{money(w.net)}</DetailRow>
            </DetailSection>
          </DetailModal>
        )
      })()}

      {editing && (
        <LaborSheetModal
          draft={editing}
          projects={projects}
          canWrite={() => requireWrite(profile?.role, 'expenses')}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load() }}
        />
      )}
    </div>
  )
}

function LaborSheetModal({ draft, projects, canWrite, onClose, onSaved }) {
  const [sheet, setSheet] = useState(draft)
  const [whtRaw, setWhtRaw] = useState(() => whtRateToInput(draft.wht_rate)) // free input string; sheet.wht_rate keeps the saved value
  const [errors, setErrors] = useState([])
  const [saving, setSaving] = useState(false)
  const [openNote, setOpenNote] = useState(() => new Set())
  const set = (patch) => setSheet((s) => ({ ...s, ...patch }))
  const setLine = (i, patch) => set({ lines: sheet.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) })
  const totals = useMemo(() => laborTotals(sheet.lines), [sheet.lines])
  const whtParsed = parseWhtRate(whtRaw)
  const wht = useMemo(() => laborWht(sheet.lines, whtParsed.rate), [sheet.lines, whtParsed.rate])

  const save = async () => {
    if (!canWrite()) return
    const errs = validateLaborLines(sheet.lines).errors
    if (!sheet.title.trim()) errs.unshift('กรุณาระบุชื่อรายการ')
    if (sheet.status === 'จ่ายแล้ว' && !sheet.paid_date) errs.push('สถานะจ่ายแล้ว กรุณาระบุวันที่จ่าย')
    if (totals.viaLead > 0 && !sheet.lead_name.trim()) errs.push('มีรายการรวมโอนหัวหน้าช่าง กรุณาระบุชื่อหัวหน้าช่าง')
    if (!whtParsed.ok) errs.push(whtParsed.error)
    setErrors(errs)
    if (errs.length) return
    setSaving(true)
    try {
      const header = {
        title: sheet.title.trim(),
        lead_name: sheet.lead_name.trim() || null,
        lead_bank_name: sheet.lead_bank_name?.trim() || null,
        lead_bank_account_no: sheet.lead_bank_account_no?.trim() || null,
        notes: sheet.notes?.trim() || null,
        status: sheet.status,
        // only sent when set, so saving still works before migrations 117/118
        ...(sheet.paid_date ? { paid_date: sheet.paid_date } : {}),
        ...(whtParsed.rate ? { wht_rate: whtParsed.rate } : sheet.wht_rate != null ? { wht_rate: 0 } : {}),
        updated_at: new Date().toISOString(),
      }
      const res = sheet.id
        ? await supabase.from('daily_labor_sheets').update(header).eq('id', sheet.id).select('id').single()
        : await supabase.from('daily_labor_sheets').insert(header).select('id').single()
      if (res.error) throw res.error
      const id = res.data.id
      // shortcut: lines are replaced as a whole (not one transaction); fine for a hand-edited sheet, move to an RPC if it gets concurrent edits
      const del = await supabase.from('daily_labor_lines').delete().eq('sheet_id', id)
      if (del.error) throw del.error
      const ins = await supabase.from('daily_labor_lines').insert(
        sheet.lines.map((l, i) => ({
          sheet_id: id,
          seq: i + 1,
          worker_name: l.worker_name.trim(),
          project_id: l.project_id || null,
          start_date: l.start_date,
          end_date: l.end_date,
          days: l.days === '' ? null : Number(l.days),
          daily_rate: Number(l.daily_rate),
          amount: lineAmount(l),
          pay_via_lead: Boolean(l.pay_via_lead),
          note: l.note?.trim() || null,
        }))
      )
      if (ins.error) throw ins.error
      toast('บันทึกรายการค่าแรงแล้ว', 'success')
      onSaved()
    } catch (err) {
      setErrors([errorMessage(err)])
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal onClose={onClose} size="xl" label="รายการค่าแรงรายวัน">
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
        <HardHat className="h-5 w-5 text-[var(--primary)]" />
        <h3 className="text-base font-bold text-slate-900 dark:text-white">{sheet.id ? 'แก้ไขรายการค่าแรง' : 'สร้างรายการค่าแรง'}</h3>
      </div>

      <div className="space-y-4 p-5 text-sm">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <label className="sm:col-span-2">
            <span className="erp-label">ชื่อรายการ *</span>
            <input className={inputCls} value={sheet.title} placeholder="เช่น ค่าแรงช่าง 1-15 ม.ค." onChange={(e) => set({ title: e.target.value })} />
          </label>
          <label>
            <span className="erp-label">สถานะ</span>
            <select className={inputCls} value={sheet.status} onChange={(e) => set({ status: e.target.value })}>
              {['ร่าง', 'จ่ายแล้ว', 'ยกเลิก'].map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
          {sheet.status === 'จ่ายแล้ว' && (
            <label>
              <span className="erp-label">วันที่จ่าย *</span>
              <input type="date" className={inputCls} value={sheet.paid_date || ''} onChange={(e) => set({ paid_date: e.target.value })} />
            </label>
          )}
          <label>
            <span className="erp-label">หัก ณ ที่จ่าย (ภ.ง.ด.3)</span>
            <WhtRateInput value={whtRaw} onChange={setWhtRaw} className={`${inputCls} pr-8`} />
          </label>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-300"><Users className="h-4 w-4 text-slate-400" />รายชื่อคนงาน</span>
          <Button variant="secondary" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => set({ lines: [...sheet.lines, emptyLine(sheet.lines.at(-1))] })}>
            เพิ่มคน / เปลี่ยนหน้างาน
          </Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-sm">
            <thead className="erp-thead">
              <tr>
                <th className="px-3 py-2.5 w-8">#</th>
                <th className="px-3 py-2.5">ชื่อ *</th>
                <th className="px-3 py-2.5 w-56">หน้างาน</th>
                <th className="px-3 py-2.5 w-32">เริ่ม</th>
                <th className="px-3 py-2.5 w-32">สิ้นสุด</th>
                <th className="px-3 py-2.5 w-20 text-right">วัน</th>
                <th className="px-3 py-2.5 w-28 text-right">ค่าแรง/วัน</th>
                <th className="px-3 py-2.5 w-28 text-right">ค่าแรงสุทธิ</th>
                <th className="px-3 py-2.5 w-20 text-center">โอนผ่านหัวหน้า</th>
                <th className="px-3 py-2.5">หมายเหตุ</th>
                <th className="px-3 py-2.5 w-8" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {sheet.lines.map((l, i) => {
                const range = workDays(l.start_date, l.end_date)
                return (
                  <tr key={i} className="erp-input-row">
                    <td className="px-3 py-2.5 text-center text-slate-500">{i + 1}</td>
                    <td className="px-3 py-2.5"><input className={inputCls} value={l.worker_name} onChange={(e) => setLine(i, { worker_name: e.target.value })} /></td>
                    <td className="px-3 py-2.5">
                      <SearchableProjectSelect projects={projects} value={l.project_id} onChange={(v) => setLine(i, { project_id: v })} />
                    </td>
                    <td className="px-3 py-2.5"><input type="date" className={inputCls} value={l.start_date} onChange={(e) => setLine(i, { start_date: e.target.value })} /></td>
                    <td className="px-3 py-2.5"><input type="date" className={inputCls} value={l.end_date} onChange={(e) => setLine(i, { end_date: e.target.value })} /></td>
                    <td className="px-3 py-2.5">
                      <input
                        type="number"
                        min="0"
                        step="0.5"
                        className={`${inputCls} text-right tabular-nums`}
                        value={l.days}
                        placeholder={String(range)}
                        title="เว้นว่าง = นับทุกวันในช่วง; ใส่เองเมื่อมีวันหยุด"
                        onChange={(e) => setLine(i, { days: e.target.value })}
                      />
                    </td>
                    <td className="px-3 py-2.5"><CurrencyInput className="!h-10 !py-2 !text-sm" value={l.daily_rate} showScaleHelper={false} onChange={(v) => setLine(i, { daily_rate: v })} /></td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-semibold">
                      {baht(lineAmount(l))}
                      <span className="block text-sm font-normal text-slate-400">{lineDays(l)} วัน</span>
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <input type="checkbox" checked={Boolean(l.pay_via_lead)} onChange={(e) => setLine(i, { pay_via_lead: e.target.checked })} />
                    </td>
                    <td className="px-3 py-2.5">
                      {l.note || openNote.has(i)
                        ? <input className={inputCls} autoFocus={!l.note} value={l.note} onChange={(e) => setLine(i, { note: e.target.value })} />
                        : <button type="button" className="text-sm font-medium text-slate-500 hover:text-[var(--primary)]" onClick={() => setOpenNote((s) => new Set(s).add(i))}>+ หมายเหตุ</button>}
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <button type="button" className="text-rose-600" title="ลบแถว" onClick={() => { setOpenNote(new Set()); set({ lines: sheet.lines.filter((_, j) => j !== i) }) }}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-800 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-300"><UserCog className="h-4 w-4 text-slate-400" />หัวหน้าช่าง (รับโอนรวม)</div>
            <input className={inputCls} placeholder="ชื่อหัวหน้าช่าง" value={sheet.lead_name || ''} onChange={(e) => set({ lead_name: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <input className={inputCls} placeholder="ธนาคาร" value={sheet.lead_bank_name || ''} onChange={(e) => set({ lead_bank_name: e.target.value })} />
              <input className={inputCls} placeholder="เลขบัญชี" value={sheet.lead_bank_account_no || ''} onChange={(e) => set({ lead_bank_account_no: e.target.value })} />
            </div>
          </div>
          <div className="space-y-1.5 rounded-lg border border-slate-200 dark:border-slate-800 p-4 tabular-nums">
            <div className="flex justify-between"><span>รวมโอนให้หัวหน้าช่าง ({totals.viaLeadCount} คน)</span><span className="font-semibold">{baht(totals.viaLead)}</span></div>
            <div className="flex justify-between"><span>จ่ายแยกรายคน</span><span className="font-semibold">{baht(totals.direct)}</span></div>
            <div className="flex justify-between border-t border-slate-200 dark:border-slate-700 pt-1.5 text-sm font-bold"><span>ค่าแรงรวมทั้งหมด</span><span>{baht(totals.total)}</span></div>
            {wht.wht > 0 && <div className="flex justify-between text-rose-600"><span>หัก ณ ที่จ่าย {whtParsed.rate}%</span><span>{baht(wht.wht)}</span></div>}
            {wht.wht > 0 && <div className="flex justify-between font-bold"><span>ยอดโอนสุทธิ</span><span>{baht(wht.net)}</span></div>}
          </div>
        </div>

        <CollapsibleDetailField value={sheet.notes || ''} onChange={(v) => set({ notes: v })} addLabel="เพิ่มหมายเหตุ" editLabel="หมายเหตุ" />
        {errors.map((e) => <p key={e} className="font-semibold text-rose-600">{e}</p>)}
      </div>

      <div className="flex justify-end gap-2 border-t border-slate-200 dark:border-slate-800 px-5 py-3">
        <Button variant="secondary" onClick={onClose}>ยกเลิก</Button>
        <Button loading={saving} onClick={save}>บันทึก</Button>
      </div>
    </Modal>
  )
}
