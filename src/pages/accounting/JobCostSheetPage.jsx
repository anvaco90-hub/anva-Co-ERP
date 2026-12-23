import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { rowClick } from '../../lib/rowClick'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { toast } from '../../lib/toast'
import { baht } from '../../lib/projects'
import { can, requireWrite, errorMessage } from '../../lib/permissions'
import { useAuth } from '../../context/AuthContext'
import { COST_BUCKETS, buildJobCostSheet, costDocGroups, projectAlerts } from '../../lib/jobCostSheet'
import { PO_STATUS } from '../../lib/purchasing'
import { localToday } from '../../lib/dates'
import { loadProjectCost } from '../../lib/projectCostData'
import { printElement } from '../../lib/printElement'
import StatusBadge from '../projects/StatusBadge'
import Button from '../../components/common/Button'
import SearchableProjectSelect from '../../components/SearchableProjectSelect'
import { useCompanyProfile } from '../../components/useCompanyProfile'
import { exportToCSV, formatThaiDate } from '../../lib/accounting'
import { AlertTriangle, ArrowLeft, Briefcase, Building2, ChevronRight,Download, Printer, Save, Search } from 'lucide-react'

const card = 'rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm'
const muted = 'text-slate-500 dark:text-slate-400'
const bad = 'text-rose-600 dark:text-rose-400'
const good = 'text-emerald-700 dark:text-emerald-400'
const th = `py-1.5 text-xs font-semibold ${muted}`
const num = 'text-right tabular-nums whitespace-nowrap'
const maxDate = (...ds) => ds.flat().filter(Boolean).map((d) => String(d).slice(0, 10)).sort().pop() || ''
const monthLabel = (m) => (m ? new Date(`${m}-01`).toLocaleDateString('th-TH', { year: '2-digit', month: 'short' }) : 'ไม่ระบุวันที่')

const SOURCES = {
  po: 'สั่งซื้อ (PO)',
  stockIn: 'รับเข้าสโตร์ตรง (ไม่ผ่าน PO)',
  expense: 'ค่าใช้จ่ายทั่วไป',
  stock: 'เบิกจากสต็อก (หักของคืนแล้ว)',
  fleet: 'ค่าน้ำมัน (ฟีดการ์ด)',
  labor: 'ค่าแรงรายวัน',
  retention: 'ค่าประกันงาน',
  payroll: 'เงินเดือน (รอบจ่ายที่ระบุโครงการ)',
}
const TOP_DOCS = 5
const DOC_PATHS = { po: '/purchasing/po/', expense: '/accounting/expenses/' }

/** รายการมากกว่า n แถว: ที่เหลือรวมเป็นแถวเดียว ยอดรวมจึงยังครบ */
const foldRest = (rows, n, label) =>
  rows.length <= n + 1 ? rows : [...rows.slice(0, n), { name: `${label} ${rows.length - n} รายการ`, amount: rows.slice(n).reduce((s, r) => s + r.amount, 0) }]

function Bar({ value, max, over = false }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700" aria-hidden="true">
      <div className={`h-full rounded-full ${over ? 'bg-rose-600' : 'bg-emerald-600'}`} style={{ width: `${pct}%` }} />
    </div>
  )
}

function Section({ title, note, children, className = 'break-inside-avoid' }) {
  return (
    <section className={className}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 border-b-2 border-slate-800 pb-1 dark:border-slate-300">
        <h2 className="text-sm font-bold">{title}</h2>
        {note && <span className={`text-xs ${muted}`}>{note}</span>}
      </div>
      {children}
    </section>
  )
}

