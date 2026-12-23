import { useCallback, useEffect, useMemo, useState } from 'react'
import { rowClick } from '../../lib/rowClick'
import { Plus, Trash2, ShieldCheck, Pencil, BellRing, Search, List, Wallet, Landmark } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useOutletContext } from 'react-router-dom'
import AccountingDateFilter from '../../components/accounting/AccountingDateFilter'
import { createDefaultAccountingDateFilter, matchesAccountingDateFilter } from '../../lib/accountingDateFilter'
import { toast } from '../../lib/toast'
import { tryDeleteDocument, showBlockedByLinks } from '../../lib/deleteFlow'
import { baht } from '../../lib/projects'
import { localToday } from '../../lib/dates'
import { requireWrite, errorMessage } from '../../lib/permissions'
import { useAuth } from '../../context/AuthContext'
import { calcRetention, retentionBalances, retentionReminder } from '../../lib/retention'
import Button from '../../components/common/Button'
import PageHeader from '../../components/common/PageHeader'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import Modal from '../../components/common/Modal'
import DetailModal, { DetailSection, DetailRow } from '../../components/common/DetailModal'
import CurrencyInput from '../../components/CurrencyInput'
import SearchableProjectSelect from '../../components/SearchableProjectSelect'
import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import { PAY_ACCOUNTS, retentionEntries, retentionPrefix } from '../../lib/moduleJournal'
import { postedKeys, postModuleJvs, unpostModuleJvs } from '../../lib/moduleJournalApi'
import { formatThaiDate } from '../../lib/accounting'
import InlineNote from '../../components/common/InlineNote'

const inputCls = 'erp-field'
const TRADES = [['โยธา', 'โยธา'], ['โซล่าเซลล์', 'โซล่าเซลล์'], ['general', 'ทั่วไป']]
const remLabel = (r) => (r.level === 'overdue' ? `เกินกำหนด ${-r.days} วัน` : r.level === 'today' ? 'ครบกำหนดวันนี้' : `ครบกำหนดใน ${r.days} วัน`)

// stored row -> calc input (retention_amount typed only when it differs from the rate)
const money = (v) => <span className="tabular-nums">{baht(v || 0)} บาท</span>
const thDate = (d) => (d ? formatThaiDate(d) : '-')
const calcOf = (r) => calcRetention({ ...r, retention_amount: r.retention_amount })

export default function RetentionPage() {
  const { profile } = useAuth()
  const [rows, setRows] = useState([])
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [editing, setEditing] = useState(null)
  const [posted, setPosted] = useState(new Set())
  const [payCode, setPayCode] = useState(PAY_ACCOUNTS[0][0])
  const [q, setQ] = useState('')
  const [viewing, setViewing] = useState(null)
  const outletCtx = useOutletContext() || {}
  const [localDateFilter, setLocalDateFilter] = useState(createDefaultAccountingDateFilter)
  const dateFilter = outletCtx.dateFilter || localDateFilter
  const setDateFilter = outletCtx.setDateFilter || setLocalDateFilter
  const today = localToday()

  const load = useCallback(async () => {
    setLoading(true)
    const [r, p] = await Promise.all([
      supabase.from('retention_guarantees').select('*, projects(project_code, project_name), retention_payments(*)').order('release_date', { ascending: true }),
      supabase.from('projects').select('id, project_code, project_name').order('project_name'),
    ])
    setLoadError(r.error ? `${loadErrorOf(r)} (รัน migration 107 แล้วหรือยัง)` : loadErrorOf(p))
    setRows(r.data || [])
    setPosted(await postedKeys('RET:'))
    setProjects(p.data || [])
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  const view = useMemo(
    () =>
      rows.map((r) => {
        const c = calcOf(r)
        const b = retentionBalances(c, r.retention_payments || [])
        return { r, c, b, rem: r.status === 'cancelled' ? null : retentionReminder(r.release_date, today, b.retentionLeft) }
      }),
    [rows, today]
  )
  const alerts = view.filter((v) => v.rem)
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return view.filter(({ r }) =>
      (!t || [r.contractor_name, r.trade_type, r.projects?.project_code, r.projects?.project_name].some((v) => String(v || '').toLowerCase().includes(t)))
      && matchesAccountingDateFilter(r.release_date, dateFilter))
  }, [view, q, dateFilter])

  const isPosted = (r) => [...posted].some((k) => k.startsWith(retentionPrefix(r.id)))
  const post = async (r, c) => {
    if (!requireWrite(profile?.role, 'accounting')) return
    const entries = retentionEntries(r, c, r.retention_payments || [], payCode, String(r.created_at || today).slice(0, 10))
    if (await postModuleJvs(retentionPrefix(r.id), entries, `ค่าประกันงาน ${r.contractor_name}`)) load()
  }
  const unpost = async (r) => {
    if (!requireWrite(profile?.role, 'accounting')) return
    if (await unpostModuleJvs(retentionPrefix(r.id), `ค่าประกันงาน ${r.contractor_name}`)) load()
  }

  const openNew = () => {
    if (!requireWrite(profile?.role, 'accounting')) return
    setEditing({
      contractor_name: '', trade_type: 'โยธา', project_id: '', work_detail: '', contract_amount: '', vat_enabled: false, wht_enabled: true,
      retention_rate: 5, retention_amount: '', release_date: '', warranty_period_months: 12, bank_name: '', bank_account_no: '', notes: '', payments: [],
    })
  }
  const openEdit = (r) =>
    setEditing({
      ...r,
      project_id: r.project_id || '',
      payments: [...(r.retention_payments || [])].sort((a, b) => String(a.pay_date).localeCompare(b.pay_date)).map((p) => ({ ...p, note: p.note || '' })),
    })
  const remove = async (r) => {
    if (!requireWrite(profile?.role, 'accounting')) return
    let unpostInstead = false
    try {
      const { deleted } = await tryDeleteDocument({
        type: 'RET',
        id: r.id,
        docNo: r.retention_no || r.contractor_name,
        remove: async () => {
          const { error } = await supabase.from('retention_guarantees').delete().eq('id', r.id)
          if (error) throw error
        },
        deps: {
          showBlocked: async (a) => {
            unpostInstead = await showBlockedByLinks(isPosted(r) ? { ...a, actionLabel: 'ยกเลิกลงบัญชี' } : a)
          },
        },
      })
      if (deleted) load()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
    if (unpostInstead) await unpost(r)
  }

  return (
    <div className="space-y-4">
      <PageHeader
        icon={ShieldCheck}
        title="ค่าประกันงาน"
        subtitle="บันทึกยอดงานช่าง/บริษัท หัก ณ ที่จ่าย และ VAT แบ่งจ่ายได้ พร้อมกันเงินประกันไว้จ่ายตามกำหนด"
        actions={
          <>
            <label className="flex items-center gap-2 whitespace-nowrap text-sm font-medium text-slate-600 dark:text-slate-300"><Landmark className="h-4 w-4 text-slate-400" />จ่ายจากบัญชี
              <select className="erp-field w-auto min-w-[14rem]" value={payCode} onChange={(e) => setPayCode(e.target.value)}>
                {PAY_ACCOUNTS.map(([c, l]) => <option key={c} value={c}>{l}</option>)}
              </select>
            </label>
            <Button icon={<Plus className="h-4 w-4" />} onClick={openNew}>เพิ่มค่าประกันงาน</Button>
          </>
        }
      />
      <LoadError error={loadError} onRetry={load} loading={loading} />

      {alerts.length > 0 && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-4 text-sm text-amber-800 dark:text-amber-300">
          <div className="mb-1 flex items-center gap-1.5 font-bold"><BellRing className="h-4 w-4" /> ค่าประกันงานใกล้ครบกำหนดจ่าย (ภายใน 1 เดือน)</div>
          {alerts.map(({ r, b, rem }) => (
            <div key={r.id} className="flex justify-between gap-3">
              <span>{r.contractor_name} · {r.projects?.project_name || '-'} · {formatThaiDate(r.release_date)} ({remLabel(rem)})</span>
              <span className="font-semibold tabular-nums">{baht(b.retentionLeft)}</span>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-300"><List className="h-4 w-4 text-slate-400" />รายการค่าประกันงาน</div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="erp-field pl-9" placeholder="ค้นหาช่าง / บริษัท หรือหน้างาน..." value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        <AccountingDateFilter className="mb-3" value={dateFilter} onChange={setDateFilter} dateLabel="วันครบกำหนดจ่าย" />
        <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="erp-thead">
            <tr>
              <th className="py-2 px-3">ช่าง / บริษัท</th>
              <th className="py-2 px-3">หน้างาน</th>
              <th className="py-2 px-3 text-right">ยอดทั้งหมด</th>
              <th className="py-2 px-3 text-right">จ่ายแล้ว</th>
              <th className="py-2 px-3 text-right">คงเหลือ</th>
              <th className="py-2 px-3 text-right">เงินประกัน</th>
              <th className="py-2 px-3 whitespace-nowrap">กำหนดจ่ายประกัน</th>
              <th className="py-2 px-3 text-center">ประกัน</th>
              <th className="py-2 px-3 text-right">จัดการ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <tr><td colSpan={9} className="erp-empty">กำลังโหลดข้อมูล...</td></tr>
            ) : shown.length === 0 ? (
              <tr><td colSpan={9} className="erp-empty">ยังไม่มีค่าประกันงาน</td></tr>
            ) : (
              shown.map(({ r, c, b, rem }) => (
                <tr key={r.id} {...rowClick(() => setViewing({ r, c, b, rem }))} title="คลิกเพื่อดูรายละเอียด" className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="py-1.5 px-3 font-semibold text-slate-800 dark:text-slate-100">{r.contractor_name}</td>
                  <td className="py-1.5 px-3">{r.projects?.project_name || '-'}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{baht(c.total)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{baht(b.paid)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums font-semibold">{baht(b.left)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">
                    {baht(c.retention)}
                    {b.retentionLeft <= 0.005 && c.retention > 0 && <div className="text-sm text-emerald-600">จ่ายคืนแล้ว</div>}
                  </td>
                  <td className="py-1.5 px-3 whitespace-nowrap">
                    {r.release_date ? formatThaiDate(r.release_date) : '-'}
                    {rem && <div className={`text-sm font-semibold ${rem.level === 'due_soon' ? 'text-amber-600' : 'text-rose-600'}`}>{remLabel(rem)}</div>}
                  </td>
                  <td className="py-1.5 px-3 text-center">{r.warranty_period_months ? `${r.warranty_period_months} เดือน` : '-'}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    {r.status !== 'cancelled' && (isPosted(r)
                      ? <Button size="sm" variant="ghost" className="mr-1 text-emerald-700" title="ลงใหม่หลังแก้ยอด/เพิ่มงวดจ่าย หรือยกเลิก" onClick={() => post(r, c)}>ลงบัญชีใหม่</Button>
                      : <Button size="sm" variant="secondary" className="mr-1" onClick={() => post(r, c)}>ลงบัญชี</Button>)}
                    {isPosted(r) && <Button size="sm" variant="ghost" className="mr-1" onClick={() => unpost(r)}>ยกเลิกลงบัญชี</Button>}
                    <Button size="sm" variant="ghost" onClick={() => openEdit(r)}><Pencil className="h-4 w-4" /></Button>
                    <Button size="sm" variant="ghost" onClick={() => remove(r)}><Trash2 className="h-4 w-4" /></Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>
      </div>

      {viewing && (() => {
        const { r, c, b, rem } = viewing
        const pays = [...(r.retention_payments || [])].sort((x, y) => String(x.pay_date).localeCompare(y.pay_date))
        return (
          <DetailModal icon={ShieldCheck} kind="ค่าประกันงาน" no={r.contractor_name} onClose={() => setViewing(null)}
            status={rem && <span className={`text-sm font-semibold ${rem.level === 'due_soon' ? 'text-amber-600' : 'text-rose-600'}`}>{remLabel(rem)}</span>}
            actions={<Button onClick={() => { setViewing(null); openEdit(r) }}>แก้ไข</Button>}>
            <DetailSection title="ข้อมูลงาน" columns={2}>
              <DetailRow stacked label="ประเภทงาน">{r.trade_type || '-'}</DetailRow>
              <DetailRow stacked label="ระยะรับประกัน">{r.warranty_period_months ? `${r.warranty_period_months} เดือน` : '-'}</DetailRow>
              <DetailRow stacked label="หน้างาน" span="sm:col-span-2">{r.projects?.project_code ? `${r.projects.project_code} - ${r.projects.project_name}` : r.projects?.project_name || '-'}</DetailRow>
              <DetailRow stacked label="กำหนดจ่ายเงินประกัน">{thDate(r.release_date)}</DetailRow>
              {r.bank_name ? <DetailRow stacked label="บัญชีรับเงิน">{r.bank_name} {r.bank_account_no || ''}</DetailRow> : <DetailRow stacked label="บัญชีรับเงิน">-</DetailRow>}
              {r.work_detail && <DetailRow stacked label="รายละเอียดงาน" span="sm:col-span-2"><span className="block whitespace-pre-line font-normal">{r.work_detail}</span></DetailRow>}
            </DetailSection>
            <DetailSection title="สรุปยอดเงิน" className="sm:ml-auto sm:w-full sm:max-w-xs">
              <DetailRow label="ยอดงานก่อน VAT">{money(c.subtotal)}</DetailRow>
              {c.vat > 0 && <DetailRow label="VAT">{money(c.vat)}</DetailRow>}
              {c.wht > 0 && <DetailRow label="หัก ณ ที่จ่าย">{money(c.wht)}</DetailRow>}
              <DetailRow label="ยอดทั้งหมด">{money(c.total)}</DetailRow>
              <DetailRow label="เงินประกัน">{money(c.retention)}</DetailRow>
              <DetailRow label="จ่ายแล้ว">{money(b.paid)}</DetailRow>
              <DetailRow label="คงเหลือ" strong>{money(b.left)}</DetailRow>
            </DetailSection>
            <section>
              <h4 className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">ประวัติการจ่าย ({pays.length} งวด)</h4>
              {pays.length === 0 ? <div className="erp-empty rounded-lg border border-slate-200 dark:border-slate-700">ยังไม่มีการจ่าย</div> : (
                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                  <table className="w-full text-sm">
                    <thead className="erp-thead"><tr><th className="px-3 py-2">วันที่</th><th className="px-3 py-2">ประเภท</th><th className="px-3 py-2">หมายเหตุ</th><th className="px-3 py-2 text-right">ยอด</th></tr></thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {pays.map((p, i) => (
                        <tr key={p.id || i}>
                          <td className="px-3 py-1.5 whitespace-nowrap">{thDate(p.pay_date)}</td>
                          <td className="px-3 py-1.5">{(p.kind || 'work') === 'retention' ? 'คืนเงินประกัน' : 'ค่างาน'}</td>
                          <td className="px-3 py-1.5">{p.note || '-'}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums font-semibold">{baht(p.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </DetailModal>
        )
      })()}

      {editing && (
        <RetentionModal
          draft={editing}
          projects={projects}
          canWrite={() => requireWrite(profile?.role, 'accounting')}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load() }}
        />
      )}
    </div>
  )
}

function RetentionModal({ draft, projects, canWrite, onClose, onSaved }) {
  const [f, setF] = useState(draft)
  const [errors, setErrors] = useState([])
  const [saving, setSaving] = useState(false)
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const setPay = (i, patch) => set({ payments: f.payments.map((p, j) => (j === i ? { ...p, ...patch } : p)) })
  const c = calcRetention(f)
  const b = retentionBalances(c, f.payments)

  const save = async () => {
    if (!canWrite()) return
    const errs = []
    if (!f.contractor_name?.trim()) errs.push('กรุณาระบุชื่อช่าง/บริษัท')
    if (!(c.subtotal > 0)) errs.push('ยอดงานต้องมากกว่า 0')
    if (!f.release_date) errs.push('กรุณาระบุวันที่กำหนดจ่ายค่าประกันงาน')
    if (f.wht_enabled && !f.wht_form) errs.push('กรุณาเลือกแบบยื่นหัก ณ ที่จ่าย (ภ.ง.ด.3 / ภ.ง.ด.53)')
    if (c.retention > c.total) errs.push('เงินประกันต้องไม่เกินยอดทั้งหมด')
    if (f.payments.some((p) => !p.pay_date || !(Number(p.amount) > 0))) errs.push('รายการจ่ายต้องมีวันที่และยอดมากกว่า 0')
    if (b.workLeft < -0.005) errs.push('ยอดจ่ายค่างานเกินยอดที่ต้องจ่าย')
    if (b.retentionLeft < -0.005) errs.push('ยอดจ่ายคืนประกันเกินเงินประกัน')
    setErrors(errs)
    if (errs.length) return
    setSaving(true)
    try {
      const header = {
        contractor_name: f.contractor_name.trim(),
        trade_type: f.trade_type || 'general',
        project_id: f.project_id || null,
        work_detail: f.work_detail?.trim() || null,
        contract_amount: c.subtotal,
        vat_enabled: Boolean(f.vat_enabled),
        wht_enabled: Boolean(f.wht_enabled),
        // only sent once chosen, so saving still works before migration 116
        ...(f.wht_form ? { wht_form: f.wht_form } : {}),
        vat_amount: c.vat,
        wht_amount: c.wht,
        total_amount: c.total,
        retention_rate: Number(f.retention_rate) || 0,
        retention_amount: c.retention,
        release_date: f.release_date,
        warranty_period_months: Number(f.warranty_period_months) || null,
        bank_name: f.bank_name?.trim() || null,
        bank_account_no: f.bank_account_no?.trim() || null,
        notes: f.notes?.trim() || null,
        status: b.retentionLeft <= 0.005 && b.workLeft <= 0.005 ? 'released' : 'held',
      }
      // shortcut: client-made number, unique by time; move to a DB sequence if numbers must be gapless
      const res = f.id
        ? await supabase.from('retention_guarantees').update(header).eq('id', f.id).select('id').single()
        : await supabase.from('retention_guarantees').insert({ ...header, retention_no: `RT-${Date.now().toString(36).toUpperCase()}` }).select('id').single()
      if (res.error) throw res.error
      const id = res.data.id
      // shortcut: payments are replaced as a whole (not one transaction); move to an RPC if edited concurrently
      const del = await supabase.from('retention_payments').delete().eq('retention_id', id)
      if (del.error) throw del.error
      if (f.payments.length) {
        const ins = await supabase.from('retention_payments').insert(
          f.payments.map((p) => ({ retention_id: id, kind: p.kind || 'work', pay_date: p.pay_date, amount: Number(p.amount), note: p.note?.trim() || null }))
        )
        if (ins.error) throw ins.error
      }
      toast('บันทึกค่าประกันงานแล้ว', 'success')
      onSaved()
    } catch (err) {
      setErrors([errorMessage(err)])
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
  const line = (label, value, bold = false) => (
    <div className={`flex justify-between ${bold ? 'font-bold text-sm' : ''}`}><span>{label}</span><span className="tabular-nums">{value}</span></div>
  )

  return (
    <Modal onClose={onClose} size="lg" label="ค่าประกันงาน">
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 px-5 py-3">
        <ShieldCheck className="h-5 w-5 text-[var(--primary)]" />
        <h3 className="text-base font-bold text-slate-900 dark:text-white">{f.id ? 'แก้ไขค่าประกันงาน' : 'เพิ่มค่าประกันงาน'}</h3>
      </div>
      <div className="space-y-3 p-4 sm:p-5 text-sm">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {field('ชื่อช่าง / บริษัท *', <input className={inputCls} value={f.contractor_name} onChange={(e) => set({ contractor_name: e.target.value })} />)}
          {field('ประเภทช่าง', <select className={inputCls} value={f.trade_type} onChange={(e) => set({ trade_type: e.target.value })}>{TRADES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>)}
          {field('หน้างาน', <SearchableProjectSelect projects={projects} value={f.project_id} onChange={(v) => set({ project_id: v })} />)}
          <CollapsibleDetailField className="sm:col-span-3" value={f.work_detail || ''} onChange={(v) => set({ work_detail: v })} addLabel="เพิ่มรายละเอียดงานที่ทำ" editLabel="รายละเอียดงานที่ทำ" />
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_18rem] items-start">
          <div className="space-y-3">
            {field('ยอดงาน (ก่อน VAT) *', <CurrencyInput className="!h-10 !py-2 !text-sm" value={f.contract_amount} showScaleHelper={false} onChange={(v) => set({ contract_amount: v })} />)}
            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 dark:border-slate-800 dark:bg-slate-800/30 space-y-2">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <label className="inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
                  <input type="checkbox" checked={Boolean(f.wht_enabled)} onChange={(e) => set({ wht_enabled: e.target.checked })} />
                  <span>หัก ณ ที่จ่าย 3%</span>
                </label>
                <label className="inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
                  <input type="checkbox" checked={Boolean(f.vat_enabled)} onChange={(e) => set({ vat_enabled: e.target.checked })} />
                  <span>ภาษีมูลค่าเพิ่ม 7%</span>
                </label>
              </div>
              {f.wht_enabled && (
                <select className={`${inputCls} !py-1.5 text-xs`} value={f.wht_form || ''} onChange={(e) => set({ wht_form: e.target.value })} title="แบบยื่นหัก ณ ที่จ่าย">
                  <option value="" disabled>-- เลือกแบบยื่นหัก ณ ที่จ่าย --</option>
                  <option value="WHT_3">ภ.ง.ด.3 (บุคคลธรรมดา)</option>
                  <option value="WHT_53">ภ.ง.ด.53 (นิติบุคคล)</option>
                </select>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              {field('เงินประกัน (%)', <input type="number" min="0" step="0.5" className={`${inputCls} text-right`} value={f.retention_rate} onChange={(e) => set({ retention_rate: e.target.value, retention_amount: '' })} />)}
              {field('เงินประกัน (บาท)', <CurrencyInput className="!h-10 !py-2 !text-sm" value={f.retention_amount === '' ? c.retention : f.retention_amount} showScaleHelper={false} onChange={(v) => set({ retention_amount: v })} />)}
              {field('กำหนดจ่ายค่าประกันงาน *', <input type="date" className={inputCls} value={f.release_date || ''} onChange={(e) => set({ release_date: e.target.value })} />)}
              {field('ระยะเวลาประกันงาน (เดือน)', <input type="number" min="0" className={`${inputCls} text-right`} value={f.warranty_period_months ?? ''} onChange={(e) => set({ warranty_period_months: e.target.value })} />)}
              {field('ธนาคาร', <input className={inputCls} value={f.bank_name || ''} onChange={(e) => set({ bank_name: e.target.value })} />)}
              {field('เลขบัญชี', <input className={inputCls} value={f.bank_account_no || ''} onChange={(e) => set({ bank_account_no: e.target.value })} />)}
            </div>
          </div>
          <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-800/40 p-3.5 text-sm">
            {line('ยอดงาน', baht(c.subtotal))}
            {c.vat > 0 && line('VAT 7%', baht(c.vat))}
            {c.wht > 0 && line('หัก ณ ที่จ่าย 3%', baht(c.wht))}
            {line('จำนวนเงินทั้งหมด', baht(c.total), true)}
            {line('กันไว้เป็นเงินประกัน', baht(c.retention))}
            <div className="border-t border-slate-200 dark:border-slate-700 pt-1.5" />
            {line('จ่ายค่างานแล้ว', baht(b.paidWork))}
            {line('จ่ายคืนประกันแล้ว', baht(b.paidRetention))}
            {line('คงเหลือค่างาน', baht(b.workLeft))}
            {line('คงเหลือเงินประกัน', baht(b.retentionLeft))}
            {line('คงเหลือที่ต้องชำระ', baht(b.left), true)}
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-800 p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-300"><Wallet className="h-4 w-4 text-slate-400" />ประวัติการจ่าย</span>
            <Button variant="secondary" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => set({ payments: [...f.payments, { kind: 'work', pay_date: localToday(), amount: '', note: '' }] })}>
              เพิ่มการจ่าย
            </Button>
          </div>
          {f.payments.map((p, i) => (
            <div key={i} className="grid grid-cols-[8rem_9rem_8rem_1fr_2rem] items-center gap-2">
              <select className={inputCls} value={p.kind} onChange={(e) => setPay(i, { kind: e.target.value })}>
                <option value="work">จ่ายค่างาน</option>
                <option value="retention">จ่ายคืนประกัน</option>
              </select>
              <input type="date" className={inputCls} value={p.pay_date} onChange={(e) => setPay(i, { pay_date: e.target.value })} />
              <CurrencyInput className="!h-10 !py-2 !text-sm" value={p.amount} showScaleHelper={false} onChange={(v) => setPay(i, { amount: v })} />
              <InlineNote inputClassName={inputCls} ariaLabel={`หมายเหตุแถวที่ ${i + 1}`} value={p.note} onChange={(v) => setPay(i, { note: v })} />
              <button type="button" className="text-rose-600" title="ลบ" onClick={() => { set({ payments: f.payments.filter((_, j) => j !== i) }) }}><Trash2 className="h-4 w-4" /></button>
            </div>
          ))}
        </div>
        <CollapsibleDetailField value={f.notes || ''} onChange={(v) => set({ notes: v })} addLabel="เพิ่มหมายเหตุ" editLabel="หมายเหตุ" />
        {errors.map((e) => <p key={e} className="font-semibold text-rose-600">{e}</p>)}
      </div>
      <div className="flex justify-end gap-2 border-t border-slate-200 dark:border-slate-800 px-5 py-3">
        <Button variant="secondary" onClick={onClose}>ยกเลิก</Button>
        <Button loading={saving} onClick={save}>บันทึก</Button>
      </div>
    </Modal>
  )
}