/** รายการเรียงพร้อมแท่งเทียบสัดส่วน ใช้กับ ประเภทต้นทุน / ร้านค้า / รายเดือน */
function Breakdown({ rows, total, empty }) {
  if (rows.length === 0) return <p className={muted}>{empty}</p>
  const max = Math.max(...rows.map((r) => r.amount))
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.name} title={total > 0 ? `${r.name}: ${((r.amount / total) * 100).toFixed(1)}% ของทั้งหมด` : r.name}>
          <div className="mb-1 flex justify-between gap-3 leading-tight">
            <span className="min-w-0 truncate print:whitespace-normal">{r.name}</span>
            <span className={`font-semibold tabular-nums ${r.amount < 0 ? bad : ''}`}>{baht(r.amount)}</span>
          </div>
          <Bar value={r.amount} max={max} />
        </li>
      ))}
    </ul>
  )
}

function Line({ k, v, strong = false, tone = '' }) {
  return (
    <div className={`flex justify-between gap-3 py-1 ${strong ? 'mt-1 border-t border-slate-200 pt-1.5 font-bold dark:border-slate-700' : ''}`}>
      <span>{k}</span>
      <span className={`tabular-nums ${tone}`}>{v}</span>
    </div>
  )
}

function SearchBox({ label, placeholder, value, onChange, className = '', fieldClass = '' }) {
  return (
    <div className={`relative no-print ${className}`}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input type="search" aria-label={label} placeholder={placeholder} className={`erp-field !pl-8 ${fieldClass}`} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

/** เรื่องที่ต้องรู้หรือต้องตาม แดง = มีปัญหาแล้ว เหลือง = รอดำเนินการ */
function Alerts({ items }) {
  if (items.length === 0) return null
  return (
    <section className="break-inside-avoid rounded-lg border border-amber-300 bg-amber-50/60 px-4 py-2.5 dark:border-amber-800 dark:bg-amber-950/20">
      <h2 className="text-sm font-bold">เรื่องที่ควรทราบ <span className={`font-normal ${muted}`}>({items.length})</span></h2>
      <ul className="mt-1 grid grid-cols-1 gap-x-8 gap-y-1 md:grid-cols-2 print:grid-cols-2">
        {items.map((a) => (
          <li key={a.title} className="flex items-start gap-1.5">
            <AlertTriangle aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${a.tone === 'bad' ? bad : 'text-amber-600 dark:text-amber-400'}`} />
            <span className="min-w-0"><b className={a.tone === 'bad' ? bad : 'text-amber-800 dark:text-amber-300'}>{a.title}</b> <span className="tabular-nums">{a.text}</span></span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** หน้าแรก: รายชื่อโครงการทั้งหมด กดชื่อเพื่อเปิดรายงาน */
function ProjectPicker({ projects, onPick }) {
  const [q, setQ] = useState('')
  const term = q.trim().toLowerCase()
  const shown = (projects || []).filter((x) => `${x.project_code || ''} ${x.project_name || ''}`.toLowerCase().includes(term))
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold leading-tight">รายงานสรุปโครงการ</h1>
          <p className={`text-sm ${muted}`}>{projects ? `${projects.length} โครงการ กดชื่อเพื่อเปิดรายงาน` : 'กำลังโหลดรายชื่อโครงการ...'}</p>
        </div>
        <SearchBox label="ค้นหาโครงการ" placeholder="ค้นหาชื่อหรือรหัสโครงการ..." value={q} onChange={setQ} className="w-full sm:w-80" />
      </div>
      {projects && shown.length === 0 && <div className={`${card} erp-empty`}>{term ? 'ไม่พบโครงการที่ตรงกับคำค้น' : 'ยังไม่มีโครงการ'}</div>}
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((x) => (
          <li key={x.id}>
            <button
              type="button"
              onClick={() => onPick(x.id)}
              className={`${card} flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left transition hover:border-emerald-500 hover:bg-emerald-50/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600 dark:hover:bg-slate-800`}
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
                <Building2 className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold" title={x.project_name}>{x.project_name}</span>
                <span className={`block truncate text-xs tabular-nums ${muted}`}>{x.project_code || 'ไม่มีรหัส'}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** เอกสารต้นทุนแยกตามที่มา โชว์ใบที่ยอดสูงสุดก่อน ค้นหาแล้วโชว์ทุกใบที่ตรง · ตอนพิมพ์แสดงครบทุกแถว */
function CostDetails({ sheet }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState({})
  const [q, setQ] = useState('')
  const term = q.trim()
  const groups = costDocGroups(sheet, q)
  return (
    <Section
      title="รายการเอกสารต้นทุน"
      note={<SearchBox label="ค้นหาเอกสารต้นทุน" placeholder="ค้นหาเลขที่ ร้าน หรือของที่ซื้อ..." value={q} onChange={setQ} className="w-full sm:w-72" fieldClass="!h-8" />}
      className="break-inside-auto"
    >
      {term && <p className="hidden text-xs print:block">เฉพาะรายการที่ค้นหา &quot;{term}&quot;</p>}
      {groups.length === 0 ? (
        <p className={`py-4 text-center ${muted}`}>ไม่พบเอกสารที่ตรงกับ &quot;{term}&quot;</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th className={`${th} px-2`}>เลขที่</th>
                <th className={th}>วันที่</th>
                <th className={th}>รายการ</th>
                <th className={`${th} px-2`}>สถานะ</th>
                <th className={`${th} px-2 text-right whitespace-nowrap`}>ก่อน VAT (บาท)</th>
              </tr>
            </thead>
            {groups.map(({ key, rows, amount }) => {
              const showAll = Boolean(term || open[key])
              const hidden = rows.length - TOP_DOCS
              return (
                <tbody key={key}>
                  <tr className="border-t border-slate-200 bg-slate-50 font-semibold dark:border-slate-700 dark:bg-slate-800/60">
                    <td colSpan={4} className="px-2 py-1.5">{SOURCES[key]} <span className={`text-xs font-normal ${muted}`}>{rows.length} รายการ</span></td>
                    <td className={`px-2 py-1.5 ${num}`}>{baht(amount)}</td>
                  </tr>
                  {rows.map((r, i) => (
                    <tr key={r.id || i} className={`break-inside-avoid border-t border-slate-100 align-top dark:border-slate-800 ${showAll || i < TOP_DOCS ? '' : 'hidden print:table-row'}`} {...rowClick(DOC_PATHS[key] && r.id && (() => navigate(`${DOC_PATHS[key]}${r.id}`)))}>
                      <td className="px-2 py-1 whitespace-nowrap">
                        {DOC_PATHS[key] && r.id ? (
                          <Link to={`${DOC_PATHS[key]}${r.id}`} className="font-medium text-sky-700 hover:underline dark:text-sky-400">{r.no || 'เปิดเอกสาร'}</Link>
                        ) : r.no || '-'}
                      </td>
                      <td className="py-1 pr-3 whitespace-nowrap">{r.date ? formatThaiDate(r.date) : '-'}</td>
                      <td className="min-w-48 py-1 pr-2">
                        {r.label}
                        {r.detail && <div className={`line-clamp-1 text-xs print:line-clamp-none ${muted}`} title={r.detail}>{r.detail}</div>}
                      </td>
                      <td className={`px-2 py-1 text-xs leading-5 whitespace-nowrap ${r.inPo || r.status === 'open' || r.status === 'partial' ? 'text-amber-700 dark:text-amber-400' : muted}`}>
                        {r.inPo ? 'นับใน PO แล้ว' : PO_STATUS[r.status]?.label || ''}
                      </td>
                      <td className={`px-2 py-1 ${num} ${r.inPo ? 'text-slate-400 line-through' : r.amount < 0 ? bad : ''}`}>{baht(r.amount)}</td>
                    </tr>
                  ))}
                  {!term && hidden > 0 && (
                    <tr className="no-print border-t border-slate-100 dark:border-slate-800">
                      <td colSpan={5} className="px-2 py-1">
                        <button
                          type="button"
                          aria-expanded={showAll}
                          onClick={() => setOpen((o) => ({ ...o, [key]: !o[key] }))}
                          className={`cursor-pointer text-xs font-semibold hover:underline ${good}`}
                        >
                          {showAll ? 'ย่อรายการ' : `ดูอีก ${hidden} รายการ`}
                        </button>
                      </td>
                    </tr>
                  )}
                </tbody>
              )
            })}
            {/* tbody ไม่ใช่ tfoot: ตอนพิมพ์หลายหน้า tfoot จะโผล่ซ้ำท้ายทุกหน้า */}
            <tbody>
              <tr className="border-t-2 border-slate-300 font-bold dark:border-slate-600">
                <td colSpan={4} className="px-2 py-1.5">{term ? 'รวมเฉพาะที่ค้นหา' : 'ต้นทุนตรงของโครงการ'}</td>
                <td className={`px-2 py-1.5 ${num}`}>{baht(term ? groups.reduce((s, g) => s + g.amount, 0) : sheet.directCost)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </Section>
  )
}

export default function JobCostSheetPage() {
  const { profile } = useAuth()
  const company = useCompanyProfile()
  const [params, setParams] = useSearchParams()
  const projectId = params.get('project') || ''
  const [projects, setProjects] = useState(null) // null = กำลังโหลด
  const [raw, setRaw] = useState(null)
  const [loading, setLoading] = useState(false)
  const [warnings, setWarnings] = useState([])
  const [extension, setExtension] = useState('')
  const canSeeOffice = can(profile?.role, 'accounting')
  const latestId = useRef('')

  useEffect(() => {
    supabase.from('projects').select('id, project_code, project_name').order('project_name').then(({ data, error }) => {
      if (error) toast(errorMessage(error), 'error')
      setProjects(data || [])
    })
  }, [])

  const load = useCallback(async () => {
    latestId.current = projectId
    setRaw(null)
    setWarnings([])
    if (!projectId) return setLoading(false)
    setLoading(true)
    const { input, warnings: warn } = await loadProjectCost(projectId, { canSeeOffice })
    // ผู้ใช้เปลี่ยนโครงการระหว่างโหลด: ทิ้งผลของโครงการเก่า
    if (latestId.current !== projectId) return
    setRaw(input)
    setExtension(input.project.contract_extension_end || '')
    setWarnings(warn)
    setLoading(false)
  }, [projectId, canSeeOffice])
  useEffect(() => { load() }, [load])

  const sheet = useMemo(() => raw && buildJobCostSheet(raw), [raw])
  const lastUpdate = raw
    ? maxDate(
        raw.quotations.map((q) => q.issue_date || q.created_at),
        raw.billings.map((b) => b.issue_date),
        raw.receipts.map((r) => r.issue_date),
        raw.pos.map((p) => p.order_date),
        raw.expenses.map((e) => e.expense_date),
        raw.fleet.map((f) => f.transaction_date),
        raw.laborLines.map((l) => l.end_date),
        raw.retentionPayments.map((p) => p.pay_date)
      )
    : ''

  const saveExtension = async () => {
    if (!can(profile?.role, 'accounting') && !requireWrite(profile?.role, 'projects')) return
    const { error } = await supabase.rpc('set_project_extension', { p_id: projectId, p_date: extension || null })
    if (error) return toast(errorMessage(error), 'error')
    toast('บันทึกวันต่อสัญญาแล้ว', 'success')
    load()
  }

  if (!projectId) return <ProjectPicker projects={projects} onPick={(id) => setParams({ project: id })} />

  const p = raw?.project || {}
  const name = [p.project_code, p.project_name].filter(Boolean).join(' · ')
  const exportLines = () =>
    exportToCSV(`ProjectCost_${p.project_code}`, sheet.lines.map((l) => ({
      ประเภท: SOURCES[l.source], เลขที่: l.no || '', วันที่: String(l.date || '').slice(0, 10), รายการ: l.label, รายละเอียด: l.detail || '', หมวดงบ: l.category, จำนวนเงิน: l.amount,
    })))

  return (
    <div className="mx-auto max-w-5xl space-y-3 text-sm text-slate-900 dark:text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => setParams({})}>รายชื่อโครงการ</Button>
          <Button as={Link} to={`/projects/${projectId}`} variant="secondary" size="sm" icon={<Briefcase className="h-4 w-4" />}>รายละเอียดโครงการ</Button>
          <div className="w-full sm:w-80">
            <SearchableProjectSelect projects={projects || []} onChange={(id) => setParams({ project: id })} placeholder="ค้นหาเพื่อเปิดโครงการอื่น..." />
          </div>
        </div>
        {sheet && !loading && (
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" icon={<Download className="h-4 w-4" />} onClick={exportLines}>Excel</Button>
            <Button size="sm" icon={<Printer className="h-4 w-4" />} onClick={() => printElement('project-report', `รายงานสรุปโครงการ ${name}`)}>พิมพ์รายงาน</Button>
          </div>
        )}
      </div>

      {warnings.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
          อ่านข้อมูลบางส่วนไม่สำเร็จ ยอดอาจไม่ครบ: {warnings.join(' · ')}
        </div>
      )}
      {loading && <div className={`${card} erp-empty`}>กำลังโหลดข้อมูล...</div>}
      {sheet && !loading && (
        <Report
          sheet={sheet}
          project={p}
          companyName={company?.name || ''}
          lastUpdate={lastUpdate}
          canSeeOffice={canSeeOffice}
          extension={extension}
          setExtension={setExtension}
          saveExtension={saveExtension}
        />
      )}
    </div>
  )
}

function Report({ sheet, project: p, companyName, lastUpdate, canSeeOffice, extension, setExtension, saveExtension }) {
  const navigate = useNavigate()
  const hasContract = sheet.contract.subtotal > 0
  const hasBudget = sheet.budget > 0
  const overBudget = hasBudget && sheet.remaining < 0
  const savedExtension = String(p.contract_extension_end || '').slice(0, 10)

  const figures = [
    { k: 'มูลค่าสัญญา', v: hasContract ? baht(sheet.contract.subtotal) : 'ยังไม่ระบุ', sub: hasContract ? `รวม VAT ${baht(sheet.contract.total)}` : 'ยังไม่มีใบเสนอราคา' },
    { k: 'รับเงินแล้ว', v: baht(sheet.received.subtotal), sub: hasContract ? `${((sheet.received.subtotal / sheet.contract.subtotal) * 100).toFixed(1)}% ของสัญญา` : 'ก่อน VAT' },
    { k: 'ต้นทุนรวม', v: baht(sheet.totalCost), sub: canSeeOffice ? 'รวมค่าออฟฟิศปันส่วน' : 'ไม่รวมค่าออฟฟิศปันส่วน' },
    {
      k: 'กำไรคาดการณ์',
      v: hasContract ? baht(sheet.projectedMargin) : '-',
      sub: hasContract
        ? `${((sheet.projectedMargin / sheet.contract.subtotal) * 100).toFixed(1)}% ของสัญญา (หักงบ หรือต้นทุนจริงถ้าเกินงบ${sheet.credited.subtotal > 0 ? ` และใบลดหนี้ ${baht(sheet.credited.subtotal)}` : ''})`
        : 'คำนวณได้เมื่อมีมูลค่าสัญญา',
      tone: !hasContract ? '' : sheet.projectedMargin < 0 ? bad : good,
    },
  ]
  const unbilled = {
    subtotal: sheet.contract.subtotal - sheet.billed.subtotal,
    vat: sheet.contract.vat - sheet.billed.vat,
    total: sheet.contract.total - sheet.billed.total,
  }
  const usedCategories = sheet.categories.filter((c) => c.budgeted || c.actual)
  const bucketRows = COST_BUCKETS.map(([k, label]) => ({ name: label, amount: sheet.buckets[k] })).filter((r) => r.amount).sort((a, b) => b.amount - a.amount)
  const monthRows = foldRest([...sheet.monthly].reverse().map((m) => ({ name: monthLabel(m.month), amount: m.amount })), 6, 'เดือนก่อนหน้าอีก')

  return (
    <article id="project-report" className={`${card} space-y-5 px-5 py-5 sm:px-8 sm:py-6 print:border-0 print:p-0 print:shadow-none`}>
      {/* ใช้ div เพราะ CSS ตอนพิมพ์ของระบบซ่อนแท็ก header */}
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
        <div className="min-w-0 flex-1 basis-80">
          {companyName && <p className={`hidden text-xs print:block ${muted}`}>{companyName}</p>}
          <p className={`text-xs font-semibold ${good}`}>รายงานสรุปโครงการ</p>
          <h1 className="text-2xl font-bold leading-snug [text-wrap:balance]">{p.project_name || 'ไม่มีชื่อโครงการ'}</h1>
          <p className={`mt-0.5 ${muted}`}>{[p.project_code, p.site_address].filter(Boolean).join(' · ')}</p>
          {(p.client_name || p.customer_name) && <p className={muted}>ลูกค้า <span className="font-medium text-slate-900 dark:text-slate-100">{p.client_name || p.customer_name}</span></p>}
        </div>
        <dl className="grid grid-cols-[auto_auto] items-center gap-x-4 gap-y-1">
          <dt className={muted}>สถานะ</dt>
          <dd><StatusBadge status={p.status} /></dd>
          <dt className={muted}>ระยะเวลา</dt>
          <dd className="font-medium">{p.start_date || p.end_date ? `${formatThaiDate(p.start_date)} – ${formatThaiDate(p.end_date)}` : 'ยังไม่กำหนด'}</dd>
          <dt className={muted}><label htmlFor="contract-extension">ต่อสัญญาถึง</label></dt>
          <dd>
            <span className="flex items-center gap-1.5 no-print">
              <input id="contract-extension" type="date" className="erp-field !h-7 !w-36 !px-2" value={extension} onChange={(e) => setExtension(e.target.value)} />
              {extension !== savedExtension && <Button size="sm" className="!h-7" icon={<Save className="h-3.5 w-3.5" />} onClick={saveExtension}>บันทึก</Button>}
            </span>
            <span className="hidden font-medium print:inline">{savedExtension ? formatThaiDate(savedExtension) : '-'}</span>
          </dd>
          <dt className={muted}>ข้อมูลล่าสุด</dt>
          <dd className="font-medium">{lastUpdate ? formatThaiDate(lastUpdate) : 'ยังไม่มีความเคลื่อนไหว'}</dd>
        </dl>
      </div>

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 dark:border-slate-700 dark:bg-slate-700 md:grid-cols-4 print:grid-cols-4">
        {figures.map((f) => (
          <div key={f.k} className="bg-slate-50 px-4 py-3 dark:bg-slate-800">
            <div className={`text-xs font-medium ${muted}`}>{f.k}</div>
            <div className={`mt-0.5 text-xl font-bold leading-tight tabular-nums ${f.tone || ''}`}>{f.v}</div>
            <div className={`mt-0.5 text-xs ${muted}`}>{f.sub}</div>
          </div>
        ))}
      </div>

      <Alerts items={projectAlerts(sheet, p, localToday())} />

      <div className="grid grid-cols-1 gap-x-8 gap-y-5 md:grid-cols-5 print:grid-cols-5">
        <Section title="งบประมาณเทียบใช้จริง" note="ก่อน VAT ไม่รวมค่าออฟฟิศ" className="break-inside-avoid md:col-span-3 print:col-span-3">
          {hasBudget ? (
            <div className="mb-3">
              <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3">
                <span>ใช้ไป <b className="tabular-nums">{baht(sheet.directCost)}</b> จากงบ <b className="tabular-nums">{baht(sheet.budget)}</b></span>
                <span className={`font-bold ${overBudget ? bad : good}`}>{overBudget ? `เกินงบ ${baht(-sheet.remaining)}` : `เหลือ ${baht(sheet.remaining)}`} ({sheet.usagePct}%)</span>
              </div>
              <Bar value={sheet.directCost} max={sheet.budget} over={overBudget} />
            </div>
          ) : (
            <p className={`mb-3 ${muted}`}>ยังไม่ได้ตั้งงบประมาณ ใช้ไปแล้ว {baht(sheet.directCost)} บาท</p>
          )}
          {(usedCategories.length > 0 || sheet.unallocated !== 0) && (
            <table className="w-full text-left text-sm">
              <thead>
                <tr><th className={th}>หมวด</th><th className={`${th} text-right`}>งบ</th><th className={`${th} text-right`}>ใช้จริง</th><th className={`${th} text-right`}>คงเหลือ</th></tr>
              </thead>
              <tbody>
                {usedCategories.map((c) => {
                  const left = c.budgeted - c.actual
                  return (
                    <tr key={c.name} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="py-1 pr-2">{c.name.replace(/^หมวด/, '')}</td>
                      <td className={`py-1 pl-2 ${num}`}>{baht(c.budgeted)}</td>
                      <td className={`py-1 pl-2 ${num}`}>{baht(c.actual)}</td>
                      <td className={`py-1 pl-2 ${num} ${left < 0 ? bad : ''}`}>{baht(left)}</td>
                    </tr>
                  )
                })}
                {sheet.unallocated !== 0 && (
                  <tr className={`border-t border-slate-100 dark:border-slate-800 ${muted}`}>
                    <td className="py-1 pr-2">{sheet.unallocated > 0 ? 'ยังไม่ได้แบ่งหมวด' : 'แบ่งเกินงบ'}</td>
                    <td className={`py-1 pl-2 ${num}`}>{baht(sheet.unallocated)}</td>
                    <td />
                    <td className={`py-1 pl-2 ${num} ${sheet.unallocated < 0 ? bad : ''}`}>{baht(sheet.unallocated)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </Section>

        <Section title="เงินเข้าเทียบต้นทุน" note="ก่อน VAT" className="break-inside-avoid md:col-span-2 print:col-span-2">
          <Line k="วางบิลแล้ว" v={baht(sheet.billed.subtotal)} />
          <Line k="รับเงินแล้ว" v={baht(sheet.received.subtotal)} />
          {sheet.credited.refunded > 0 && <Line k="หัก คืนเงินตามใบลดหนี้" v={baht(-sheet.credited.refunded)} />}
          <Line k="หัก ต้นทุนรวม" v={baht(sheet.totalCost ? -sheet.totalCost : 0)} />
          <Line strong k="คงเหลือตอนนี้" v={baht(sheet.leftAfterCost)} tone={sheet.leftAfterCost < 0 ? bad : sheet.leftAfterCost > 0 ? good : ''} />
          {sheet.leftAfterCost < 0 && <p className={`text-xs ${muted}`}>ต้นทุนสูงกว่าเงินที่รับเข้ามา</p>}
        </Section>
      </div>

      <Section title="การเบิกเงินตามงวด" note={sheet.contract.source ? `อ้างอิง ${sheet.contract.source}` : ''}>
        {sheet.installments.length === 0 ? (
          <p className={muted}>ยังไม่มีการวางบิล{sheet.billed.planned > 0 ? ` (แผน ${sheet.billed.planned} งวด)` : ''}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th className={th}>งวด</th><th className={th}>เลขที่</th>
                  {['% สัญญา', 'ก่อน VAT', 'VAT 7%', 'รวม VAT', 'รับแล้ว', 'หัก ณ ที่จ่าย'].map((h) => <th key={h} className={`${th} pl-3 text-right whitespace-nowrap`}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {sheet.installments.map((x) => (
                  <tr key={x.id} className="border-t border-slate-100 dark:border-slate-800" {...rowClick(() => navigate(`/sales/billing/${x.id}`))}>
                    <td className="py-1.5 pr-3 whitespace-nowrap">งวดที่ {x.seq}</td>
                    <td className="py-1.5 whitespace-nowrap">
                      <Link to={`/sales/billing/${x.id}`} className="font-medium text-sky-700 hover:underline dark:text-sky-400">{x.no || 'เปิดเอกสาร'}</Link>
                      {x.date && <span className={`block text-xs ${muted}`}>{formatThaiDate(x.date)}</span>}
                    </td>
                    <td className={`py-1.5 pl-3 ${num}`}>{x.pct.toFixed(2)}%</td>
                    <td className={`py-1.5 pl-3 ${num}`}>{baht(x.subtotal)}</td>
                    <td className={`py-1.5 pl-3 ${num}`}>{baht(x.vat)}</td>
                    <td className={`py-1.5 pl-3 font-semibold ${num}`}>{baht(x.total)}</td>
                    <td className={`py-1.5 pl-3 ${num}`}>{x.received ? baht(x.received) : <span className="text-amber-700 dark:text-amber-400">รอรับเงิน{x.dueDate && <span className="block text-xs">ครบ {formatThaiDate(x.dueDate)}</span>}</span>}</td>
                    <td className={`py-1.5 pl-3 ${num}`}>{x.wht ? `${baht(x.wht)} (${x.whtRate}%)` : '-'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 font-bold dark:border-slate-600">
                  <td className="py-1.5 pr-3" colSpan={2}>วางบิลแล้ว {sheet.billed.count}{sheet.billed.planned > sheet.billed.count ? ` จาก ${sheet.billed.planned}` : ''} งวด</td>
                  <td className={`py-1.5 pl-3 ${num}`}>{sheet.billed.pct.toFixed(2)}%</td>
                  <td className={`py-1.5 pl-3 ${num}`}>{baht(sheet.billed.subtotal)}</td>
                  <td className={`py-1.5 pl-3 ${num}`}>{baht(sheet.billed.vat)}</td>
                  <td className={`py-1.5 pl-3 ${num}`}>{baht(sheet.billed.total)}</td>
                  <td className={`py-1.5 pl-3 ${num}`}>{baht(sheet.received.total)}</td>
                  <td className={`py-1.5 pl-3 ${num}`}>{baht(sheet.received.wht)}</td>
                </tr>
                {unbilled.subtotal > 0.01 && (
                  <tr className={muted}>
                    <td className="py-1 pr-3" colSpan={2}>ยังไม่ได้วางบิล</td>
                    <td className={`py-1 pl-3 ${num}`}>{((unbilled.subtotal / sheet.contract.subtotal) * 100).toFixed(2)}%</td>
                    <td className={`py-1 pl-3 ${num}`}>{baht(unbilled.subtotal)}</td>
                    <td className={`py-1 pl-3 ${num}`}>{baht(unbilled.vat)}</td>
                    <td className={`py-1 pl-3 ${num}`}>{baht(unbilled.total)}</td>
                    <td colSpan={2} />
                  </tr>
                )}
              </tfoot>
            </table>
          </div>
        )}
        {sheet.received.total > 0 && <p className={`mt-1 text-right text-xs ${muted}`}>รับเข้าบัญชีสุทธิหลังหัก ณ ที่จ่าย <b className="tabular-nums">{baht(sheet.received.net)}</b></p>}
      </Section>

      {bucketRows.length === 0 ? (
        <Section title="ต้นทุนโครงการ" note="ก่อน VAT"><p className={muted}>ยังไม่มีต้นทุนในโครงการนี้</p></Section>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-x-8 gap-y-5 md:grid-cols-3 print:grid-cols-3">
            <Section title="ต้นทุนแยกประเภท"><Breakdown rows={bucketRows} total={sheet.totalCost} /></Section>
            <Section title="ร้าน / บริษัทที่ซื้อ"><Breakdown rows={foldRest(sheet.vendors, 5, 'ร้านอื่นอีก')} total={sheet.vendors.reduce((s, v) => s + v.amount, 0)} empty="ยังไม่มีรายการซื้อ" /></Section>
            <Section title="ใช้จ่ายรายเดือน"><Breakdown rows={monthRows} total={sheet.directCost} empty="ยังไม่มีรายการ" /></Section>
          </div>
          <CostDetails sheet={sheet} />
        </>
      )}
    </article>
  )
}
